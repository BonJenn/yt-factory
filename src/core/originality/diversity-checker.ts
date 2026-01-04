import { Blueprint } from '../blueprint/schema.js';
import {
  getWeeklyTemplateUsage,
  getWeeklyTopicFamilyUsage,
} from '../../db/models/history.js';

export interface DiversityCheckResult {
  passed: boolean;
  templateDiversity: DiversityMetric;
  topicFamilyDiversity: DiversityMetric;
  suggestions: string[];
}

export interface DiversityMetric {
  currentPercent: number;
  maxAllowed: number;
  withinLimit: boolean;
  itemId: string;
}

export function checkDiversity(
  channelSlug: string,
  templateId: string,
  topicFamilyId: string,
  blueprint: Blueprint
): DiversityCheckResult {
  const constraints = blueprint.originality.diversityConstraints;

  const weeklyTemplateUsage = getWeeklyTemplateUsage(channelSlug);
  const weeklyTopicFamilyUsage = getWeeklyTopicFamilyUsage(channelSlug);

  // Calculate total videos this week
  const totalTemplateVideos = Object.values(weeklyTemplateUsage).reduce((a, b) => a + b, 0) || 1;
  const totalTopicFamilyVideos = Object.values(weeklyTopicFamilyUsage).reduce((a, b) => a + b, 0) || 1;

  // Check template diversity
  const templateCount = weeklyTemplateUsage[templateId] || 0;
  const templatePercent = (templateCount / totalTemplateVideos) * 100;
  const templateWithinLimit = templatePercent < constraints.maxSameTemplatePercentPerWeek;

  // Check topic family diversity
  const topicFamilyCount = weeklyTopicFamilyUsage[topicFamilyId] || 0;
  const topicFamilyPercent = (topicFamilyCount / totalTopicFamilyVideos) * 100;
  const topicFamilyWithinLimit = topicFamilyPercent < constraints.maxSameTopicFamilyPercentPerWeek;

  const suggestions: string[] = [];

  if (!templateWithinLimit) {
    suggestions.push(`Template "${templateId}" used ${templatePercent.toFixed(0)}% this week (max: ${constraints.maxSameTemplatePercentPerWeek}%)`);
  }

  if (!topicFamilyWithinLimit) {
    suggestions.push(`Topic family "${topicFamilyId}" used ${topicFamilyPercent.toFixed(0)}% this week (max: ${constraints.maxSameTopicFamilyPercentPerWeek}%)`);
  }

  return {
    passed: templateWithinLimit && topicFamilyWithinLimit,
    templateDiversity: {
      currentPercent: templatePercent,
      maxAllowed: constraints.maxSameTemplatePercentPerWeek,
      withinLimit: templateWithinLimit,
      itemId: templateId,
    },
    topicFamilyDiversity: {
      currentPercent: topicFamilyPercent,
      maxAllowed: constraints.maxSameTopicFamilyPercentPerWeek,
      withinLimit: topicFamilyWithinLimit,
      itemId: topicFamilyId,
    },
    suggestions,
  };
}

export function findDiverseTemplate(
  channelSlug: string,
  availableTemplates: string[],
  blueprint: Blueprint
): string | null {
  const constraints = blueprint.originality.diversityConstraints;
  const weeklyUsage = getWeeklyTemplateUsage(channelSlug);
  const total = Object.values(weeklyUsage).reduce((a, b) => a + b, 0) || 1;

  for (const templateId of availableTemplates) {
    const count = weeklyUsage[templateId] || 0;
    const percent = (count / total) * 100;

    if (percent < constraints.maxSameTemplatePercentPerWeek) {
      return templateId;
    }
  }

  // Return the least used template if none meet criteria
  const sorted = availableTemplates.sort((a, b) => {
    return (weeklyUsage[a] || 0) - (weeklyUsage[b] || 0);
  });

  return sorted[0] || null;
}

export function findDiverseTopicFamily(
  channelSlug: string,
  availableFamilies: string[],
  blueprint: Blueprint
): string | null {
  const constraints = blueprint.originality.diversityConstraints;
  const weeklyUsage = getWeeklyTopicFamilyUsage(channelSlug);
  const total = Object.values(weeklyUsage).reduce((a, b) => a + b, 0) || 1;

  for (const familyId of availableFamilies) {
    const count = weeklyUsage[familyId] || 0;
    const percent = (count / total) * 100;

    if (percent < constraints.maxSameTopicFamilyPercentPerWeek) {
      return familyId;
    }
  }

  // Return the least used family
  const sorted = availableFamilies.sort((a, b) => {
    return (weeklyUsage[a] || 0) - (weeklyUsage[b] || 0);
  });

  return sorted[0] || null;
}

export function getDiversityReport(
  channelSlug: string,
  blueprint: Blueprint
): {
  templates: Array<{ id: string; count: number; percent: number }>;
  topicFamilies: Array<{ id: string; count: number; percent: number }>;
  recommendations: string[];
} {
  const weeklyTemplateUsage = getWeeklyTemplateUsage(channelSlug);
  const weeklyTopicFamilyUsage = getWeeklyTopicFamilyUsage(channelSlug);

  const totalTemplates = Object.values(weeklyTemplateUsage).reduce((a, b) => a + b, 0) || 1;
  const totalFamilies = Object.values(weeklyTopicFamilyUsage).reduce((a, b) => a + b, 0) || 1;

  const templates = Object.entries(weeklyTemplateUsage)
    .map(([id, count]) => ({
      id,
      count,
      percent: (count / totalTemplates) * 100,
    }))
    .sort((a, b) => b.count - a.count);

  const topicFamilies = Object.entries(weeklyTopicFamilyUsage)
    .map(([id, count]) => ({
      id,
      count,
      percent: (count / totalFamilies) * 100,
    }))
    .sort((a, b) => b.count - a.count);

  const recommendations: string[] = [];
  const constraints = blueprint.originality.diversityConstraints;

  // Check for overused templates
  for (const t of templates) {
    if (t.percent >= constraints.maxSameTemplatePercentPerWeek * 0.8) {
      recommendations.push(`Consider using less of template "${t.id}" (at ${t.percent.toFixed(0)}%)`);
    }
  }

  // Check for underused items
  const allTemplates = [
    ...blueprint.templateLibrary.shortsTemplates.map(t => t.id),
    ...blueprint.templateLibrary.longformTemplates.map(t => t.id),
  ];
  const usedTemplates = new Set(templates.map(t => t.id));
  const unusedTemplates = allTemplates.filter(t => !usedTemplates.has(t));

  if (unusedTemplates.length > 0) {
    recommendations.push(`Consider trying unused templates: ${unusedTemplates.slice(0, 3).join(', ')}`);
  }

  return { templates, topicFamilies, recommendations };
}
