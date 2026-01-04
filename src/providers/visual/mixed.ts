/**
 * Mixed Visual Provider
 *
 * Combines AI video generation with stock footage fallback.
 * Strategy:
 * 1. Try local AI generation for each segment
 * 2. Fall back to stock footage if generation fails or times out
 * 3. Use stock footage to fill any remaining duration gaps
 */

import {
  VisualProvider,
  VisualSearchOptions,
  VisualSearchResult,
  VisualAsset,
  VisualDownloadResult,
} from '../interfaces/visual.js';
import { LocalGenVisualProvider, GenerationResult } from './local-gen.js';
import { logger } from '../../utils/logger.js';

export interface MixedProviderConfig {
  /** Primary generation provider */
  generator: LocalGenVisualProvider;
  /** Fallback stock provider (e.g., Pexels) */
  fallback: VisualProvider;
  /** Prefer generation over stock (default: true) */
  preferGeneration?: boolean;
  /** Max attempts for generation before falling back */
  maxGenerationAttempts?: number;
  /** Timeout per generation attempt in seconds */
  generationTimeoutSeconds?: number;
}

export class MixedVisualProvider implements VisualProvider {
  readonly name = 'mixed';
  private generator: LocalGenVisualProvider;
  private fallback: VisualProvider;
  private config: MixedProviderConfig;
  private generationAvailable: boolean | null = null;

  constructor(config: MixedProviderConfig) {
    this.generator = config.generator;
    this.fallback = config.fallback;
    this.config = {
      preferGeneration: config.preferGeneration ?? true,
      maxGenerationAttempts: config.maxGenerationAttempts ?? 1,
      generationTimeoutSeconds: config.generationTimeoutSeconds ?? 1800,
      ...config,
    };
  }

  /**
   * Check if generation is available at startup.
   */
  async checkGenerationAvailable(): Promise<boolean> {
    if (this.generationAvailable !== null) {
      return this.generationAvailable;
    }
    this.generationAvailable = await this.generator.isAvailable();
    return this.generationAvailable;
  }

  /**
   * Search for stock footage (delegates to fallback provider).
   */
  async search(options: VisualSearchOptions): Promise<VisualSearchResult> {
    return this.fallback.search(options);
  }

  /**
   * Download an asset (from fallback provider).
   */
  async download(asset: VisualAsset, outputDir: string): Promise<VisualDownloadResult> {
    return this.fallback.download(asset, outputDir);
  }

  /**
   * Get asset by ID (from fallback provider).
   */
  async getAssetById(id: string, type: 'video' | 'image'): Promise<VisualAsset | null> {
    return this.fallback.getAssetById(id, type);
  }

  /**
   * Try to generate a video, falling back to stock if needed.
   *
   * @param prompt - The generation prompt
   * @param searchQuery - Fallback search query for stock footage
   * @param outputDir - Output directory
   * @param options - Generation/search options
   * @returns Generated or stock asset, or null if both fail
   */
  async generateOrSearch(
    prompt: string,
    searchQuery: string,
    outputDir: string,
    options: {
      duration?: number;
      width?: number;
      height?: number;
      searchOptions?: VisualSearchOptions;
    } = {}
  ): Promise<{
    asset: VisualAsset | null;
    source: 'generated' | 'stock' | 'none';
    localPath?: string;
    generationResult?: GenerationResult;
  }> {
    const generationAvailable = await this.checkGenerationAvailable();

    // Try generation first if available and preferred
    if (generationAvailable && this.config.preferGeneration) {
      logger.info({ prompt }, 'Attempting AI video generation');

      for (let attempt = 0; attempt < (this.config.maxGenerationAttempts || 1); attempt++) {
        const result = await this.generator.generate(prompt, outputDir, {
          duration: options.duration,
          width: options.width,
          height: options.height,
        });

        if (result.success && result.output_path) {
          logger.info(
            { path: result.output_path, elapsed: result.elapsed_seconds },
            'AI generation succeeded'
          );

          // Create a pseudo-asset for the generated video
          const asset: VisualAsset = {
            id: `gen_${Date.now()}`,
            type: 'video',
            url: result.output_path, // Local path
            previewUrl: result.output_path,
            width: options.width || 720,
            height: options.height || 1280,
            duration: result.duration,
            source: 'local_gen',
            license: 'generated',
            attribution: 'AI Generated',
          };

          return {
            asset,
            source: 'generated',
            localPath: result.output_path,
            generationResult: result,
          };
        }

        logger.warn(
          { attempt: attempt + 1, error: result.error },
          'Generation attempt failed'
        );
      }

      logger.warn('All generation attempts failed, falling back to stock');
    }

    // Fall back to stock footage
    const searchOptions: VisualSearchOptions = {
      query: searchQuery,
      type: 'video',
      orientation: options.height && options.height > (options.width || 720) ? 'portrait' : 'landscape',
      minDuration: options.duration ? options.duration * 0.5 : undefined,
      ...options.searchOptions,
    };

    const searchResult = await this.fallback.search(searchOptions);

    if (searchResult.assets.length > 0) {
      const asset = searchResult.assets[0];
      logger.info({ assetId: asset.id, source: this.fallback.name }, 'Using stock footage');

      return {
        asset,
        source: 'stock',
      };
    }

    logger.warn('No stock footage found either');
    return {
      asset: null,
      source: 'none',
    };
  }
}

export function createMixedVisualProvider(
  config: MixedProviderConfig
): MixedVisualProvider {
  return new MixedVisualProvider(config);
}
