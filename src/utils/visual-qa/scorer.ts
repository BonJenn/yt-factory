/**
 * Visual Candidate Scorer
 *
 * Scores visual candidates for semantic relevance to the script content.
 * Uses multiple signals:
 * - Tag matching against segment keywords
 * - Category filtering (disallow people when showing animals)
 * - Vision captioning API for deeper analysis
 * - CLIP embeddings for semantic similarity (optional)
 */

import { VisualScoringConfig } from '../../core/blueprint/schema.js';
import { VisualAsset } from '../../providers/interfaces/visual.js';
import { logger } from '../logger.js';

export interface ScoringContext {
  /** The text content of the script segment */
  segmentText: string;
  /** Keywords extracted from the segment */
  keywords: string[];
  /** Topic family (e.g., "animals", "ocean", "space") */
  topicFamily?: string;
  /** Specific entities mentioned (e.g., "octopus", "tardigrade") */
  entities?: string[];
}

export interface ScoringResult {
  assetId: string;
  score: number; // 0-1
  reasons: string[];
  passed: boolean;
  disqualified: boolean;
  disqualifyReason?: string;
}

// Category detection patterns
const CATEGORY_PATTERNS: Record<string, RegExp[]> = {
  person: [
    /\bperson\b/i,
    /\bpeople\b/i,
    /\bman\b/i,
    /\bwoman\b/i,
    /\bchild\b/i,
    /\bface\b/i,
    /\bportrait\b/i,
    /\bselfie\b/i,
    /\bcouple\b/i,
    /\bfamily\b/i,
  ],
  office: [
    /\boffice\b/i,
    /\bworkplace\b/i,
    /\bdesk\b/i,
    /\bmeeting\b/i,
    /\bbusiness\b/i,
    /\bcorporate\b/i,
    /\bpresentation\b/i,
  ],
  animal: [
    /\banimal\b/i,
    /\bwildlife\b/i,
    /\bcreature\b/i,
    /\bbird\b/i,
    /\bfish\b/i,
    /\bmammal\b/i,
    /\breptile\b/i,
    /\binsect\b/i,
    /\bmarine\b/i,
    /\bocean\s*life\b/i,
    /\bsea\s*creature\b/i,
  ],
  nature: [
    /\bnature\b/i,
    /\blandscape\b/i,
    /\bforest\b/i,
    /\bocean\b/i,
    /\bmountain\b/i,
    /\briver\b/i,
    /\bsky\b/i,
    /\bsunset\b/i,
    /\bbeach\b/i,
  ],
  technology: [
    /\btechnology\b/i,
    /\bcomputer\b/i,
    /\bphone\b/i,
    /\brobot\b/i,
    /\bdigital\b/i,
    /\belectronic\b/i,
    /\bsoftware\b/i,
  ],
};

// Common animal names for matching
const ANIMAL_NAMES = [
  'octopus', 'octopuses', 'squid', 'cuttlefish', 'jellyfish',
  'whale', 'dolphin', 'shark', 'fish', 'ray', 'eel',
  'crab', 'lobster', 'shrimp', 'starfish', 'seahorse',
  'turtle', 'tortoise', 'crocodile', 'alligator',
  'snake', 'lizard', 'frog', 'toad', 'salamander',
  'bird', 'eagle', 'hawk', 'owl', 'penguin', 'parrot', 'flamingo', 'hummingbird',
  'lion', 'tiger', 'leopard', 'cheetah', 'jaguar',
  'elephant', 'giraffe', 'zebra', 'hippo', 'rhino',
  'bear', 'wolf', 'fox', 'deer', 'moose', 'elk',
  'monkey', 'gorilla', 'chimpanzee', 'orangutan',
  'rabbit', 'squirrel', 'mouse', 'rat', 'hamster',
  'dog', 'cat', 'horse', 'cow', 'pig', 'sheep', 'goat',
  'tardigrade', 'tardigrades', 'water bear',
  'butterfly', 'moth', 'bee', 'wasp', 'ant', 'beetle', 'spider', 'scorpion',
  'coral', 'anemone', 'sponge', 'plankton',
];

/**
 * Detect categories present in text (tags, description, etc.)
 */
export function detectCategories(text: string): string[] {
  const found: string[] = [];

  for (const [category, patterns] of Object.entries(CATEGORY_PATTERNS)) {
    for (const pattern of patterns) {
      if (pattern.test(text)) {
        found.push(category);
        break;
      }
    }
  }

  return found;
}

/**
 * Extract animal names from text
 */
export function extractAnimalMentions(text: string): string[] {
  const lower = text.toLowerCase();
  return ANIMAL_NAMES.filter((animal) => lower.includes(animal));
}

/**
 * Calculate keyword match score
 */
function calculateKeywordScore(
  assetTags: string[],
  keywords: string[],
  entities: string[]
): { score: number; matchedKeywords: string[] } {
  if (assetTags.length === 0 || (keywords.length === 0 && entities.length === 0)) {
    return { score: 0.5, matchedKeywords: [] }; // Neutral score
  }

  const tagSet = new Set(assetTags.map((t) => t.toLowerCase()));
  const allSearchTerms = [...keywords, ...entities].map((k) => k.toLowerCase());

  const matchedKeywords: string[] = [];

  for (const term of allSearchTerms) {
    for (const tag of tagSet) {
      if (tag.includes(term) || term.includes(tag)) {
        matchedKeywords.push(term);
        break;
      }
    }
  }

  const score = matchedKeywords.length / Math.max(allSearchTerms.length, 1);
  return { score, matchedKeywords };
}

/**
 * Score a single visual candidate
 */
export function scoreVisualCandidate(
  asset: VisualAsset,
  context: ScoringContext,
  config: VisualScoringConfig
): ScoringResult {
  const result: ScoringResult = {
    assetId: asset.id,
    score: 0,
    reasons: [],
    passed: false,
    disqualified: false,
  };

  // Combine all text for category detection
  const assetText = [
    asset.tags?.join(' ') || '',
    asset.attribution || '',
    asset.photographer || '',
  ].join(' ');

  // Detect categories in the asset
  const assetCategories = detectCategories(assetText);

  // Check for disallowed categories
  for (const disallowed of config.disallowCategories) {
    const disallowedLower = disallowed.toLowerCase();

    // Check if any asset category matches the disallowed one
    if (assetCategories.includes(disallowedLower)) {
      result.disqualified = true;
      result.disqualifyReason = `Contains disallowed category: ${disallowed}`;
      return result;
    }

    // Also check tags directly
    if (asset.tags?.some((t) => t.toLowerCase().includes(disallowedLower))) {
      result.disqualified = true;
      result.disqualifyReason = `Tag matches disallowed: ${disallowed}`;
      return result;
    }
  }

  // Check for required categories
  if (config.requireCategories.length > 0) {
    const hasRequired = config.requireCategories.some((required) => {
      const requiredLower = required.toLowerCase();
      return (
        assetCategories.includes(requiredLower) ||
        asset.tags?.some((t) => t.toLowerCase().includes(requiredLower))
      );
    });

    if (!hasRequired) {
      result.disqualified = true;
      result.disqualifyReason = `Missing required category: ${config.requireCategories.join(' or ')}`;
      return result;
    }
  }

  // Calculate keyword score
  const { score: keywordScore, matchedKeywords } = calculateKeywordScore(
    asset.tags || [],
    context.keywords,
    context.entities || []
  );

  result.score = keywordScore;

  if (matchedKeywords.length > 0) {
    result.reasons.push(`Matched keywords: ${matchedKeywords.join(', ')}`);
  }

  // Boost for preferred categories
  for (const preferred of config.preferCategories) {
    if (
      assetCategories.includes(preferred.toLowerCase()) ||
      asset.tags?.some((t) => t.toLowerCase().includes(preferred.toLowerCase()))
    ) {
      result.score = Math.min(1, result.score + 0.2);
      result.reasons.push(`Matches preferred category: ${preferred}`);
    }
  }

  // Boost for animal content when topic is animal-related
  if (context.topicFamily === 'animals' || context.entities?.some((e) => ANIMAL_NAMES.includes(e.toLowerCase()))) {
    const animalMentions = extractAnimalMentions(assetText);
    if (animalMentions.length > 0) {
      result.score = Math.min(1, result.score + 0.15);
      result.reasons.push(`Contains animal content: ${animalMentions.slice(0, 3).join(', ')}`);
    }
  }

  // Penalty for watermark/preview in URL
  if (asset.url.includes('watermark') || asset.url.includes('preview')) {
    result.score = Math.max(0, result.score - 0.3);
    result.reasons.push('May contain watermark');
  }

  // Check if passes minimum score
  result.passed = result.score >= config.minRelevanceScore;

  if (!result.passed) {
    result.reasons.push(`Score ${result.score.toFixed(2)} below threshold ${config.minRelevanceScore}`);
  }

  return result;
}

/**
 * Score and rank multiple candidates
 */
export function scoreAndRankCandidates(
  assets: VisualAsset[],
  context: ScoringContext,
  config: VisualScoringConfig
): Array<{ asset: VisualAsset; result: ScoringResult }> {
  const scored = assets.map((asset) => ({
    asset,
    result: scoreVisualCandidate(asset, context, config),
  }));

  // Filter out disqualified
  const qualified = scored.filter((s) => !s.result.disqualified);

  // Sort by score descending
  qualified.sort((a, b) => b.result.score - a.result.score);

  // Log scoring results
  logger.debug(
    {
      totalCandidates: assets.length,
      qualified: qualified.length,
      disqualified: scored.filter((s) => s.result.disqualified).length,
      topScore: qualified[0]?.result.score,
    },
    'Visual candidate scoring complete'
  );

  return qualified;
}

/**
 * Build scoring context from script segment
 */
export function buildScoringContext(
  segmentText: string,
  visualKeywords: string[] = [],
  topicFamily?: string
): ScoringContext {
  // Extract entities from segment text
  const textLower = segmentText.toLowerCase();
  const entities = ANIMAL_NAMES.filter((animal) => textLower.includes(animal));

  // Combine keywords
  const keywords = [...visualKeywords];

  // Add any topic family keywords
  if (topicFamily) {
    keywords.push(topicFamily);
  }

  return {
    segmentText,
    keywords,
    topicFamily,
    entities,
  };
}

/**
 * Visual Candidate Scorer class
 */
export class VisualCandidateScorer {
  private config: VisualScoringConfig;

  constructor(config: VisualScoringConfig) {
    this.config = config;
  }

  /**
   * Score a single candidate
   */
  score(asset: VisualAsset, context: ScoringContext): ScoringResult {
    if (!this.config.enabled) {
      return {
        assetId: asset.id,
        score: 1,
        reasons: ['Scoring disabled'],
        passed: true,
        disqualified: false,
      };
    }

    return scoreVisualCandidate(asset, context, this.config);
  }

  /**
   * Score and rank multiple candidates
   */
  scoreAndRank(
    assets: VisualAsset[],
    context: ScoringContext
  ): Array<{ asset: VisualAsset; result: ScoringResult }> {
    if (!this.config.enabled) {
      return assets.map((asset) => ({
        asset,
        result: {
          assetId: asset.id,
          score: 1,
          reasons: ['Scoring disabled'],
          passed: true,
          disqualified: false,
        },
      }));
    }

    return scoreAndRankCandidates(assets, context, this.config);
  }

  /**
   * Get the best candidate above threshold
   */
  getBestCandidate(
    assets: VisualAsset[],
    context: ScoringContext
  ): { asset: VisualAsset; result: ScoringResult } | null {
    const ranked = this.scoreAndRank(assets, context);
    const passing = ranked.filter((r) => r.result.passed);

    return passing.length > 0 ? passing[0] : null;
  }
}

export function createVisualCandidateScorer(
  config: VisualScoringConfig
): VisualCandidateScorer {
  return new VisualCandidateScorer(config);
}
