import { Blueprint } from '../blueprint/schema.js';
import { getAllPolicyWeights } from '../../db/models/learning.js';
import { getJobsByStatus } from '../../db/models/job.js';
import {
  getRecentThemes,
  getRecentTopicFamilies,
  isOnCooldown,
  getWeeklyTemplateUsage,
  getWeeklyTopicFamilyUsage,
} from '../../db/models/history.js';

export interface ContentSelection {
  format: 'short' | 'long';
  topicFamilyId: string;
  theme: string;
  angle: string;
  templateId: string;
  prompt: string;
}

export async function selectNextContent(
  channelSlug: string,
  blueprint: Blueprint
): Promise<ContentSelection | null> {
  // Check if this is a sleep/ambient channel
  if (blueprint.channel.type === 'sleep_ambient') {
    return selectSleepContent(channelSlug, blueprint);
  }

  // Determine format based on content mix and recent history
  const format = selectFormat(channelSlug, blueprint);

  // Get policy weights
  const weights = getAllPolicyWeights(channelSlug);
  const weightMap = new Map(weights.map(w => [w.clusterId, w.weight]));

  // Select topic family
  const topicFamily = selectTopicFamily(channelSlug, blueprint, weightMap);
  if (!topicFamily) {
    return null;
  }

  // Select theme
  const theme = selectTheme(channelSlug, topicFamily);
  if (!theme) {
    return null;
  }

  // Select angle
  const angle = topicFamily.angles[Math.floor(Math.random() * topicFamily.angles.length)];

  // Select template
  const templateId = selectTemplate(channelSlug, blueprint, format, weightMap);
  if (!templateId) {
    return null;
  }

  // Build prompt
  const prompt = buildPrompt(theme, angle, format);

  return {
    format,
    topicFamilyId: topicFamily.id,
    theme,
    angle,
    templateId,
    prompt,
  };
}

/**
 * Select content for sleep/ambient channels.
 * Uses the concept configuration to build prompts with locations and weather.
 */
function selectSleepContent(
  channelSlug: string,
  blueprint: Blueprint
): ContentSelection | null {
  const sleepConfig = blueprint.sleepContent;
  if (!sleepConfig?.concept) {
    return null;
  }

  const concept = sleepConfig.concept;
  const locations = concept.locations || [];
  const weatherOptions = concept.weatherOptions || [];

  if (locations.length === 0 || weatherOptions.length === 0) {
    return null;
  }

  // Get recent themes to avoid repetition
  const recentThemes = getRecentThemes(channelSlug);

  // Select location (avoid recently used)
  const availableLocations = locations.filter(loc => !recentThemes.includes(loc));
  const location = availableLocations.length > 0
    ? availableLocations[Math.floor(Math.random() * availableLocations.length)]
    : locations[Math.floor(Math.random() * locations.length)];

  // Select weather
  const weather = weatherOptions[Math.floor(Math.random() * weatherOptions.length)];

  // Build prompt using template
  const templates = concept.templates || [{ template: 'POV you\'re sleeping in a {location} during a {weather}', weight: 1 }];

  // Weighted random template selection
  const totalWeight = templates.reduce((sum, t) => sum + (t.weight || 1), 0);
  let rand = Math.random() * totalWeight;
  let selectedTemplate = templates[0].template;

  for (const t of templates) {
    rand -= t.weight || 1;
    if (rand <= 0) {
      selectedTemplate = t.template;
      break;
    }
  }

  const prompt = selectedTemplate
    .replace('{location}', location)
    .replace('{weather}', weather);

  return {
    format: 'long',
    topicFamilyId: 'sleep_ambient',
    theme: location,
    angle: weather,
    templateId: 'sleep_pov',
    prompt,
  };
}

function selectFormat(channelSlug: string, blueprint: Blueprint): 'short' | 'long' {
  const contentMix = blueprint.growthMode.contentMix;

  if (!contentMix.autoSwitchEnabled) {
    return blueprint.format.type === 'shorts' ? 'short' : 'long';
  }

  // Get recent format distribution
  const recentJobs = getJobsByStatus('completed', channelSlug).slice(0, 20);
  const shortCount = recentJobs.filter(j => j.format === 'short').length;
  const longCount = recentJobs.filter(j => j.format === 'long').length;
  const total = shortCount + longCount || 1;

  const currentShortPercent = (shortCount / total) * 100;
  const targetShortPercent = contentMix.targetMix.shortsPercent;

  // Adjust based on target
  if (currentShortPercent < targetShortPercent - 10) {
    return 'short';
  } else if (currentShortPercent > targetShortPercent + 10) {
    return 'long';
  }

  // Weighted random based on target mix
  return Math.random() * 100 < targetShortPercent ? 'short' : 'long';
}

function selectTopicFamily(
  channelSlug: string,
  blueprint: Blueprint,
  weightMap: Map<string, number>
): typeof blueprint.starterTopicFamilies.families[0] | null {
  const families = blueprint.starterTopicFamilies.families;
  if (families.length === 0) {
    return null;
  }

  const recentFamilies = getRecentTopicFamilies(channelSlug);
  const weeklyUsage = getWeeklyTopicFamilyUsage(channelSlug);
  const totalWeekly = Object.values(weeklyUsage).reduce((a, b) => a + b, 0) || 1;

  // Score each family
  const scored = families.map(family => {
    let score = 1.0;

    // Apply learning weight
    const weight = weightMap.get(family.id) || 1.0;
    score *= weight;

    // Penalize if on cooldown
    if (isOnCooldown(channelSlug, 'topic_family', family.id)) {
      score *= 0.1;
    }

    // Penalize if recently used
    const recencyIndex = recentFamilies.indexOf(family.id);
    if (recencyIndex >= 0 && recencyIndex < 5) {
      score *= 0.3 + (recencyIndex * 0.1);
    }

    // Check diversity constraint
    const usagePercent = ((weeklyUsage[family.id] || 0) / totalWeekly) * 100;
    if (usagePercent >= blueprint.originality.diversityConstraints.maxSameTopicFamilyPercentPerWeek) {
      score *= 0.1;
    }

    return { family, score };
  });

  // Sort by score and select
  scored.sort((a, b) => b.score - a.score);

  // Epsilon-greedy selection
  const epsilon = blueprint.adaptiveLearning.exploration.epsilon;
  if (Math.random() < epsilon && scored.length > 1) {
    const randomIndex = Math.floor(Math.random() * scored.length);
    return scored[randomIndex].family;
  }

  return scored[0].family;
}

function selectTheme(
  channelSlug: string,
  topicFamily: { id?: string; themes?: string[]; angles?: string[] }
): string | null {
  if (!topicFamily.themes || topicFamily.themes.length === 0) {
    return null;
  }
  const recentThemes = getRecentThemes(channelSlug);

  // Filter out themes on cooldown
  const availableThemes = topicFamily.themes.filter(
    theme => !isOnCooldown(channelSlug, 'theme', theme)
  );

  if (availableThemes.length === 0) {
    // If all on cooldown, pick least recently used
    for (const theme of topicFamily.themes) {
      if (!recentThemes.includes(theme)) {
        return theme;
      }
    }
    return topicFamily.themes[0];
  }

  // Prefer themes not recently used
  const freshThemes = availableThemes.filter(t => !recentThemes.includes(t));
  if (freshThemes.length > 0) {
    return freshThemes[Math.floor(Math.random() * freshThemes.length)];
  }

  return availableThemes[Math.floor(Math.random() * availableThemes.length)];
}

function selectTemplate(
  channelSlug: string,
  blueprint: Blueprint,
  format: 'short' | 'long',
  weightMap: Map<string, number>
): string | null {
  const templates = format === 'short'
    ? blueprint.templateLibrary.shortsTemplates
    : blueprint.templateLibrary.longformTemplates;

  if (templates.length === 0) {
    return null;
  }

  const weeklyUsage = getWeeklyTemplateUsage(channelSlug);
  const totalWeekly = Object.values(weeklyUsage).reduce((a, b) => a + b, 0) || 1;

  // Score each template
  const scored = templates.map(template => {
    let score = 1.0;

    // Apply learning weight
    const weight = weightMap.get(template.id) || 1.0;
    score *= weight;

    // Penalize if on cooldown
    if (isOnCooldown(channelSlug, 'template', template.id)) {
      score *= 0.2;
    }

    // Check diversity constraint
    const usagePercent = ((weeklyUsage[template.id] || 0) / totalWeekly) * 100;
    if (usagePercent >= blueprint.originality.diversityConstraints.maxSameTemplatePercentPerWeek) {
      score *= 0.1;
    }

    return { template, score };
  });

  scored.sort((a, b) => b.score - a.score);

  // Epsilon-greedy
  const epsilon = blueprint.adaptiveLearning.exploration.epsilon;
  if (Math.random() < epsilon && scored.length > 1) {
    const randomIndex = Math.floor(Math.random() * scored.length);
    return scored[randomIndex].template.id;
  }

  return scored[0].template.id;
}

function buildPrompt(theme: string, angle: string, format: 'short' | 'long'): string {
  const formatDesc = format === 'short' ? 'a YouTube Short (under 60 seconds)' : 'a long-form YouTube video';
  return `Create ${formatDesc} about ${theme}, focusing on the "${angle}" angle.`;
}

export function calculateDailyContentPlan(
  channelSlug: string,
  blueprint: Blueprint
): ContentSelection[] {
  const plan: ContentSelection[] = [];
  const preset = blueprint.publishing.cadencePresets.find(
    p => p.name === blueprint.publishing.selectedPreset
  );

  if (!preset) {
    return plan;
  }

  // For sleep/ambient channels, use sleep content selection
  if (blueprint.channel.type === 'sleep_ambient') {
    for (let i = 0; i < preset.longformMaxPerDay; i++) {
      const content = selectSleepContent(channelSlug, blueprint);
      if (content) {
        plan.push(content);
      }
    }
    return plan.slice(0, preset.maxPublishesPerDay);
  }

  // Plan shorts
  for (let i = 0; i < preset.shortsMaxPerDay; i++) {
    const content = selectNextContentSync(channelSlug, blueprint, 'short');
    if (content) {
      plan.push(content);
    }
  }

  // Plan longform
  for (let i = 0; i < preset.longformMaxPerDay; i++) {
    const content = selectNextContentSync(channelSlug, blueprint, 'long');
    if (content) {
      plan.push(content);
    }
  }

  return plan.slice(0, preset.maxPublishesPerDay);
}

function selectNextContentSync(
  channelSlug: string,
  blueprint: Blueprint,
  format: 'short' | 'long'
): ContentSelection | null {
  // For sleep/ambient channels, use sleep content selection
  if (blueprint.channel.type === 'sleep_ambient') {
    return selectSleepContent(channelSlug, blueprint);
  }

  const weights = getAllPolicyWeights(channelSlug);
  const weightMap = new Map(weights.map(w => [w.clusterId, w.weight]));

  const topicFamily = selectTopicFamily(channelSlug, blueprint, weightMap);
  if (!topicFamily) return null;

  const theme = selectTheme(channelSlug, topicFamily);
  if (!theme) return null;

  const angle = topicFamily.angles[Math.floor(Math.random() * topicFamily.angles.length)];
  const templateId = selectTemplate(channelSlug, blueprint, format, weightMap);
  if (!templateId) return null;

  return {
    format,
    topicFamilyId: topicFamily.id,
    theme,
    angle,
    templateId,
    prompt: buildPrompt(theme, angle, format),
  };
}
