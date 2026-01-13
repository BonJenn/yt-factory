/**
 * Runway AI Video Generation Provider
 *
 * Uses Runway's API for video generation.
 * - gen4_turbo: Image-to-video, 5 credits/sec (~$0.50/10sec) - requires first frame image
 * - veo3.1: Text-to-video, 320 credits/8sec (~$3.20/video) - expensive!
 *
 * For gen4_turbo, we use DALL-E to generate the first frame image (~$0.04),
 * giving us a static starting point for more controllable animation.
 *
 * @see https://docs.dev.runwayml.com/
 */

import { mkdirSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { randomBytes } from 'crypto';
import OpenAI from 'openai';
import {
  VisualProvider,
  VisualSearchOptions,
  VisualSearchResult,
  VisualAsset,
  VisualDownloadResult,
} from '../interfaces/visual.js';
import { logger } from '../../utils/logger.js';
import { getEnv } from '../../utils/config.js';

export interface RunwayProviderConfig {
  /** Runway API key */
  apiKey: string;
  /** Video model: 'veo3.1' (text-to-video), 'veo3.1_fast', 'veo3', or 'gen4_turbo' (image-to-video) */
  videoModel?: string;
  /** Image model for generating first frames (only used with gen4_turbo) */
  imageModel?: string;
  /** Default video duration in seconds (4, 6, 8 for veo3.1, or 5, 10 for gen4_turbo) */
  duration?: 4 | 5 | 6 | 8 | 10;
  /** Aspect ratio */
  aspectRatio?: '16:9' | '9:16' | '1:1';
  /** Timeout in milliseconds */
  timeoutMs?: number;
  /** Base URL */
  baseUrl?: string;
}

export interface RunwayGenerationResult {
  success: boolean;
  videoUrl: string | null;
  localPath: string | null;
  duration: number;
  cost: number;
  error: string | null;
  taskId?: string;
}

const API_VERSION = '2024-11-06';

export class RunwayVisualProvider implements VisualProvider {
  readonly name = 'runway';
  private config: Required<RunwayProviderConfig>;
  private activeGenerations = 0;
  private maxConcurrent = 3;

  constructor(config: RunwayProviderConfig) {
    if (!config.apiKey) {
      throw new Error('Runway provider requires API key (RUNWAY_API_KEY)');
    }

    this.config = {
      apiKey: config.apiKey,
      videoModel: config.videoModel || 'gen4_turbo',
      imageModel: config.imageModel || 'gen4_image_turbo',
      duration: config.duration || 10,
      aspectRatio: config.aspectRatio || '16:9',
      timeoutMs: config.timeoutMs || 300000, // 5 minutes
      baseUrl: config.baseUrl || 'https://api.dev.runwayml.com',
    };

    logger.info({
      videoModel: this.config.videoModel,
      imageModel: this.config.imageModel,
      baseUrl: this.config.baseUrl,
    }, 'Runway provider initialized');
  }

  private getHeaders(): Record<string, string> {
    return {
      'Authorization': `Bearer ${this.config.apiKey}`,
      'X-Runway-Version': API_VERSION,
      'Content-Type': 'application/json',
    };
  }

  async search(_options: VisualSearchOptions): Promise<VisualSearchResult> {
    return {
      assets: [],
      totalResults: 0,
      page: 1,
      perPage: 0,
      hasMore: false,
    };
  }

  async download(asset: VisualAsset, outputDir: string): Promise<VisualDownloadResult> {
    if (asset.url.startsWith('http')) {
      const localPath = await this.downloadVideo(asset.url, outputDir);
      return {
        localPath,
        asset,
        downloadedAt: new Date().toISOString(),
      };
    }
    throw new Error('Invalid asset URL');
  }

  async getAssetById(_id: string, _type: 'video' | 'image'): Promise<VisualAsset | null> {
    return null;
  }

  /**
   * Generate a video from a text prompt.
   *
   * For gen4_turbo: Generate still image with DALL-E, then animate with Runway
   * For veo3.1 models: Uses text_to_video endpoint directly (expensive!)
   */
  async generateFromSegment(
    segmentText: string,
    visualKeywords: string[],
    outputDir: string,
    options: {
      duration?: 4 | 5 | 6 | 8 | 10;
      aspectRatio?: '16:9' | '9:16' | '1:1';
      negativePrompt?: string;
    } = {}
  ): Promise<RunwayGenerationResult> {
    if (this.activeGenerations >= this.maxConcurrent) {
      await this.waitForSlot();
    }

    this.activeGenerations++;

    try {
      const prompt = this.buildPrompt(segmentText, visualKeywords);
      const aspectRatio = options.aspectRatio || this.config.aspectRatio;
      const duration = options.duration || this.config.duration;

      logger.info({ prompt, duration, aspectRatio, model: this.config.videoModel }, 'Starting Runway generation');

      mkdirSync(outputDir, { recursive: true });

      // Use different workflow based on model
      if (this.isVeoModel()) {
        // veo3.1: Direct text-to-video (expensive: ~$3.20 per video)
        const vduration = duration === 10 ? 8 : (duration || 8); // veo only supports 4, 6, 8
        const taskId = await this.createTextToVideoTask(prompt, vduration, aspectRatio);
        const result = await this.pollTaskCompletion(taskId);

        if (!result.success || !result.videoUrl) {
          return {
            success: false,
            videoUrl: null,
            localPath: null,
            duration: 0,
            cost: this.calculateVeoCost(vduration),
            error: result.error || 'Video generation failed',
            taskId,
          };
        }

        const localPath = await this.downloadVideo(result.videoUrl, outputDir);
        return {
          success: true,
          videoUrl: result.videoUrl,
          localPath,
          duration: vduration,
          cost: this.calculateVeoCost(vduration),
          error: null,
          taskId,
        };
      } else {
        // gen4_turbo: DALL-E image + Runway animation (cheap: ~$0.44 per video)
        logger.info('Generating first frame with DALL-E...');
        const imageUrl = await this.generateDallEImage(prompt, aspectRatio);

        if (!imageUrl) {
          return {
            success: false,
            videoUrl: null,
            localPath: null,
            duration: 0,
            cost: 0.04, // DALL-E cost
            error: 'Failed to generate first frame image with DALL-E',
          };
        }

        logger.info({ imageUrl }, 'Animating image with gen4_turbo...');
        const taskId = await this.createImageToVideoTask(imageUrl, prompt, duration, aspectRatio);
        const result = await this.pollTaskCompletion(taskId);

        if (!result.success || !result.videoUrl) {
          return {
            success: false,
            videoUrl: null,
            localPath: null,
            duration: 0,
            cost: 0.04 + this.calculateGen4Cost(duration),
            error: result.error || 'Video generation failed',
            taskId,
          };
        }

        const localPath = await this.downloadVideo(result.videoUrl, outputDir);
        return {
          success: true,
          videoUrl: result.videoUrl,
          localPath,
          duration,
          cost: 0.04 + this.calculateGen4Cost(duration),
          error: null,
          taskId,
        };
      }
    } finally {
      this.activeGenerations--;
    }
  }

  private isVeoModel(): boolean {
    return this.config.videoModel.startsWith('veo');
  }

  /**
   * Generate a still image using OpenAI DALL-E.
   * Returns the URL of the generated image.
   */
  private async generateDallEImage(prompt: string, aspectRatio: string): Promise<string | null> {
    try {
      const openai = new OpenAI({ apiKey: getEnv('OPENAI_API_KEY') });

      // DALL-E 3 size options: 1024x1024, 1792x1024, 1024x1792
      const size = aspectRatio === '9:16' ? '1024x1792' as const :
                   aspectRatio === '1:1' ? '1024x1024' as const :
                   '1792x1024' as const; // 16:9

      const response = await openai.images.generate({
        model: 'dall-e-3',
        prompt: prompt,
        n: 1,
        size,
        quality: 'standard',
      });

      const imageUrl = response.data[0]?.url;
      if (!imageUrl) {
        logger.error('DALL-E returned no image URL');
        return null;
      }

      logger.info({ size }, 'DALL-E image generated');
      return imageUrl;
    } catch (error) {
      logger.error({ error }, 'DALL-E image generation failed');
      return null;
    }
  }

  /**
   * Create an image-to-video task using gen4_turbo.
   */
  private async createImageToVideoTask(
    imageUrl: string,
    prompt: string,
    duration: number,
    aspectRatio: string
  ): Promise<string> {
    const ratio = this.aspectRatioToResolution(aspectRatio);

    const response = await fetch(`${this.config.baseUrl}/v1/image_to_video`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        model: this.config.videoModel,
        promptImage: imageUrl,
        promptText: prompt + '. Subtle gentle motion only, keep camera static.',
        ratio,
        duration,
      }),
    });

    const responseText = await response.text();

    if (!response.ok) {
      logger.error({ status: response.status, error: responseText }, 'Image-to-video task creation failed');
      throw new Error(`Failed to create image-to-video task: ${response.status} ${responseText}`);
    }

    let data: { id: string };
    try {
      data = JSON.parse(responseText);
    } catch {
      throw new Error(`Invalid response: ${responseText}`);
    }

    logger.info({ taskId: data.id }, 'Image-to-video task created');
    return data.id;
  }

  /**
   * Generate a still image from text prompt.
   * Uses text_to_image endpoint with empty referenceImages array for pure text generation.
   */
  private async generateImage(prompt: string, aspectRatio: string): Promise<string | null> {
    const ratio = this.aspectRatioToResolution(aspectRatio);

    // Use text_to_image endpoint - referenceImages can be empty array for pure text generation
    const response = await fetch(`${this.config.baseUrl}/v1/text_to_image`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        model: this.config.imageModel,
        promptText: prompt,
        ratio,
        referenceImages: [],  // Empty array for pure text-to-image
      }),
    });

    if (!response.ok) {
      const errorText = await response.text();
      logger.error({ status: response.status, error: errorText }, 'Image generation failed');
      return null;
    }

    const data = await response.json() as { id: string };
    return this.pollImageCompletion(data.id);
  }

  /**
   * Poll for image generation completion.
   */
  private async pollImageCompletion(taskId: string): Promise<string | null> {
    const startTime = Date.now();
    const pollInterval = 2000;

    while (Date.now() - startTime < this.config.timeoutMs) {
      const response = await fetch(`${this.config.baseUrl}/v1/tasks/${taskId}`, {
        headers: this.getHeaders(),
      });

      if (!response.ok) {
        await this.sleep(pollInterval);
        continue;
      }

      const data = await response.json() as {
        status: string;
        output?: string[];
        failure?: string;
      };

      if (data.status === 'SUCCEEDED' && data.output?.[0]) {
        return data.output[0];
      }

      if (data.status === 'FAILED') {
        logger.error({ taskId, failure: data.failure }, 'Image task failed');
        return null;
      }

      await this.sleep(pollInterval);
    }

    return null;
  }

  /**
   * Create a text-to-video generation task.
   * Uses the text_to_video endpoint with veo3.1 model.
   */
  private async createTextToVideoTask(
    prompt: string,
    duration: number,
    aspectRatio: string
  ): Promise<string> {
    const ratio = this.aspectRatioToResolution(aspectRatio);

    const response = await fetch(`${this.config.baseUrl}/v1/text_to_video`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        model: this.config.videoModel,
        promptText: prompt + '. Subtle gentle motion, atmospheric, cinematic.',
        ratio,
        duration,
      }),
    });

    const responseText = await response.text();

    if (!response.ok) {
      logger.error({ status: response.status, error: responseText }, 'Text-to-video task creation failed');
      throw new Error(`Failed to create text-to-video task: ${response.status} ${responseText}`);
    }

    let data: { id: string };
    try {
      data = JSON.parse(responseText);
    } catch {
      throw new Error(`Invalid response: ${responseText}`);
    }

    logger.info({ taskId: data.id }, 'Text-to-video task created');
    return data.id;
  }

  /**
   * Create a video generation task from an image.
   */
  private async createVideoTask(
    imageUrl: string,
    prompt: string,
    duration: number,
    aspectRatio: string
  ): Promise<string> {
    const ratio = this.aspectRatioToResolution(aspectRatio);

    const response = await fetch(`${this.config.baseUrl}/v1/image_to_video`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        model: this.config.videoModel,
        promptImage: imageUrl,
        promptText: prompt + '. Subtle gentle motion, atmospheric, cinematic.',
        ratio,
        duration,
      }),
    });

    const responseText = await response.text();

    if (!response.ok) {
      logger.error({ status: response.status, error: responseText }, 'Video task creation failed');
      throw new Error(`Failed to create video task: ${response.status} ${responseText}`);
    }

    let data: { id: string };
    try {
      data = JSON.parse(responseText);
    } catch {
      throw new Error(`Invalid response: ${responseText}`);
    }

    logger.info({ taskId: data.id }, 'Video task created');
    return data.id;
  }

  /**
   * Poll for video task completion.
   */
  private async pollTaskCompletion(taskId: string): Promise<{
    success: boolean;
    videoUrl: string | null;
    error: string | null;
  }> {
    const startTime = Date.now();
    const pollInterval = 5000;

    while (Date.now() - startTime < this.config.timeoutMs) {
      const response = await fetch(`${this.config.baseUrl}/v1/tasks/${taskId}`, {
        headers: this.getHeaders(),
      });

      if (!response.ok) {
        const errorText = await response.text();
        logger.warn({ status: response.status, error: errorText }, 'Task poll failed');
        await this.sleep(pollInterval);
        continue;
      }

      const data = await response.json() as {
        status: string;
        output?: string[];
        failure?: string;
        failureCode?: string;
      };

      logger.debug({ taskId, status: data.status }, 'Task status');

      if (data.status === 'SUCCEEDED' && data.output?.[0]) {
        return {
          success: true,
          videoUrl: data.output[0],
          error: null,
        };
      }

      if (data.status === 'FAILED') {
        return {
          success: false,
          videoUrl: null,
          error: data.failure || data.failureCode || 'Generation failed',
        };
      }

      // Still processing
      await this.sleep(pollInterval);
    }

    return {
      success: false,
      videoUrl: null,
      error: `Timed out after ${this.config.timeoutMs}ms`,
    };
  }

  /**
   * Download video to local path.
   */
  private async downloadVideo(url: string, outputDir: string): Promise<string> {
    const response = await fetch(url);

    if (!response.ok) {
      throw new Error(`Failed to download video: ${response.status}`);
    }

    const buffer = await response.arrayBuffer();
    const fileName = `runway_${randomBytes(6).toString('hex')}.mp4`;
    const localPath = resolve(outputDir, fileName);

    writeFileSync(localPath, Buffer.from(buffer));
    logger.debug({ localPath, size: buffer.byteLength }, 'Video downloaded');

    return localPath;
  }

  private buildPrompt(text: string, keywords: string[]): string {
    let prompt = keywords.length > 0
      ? keywords.join(', ') + '. '
      : '';

    prompt += text;

    // Add quality modifiers for ambient content - STATIC CAMERA is critical for seamless looping
    // CRITICAL: Explicit instructions to NOT show cameras or equipment
    prompt += '. First person POV looking out window from inside room. Steady still frame, no motion, fixed perspective. Cozy atmosphere, warm lighting, cinematic, high quality, peaceful. IMPORTANT: Do NOT show any cameras, tripods, photography equipment, filming equipment, or studio equipment in the image. The viewer is INSIDE the room looking out, not outside looking at equipment.';

    if (prompt.length > 1200) {
      prompt = prompt.substring(0, 1197) + '...';
    }

    return prompt;
  }

  private aspectRatioToResolution(aspectRatio: string): string {
    switch (aspectRatio) {
      case '9:16': return '720:1280';
      case '1:1': return '1080:1080';
      case '16:9':
      default: return '1280:720';
    }
  }

  private calculateImageCost(aspectRatio: string): number {
    // gen4_image_turbo: 2 credits per image
    return 0.02; // $0.01 per credit × 2 credits
  }

  private calculateVideoCost(duration: number): number {
    // gen4_turbo: 5 credits per second
    return duration * 0.05; // $0.01 per credit × 5 credits/sec
  }

  private calculateGen4Cost(duration: number): number {
    // gen4_turbo: 5 credits per second = $0.05/sec
    return duration * 0.05;
  }

  private calculateVeoCost(duration: number): number {
    // veo3.1: ~320 credits per 8 seconds = 40 credits/sec = $0.40/sec
    return duration * 0.40;
  }

  private async waitForSlot(): Promise<void> {
    while (this.activeGenerations >= this.maxConcurrent) {
      await this.sleep(1000);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

export function createRunwayProvider(config: RunwayProviderConfig): RunwayVisualProvider {
  return new RunwayVisualProvider(config);
}
