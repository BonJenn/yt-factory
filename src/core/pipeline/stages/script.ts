import { writeFileSync } from 'fs';
import { resolve } from 'path';
import { JobContext } from '../job.js';
import { PlanOutput } from './plan.js';
import { runComplianceCheck } from '../../compliance/index.js';
import { checkSimilarity } from '../../originality/similarity-filter.js';
import { getRecentTitles, getRecentHooks } from '../../../db/models/history.js';

export interface ScriptSegment {
  id: string;
  type: 'hook' | 'fact' | 'transition' | 'recap' | 'cta';
  text: string;
  durationSeconds: number;
  onScreenText?: string;
  visualKeywords?: string[];
  citation?: string;
  sourceUrl?: string;
}

export interface ScriptOutput {
  format: 'short' | 'long';
  totalDurationSeconds: number;
  segments: ScriptSegment[];
  hook: string;
  title: string;
  description: string;
  tags: string[];
  rawMarkdown: string;
}

export async function runScriptStage(
  context: JobContext,
  plan: PlanOutput
): Promise<ScriptOutput> {
  const { blueprint, providers, logger, outputDir, job } = context;

  logger.info('Starting script stage');

  // Get recent content for similarity checking
  const recentTitles = getRecentTitles(job.channelSlug);
  const recentHooks = getRecentHooks(job.channelSlug);

  // Generate script using template structure
  const segments = await generateSegments(context, plan);

  // Generate hook
  let hook = await generateHook(context, plan, segments);

  // Check hook similarity
  if (blueprint.originality.similarityFilters.enabled) {
    const hookSimilarity = checkSimilarity(hook, recentHooks);
    if (hookSimilarity.maxSimilarity > blueprint.originality.similarityFilters.maxHookSimilarity) {
      logger.info({ similarity: hookSimilarity.maxSimilarity }, 'Hook too similar, regenerating');
      hook = await regenerateWithConstraints(context, hook, recentHooks, 'hook');
    }
  }

  // Generate title
  let title = await generateTitle(context, plan, hook);

  // Check title similarity
  if (blueprint.originality.similarityFilters.enabled) {
    const titleSimilarity = checkSimilarity(title, recentTitles);
    if (titleSimilarity.maxSimilarity > blueprint.originality.similarityFilters.maxTitleSimilarity) {
      logger.info({ similarity: titleSimilarity.maxSimilarity }, 'Title too similar, regenerating');
      title = await regenerateWithConstraints(context, title, recentTitles, 'title');
    }
  }

  // Generate description and tags
  const { description, tags } = await generateMetadata(context, plan, segments, title);

  // Calculate total duration
  const totalDurationSeconds = segments.reduce((sum, s) => sum + s.durationSeconds, 0);

  // Generate markdown script
  const rawMarkdown = generateMarkdown(segments, title, hook);

  const output: ScriptOutput = {
    format: plan.format,
    totalDurationSeconds,
    segments,
    hook,
    title,
    description,
    tags,
    rawMarkdown,
  };

  // Run compliance check
  const complianceCheck = await runComplianceCheck(context, 'script', {
    title,
    hook,
    segments: segments.map((s) => s.text),
  });

  // Save outputs
  writeFileSync(
    resolve(outputDir, 'script.json'),
    JSON.stringify(output, null, 2)
  );
  writeFileSync(
    resolve(outputDir, 'script.md'),
    rawMarkdown
  );
  writeFileSync(
    resolve(outputDir, 'compliance', 'script_check.json'),
    JSON.stringify(complianceCheck, null, 2)
  );

  if (!complianceCheck.passed && blueprint.guardrails.outOfNicheBehavior === 'reject') {
    throw new Error(`Script failed compliance check: ${complianceCheck.reasons.join(', ')}`);
  }

  logger.info(
    { durationSeconds: totalDurationSeconds, segmentCount: segments.length },
    'Script stage completed'
  );

  return output;
}

async function generateSegments(
  context: JobContext,
  plan: PlanOutput
): Promise<ScriptSegment[]> {
  const { blueprint, providers, logger } = context;
  const segments: ScriptSegment[] = [];

  const formatConfig = plan.format === 'short'
    ? blueprint.format.shorts
    : blueprint.format.longform;

  const wpm = formatConfig?.narration.voiceDefaults.wpm || 165;

  // Build prompt for script generation
  const templateStructure = plan.template?.structure?.join('\n- ') || 'hook, content, CTA';
  const factsText = plan.plannedFacts.map((f, i) => `${i + 1}. ${f.fact}`).join('\n');

  const prompt = `Generate a script for a ${plan.format === 'short' ? 'YouTube Short' : 'long-form YouTube video'} about "${plan.theme}" with angle "${plan.angle}".

Template structure:
- ${templateStructure}

Facts to include:
${factsText}

Hook style: ${plan.hookStyle}

Requirements:
- Tone: ${blueprint.contentRules.tone.join(', ')}
- Reading level: ${blueprint.contentRules.readingLevel}
- Speaking rate: ${wpm} words per minute
- ${plan.format === 'short' ? 'Keep total under 58 seconds' : `Target ${plan.durationTarget / 60} minutes`}
- Do NOT use these words: ${blueprint.contentRules.tabooWords.join(', ')}
- Make it engaging, educational, and ${blueprint.contentRules.safety.monetizationSafe ? 'monetization-safe' : 'entertaining'}

For each segment, provide:
- type (hook/fact/transition/recap/cta)
- text (the narration)
- durationSeconds (estimated)
- onScreenText (optional key text to display)
- visualKeywords (for stock footage search)`;

  try {
    const result = await providers.llm.completeJson<{
      segments: Array<{
        type: string;
        text: string;
        durationSeconds: number;
        onScreenText?: string;
        visualKeywords?: string[];
      }>;
    }>(
      [
        { role: 'system', content: 'You are an expert scriptwriter for educational YouTube content.' },
        { role: 'user', content: prompt },
      ],
      { type: 'object', properties: { segments: { type: 'array' } } },
      { temperature: 0.8 }
    );

    context.costTracker.record(
      'llm',
      (result.usage.promptTokens / 1000) * 0.005 + (result.usage.completionTokens / 1000) * 0.015,
      'tokens',
      result.usage.totalTokens
    );

    if (!result.data.segments || !Array.isArray(result.data.segments)) {
      logger.error({ data: result.data }, 'LLM returned invalid segments data');
      throw new Error('LLM response missing segments array');
    }

    for (let i = 0; i < result.data.segments.length; i++) {
      const seg = result.data.segments[i];
      const plannedFact = plan.plannedFacts[i - 1]; // Offset by hook

      segments.push({
        id: `seg_${i}`,
        type: seg.type as ScriptSegment['type'],
        text: seg.text,
        durationSeconds: seg.durationSeconds,
        onScreenText: seg.onScreenText,
        visualKeywords: seg.visualKeywords,
        citation: plannedFact?.citation,
        sourceUrl: plannedFact?.sourceUrl,
      });
    }
  } catch (error) {
    logger.error({ error }, 'Failed to generate script segments');
    throw error;
  }

  return segments;
}

async function generateHook(
  context: JobContext,
  plan: PlanOutput,
  segments: ScriptSegment[]
): Promise<string> {
  // Extract hook from first segment or generate new one
  const hookSegment = segments.find((s) => s.type === 'hook');
  if (hookSegment) {
    return hookSegment.text;
  }

  const { providers } = context;

  const result = await providers.llm.complete([
    { role: 'system', content: 'Generate a compelling YouTube hook.' },
    {
      role: 'user',
      content: `Create a ${plan.hookStyle} hook for a video about "${plan.theme}".
Keep it under 10 words. Make it intriguing but not clickbaity.`,
    },
  ]);

  context.costTracker.record(
    'llm',
    (result.usage.promptTokens / 1000) * 0.005 + (result.usage.completionTokens / 1000) * 0.015,
    'tokens',
    result.usage.totalTokens
  );

  return result.content.trim().replace(/^["']|["']$/g, '');
}

async function generateTitle(
  context: JobContext,
  plan: PlanOutput,
  hook: string
): Promise<string> {
  const { blueprint, providers } = context;

  const packagingRules = plan.format === 'short'
    ? blueprint.packagingRules.shorts
    : blueprint.packagingRules.longform;

  const templates = packagingRules?.title.templates || [];
  const mustNotInclude = packagingRules?.title.mustNotIncludeAny || [];
  const maxChars = packagingRules?.title.maxChars || 100;

  const prompt = `Generate a YouTube title for a ${plan.format === 'short' ? 'Short' : 'video'} about "${plan.theme}".

Title templates to use as inspiration:
${templates.map((t) => `- ${t}`).join('\n')}

Requirements:
- Max ${maxChars} characters
- Must NOT include: ${mustNotInclude.join(', ')}
- Hook context: "${hook}"
- Make it compelling but not misleading
- Include the theme: ${plan.theme}`;

  const result = await providers.llm.complete([
    { role: 'system', content: 'Generate YouTube titles that get clicks while being honest.' },
    { role: 'user', content: prompt },
  ]);

  context.costTracker.record(
    'llm',
    (result.usage.promptTokens / 1000) * 0.005 + (result.usage.completionTokens / 1000) * 0.015,
    'tokens',
    result.usage.totalTokens
  );

  let title = result.content.trim().replace(/^["']|["']$/g, '');

  // Ensure it fits length
  if (title.length > maxChars) {
    title = title.substring(0, maxChars - 3) + '...';
  }

  return title;
}

async function generateMetadata(
  context: JobContext,
  plan: PlanOutput,
  segments: ScriptSegment[],
  title: string
): Promise<{ description: string; tags: string[] }> {
  const { blueprint, providers } = context;

  const prompt = `Generate YouTube metadata for a video titled "${title}" about "${plan.theme}".

Video content summary:
${segments.slice(0, 5).map((s) => s.text.substring(0, 100)).join('\n')}

Generate:
1. A description (2-3 paragraphs, include key facts)
2. Tags (10-15 relevant tags)

Keep it SEO-optimized and honest.`;

  const result = await providers.llm.completeJson<{
    description: string;
    tags: string[];
  }>(
    [
      { role: 'system', content: 'Generate YouTube metadata.' },
      { role: 'user', content: prompt },
    ],
    {
      type: 'object',
      properties: {
        description: { type: 'string' },
        tags: { type: 'array', items: { type: 'string' } },
      },
    }
  );

  context.costTracker.record(
    'llm',
    (result.usage.promptTokens / 1000) * 0.005 + (result.usage.completionTokens / 1000) * 0.015,
    'tokens',
    result.usage.totalTokens
  );

  return result.data;
}

async function regenerateWithConstraints(
  context: JobContext,
  original: string,
  avoid: string[],
  type: 'hook' | 'title'
): Promise<string> {
  const { providers } = context;

  const result = await providers.llm.complete([
    { role: 'system', content: `Rewrite this ${type} to be more unique.` },
    {
      role: 'user',
      content: `Original ${type}: "${original}"

This is too similar to previous content. Rewrite it to be more unique while keeping the same meaning and appeal.
Previous ${type}s to avoid similarity with:
${avoid.slice(0, 5).join('\n')}`,
    },
  ]);

  context.costTracker.record(
    'llm',
    (result.usage.promptTokens / 1000) * 0.005 + (result.usage.completionTokens / 1000) * 0.015,
    'tokens',
    result.usage.totalTokens
  );

  return result.content.trim().replace(/^["']|["']$/g, '');
}

function generateMarkdown(
  segments: ScriptSegment[],
  title: string,
  hook: string
): string {
  const lines: string[] = [];

  lines.push(`# ${title}`);
  lines.push('');
  lines.push(`**Hook:** ${hook}`);
  lines.push('');
  lines.push('---');
  lines.push('');

  for (const segment of segments) {
    lines.push(`## ${segment.type.toUpperCase()} (${segment.durationSeconds}s)`);
    lines.push('');
    lines.push(segment.text);
    lines.push('');

    if (segment.onScreenText) {
      lines.push(`*On-screen: ${segment.onScreenText}*`);
      lines.push('');
    }

    if (segment.citation) {
      lines.push(`> Source: ${segment.citation}`);
      lines.push('');
    }

    lines.push('---');
    lines.push('');
  }

  return lines.join('\n');
}
