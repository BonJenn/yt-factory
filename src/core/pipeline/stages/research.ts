import { writeFileSync, mkdirSync } from 'fs';
import { resolve } from 'path';
import { JobContext, RunJobOptions } from '../job.js';
import { ResearchResult, FactSource } from '../../../providers/interfaces/research.js';

export interface ViralPlaybook {
  generatedAt: string;
  niche: string;
  hookPatterns: HookPattern[];
  titlePatterns: TitlePattern[];
  thumbnailPatterns: ThumbnailPattern[];
  packagingRules: string[];
  retentionTips: string[];
  sources: string[];
}

export interface HookPattern {
  type: string;
  template: string;
  examples: string[];
  effectiveness: string;
}

export interface TitlePattern {
  pattern: string;
  examples: string[];
  whenToUse: string;
}

export interface ThumbnailPattern {
  style: string;
  elements: string[];
  colors: string[];
  examples: string[];
}

export interface FactBankEntry {
  claim: string;
  verified: boolean;
  confidence: number;
  sources: Array<{
    url: string;
    title: string;
    snippet: string;
    domain: string;
  }>;
  topicFamily?: string;
  theme?: string;
}

export interface ResearchOutput {
  playbook: ViralPlaybook;
  factBank: FactBankEntry[];
  topicAngles: Array<{
    topicFamily: string;
    theme: string;
    angle: string;
    relevance: number;
  }>;
  sources: ResearchResult[];
}

export async function runResearchStage(
  context: JobContext,
  options: RunJobOptions
): Promise<ResearchOutput> {
  const { blueprint, providers, outputDir, logger } = context;
  const researchDir = resolve(outputDir, 'research');
  mkdirSync(researchDir, { recursive: true });

  logger.info('Starting research stage');

  // Research queries based on blueprint hints
  const queries = [
    ...blueprint.research.queryHints,
    `${blueprint.niche.id} viral video patterns`,
    `best ${blueprint.niche.id} hooks for engagement`,
    `${blueprint.niche.id} YouTube shorts best practices`,
  ];

  // Perform searches
  const searchResults: ResearchResult[] = [];
  for (const query of queries.slice(0, 5)) {
    try {
      const result = await providers.research.search({
        query,
        searchDepth: 'advanced',
        maxResults: 5,
      });
      searchResults.push(result);

      // Track cost
      context.costTracker.record('research', 0.01, 'query', 1);
    } catch (error) {
      logger.warn({ query, error }, 'Research query failed');
    }
  }

  // Build viral playbook using LLM
  const playbook = await buildViralPlaybook(context, searchResults);

  // Build topic angles from starter topic families
  const topicAngles = buildTopicAngles(blueprint);

  // Build fact bank with verification
  const factBank = await buildFactBank(context, topicAngles, options.prompt);

  const output: ResearchOutput = {
    playbook,
    factBank,
    topicAngles,
    sources: searchResults,
  };

  // Save outputs
  writeFileSync(
    resolve(researchDir, 'viral_playbook.json'),
    JSON.stringify(playbook, null, 2)
  );
  writeFileSync(
    resolve(researchDir, 'sources.json'),
    JSON.stringify(searchResults, null, 2)
  );
  writeFileSync(
    resolve(researchDir, 'factbank.json'),
    JSON.stringify(factBank, null, 2)
  );

  logger.info(
    { factsVerified: factBank.filter((f) => f.verified).length },
    'Research stage completed'
  );

  return output;
}

async function buildViralPlaybook(
  context: JobContext,
  searchResults: ResearchResult[]
): Promise<ViralPlaybook> {
  const { blueprint, providers, logger } = context;

  // Compile research snippets
  const snippets = searchResults
    .flatMap((r) => r.results)
    .map((r) => `- ${r.title}: ${r.snippet}`)
    .slice(0, 20)
    .join('\n');

  const prompt = `Based on this research about ${blueprint.niche.id} content:

${snippets}

And the channel's tone: ${blueprint.contentRules.tone.join(', ')}

Generate a viral playbook with:
1. Hook patterns (3-5 types with templates)
2. Title patterns (3-5 patterns)
3. Thumbnail patterns (2-3 styles)
4. Packaging rules (5-7 rules)
5. Retention tips (5-7 tips)

Focus on ${blueprint.niche.id} specifically. Be practical and actionable.`;

  try {
    const result = await providers.llm.completeJson<{
      hookPatterns: HookPattern[];
      titlePatterns: TitlePattern[];
      thumbnailPatterns: ThumbnailPattern[];
      packagingRules: string[];
      retentionTips: string[];
    }>(
      [
        { role: 'system', content: 'You are a YouTube growth expert specializing in educational content.' },
        { role: 'user', content: prompt },
      ],
      {
        type: 'object',
        properties: {
          hookPatterns: { type: 'array' },
          titlePatterns: { type: 'array' },
          thumbnailPatterns: { type: 'array' },
          packagingRules: { type: 'array' },
          retentionTips: { type: 'array' },
        },
      }
    );

    context.costTracker.record(
      'llm',
      (result.usage.promptTokens / 1000) * 0.005 + (result.usage.completionTokens / 1000) * 0.015,
      'tokens',
      result.usage.totalTokens
    );

    return {
      generatedAt: new Date().toISOString(),
      niche: blueprint.niche.id,
      hookPatterns: result.data.hookPatterns || [],
      titlePatterns: result.data.titlePatterns || [],
      thumbnailPatterns: result.data.thumbnailPatterns || [],
      packagingRules: result.data.packagingRules || [],
      retentionTips: result.data.retentionTips || [],
      sources: searchResults.flatMap((r) => r.results.map((s) => s.url)),
    };
  } catch (error) {
    logger.warn({ error }, 'Failed to build playbook with LLM, using defaults');

    return {
      generatedAt: new Date().toISOString(),
      niche: blueprint.niche.id,
      hookPatterns: [
        {
          type: 'counterintuitive',
          template: 'You won\'t believe what {subject} can do...',
          examples: ['You won\'t believe what octopuses can do...'],
          effectiveness: 'High for curious viewers',
        },
      ],
      titlePatterns: [
        {
          pattern: '{Number} {Adjective} Facts About {Subject}',
          examples: ['10 Wild Facts About Dolphins'],
          whenToUse: 'Listicle content',
        },
      ],
      thumbnailPatterns: [
        {
          style: 'Big subject + number',
          elements: ['Large animal image', 'Bold number', 'Simple background'],
          colors: ['Green', 'Blue', 'White'],
          examples: [],
        },
      ],
      packagingRules: [
        'Use numbers in titles',
        'Keep thumbnails simple',
        'Front-load the hook',
      ],
      retentionTips: [
        'Change visuals every 3-5 seconds',
        'Use pattern interrupts',
        'End with a tease',
      ],
      sources: [],
    };
  }
}

function buildTopicAngles(blueprint: import('../../blueprint/schema.js').Blueprint): ResearchOutput['topicAngles'] {
  const angles: ResearchOutput['topicAngles'] = [];

  if (!blueprint.starterTopicFamilies.enabled) {
    return angles;
  }

  for (const family of blueprint.starterTopicFamilies.families) {
    for (const theme of family.themes) {
      for (const angle of family.angles) {
        angles.push({
          topicFamily: family.id,
          theme,
          angle,
          relevance: 1.0,
        });
      }
    }
  }

  return angles;
}

async function buildFactBank(
  context: JobContext,
  topicAngles: ResearchOutput['topicAngles'],
  prompt?: string
): Promise<FactBankEntry[]> {
  const { blueprint, providers, logger } = context;
  const factBank: FactBankEntry[] = [];

  if (!blueprint.factVerification.enabled) {
    return factBank;
  }

  // Get themes to research
  const themes = new Set<string>();
  topicAngles.slice(0, 10).forEach((a) => themes.add(a.theme));

  // If prompt specified, extract potential themes
  if (prompt) {
    themes.add(prompt);
  }

  // Research and verify facts for each theme
  for (const theme of themes) {
    try {
      // Search for facts
      const searchResult = await providers.research.search({
        query: `${theme} facts scientific`,
        includeDomains: blueprint.factVerification.rules.preferredDomainsHint,
        maxResults: 3,
      });

      context.costTracker.record('research', 0.01, 'query', 1);

      // Verify the theme as a claim
      const verification = await providers.research.verifyClaim(
        `${theme} facts`,
        blueprint.factVerification.rules.preferredDomainsHint
      );

      factBank.push({
        claim: theme,
        verified: verification.verified,
        confidence: verification.confidence,
        sources: verification.sources,
        theme,
      });
    } catch (error) {
      logger.warn({ theme, error }, 'Failed to verify theme');
    }
  }

  return factBank;
}
