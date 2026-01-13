/**
 * Kling + Stock Mixed Visual Provider
 *
 * Combines Kling AI video generation with stock footage fallback.
 * Strategy:
 * 1. Generate AI video for each narration segment using Kling
 * 2. Fall back to stock footage if generation fails
 * 3. Use stock footage to fill any remaining duration gaps
 *
 * Perfect for long-form content where each clip must match the narration.
 */

import {
  VisualProvider,
  VisualSearchOptions,
  VisualSearchResult,
  VisualAsset,
  VisualDownloadResult,
} from '../interfaces/visual.js';
import { KlingVisualProvider, KlingGenerationResult, KlingProviderConfig } from './kling.js';
import { logger } from '../../utils/logger.js';

export interface KlingMixedProviderConfig {
  /** Kling provider config */
  kling: KlingProviderConfig;
  /** Fallback stock provider (e.g., Pexels) */
  fallback: VisualProvider;
  /** Prefer generation over stock (default: true) */
  preferGeneration?: boolean;
  /** Max attempts for generation before falling back */
  maxGenerationAttempts?: number;
  /** Skip generation for segments shorter than this (seconds) */
  minSegmentDurationForGeneration?: number;
  /** Cost limit per video (USD) - stop generating if exceeded */
  maxCostPerVideo?: number;
}

export interface SegmentVisualResult {
  segmentId: string;
  asset: VisualAsset | null;
  source: 'kling' | 'stock' | 'none';
  localPath?: string;
  generationResult?: KlingGenerationResult;
  cost: number;
}

export class KlingMixedVisualProvider implements VisualProvider {
  readonly name = 'kling_mixed';
  private kling: KlingVisualProvider;
  private fallback: VisualProvider;
  private config: KlingMixedProviderConfig;
  private totalCost = 0;

  constructor(config: KlingMixedProviderConfig) {
    this.kling = new KlingVisualProvider(config.kling);
    this.fallback = config.fallback;
    this.config = {
      preferGeneration: config.preferGeneration ?? true,
      maxGenerationAttempts: config.maxGenerationAttempts ?? 2,
      minSegmentDurationForGeneration: config.minSegmentDurationForGeneration ?? 3,
      maxCostPerVideo: config.maxCostPerVideo ?? 50, // Default $50 limit
      ...config,
    };
  }

  /**
   * Reset cost tracker (call at start of each video).
   */
  resetCostTracker(): void {
    this.totalCost = 0;
  }

  /**
   * Get current total cost for this video.
   */
  getCurrentCost(): number {
    return this.totalCost;
  }

  /**
   * Search for stock footage (delegates to fallback provider).
   */
  async search(options: VisualSearchOptions): Promise<VisualSearchResult> {
    return this.fallback.search(options);
  }

  /**
   * Download an asset.
   */
  async download(asset: VisualAsset, outputDir: string): Promise<VisualDownloadResult> {
    if (asset.source === 'kling') {
      return this.kling.download(asset, outputDir);
    }
    return this.fallback.download(asset, outputDir);
  }

  /**
   * Get asset by ID.
   */
  async getAssetById(id: string, type: 'video' | 'image'): Promise<VisualAsset | null> {
    return this.fallback.getAssetById(id, type);
  }

  /**
   * Generate or search for visual content for a narration segment.
   *
   * This is the main method for segment-matched visual generation.
   * It ensures the visual perfectly matches what's being narrated.
   *
   * @param segment - The narration segment
   * @param outputDir - Where to save generated videos
   * @param options - Generation/search options
   */
  async getVisualForSegment(
    segment: {
      id: string;
      text: string;
      visualKeywords?: string[];
      durationSeconds: number;
    },
    outputDir: string,
    options: {
      aspectRatio?: '16:9' | '9:16' | '1:1';
      mode?: 'standard' | 'pro';
    } = {}
  ): Promise<SegmentVisualResult> {
    const { id, text, visualKeywords = [], durationSeconds } = segment;

    // Check cost limit
    if (this.totalCost >= (this.config.maxCostPerVideo || 50)) {
      logger.warn({ totalCost: this.totalCost }, 'Cost limit reached, using stock only');
      return this.searchStockForSegment(segment, outputDir, options);
    }

    // Skip generation for very short segments
    if (durationSeconds < (this.config.minSegmentDurationForGeneration || 3)) {
      logger.debug({ segmentId: id, duration: durationSeconds }, 'Segment too short for generation');
      return this.searchStockForSegment(segment, outputDir, options);
    }

    // Try Kling generation
    if (this.config.preferGeneration) {
      for (let attempt = 0; attempt < (this.config.maxGenerationAttempts || 2); attempt++) {
        try {
          logger.info({ segmentId: id, attempt: attempt + 1 }, 'Attempting Kling generation');

          const result = await this.kling.generateFromSegment(
            text,
            visualKeywords,
            outputDir,
            {
              duration: durationSeconds <= 5 ? 5 : 10,
              aspectRatio: options.aspectRatio || '16:9',
              mode: options.mode || 'standard',
            }
          );

          // Track cost even for failures
          this.totalCost += result.cost;

          if (result.success && result.localPath) {
            logger.info(
              { segmentId: id, cost: result.cost, totalCost: this.totalCost },
              'Kling generation succeeded'
            );

            const asset: VisualAsset = {
              id: `kling_${result.taskId || Date.now()}`,
              type: 'video',
              url: result.videoUrl || result.localPath,
              previewUrl: result.localPath,
              width: options.aspectRatio === '9:16' ? 1080 : 1920,
              height: options.aspectRatio === '9:16' ? 1920 : 1080,
              duration: result.duration,
              source: 'kling',
              license: 'ai_generated',
              attribution: 'Generated by Kling AI',
            };

            return {
              segmentId: id,
              asset,
              source: 'kling',
              localPath: result.localPath,
              generationResult: result,
              cost: result.cost,
            };
          }

          logger.warn(
            { segmentId: id, attempt: attempt + 1, error: result.error },
            'Kling generation failed'
          );
        } catch (error) {
          logger.error({ segmentId: id, error }, 'Kling generation error');
        }
      }

      logger.warn({ segmentId: id }, 'All Kling attempts failed, falling back to stock');
    }

    // Fall back to stock
    return this.searchStockForSegment(segment, outputDir, options);
  }

  /**
   * Search stock footage for a segment.
   */
  private async searchStockForSegment(
    segment: {
      id: string;
      text: string;
      visualKeywords?: string[];
      durationSeconds: number;
    },
    outputDir: string,
    options: { aspectRatio?: '16:9' | '9:16' | '1:1' }
  ): Promise<SegmentVisualResult> {
    const { id, text, visualKeywords = [], durationSeconds } = segment;

    // Build search query from segment
    const query = visualKeywords.length > 0
      ? visualKeywords.join(' ')
      : this.extractSearchQuery(text);

    const searchOptions: VisualSearchOptions = {
      query,
      type: 'video',
      orientation: options.aspectRatio === '9:16' ? 'portrait' : 'landscape',
      minDuration: Math.max(3, durationSeconds * 0.5),
      perPage: 10,
      safeSearch: true,
    };

    try {
      const searchResult = await this.fallback.search(searchOptions);

      if (searchResult.assets.length > 0) {
        const asset = searchResult.assets[0];
        logger.info({ segmentId: id, assetId: asset.id }, 'Using stock footage');

        return {
          segmentId: id,
          asset,
          source: 'stock',
          cost: 0, // Stock is free (Pexels)
        };
      }
    } catch (error) {
      logger.error({ segmentId: id, error }, 'Stock search failed');
    }

    logger.warn({ segmentId: id }, 'No visuals found');
    return {
      segmentId: id,
      asset: null,
      source: 'none',
      cost: 0,
    };
  }

  /**
   * Extract search query from narration text.
   */
  private extractSearchQuery(text: string): string {
    const lowerText = text.toLowerCase();

    // Nature/wildlife keywords
    const natureKeywords = [
      'ocean', 'sea', 'underwater', 'marine', 'fish', 'coral',
      'forest', 'jungle', 'mountain', 'desert', 'river', 'lake',
      'animal', 'wildlife', 'bird', 'mammal', 'reptile', 'insect',
      'space', 'star', 'planet', 'galaxy', 'universe',
    ];

    const found = natureKeywords.filter(kw => lowerText.includes(kw));

    if (found.length > 0) {
      return found.slice(0, 3).join(' ') + ' nature footage';
    }

    // Extract nouns as fallback
    const words = text
      .split(/\s+/)
      .filter(w => w.length > 4)
      .slice(0, 3)
      .map(w => w.replace(/[^a-zA-Z]/g, ''));

    return words.join(' ') + ' footage';
  }

  /**
   * Process all segments for a video.
   * Returns visuals for each segment with costs tracked.
   */
  async processAllSegments(
    segments: Array<{
      id: string;
      text: string;
      visualKeywords?: string[];
      durationSeconds: number;
    }>,
    outputDir: string,
    options: {
      aspectRatio?: '16:9' | '9:16' | '1:1';
      mode?: 'standard' | 'pro';
      onProgress?: (completed: number, total: number, cost: number) => void;
    } = {}
  ): Promise<{
    results: SegmentVisualResult[];
    totalCost: number;
    generatedCount: number;
    stockCount: number;
    failedCount: number;
  }> {
    this.resetCostTracker();

    const results: SegmentVisualResult[] = [];
    let generatedCount = 0;
    let stockCount = 0;
    let failedCount = 0;

    for (let i = 0; i < segments.length; i++) {
      const segment = segments[i];

      const result = await this.getVisualForSegment(segment, outputDir, {
        aspectRatio: options.aspectRatio,
        mode: options.mode,
      });

      results.push(result);

      switch (result.source) {
        case 'kling':
          generatedCount++;
          break;
        case 'stock':
          stockCount++;
          break;
        case 'none':
          failedCount++;
          break;
      }

      if (options.onProgress) {
        options.onProgress(i + 1, segments.length, this.totalCost);
      }
    }

    logger.info(
      {
        totalSegments: segments.length,
        generatedCount,
        stockCount,
        failedCount,
        totalCost: this.totalCost,
      },
      'All segments processed'
    );

    return {
      results,
      totalCost: this.totalCost,
      generatedCount,
      stockCount,
      failedCount,
    };
  }
}

/**
 * Factory function to create a Kling mixed provider.
 */
export function createKlingMixedProvider(
  config: KlingMixedProviderConfig
): KlingMixedVisualProvider {
  return new KlingMixedVisualProvider(config);
}
