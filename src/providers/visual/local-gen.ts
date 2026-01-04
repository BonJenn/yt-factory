/**
 * Local AI Video Generation Provider
 *
 * Uses Wan2GP or similar models to generate videos locally.
 * Optimized for low-VRAM systems (6GB minimum).
 */

import { spawn } from 'child_process';
import { existsSync, mkdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { randomBytes } from 'crypto';
import {
  VisualProvider,
  VisualProviderConfig,
  VisualSearchOptions,
  VisualSearchResult,
  VisualAsset,
  VisualDownloadResult,
} from '../interfaces/visual.js';
import { logger } from '../../utils/logger.js';

export interface LocalGenProviderConfig {
  /** Path to the generation script */
  generatorScript?: string;
  /** Maximum duration per clip in seconds */
  maxDurationPerClip?: number;
  /** Timeout in seconds for generation */
  timeoutSeconds?: number;
  /** Target width */
  width?: number;
  /** Target height */
  height?: number;
}

export interface GenerationResult {
  success: boolean;
  output_path: string | null;
  duration: number;
  elapsed_seconds?: number;
  error: string | null;
}

export class LocalGenVisualProvider implements VisualProvider {
  readonly name = 'local_gen';
  private config: LocalGenProviderConfig;
  private generatorScript: string;
  private available: boolean | null = null;

  constructor(config: LocalGenProviderConfig = {}) {
    this.config = {
      maxDurationPerClip: config.maxDurationPerClip || 5,
      timeoutSeconds: config.timeoutSeconds || 1800, // 30 minutes
      width: config.width || 720,
      height: config.height || 1280,
      ...config,
    };

    // Default generator script location
    this.generatorScript = config.generatorScript ||
      resolve(process.cwd(), 'scripts', 'generate-video.py');
  }

  /**
   * Check if local generation is available.
   */
  async isAvailable(): Promise<boolean> {
    if (this.available !== null) {
      return this.available;
    }

    try {
      // Check if generator script exists
      if (!existsSync(this.generatorScript)) {
        logger.warn({ script: this.generatorScript }, 'Generator script not found');
        this.available = false;
        return false;
      }

      // Check if Wan2GP is installed
      const wan2gpDir = resolve(process.env.HOME || '~', '.yt-factory', 'wan2gp', 'Wan2GP');
      if (!existsSync(wan2gpDir)) {
        logger.warn('Wan2GP not installed. Run: ./scripts/setup-wan2gp.sh');
        this.available = false;
        return false;
      }

      this.available = true;
      logger.info('Local video generation available');
      return true;
    } catch {
      this.available = false;
      return false;
    }
  }

  /**
   * Search is not applicable for generation - returns empty results.
   * Use generate() instead.
   */
  async search(_options: VisualSearchOptions): Promise<VisualSearchResult> {
    // Generation provider doesn't support search
    // Return empty results - caller should use generate() or fall back to stock
    return {
      assets: [],
      totalResults: 0,
      page: 1,
      perPage: 0,
      hasMore: false,
    };
  }

  /**
   * Generate a video from a prompt.
   */
  async generate(
    prompt: string,
    outputDir: string,
    options: {
      duration?: number;
      width?: number;
      height?: number;
    } = {}
  ): Promise<GenerationResult> {
    const available = await this.isAvailable();
    if (!available) {
      return {
        success: false,
        error: 'Local generation not available. Run: ./scripts/setup-wan2gp.sh',
        output_path: null,
        duration: 0,
      };
    }

    // Ensure output directory exists
    mkdirSync(outputDir, { recursive: true });

    // Generate unique filename
    const id = randomBytes(6).toString('hex');
    const outputPath = resolve(outputDir, `gen_${id}.mp4`);

    const duration = options.duration || this.config.maxDurationPerClip || 5;
    const width = options.width || this.config.width || 720;
    const height = options.height || this.config.height || 1280;

    logger.info({ prompt, duration, width, height }, 'Starting local video generation');

    try {
      const result = await this.runGenerator(prompt, outputPath, duration, width, height);
      return result;
    } catch (error) {
      logger.error({ error }, 'Video generation failed');
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
        output_path: null,
        duration: 0,
      };
    }
  }

  /**
   * Download is not applicable for generation - the video is already local.
   */
  async download(asset: VisualAsset, outputDir: string): Promise<VisualDownloadResult> {
    // For generated assets, the "url" is already the local path
    if (asset.url && existsSync(asset.url)) {
      return {
        localPath: asset.url,
        asset,
        downloadedAt: new Date().toISOString(),
      };
    }

    throw new Error('Generated asset not found');
  }

  /**
   * Get asset by ID - not applicable for generation.
   */
  async getAssetById(_id: string, _type: 'video' | 'image'): Promise<VisualAsset | null> {
    return null;
  }

  /**
   * Run the Python generator script.
   */
  private runGenerator(
    prompt: string,
    outputPath: string,
    duration: number,
    width: number,
    height: number
  ): Promise<GenerationResult> {
    return new Promise((resolve) => {
      const args = [
        this.generatorScript,
        '--prompt', prompt,
        '--output', outputPath,
        '--duration', String(duration),
        '--width', String(width),
        '--height', String(height),
        '--timeout', String(this.config.timeoutSeconds || 1800),
        '--json',
      ];

      logger.debug({ args }, 'Running generator');

      const proc = spawn('python3', args, {
        cwd: dirname(this.generatorScript),
      });

      let stdout = '';
      let stderr = '';

      proc.stdout?.on('data', (data) => {
        stdout += data.toString();
      });

      proc.stderr?.on('data', (data) => {
        stderr += data.toString();
        // Log progress
        const line = data.toString().trim();
        if (line) {
          logger.debug({ progress: line }, 'Generation progress');
        }
      });

      const timeout = setTimeout(() => {
        proc.kill('SIGTERM');
        resolve({
          success: false,
          error: `Generation timed out after ${this.config.timeoutSeconds}s`,
          output_path: null,
          duration: 0,
        });
      }, (this.config.timeoutSeconds || 1800) * 1000);

      proc.on('close', (code) => {
        clearTimeout(timeout);

        if (code === 0) {
          try {
            const result = JSON.parse(stdout.trim());
            resolve(result);
          } catch {
            // Non-JSON output
            if (existsSync(outputPath)) {
              resolve({
                success: true,
                output_path: outputPath,
                duration,
                error: null,
              });
            } else {
              resolve({
                success: false,
                error: stderr || 'Unknown error',
                output_path: null,
                duration: 0,
              });
            }
          }
        } else {
          resolve({
            success: false,
            error: stderr || `Exit code: ${code}`,
            output_path: null,
            duration: 0,
          });
        }
      });

      proc.on('error', (error) => {
        clearTimeout(timeout);
        resolve({
          success: false,
          error: error.message,
          output_path: null,
          duration: 0,
        });
      });
    });
  }
}

export function createLocalGenProvider(
  config?: LocalGenProviderConfig
): LocalGenVisualProvider {
  return new LocalGenVisualProvider(config);
}
