import { Blueprint } from '../blueprint/schema.js';
import { Providers } from '../../providers/index.js';

export interface ClassificationResult {
  inNiche: boolean;
  complianceScore: number;
  matchedTopics: string[];
  violatedTopics: string[];
  reasons: string[];
  suggestions?: string[];
}

export async function classifyContent(
  content: string | string[],
  blueprint: Blueprint,
  providers: Providers
): Promise<ClassificationResult> {
  const contentArray = Array.isArray(content) ? content : [content];
  const fullContent = contentArray.join(' ');

  const allowedTopics = blueprint.niche.allowedTopics;
  const disallowedTopics = blueprint.niche.disallowedTopics;

  // Quick keyword-based classification first
  const matchedAllowed: string[] = [];
  const matchedDisallowed: string[] = [];

  const lowerContent = fullContent.toLowerCase();

  for (const topic of allowedTopics) {
    if (lowerContent.includes(topic.toLowerCase())) {
      matchedAllowed.push(topic);
    }
  }

  for (const topic of disallowedTopics) {
    if (lowerContent.includes(topic.toLowerCase())) {
      matchedDisallowed.push(topic);
    }
  }

  // If clear violation, return early
  if (matchedDisallowed.length > 0) {
    return {
      inNiche: false,
      complianceScore: 0,
      matchedTopics: matchedAllowed,
      violatedTopics: matchedDisallowed,
      reasons: [`Content contains disallowed topics: ${matchedDisallowed.join(', ')}`],
    };
  }

  // If clearly in niche, return early
  if (matchedAllowed.length >= 2) {
    return {
      inNiche: true,
      complianceScore: 1,
      matchedTopics: matchedAllowed,
      violatedTopics: [],
      reasons: [`Content matches allowed topics: ${matchedAllowed.join(', ')}`],
    };
  }

  // Use LLM for deeper classification
  try {
    const result = await providers.llm.completeJson<{
      isInNiche: boolean;
      score: number;
      matchedTopics: string[];
      violatedTopics: string[];
      reasoning: string;
    }>(
      [
        {
          role: 'system',
          content: `You are a content classifier for a ${blueprint.niche.id} channel.

Allowed topics: ${allowedTopics.join(', ')}
Disallowed topics: ${disallowedTopics.join(', ')}
Niche description: ${blueprint.niche.description}

Evaluate if the content fits this niche.`,
        },
        {
          role: 'user',
          content: `Classify this content:

${fullContent.substring(0, 2000)}

Return JSON with:
- isInNiche: boolean
- score: 0-1 compliance score
- matchedTopics: topics from allowed list that match
- violatedTopics: topics from disallowed list that match
- reasoning: brief explanation`,
        },
      ],
      {
        type: 'object',
        properties: {
          isInNiche: { type: 'boolean' },
          score: { type: 'number' },
          matchedTopics: { type: 'array' },
          violatedTopics: { type: 'array' },
          reasoning: { type: 'string' },
        },
      }
    );

    return {
      inNiche: result.data.isInNiche,
      complianceScore: result.data.score,
      matchedTopics: result.data.matchedTopics,
      violatedTopics: result.data.violatedTopics,
      reasons: [result.data.reasoning],
    };
  } catch {
    // Fallback to keyword-based result
    const score = matchedAllowed.length > 0 ? 0.7 : 0.3;

    return {
      inNiche: matchedAllowed.length > 0 && matchedDisallowed.length === 0,
      complianceScore: score,
      matchedTopics: matchedAllowed,
      violatedTopics: matchedDisallowed,
      reasons: ['Classification based on keyword matching'],
    };
  }
}

export async function reframeToNiche(
  content: string,
  blueprint: Blueprint,
  providers: Providers
): Promise<{ reframed: string; success: boolean }> {
  try {
    const result = await providers.llm.complete([
      {
        role: 'system',
        content: `You help reframe content to fit the ${blueprint.niche.id} niche.

Allowed topics: ${blueprint.niche.allowedTopics.join(', ')}
Tone: ${blueprint.contentRules.tone.join(', ')}
Description: ${blueprint.niche.description}`,
      },
      {
        role: 'user',
        content: `Reframe this content to fit the niche while keeping the core idea:

${content}

Return only the reframed content, nothing else.`,
      },
    ]);

    return {
      reframed: result.content.trim(),
      success: true,
    };
  } catch {
    return {
      reframed: content,
      success: false,
    };
  }
}
