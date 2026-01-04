import { writeFileSync } from 'fs';
import { resolve } from 'path';
import { JobContext, RunJobOptions } from '../job.js';
import { ResearchOutput } from './research.js';
import { ShortsTemplate, LongformTemplate } from '../../blueprint/schema.js';
import {
  getRecentThemes,
  getRecentTopicFamilies,
  getRecentTemplates,
  isOnCooldown,
  getWeeklyTemplateUsage,
  getWeeklyTopicFamilyUsage,
} from '../../../db/models/history.js';
import { getAllPolicyWeights } from '../../../db/models/learning.js';
import { runComplianceCheck, ComplianceResult } from '../../compliance/index.js';

export interface PlanOutput {
  format: 'short' | 'long';
  clusterId: string;
  templateId: string;
  template: ShortsTemplate | LongformTemplate;
  topicFamilyId: string;
  theme: string;
  angle: string;
  hookStyle: string;
  plannedFacts: PlannedFact[];
  durationTarget: number;
  complianceCheck: ComplianceResult;
  originalityCheck: OriginalityCheck;
}

export interface PlannedFact {
  fact: string;
  citation: string;
  sourceUrl: string;
  order: number;
}

export interface OriginalityCheck {
  passed: boolean;
  themeOnCooldown: boolean;
  topicFamilyOnCooldown: boolean;
  templateOnCooldown: boolean;
  weeklyDiversityOk: boolean;
  reasons: string[];
}

export async function runPlanStage(
  context: JobContext,
  research: ResearchOutput,
  options: RunJobOptions
): Promise<PlanOutput> {
  const { job, blueprint, logger, outputDir } = context;
  const format = job.format;

  logger.info({ format }, 'Starting plan stage');

  // Get learning weights
  const policyWeights = getAllPolicyWeights(job.channelSlug);
  const weightMap = new Map(policyWeights.map((pw) => [pw.clusterId, pw.weight]));

  // Get recent history for originality
  const recentThemes = getRecentThemes(job.channelSlug);
  const recentTopicFamilies = getRecentTopicFamilies(job.channelSlug);
  const recentTemplates = getRecentTemplates(job.channelSlug);
  const weeklyTemplateUsage = getWeeklyTemplateUsage(job.channelSlug);
  const weeklyTopicFamilyUsage = getWeeklyTopicFamilyUsage(job.channelSlug);

  // Select topic family (respecting cooldowns and diversity)
  const topicFamily = selectTopicFamily(
    blueprint,
    research,
    recentTopicFamilies,
    weeklyTopicFamilyUsage,
    weightMap,
    job.channelSlug
  );

  // Select theme from family (respecting cooldowns)
  const theme = selectTheme(
    topicFamily,
    recentThemes,
    options.prompt,
    job.channelSlug
  );

  // Select angle
  const angle = selectAngle(topicFamily, research);

  // Select template (respecting cooldowns and diversity)
  const { templateId, template } = selectTemplate(
    blueprint,
    format,
    recentTemplates,
    weeklyTemplateUsage,
    weightMap,
    job.channelSlug
  );

  // Select hook style
  const hookStyle = selectHookStyle(template, research);

  // Build cluster ID
  const clusterId = `${format}_${topicFamily.id}_${templateId}_${hookStyle}`;

  // Plan facts with citations
  const plannedFacts = await planFacts(context, research, theme, angle, format);

  // Calculate duration target
  const formatConfig = format === 'short' ? blueprint.format.shorts : blueprint.format.longform;
  const durationTarget = formatConfig
    ? Math.floor((formatConfig.lengthBounds.minSeconds + formatConfig.lengthBounds.maxSeconds) / 2)
    : format === 'short' ? 45 : 600;

  // Run compliance check
  const complianceCheck = await runComplianceCheck(context, 'plan', {
    theme,
    angle,
    topicFamily: topicFamily.id,
    facts: plannedFacts.map((f) => f.fact),
  });

  // Check originality
  const originalityCheck = checkOriginality(
    blueprint,
    theme,
    topicFamily.id,
    templateId,
    weeklyTemplateUsage,
    weeklyTopicFamilyUsage,
    job.channelSlug
  );

  const plan: PlanOutput = {
    format,
    clusterId,
    templateId,
    template,
    topicFamilyId: topicFamily.id,
    theme,
    angle,
    hookStyle,
    plannedFacts,
    durationTarget,
    complianceCheck,
    originalityCheck,
  };

  // Save plan
  writeFileSync(
    resolve(outputDir, 'plan.json'),
    JSON.stringify(plan, null, 2)
  );

  // Save compliance check
  writeFileSync(
    resolve(outputDir, 'compliance', 'plan_check.json'),
    JSON.stringify(complianceCheck, null, 2)
  );

  // Save originality check
  writeFileSync(
    resolve(outputDir, 'compliance', 'originality_check.json'),
    JSON.stringify(originalityCheck, null, 2)
  );

  // Check for blocking issues
  if (!complianceCheck.passed && blueprint.guardrails.outOfNicheBehavior === 'reject') {
    throw new Error(`Plan failed compliance check: ${complianceCheck.reasons.join(', ')}`);
  }

  if (!originalityCheck.passed && blueprint.originality.enabled) {
    throw new Error(`Plan failed originality check: ${originalityCheck.reasons.join(', ')}`);
  }

  logger.info(
    { clusterId, theme, templateId },
    'Plan stage completed'
  );

  return plan;
}

function selectTopicFamily(
  blueprint: import('../../blueprint/schema.js').Blueprint,
  research: ResearchOutput,
  recentTopicFamilies: string[],
  weeklyUsage: Record<string, number>,
  weightMap: Map<string, number>,
  channelSlug: string
): import('../../blueprint/schema.js').TopicFamily {
  const families = blueprint.starterTopicFamilies.families;
  if (families.length === 0) {
    throw new Error('No topic families defined');
  }

  // Calculate scores for each family
  const scores: Array<{ family: typeof families[0]; score: number }> = [];
  const totalWeeklyVideos = Object.values(weeklyUsage).reduce((a, b) => a + b, 0) || 1;

  for (const family of families) {
    let score = 1.0;

    // Apply learning weight
    const familyWeight = weightMap.get(family.id) || 1.0;
    score *= familyWeight;

    // Penalize if on cooldown
    if (isOnCooldown(channelSlug, 'topic_family', family.id)) {
      score *= 0.1;
    }

    // Penalize if recently used
    const recencyIndex = recentTopicFamilies.indexOf(family.id);
    if (recencyIndex >= 0 && recencyIndex < 10) {
      score *= 0.5 + (recencyIndex * 0.05);
    }

    // Check diversity constraint
    const usagePercent = ((weeklyUsage[family.id] || 0) / totalWeeklyVideos) * 100;
    if (usagePercent >= blueprint.originality.diversityConstraints.maxSameTopicFamilyPercentPerWeek) {
      score *= 0.1;
    }

    scores.push({ family, score });
  }

  // Sort by score and add some randomness
  scores.sort((a, b) => b.score - a.score);

  // Epsilon-greedy selection
  const epsilon = blueprint.adaptiveLearning.exploration.epsilon;
  if (Math.random() < epsilon) {
    // Explore: pick random from top half
    const topHalf = scores.slice(0, Math.max(1, Math.floor(scores.length / 2)));
    return topHalf[Math.floor(Math.random() * topHalf.length)].family;
  }

  // Exploit: pick best
  return scores[0].family;
}

function selectTheme(
  topicFamily: import('../../blueprint/schema.js').TopicFamily,
  recentThemes: string[],
  prompt: string | undefined,
  channelSlug: string
): string {
  // If prompt specifies a theme, use it
  if (prompt) {
    const promptLower = prompt.toLowerCase();
    for (const theme of topicFamily.themes) {
      if (promptLower.includes(theme.toLowerCase())) {
        return theme;
      }
    }
    // Use prompt as theme if it seems reasonable
    if (prompt.length < 50 && !prompt.includes('\n')) {
      return prompt;
    }
  }

  // Filter out themes on cooldown
  const availableThemes = topicFamily.themes.filter(
    (theme) => !isOnCooldown(channelSlug, 'theme', theme)
  );

  if (availableThemes.length === 0) {
    // All on cooldown, pick least recently used
    for (const theme of topicFamily.themes) {
      if (!recentThemes.includes(theme)) {
        return theme;
      }
    }
    return topicFamily.themes[0];
  }

  // Prefer themes not recently used
  const freshThemes = availableThemes.filter((t) => !recentThemes.includes(t));
  if (freshThemes.length > 0) {
    return freshThemes[Math.floor(Math.random() * freshThemes.length)];
  }

  return availableThemes[Math.floor(Math.random() * availableThemes.length)];
}

function selectAngle(
  topicFamily: import('../../blueprint/schema.js').TopicFamily,
  research: ResearchOutput
): string {
  // Random angle from the family
  return topicFamily.angles[Math.floor(Math.random() * topicFamily.angles.length)];
}

function selectTemplate(
  blueprint: import('../../blueprint/schema.js').Blueprint,
  format: 'short' | 'long',
  recentTemplates: string[],
  weeklyUsage: Record<string, number>,
  weightMap: Map<string, number>,
  channelSlug: string
): { templateId: string; template: ShortsTemplate | LongformTemplate } {
  const templates = format === 'short'
    ? blueprint.templateLibrary.shortsTemplates
    : blueprint.templateLibrary.longformTemplates;

  if (templates.length === 0) {
    throw new Error(`No ${format} templates defined`);
  }

  const totalWeeklyVideos = Object.values(weeklyUsage).reduce((a, b) => a + b, 0) || 1;

  // Score templates
  const scores: Array<{ template: typeof templates[0]; score: number }> = [];

  for (const template of templates) {
    let score = 1.0;

    // Apply learning weight
    const templateWeight = weightMap.get(template.id) || 1.0;
    score *= templateWeight;

    // Penalize if on cooldown
    if (isOnCooldown(channelSlug, 'template', template.id)) {
      score *= 0.1;
    }

    // Penalize if recently used
    const recencyIndex = recentTemplates.indexOf(template.id);
    if (recencyIndex >= 0 && recencyIndex < 5) {
      score *= 0.3 + (recencyIndex * 0.1);
    }

    // Check diversity constraint
    const usagePercent = ((weeklyUsage[template.id] || 0) / totalWeeklyVideos) * 100;
    if (usagePercent >= blueprint.originality.diversityConstraints.maxSameTemplatePercentPerWeek) {
      score *= 0.1;
    }

    scores.push({ template, score });
  }

  scores.sort((a, b) => b.score - a.score);

  // Epsilon-greedy
  const epsilon = blueprint.adaptiveLearning.exploration.epsilon;
  if (Math.random() < epsilon && scores.length > 1) {
    const randomIndex = Math.floor(Math.random() * scores.length);
    return { templateId: scores[randomIndex].template.id, template: scores[randomIndex].template };
  }

  return { templateId: scores[0].template.id, template: scores[0].template };
}

function selectHookStyle(
  template: ShortsTemplate | LongformTemplate,
  research: ResearchOutput
): string {
  if ('hookStyle' in template) {
    return template.hookStyle;
  }

  // For longform, infer from playbook
  const hookPatterns = research.playbook.hookPatterns;
  if (hookPatterns.length > 0) {
    return hookPatterns[Math.floor(Math.random() * hookPatterns.length)].type;
  }

  return 'standard';
}

async function planFacts(
  context: JobContext,
  research: ResearchOutput,
  theme: string,
  angle: string,
  format: 'short' | 'long'
): Promise<PlannedFact[]> {
  const { blueprint, providers, logger } = context;
  const facts: PlannedFact[] = [];

  // Get relevant facts from fact bank
  const relevantFacts = research.factBank.filter(
    (f) => f.theme === theme || f.claim.toLowerCase().includes(theme.toLowerCase())
  );

  // Use LLM to generate additional facts if needed
  const targetCount = format === 'short' ? 3 : 10;

  if (relevantFacts.length < targetCount) {
    try {
      const result = await providers.llm.completeJson<{ facts: Array<{ fact: string; why: string }> }>(
        [
          { role: 'system', content: 'You are a nature facts expert. Generate accurate, verifiable facts.' },
          {
            role: 'user',
            content: `Generate ${targetCount} interesting facts about "${theme}" with an angle of "${angle}".
Each fact should be specific, surprising, and educational.
Format: { "facts": [{ "fact": "...", "why": "why this is interesting" }] }`,
          },
        ],
        { type: 'object', properties: { facts: { type: 'array' } } }
      );

      context.costTracker.record(
        'llm',
        (result.usage.promptTokens / 1000) * 0.005 + (result.usage.completionTokens / 1000) * 0.015,
        'tokens',
        result.usage.totalTokens
      );

      for (let i = 0; i < result.data.facts.length && facts.length < targetCount; i++) {
        facts.push({
          fact: result.data.facts[i].fact,
          citation: 'Generated - requires verification',
          sourceUrl: '',
          order: facts.length + 1,
        });
      }
    } catch (error) {
      logger.warn({ error }, 'Failed to generate additional facts');
    }
  }

  // Add verified facts
  for (const verifiedFact of relevantFacts) {
    if (facts.length >= targetCount) break;

    facts.push({
      fact: verifiedFact.claim,
      citation: verifiedFact.sources[0]?.title || 'Verified source',
      sourceUrl: verifiedFact.sources[0]?.url || '',
      order: facts.length + 1,
    });
  }

  return facts;
}

function checkOriginality(
  blueprint: import('../../blueprint/schema.js').Blueprint,
  theme: string,
  topicFamilyId: string,
  templateId: string,
  weeklyTemplateUsage: Record<string, number>,
  weeklyTopicFamilyUsage: Record<string, number>,
  channelSlug: string
): OriginalityCheck {
  const reasons: string[] = [];
  let passed = true;

  const themeOnCooldown = isOnCooldown(channelSlug, 'theme', theme);
  const topicFamilyOnCooldown = isOnCooldown(channelSlug, 'topic_family', topicFamilyId);
  const templateOnCooldown = isOnCooldown(channelSlug, 'template', templateId);

  if (themeOnCooldown) {
    reasons.push(`Theme "${theme}" is on cooldown`);
    passed = false;
  }

  if (topicFamilyOnCooldown) {
    reasons.push(`Topic family "${topicFamilyId}" is on cooldown`);
    passed = false;
  }

  if (templateOnCooldown) {
    reasons.push(`Template "${templateId}" is on cooldown`);
    passed = false;
  }

  // Check weekly diversity
  const totalWeekly = Object.values(weeklyTemplateUsage).reduce((a, b) => a + b, 0) || 1;
  const templatePercent = ((weeklyTemplateUsage[templateId] || 0) / totalWeekly) * 100;
  const topicFamilyPercent = ((weeklyTopicFamilyUsage[topicFamilyId] || 0) / totalWeekly) * 100;

  const weeklyDiversityOk =
    templatePercent < blueprint.originality.diversityConstraints.maxSameTemplatePercentPerWeek &&
    topicFamilyPercent < blueprint.originality.diversityConstraints.maxSameTopicFamilyPercentPerWeek;

  if (!weeklyDiversityOk) {
    reasons.push('Weekly diversity constraints would be violated');
    passed = false;
  }

  return {
    passed,
    themeOnCooldown,
    topicFamilyOnCooldown,
    templateOnCooldown,
    weeklyDiversityOk,
    reasons,
  };
}
