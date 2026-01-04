import { mkdirSync } from 'fs';
import { resolve } from 'path';
import { JobContext } from '../job.js';
import { ScriptOutput, ScriptSegment } from './script.js';
import { TTSOutput } from './tts.js';
import { createRightsLedger, RightsLedgerManager } from '../../../utils/rights-ledger.js';
import { VisualAsset } from '../../../providers/interfaces/visual.js';
import {
  createVisualQAValidator,
  VisualQAValidator,
} from '../../../utils/visual-qa/validator.js';
import {
  createVisualCandidateScorer,
  VisualCandidateScorer,
  buildScoringContext,
  ScoringContext,
} from '../../../utils/visual-qa/scorer.js';
import { VisualScoringConfig, VisualQAConfig } from '../../blueprint/schema.js';

export interface VisualSegment {
  segmentId: string;
  assets: DownloadedAsset[];
  totalDuration: number;
}

export interface DownloadedAsset {
  assetId: string;
  type: 'video' | 'image';
  localPath: string;
  duration?: number;
  startTime: number;
  endTime: number;
  relevanceScore?: number;
}

export interface VisualsOutput {
  segments: VisualSegment[];
  rightsLedger: RightsLedgerManager;
}

// Default scoring config if not in blueprint
const DEFAULT_SCORING_CONFIG: VisualScoringConfig = {
  enabled: true,
  minRelevanceScore: 0.65,
  disallowCategories: ['person', 'people', 'office', 'handshake', 'business'],
  requireCategories: [],
  preferCategories: [],
  useCLIPEmbeddings: false,
  useVisionCaptioning: true,
};

// Default QA config if not in blueprint
const DEFAULT_QA_CONFIG: VisualQAConfig = {
  enabled: true,
  validateBeforeEdit: true,
  reencodeIfNeeded: true,
  targetFps: 30,
  targetCodec: 'h264',
  maxRetries: 3,
};

export async function runVisualsStage(
  context: JobContext,
  script: ScriptOutput,
  tts: TTSOutput
): Promise<VisualsOutput> {
  const { blueprint, providers, outputDir, logger, job } = context;

  const visualsDir = resolve(outputDir, 'visuals');
  mkdirSync(visualsDir, { recursive: true });

  const rightsLedger = createRightsLedger(job.id, outputDir);

  logger.info('Starting visuals stage');

  const formatConfig = job.format === 'short'
    ? blueprint.format.shorts
    : blueprint.format.longform;

  const styleGuide = formatConfig?.visuals.styleGuide;
  const orientation = job.format === 'short' ? 'portrait' : 'landscape';

  // Get resolution for QA validation
  const resolution = job.format === 'short'
    ? { width: 1080, height: 1920 }
    : { width: 1920, height: 1080 };

  // Initialize scoring and QA systems
  const scoringConfig = formatConfig?.visuals.scoring || DEFAULT_SCORING_CONFIG;
  const qaConfig = formatConfig?.visuals.qa || DEFAULT_QA_CONFIG;

  const scorer = createVisualCandidateScorer(scoringConfig);
  const qaValidator = createVisualQAValidator(qaConfig, resolution);

  const visualSegments: VisualSegment[] = [];

  // Map TTS segments to get accurate durations
  const ttsDurationMap = new Map(
    tts.segments.map((s) => [s.segmentId, s.durationSeconds])
  );

  // Detect topic family from the overall script
  const topicFamily = detectTopicFamily(script.segments);

  for (const segment of script.segments) {
    const segmentDuration = ttsDurationMap.get(segment.id) || segment.durationSeconds;

    // Build search query with improved keyword extraction
    const keywords = segment.visualKeywords || [];
    const query = buildSearchQuery(segment, keywords, topicFamily, scoringConfig);

    logger.debug({ segmentId: segment.id, query, topicFamily }, 'Searching for visuals');

    try {
      // Search for more candidates to allow filtering
      const searchResult = await providers.visual.search({
        query,
        type: segmentDuration > 5 ? 'video' : 'all',
        orientation,
        minDuration: segmentDuration > 5 ? 3 : undefined,
        perPage: 15, // Get more candidates for scoring
        safeSearch: true,
      });

      context.costTracker.record('visual', 0, 'request', 1);

      // Build scoring context
      const scoringContext = buildScoringContext(
        segment.text,
        keywords,
        topicFamily
      );

      // Score and filter candidates
      const rankedCandidates = scorer.scoreAndRank(searchResult.assets, scoringContext);

      logger.debug(
        {
          segmentId: segment.id,
          totalCandidates: searchResult.assets.length,
          qualifiedCandidates: rankedCandidates.length,
        },
        'Scored visual candidates'
      );

      const assets: DownloadedAsset[] = [];
      let timeOffset = 0;
      let retryCount = 0;

      // Download and process assets to fill segment duration
      for (const { asset, result } of rankedCandidates) {
        if (timeOffset >= segmentDuration) break;
        if (retryCount >= (qaConfig.maxRetries || 3)) {
          logger.warn({ segmentId: segment.id }, 'Max retries reached for segment');
          break;
        }

        // Apply style guide filters
        if (!passesStyleGuide(asset, styleGuide)) {
          logger.debug({ assetId: asset.id }, 'Asset failed style guide check');
          continue;
        }

        // Check if asset passed semantic scoring
        if (!result.passed) {
          logger.debug(
            { assetId: asset.id, score: result.score, reasons: result.reasons },
            'Asset below relevance threshold'
          );
          continue;
        }

        try {
          const downloadResult = await providers.visual.download(asset, visualsDir);

          // Validate the downloaded asset
          if (qaConfig.enabled && qaConfig.validateBeforeEdit) {
            const validation = await qaValidator.validate(
              downloadResult.localPath,
              asset.type
            );

            if (!validation.valid) {
              logger.warn(
                { assetId: asset.id, errors: validation.errors },
                'Asset failed QA validation'
              );
              retryCount++;
              continue;
            }

            // Use normalized path if re-encoding occurred
            if (validation.normalizedPath) {
              downloadResult.localPath = validation.normalizedPath;
              logger.debug({ assetId: asset.id }, 'Using normalized asset');
            }
          }

          const assetDuration = asset.type === 'video'
            ? Math.min(asset.duration || 5, segmentDuration - timeOffset)
            : Math.min(5, segmentDuration - timeOffset); // Images shown for 5s max

          assets.push({
            assetId: asset.id,
            type: asset.type,
            localPath: downloadResult.localPath,
            duration: assetDuration,
            startTime: timeOffset,
            endTime: timeOffset + assetDuration,
            relevanceScore: result.score,
          });

          // Record in rights ledger
          rightsLedger.addAsset({
            assetId: asset.id,
            assetType: asset.type,
            sourceUrl: asset.url,
            provider: asset.source,
            license: asset.license,
            licenseNotes: asset.licenseUrl,
            attribution: asset.attribution,
            usedInSegments: [segment.id],
            localPath: downloadResult.localPath,
          });

          timeOffset += assetDuration;
          retryCount = 0; // Reset retry count on success

          context.costTracker.record('visual', 0, 'download', 1);
        } catch (downloadError) {
          logger.warn({ assetId: asset.id, error: downloadError }, 'Failed to download asset');
          retryCount++;
        }
      }

      visualSegments.push({
        segmentId: segment.id,
        assets,
        totalDuration: timeOffset,
      });
    } catch (searchError) {
      logger.warn({ segmentId: segment.id, error: searchError }, 'Visual search failed');

      // Add empty segment - will use placeholder in edit stage
      visualSegments.push({
        segmentId: segment.id,
        assets: [],
        totalDuration: 0,
      });
    }
  }

  // Save rights ledger
  rightsLedger.save();

  const output: VisualsOutput = {
    segments: visualSegments,
    rightsLedger,
  };

  const totalAssets = visualSegments.reduce((s, v) => s + v.assets.length, 0);
  const avgScore = totalAssets > 0
    ? visualSegments.reduce((sum, v) =>
        sum + v.assets.reduce((a, b) => a + (b.relevanceScore || 0), 0),
      0) / totalAssets
    : 0;

  logger.info(
    {
      segmentCount: visualSegments.length,
      totalAssets,
      avgRelevanceScore: avgScore.toFixed(2),
    },
    'Visuals stage completed'
  );

  return output;
}

/**
 * Detect the overall topic family from script segments
 */
function detectTopicFamily(segments: ScriptSegment[]): string | undefined {
  const allText = segments.map((s) => s.text.toLowerCase()).join(' ');

  // Animal/wildlife detection
  const animalIndicators = [
    'animal', 'creature', 'wildlife', 'species',
    'octopus', 'tardigrade', 'whale', 'dolphin', 'shark', 'fish',
    'bird', 'mammal', 'reptile', 'insect', 'marine',
  ];

  for (const indicator of animalIndicators) {
    if (allText.includes(indicator)) {
      return 'animals';
    }
  }

  // Ocean/marine detection
  const oceanIndicators = ['ocean', 'sea', 'underwater', 'deep sea', 'marine', 'coral', 'reef'];
  for (const indicator of oceanIndicators) {
    if (allText.includes(indicator)) {
      return 'ocean';
    }
  }

  // Space/astronomy detection
  const spaceIndicators = ['space', 'star', 'planet', 'galaxy', 'universe', 'asteroid', 'comet'];
  for (const indicator of spaceIndicators) {
    if (allText.includes(indicator)) {
      return 'space';
    }
  }

  // Nature detection
  const natureIndicators = ['nature', 'forest', 'mountain', 'river', 'jungle', 'desert'];
  for (const indicator of natureIndicators) {
    if (allText.includes(indicator)) {
      return 'nature';
    }
  }

  return undefined;
}

/**
 * Build an enhanced search query with negative keywords
 */
function buildSearchQuery(
  segment: ScriptSegment,
  keywords: string[],
  topicFamily: string | undefined,
  scoringConfig: VisualScoringConfig
): string {
  // Start with visual keywords if available
  let query = keywords.length > 0
    ? keywords.join(' ')
    : extractVisualQuery(segment);

  // Add topic family context
  if (topicFamily) {
    switch (topicFamily) {
      case 'animals':
        query += ' wildlife animal nature';
        break;
      case 'ocean':
        query += ' underwater marine ocean';
        break;
      case 'space':
        query += ' astronomy cosmic space';
        break;
      case 'nature':
        query += ' nature landscape outdoor';
        break;
    }
  }

  // Note: Most stock APIs don't support negative keywords in queries,
  // but we filter results using the scorer instead

  return query;
}

function extractVisualQuery(segment: ScriptSegment): string {
  // Extract key subjects and nouns from segment text
  const text = segment.text.toLowerCase();

  // Priority keywords for nature/animal content
  const animalKeywords = [
    'octopus', 'octopuses', 'tardigrade', 'tardigrades', 'jellyfish', 'squid',
    'whale', 'dolphin', 'shark', 'fish', 'crab', 'lobster', 'shrimp',
    'snake', 'lizard', 'frog', 'turtle', 'crocodile', 'alligator',
    'bird', 'eagle', 'owl', 'penguin', 'parrot', 'flamingo',
    'lion', 'tiger', 'elephant', 'giraffe', 'zebra', 'monkey', 'gorilla',
    'bear', 'wolf', 'fox', 'deer', 'rabbit', 'squirrel',
    'insect', 'butterfly', 'bee', 'ant', 'spider', 'beetle',
    'coral', 'reef', 'ocean', 'sea', 'underwater', 'deep sea',
    'forest', 'jungle', 'desert', 'arctic', 'antarctic',
    'heart', 'blood', 'brain', 'eyes', 'tentacle', 'fin', 'wing',
    'cuttlefish', 'seahorse', 'starfish', 'anemone',
    'mantis', 'praying mantis', 'dragonfly', 'caterpillar',
  ];

  // Find matching keywords in text
  const foundKeywords = animalKeywords.filter(kw => text.includes(kw));

  if (foundKeywords.length > 0) {
    // Return the most specific keywords found
    return foundKeywords.slice(0, 3).join(' ') + ' wildlife footage';
  }

  // Fallback: extract longer words that might be subjects
  const words = segment.text
    .split(/\s+/)
    .filter((w) => w.length > 5)
    .filter((w) => !['about', 'these', 'their', 'would', 'could', 'should', 'which', 'because', 'through'].includes(w.toLowerCase()))
    .map((w) => w.replace(/[^a-zA-Z]/g, ''))
    .filter((w) => w.length > 0)
    .slice(0, 3);

  return words.join(' ') + ' nature' || 'nature wildlife';
}

function passesStyleGuide(
  asset: VisualAsset,
  styleGuide?: { keywords?: string[]; avoid?: string[] }
): boolean {
  if (!styleGuide) return true;

  // Check avoid list
  if (styleGuide.avoid && asset.tags) {
    for (const avoidWord of styleGuide.avoid) {
      if (asset.tags.some((t) => t.toLowerCase().includes(avoidWord.toLowerCase()))) {
        return false;
      }
    }
  }

  // Check for watermark indicators in URL or metadata
  if (asset.url.includes('watermark') || asset.url.includes('preview')) {
    return false;
  }

  return true;
}
