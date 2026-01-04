import { writeFileSync, mkdirSync } from 'fs';
import { resolve } from 'path';
import { JobContext, PipelineState } from '../job.js';
import { runComplianceCheck } from '../../compliance/index.js';
import { checkSimilarity } from '../../originality/similarity-filter.js';
import { getRecentTitles } from '../../../db/models/history.js';

export interface TitleCandidate {
  title: string;
  score: number;
  reasons: string[];
}

export interface ThumbnailCandidate {
  id: string;
  concept: string;
  textOverlay: string;
  imagePath?: string;
  score: number;
}

export interface PackagingVariant {
  id: string;
  title: string;
  thumbnailId?: string;
  hook?: string;
  isDefault: boolean;
}

export interface PackagingOutput {
  titleCandidates: TitleCandidate[];
  thumbnailCandidates: ThumbnailCandidate[];
  selectedVariants: PackagingVariant[];
  finalTitle: string;
  finalDescription: string;
  finalTags: string[];
}

export async function runPackagingStage(
  context: JobContext,
  state: PipelineState
): Promise<PackagingOutput> {
  const { blueprint, providers, outputDir, logger, job } = context;

  const packagingDir = resolve(outputDir, 'packaging');
  mkdirSync(packagingDir, { recursive: true });
  mkdirSync(resolve(packagingDir, 'thumbs'), { recursive: true });

  logger.info('Starting packaging stage');

  const growthConfig = blueprint.growthMode;
  const packagingRules = job.format === 'short'
    ? blueprint.packagingRules.shorts
    : blueprint.packagingRules.longform;

  const recentTitles = getRecentTitles(job.channelSlug);

  // Generate title candidates
  const numTitleCandidates = job.format === 'short'
    ? growthConfig.packaging.generateCandidates.shortsHooks
    : growthConfig.packaging.generateCandidates.longformTitles;

  const titleCandidates = await generateTitleCandidates(
    context,
    state,
    numTitleCandidates,
    recentTitles
  );

  // Generate thumbnail candidates (for longform)
  let thumbnailCandidates: ThumbnailCandidate[] = [];
  if (packagingRules?.thumbnail.enabled && job.format === 'long') {
    thumbnailCandidates = await generateThumbnailCandidates(
      context,
      state,
      growthConfig.packaging.generateCandidates.longformThumbnails
    );
  }

  // Score candidates
  const scoredTitles = await scoreCandidates(context, titleCandidates, 'title');

  // Select variants for A/B testing
  const abConfig = job.format === 'short'
    ? blueprint.abTesting.shorts
    : blueprint.abTesting.longform;

  const numVariants = abConfig?.variants || 1;
  const selectedVariants: PackagingVariant[] = [];

  for (let i = 0; i < numVariants && i < scoredTitles.length; i++) {
    selectedVariants.push({
      id: `variant_${i}`,
      title: scoredTitles[i].title,
      thumbnailId: thumbnailCandidates[i]?.id,
      isDefault: i === 0,
    });
  }

  // Run compliance check on final packaging
  const complianceCheck = await runComplianceCheck(context, 'packaging', {
    title: selectedVariants[0]?.title,
    thumbnails: thumbnailCandidates.map((t) => t.concept),
  });

  // Save outputs
  const output: PackagingOutput = {
    titleCandidates: scoredTitles,
    thumbnailCandidates,
    selectedVariants,
    finalTitle: selectedVariants[0]?.title || state.script!.title,
    finalDescription: state.script!.description,
    finalTags: state.script!.tags,
  };

  writeFileSync(
    resolve(packagingDir, 'candidates.json'),
    JSON.stringify({ titles: titleCandidates, thumbnails: thumbnailCandidates }, null, 2)
  );

  writeFileSync(
    resolve(packagingDir, 'variants.json'),
    JSON.stringify(selectedVariants, null, 2)
  );

  writeFileSync(
    resolve(outputDir, 'compliance', 'packaging_check.json'),
    JSON.stringify(complianceCheck, null, 2)
  );

  if (!complianceCheck.passed && blueprint.guardrails.outOfNicheBehavior === 'reject') {
    throw new Error(`Packaging failed compliance check: ${complianceCheck.reasons.join(', ')}`);
  }

  logger.info(
    { variantCount: selectedVariants.length, titleCount: titleCandidates.length },
    'Packaging stage completed'
  );

  return output;
}

async function generateTitleCandidates(
  context: JobContext,
  state: PipelineState,
  count: number,
  recentTitles: string[]
): Promise<TitleCandidate[]> {
  const { blueprint, providers, job } = context;
  const candidates: TitleCandidate[] = [];

  const packagingRules = job.format === 'short'
    ? blueprint.packagingRules.shorts
    : blueprint.packagingRules.longform;

  const templates = packagingRules?.title.templates || [];
  const theme = state.plan!.theme;
  const hook = state.script!.hook;

  const prompt = `Generate ${count} title variations for a ${job.format === 'short' ? 'YouTube Short' : 'YouTube video'} about "${theme}".

Current hook: "${hook}"
Title templates to use:
${templates.map((t) => `- ${t}`).join('\n')}

Requirements:
- Max ${packagingRules?.title.maxChars || 100} characters
- Must NOT include: ${packagingRules?.title.mustNotIncludeAny?.join(', ') || 'none'}
- Should be compelling but not misleading
- Each title should be unique in style

Return as JSON array with format: { "titles": [{ "title": "...", "strategy": "why this works" }] }`;

  try {
    const result = await providers.llm.completeJson<{
      titles: Array<{ title: string; strategy: string }>;
    }>(
      [
        { role: 'system', content: 'Generate YouTube titles optimized for CTR.' },
        { role: 'user', content: prompt },
      ],
      { type: 'object', properties: { titles: { type: 'array' } } }
    );

    context.costTracker.record(
      'llm',
      (result.usage.promptTokens / 1000) * 0.005 + (result.usage.completionTokens / 1000) * 0.015,
      'tokens',
      result.usage.totalTokens
    );

    for (const t of result.data.titles) {
      // Check similarity
      const similarity = checkSimilarity(t.title, recentTitles);

      candidates.push({
        title: t.title,
        score: 0, // Will be scored later
        reasons: [t.strategy, `Similarity: ${(similarity.maxSimilarity * 100).toFixed(0)}%`],
      });
    }
  } catch (error) {
    context.logger.warn({ error }, 'Failed to generate title candidates');

    // Use script title as fallback
    candidates.push({
      title: state.script!.title,
      score: 0.5,
      reasons: ['Fallback from script'],
    });
  }

  return candidates;
}

async function generateThumbnailCandidates(
  context: JobContext,
  state: PipelineState,
  count: number
): Promise<ThumbnailCandidate[]> {
  const { blueprint, providers, job } = context;
  const candidates: ThumbnailCandidate[] = [];

  const thumbnailStyle = blueprint.packagingRules.longform?.thumbnail.style;
  const theme = state.plan!.theme;

  const prompt = `Generate ${count} thumbnail concepts for a video about "${theme}".

Style requirements:
- Composition: ${thumbnailStyle?.composition || 'big subject + text'}
- Font style: ${thumbnailStyle?.fontStyle || 'bold'}
- Max words: ${thumbnailStyle?.textMaxWords || 5}
- Brand colors: ${thumbnailStyle?.brandColors?.join(', ') || 'vibrant'}
- Avoid: ${thumbnailStyle?.avoid?.join(', ') || 'clutter'}

Return as JSON: { "thumbnails": [{ "concept": "visual description", "textOverlay": "text to show" }] }`;

  try {
    const result = await providers.llm.completeJson<{
      thumbnails: Array<{ concept: string; textOverlay: string }>;
    }>(
      [
        { role: 'system', content: 'Design YouTube thumbnails that get clicks.' },
        { role: 'user', content: prompt },
      ],
      { type: 'object', properties: { thumbnails: { type: 'array' } } }
    );

    context.costTracker.record(
      'llm',
      (result.usage.promptTokens / 1000) * 0.005 + (result.usage.completionTokens / 1000) * 0.015,
      'tokens',
      result.usage.totalTokens
    );

    for (let i = 0; i < result.data.thumbnails.length; i++) {
      const t = result.data.thumbnails[i];
      candidates.push({
        id: `thumb_${i}`,
        concept: t.concept,
        textOverlay: t.textOverlay,
        score: 0,
      });
    }
  } catch (error) {
    context.logger.warn({ error }, 'Failed to generate thumbnail candidates');
  }

  return candidates;
}

async function scoreCandidates(
  context: JobContext,
  candidates: TitleCandidate[],
  type: 'title' | 'thumbnail'
): Promise<TitleCandidate[]> {
  const { blueprint, providers } = context;

  if (!blueprint.growthMode.packaging.preUploadScoring.enabled) {
    // Return with heuristic scores
    return candidates.map((c, i) => ({
      ...c,
      score: 1 - (i * 0.05), // Simple ordering score
    }));
  }

  // Score using LLM
  const prompt = `Score these ${type}s from 0-100 based on likely YouTube performance.

${type === 'title' ? 'Titles' : 'Concepts'}:
${candidates.map((c, i) => `${i + 1}. ${type === 'title' ? c.title : (c as unknown as ThumbnailCandidate).concept}`).join('\n')}

Score based on:
- Click-through rate potential
- Clarity and accuracy
- Emotional appeal
- Uniqueness

Return JSON: { "scores": [{ "index": 1, "score": 85, "reason": "..." }] }`;

  try {
    const result = await providers.llm.completeJson<{
      scores: Array<{ index: number; score: number; reason: string }>;
    }>(
      [
        { role: 'system', content: 'Evaluate YouTube content performance potential.' },
        { role: 'user', content: prompt },
      ],
      { type: 'object', properties: { scores: { type: 'array' } } }
    );

    context.costTracker.record(
      'llm',
      (result.usage.promptTokens / 1000) * 0.005 + (result.usage.completionTokens / 1000) * 0.015,
      'tokens',
      result.usage.totalTokens
    );

    for (const scoreData of result.data.scores) {
      const candidate = candidates[scoreData.index - 1];
      if (candidate) {
        candidate.score = scoreData.score / 100;
        candidate.reasons.push(scoreData.reason);
      }
    }
  } catch (error) {
    context.logger.warn({ error }, 'Failed to score candidates');
  }

  // Sort by score
  return [...candidates].sort((a, b) => b.score - a.score);
}
