/**
 * Visual QA Validator
 *
 * Validates visual assets before they enter the edit pipeline.
 * Checks for:
 * - File existence and readability
 * - Valid video/image format
 * - Minimum duration for videos
 * - Decodability
 * - Re-encodes if needed for compatibility
 */

import { existsSync, statSync, unlinkSync } from 'fs';
import { resolve, dirname, basename, extname } from 'path';
import { probe, runFFmpeg } from '../ffmpeg.js';
import { logger } from '../logger.js';
import { VisualQAConfig } from '../../core/blueprint/schema.js';

export interface ValidationResult {
  valid: boolean;
  originalPath: string;
  normalizedPath?: string;
  errors: string[];
  warnings: string[];
  metadata?: {
    duration?: number;
    width?: number;
    height?: number;
    fps?: number;
    codec?: string;
    hasAudio?: boolean;
  };
}

export interface VisualQAOptions {
  targetResolution?: { width: number; height: number };
  targetFps?: number;
  targetCodec?: 'h264' | 'h265';
  reencodeIfNeeded?: boolean;
  minDuration?: number;
  maxDuration?: number;
}

/**
 * Validate a single visual asset
 */
export async function validateVisualAsset(
  assetPath: string,
  assetType: 'video' | 'image',
  options: VisualQAOptions = {}
): Promise<ValidationResult> {
  const result: ValidationResult = {
    valid: false,
    originalPath: assetPath,
    errors: [],
    warnings: [],
  };

  // Check file exists
  if (!existsSync(assetPath)) {
    result.errors.push(`File does not exist: ${assetPath}`);
    return result;
  }

  // Check file size
  try {
    const stats = statSync(assetPath);
    if (stats.size === 0) {
      result.errors.push('File is empty');
      return result;
    }
  } catch (error) {
    result.errors.push(`Cannot read file stats: ${error}`);
    return result;
  }

  // Probe the file
  try {
    const probeResult = await probe(assetPath);

    // Extract metadata
    const videoStream = probeResult.streams.find((s) => s.codecType === 'video');
    const audioStream = probeResult.streams.find((s) => s.codecType === 'audio');

    if (!videoStream) {
      result.errors.push('No video stream found');
      return result;
    }

    result.metadata = {
      duration: probeResult.format.duration,
      width: videoStream.width,
      height: videoStream.height,
      fps: videoStream.frameRate || 30,
      codec: videoStream.codecName,
      hasAudio: !!audioStream,
    };

    // Validate for video assets
    if (assetType === 'video') {
      // Check duration
      if (!result.metadata.duration || result.metadata.duration <= 0) {
        result.errors.push('Invalid or zero duration');
        return result;
      }

      if (options.minDuration && result.metadata.duration < options.minDuration) {
        result.warnings.push(`Duration ${result.metadata.duration}s below minimum ${options.minDuration}s`);
      }

      if (options.maxDuration && result.metadata.duration > options.maxDuration) {
        result.warnings.push(`Duration ${result.metadata.duration}s exceeds maximum ${options.maxDuration}s`);
      }

      // Check if re-encoding is needed
      const needsReencode = checkNeedsReencode(result.metadata, options);

      if (needsReencode && options.reencodeIfNeeded) {
        const normalized = await normalizeVideo(assetPath, options);
        if (normalized) {
          result.normalizedPath = normalized;
          result.warnings.push('Asset was re-encoded for compatibility');
        } else {
          result.errors.push('Failed to re-encode asset');
          return result;
        }
      }
    }

    result.valid = result.errors.length === 0;
    return result;
  } catch (error) {
    result.errors.push(`Probe failed: ${error}`);
    return result;
  }
}

/**
 * Check if video needs re-encoding for compatibility
 */
function checkNeedsReencode(
  metadata: ValidationResult['metadata'],
  options: VisualQAOptions
): boolean {
  if (!metadata) return false;

  // Check codec
  const targetCodec = options.targetCodec || 'h264';
  const codecMap: Record<string, string[]> = {
    h264: ['h264', 'avc1', 'avc'],
    h265: ['hevc', 'h265', 'hev1'],
  };

  const acceptableCodecs = codecMap[targetCodec] || ['h264'];
  if (metadata.codec && !acceptableCodecs.includes(metadata.codec.toLowerCase())) {
    return true;
  }

  // Check frame rate (allow some tolerance)
  const targetFps = options.targetFps || 30;
  if (metadata.fps && Math.abs(metadata.fps - targetFps) > 1) {
    return true;
  }

  // Check resolution if target is specified
  if (options.targetResolution) {
    if (
      metadata.width !== options.targetResolution.width ||
      metadata.height !== options.targetResolution.height
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Normalize a video to target specs
 */
async function normalizeVideo(
  inputPath: string,
  options: VisualQAOptions
): Promise<string | null> {
  const dir = dirname(inputPath);
  const ext = extname(inputPath);
  const name = basename(inputPath, ext);
  const outputPath = resolve(dir, `${name}_normalized.mp4`);

  const targetFps = options.targetFps || 30;
  const targetCodec = options.targetCodec === 'h265' ? 'libx265' : 'libx264';

  try {
    const outputOptions: string[] = [
      '-r', String(targetFps),
      '-c:v', targetCodec,
      '-preset', 'fast',
      '-crf', '23',
      '-pix_fmt', 'yuv420p',
      '-an', // Remove audio for visual clips
    ];

    // Add scaling if target resolution specified
    if (options.targetResolution) {
      const { width, height } = options.targetResolution;
      outputOptions.push(
        '-vf',
        `scale=${width}:${height}:force_original_aspect_ratio=decrease,pad=${width}:${height}:(ow-iw)/2:(oh-ih)/2`
      );
    }

    await runFFmpeg({
      inputs: [{ path: inputPath }],
      outputs: [{ path: outputPath, options: outputOptions }],
    });

    // Verify the output
    if (existsSync(outputPath)) {
      const stats = statSync(outputPath);
      if (stats.size > 0) {
        return outputPath;
      }
      unlinkSync(outputPath);
    }

    return null;
  } catch (error) {
    logger.error({ error, inputPath }, 'Failed to normalize video');
    if (existsSync(outputPath)) {
      unlinkSync(outputPath);
    }
    return null;
  }
}

/**
 * Batch validate multiple assets
 */
export async function validateVisualAssets(
  assets: Array<{ path: string; type: 'video' | 'image' }>,
  options: VisualQAOptions = {}
): Promise<Map<string, ValidationResult>> {
  const results = new Map<string, ValidationResult>();

  for (const asset of assets) {
    const result = await validateVisualAsset(asset.path, asset.type, options);
    results.set(asset.path, result);
  }

  return results;
}

/**
 * Create a VisualQA validator with config
 */
export class VisualQAValidator {
  private config: VisualQAConfig;
  private options: VisualQAOptions;

  constructor(config: VisualQAConfig, resolution?: { width: number; height: number }) {
    this.config = config;
    this.options = {
      targetResolution: resolution,
      targetFps: config.targetFps,
      targetCodec: config.targetCodec,
      reencodeIfNeeded: config.reencodeIfNeeded,
    };
  }

  async validate(
    assetPath: string,
    assetType: 'video' | 'image'
  ): Promise<ValidationResult> {
    if (!this.config.enabled) {
      return {
        valid: true,
        originalPath: assetPath,
        errors: [],
        warnings: ['QA validation disabled'],
      };
    }

    return validateVisualAsset(assetPath, assetType, this.options);
  }

  async validateAll(
    assets: Array<{ path: string; type: 'video' | 'image' }>
  ): Promise<Map<string, ValidationResult>> {
    if (!this.config.enabled) {
      const results = new Map<string, ValidationResult>();
      for (const asset of assets) {
        results.set(asset.path, {
          valid: true,
          originalPath: asset.path,
          errors: [],
          warnings: ['QA validation disabled'],
        });
      }
      return results;
    }

    return validateVisualAssets(assets, this.options);
  }
}

export function createVisualQAValidator(
  config: VisualQAConfig,
  resolution?: { width: number; height: number }
): VisualQAValidator {
  return new VisualQAValidator(config, resolution);
}
