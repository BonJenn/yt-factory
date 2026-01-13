/**
 * Kling AI Video Generation Provider
 *
 * Supports both native Kling API and PiAPI access.
 *
 * Native Kling API:
 * - Uses JWT authentication with access_key + secret_key
 * - Base URL: https://api.klingai.com
 *
 * PiAPI (third-party):
 * - Uses X-API-Key header
 * - Base URL: https://api.piapi.ai
 *
 * @see https://app.klingai.com/global/dev/document-api
 */

import { mkdirSync, existsSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import { randomBytes, createHmac } from 'crypto';
import {
  VisualProvider,
  VisualSearchOptions,
  VisualSearchResult,
  VisualAsset,
  VisualDownloadResult,
} from '../interfaces/visual.js';
import { logger } from '../../utils/logger.js';

export interface KlingProviderConfig {
  /** Access Key (for native Kling API) or API key (for PiAPI) */
  apiKey: string;
  /** Secret Key (required for native Kling API, optional for PiAPI) */
  secretKey?: string;
  /** Model version: 'kling-v1', 'kling-v1-5', 'kling-v2' */
  model?: string;
  /** Quality mode: 'standard' or 'pro' */
  mode?: 'standard' | 'pro';
  /** Default video duration in seconds (5 or 10) */
  duration?: 5 | 10;
  /** Aspect ratio: '16:9', '9:16', '1:1' */
  aspectRatio?: '16:9' | '9:16' | '1:1';
  /** Timeout in milliseconds for generation */
  timeoutMs?: number;
  /** Max concurrent generations */
  maxConcurrent?: number;
  /** Base URL - defaults to native Kling API if secretKey provided */
  baseUrl?: string;
  /** Use PiAPI instead of native Kling API */
  usePiAPI?: boolean;
}

export interface KlingGenerationResult {
  success: boolean;
  videoUrl: string | null;
  localPath: string | null;
  duration: number;
  cost: number;
  error: string | null;
  taskId?: string;
}

interface PiAPITaskResponse {
  code: number;
  message: string;
  data: {
    task_id: string;
    status: 'Pending' | 'Processing' | 'Completed' | 'Failed' | 'Staged';
    output?: {
      video_url?: string;
      works?: Array<{ video?: { url?: string } }>;
    };
    error?: {
      message?: string;
    };
  };
}

export class KlingVisualProvider implements VisualProvider {
  readonly name = 'kling';
  private config: Required<Omit<KlingProviderConfig, 'secretKey'>> & { secretKey?: string };
  private activeGenerations = 0;
  private useNativeAPI: boolean;

  constructor(config: KlingProviderConfig) {
    if (!config.apiKey) {
      throw new Error('Kling provider requires API key');
    }

    // Determine if using native Kling API (has secretKey) or PiAPI
    this.useNativeAPI = !!config.secretKey && !config.usePiAPI;

    const defaultBaseUrl = this.useNativeAPI
      ? 'https://api.klingai.com'
      : 'https://api.piapi.ai';

    this.config = {
      apiKey: config.apiKey,
      secretKey: config.secretKey,
      model: config.model || 'kling-v1-5',
      mode: config.mode || 'standard',
      duration: config.duration || 5,
      aspectRatio: config.aspectRatio || '16:9',
      timeoutMs: config.timeoutMs || 300000, // 5 minutes default
      maxConcurrent: config.maxConcurrent || 3,
      baseUrl: config.baseUrl || defaultBaseUrl,
      usePiAPI: config.usePiAPI || false,
    };

    logger.info({
      useNativeAPI: this.useNativeAPI,
      baseUrl: this.config.baseUrl,
      model: this.config.model,
      mode: this.config.mode,
    }, 'Kling provider initialized');
  }

  /**
   * Generate JWT token for native Kling API authentication.
   */
  private generateJWT(): string {
    if (!this.config.secretKey) {
      throw new Error('Secret key required for native Kling API');
    }

    const header = { alg: 'HS256', typ: 'JWT' };
    const now = Math.floor(Date.now() / 1000);
    const payload = {
      iss: this.config.apiKey,
      exp: now + 1800, // 30 minutes
      nbf: now - 5, // 5 second buffer
    };

    const base64Header = Buffer.from(JSON.stringify(header)).toString('base64url');
    const base64Payload = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const signature = createHmac('sha256', this.config.secretKey)
      .update(`${base64Header}.${base64Payload}`)
      .digest('base64url');

    return `${base64Header}.${base64Payload}.${signature}`;
  }

  /**
   * Get authorization headers based on API type.
   */
  private getAuthHeaders(): Record<string, string> {
    if (this.useNativeAPI) {
      return {
        'Authorization': `Bearer ${this.generateJWT()}`,
        'Content-Type': 'application/json',
      };
    }
    return {
      'x-api-key': this.config.apiKey,
      'Content-Type': 'application/json',
    };
  }

  /**
   * Search is not applicable for generation - returns empty results.
   * Use generateFromSegment() instead.
   */
  async search(_options: VisualSearchOptions): Promise<VisualSearchResult> {
    return {
      assets: [],
      totalResults: 0,
      page: 1,
      perPage: 0,
      hasMore: false,
    };
  }

  /**
   * Download a generated video (already local after generation).
   */
  async download(asset: VisualAsset, outputDir: string): Promise<VisualDownloadResult> {
    // For Kling assets, the URL is the remote video URL
    // We need to download it
    if (asset.url.startsWith('http')) {
      const localPath = await this.downloadVideo(asset.url, outputDir);
      return {
        localPath,
        asset,
        downloadedAt: new Date().toISOString(),
      };
    }

    // Already local
    if (existsSync(asset.url)) {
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
   * Generate a video from a narration segment.
   *
   * @param segmentText - The narration text for this segment
   * @param visualKeywords - Optional keywords for visual guidance
   * @param outputDir - Where to save the generated video
   * @param options - Generation options
   */
  async generateFromSegment(
    segmentText: string,
    visualKeywords: string[],
    outputDir: string,
    options: {
      duration?: 5 | 10;
      aspectRatio?: '16:9' | '9:16' | '1:1';
      mode?: 'standard' | 'pro';
      negativePrompt?: string;
    } = {}
  ): Promise<KlingGenerationResult> {
    // Check concurrent limit
    if (this.activeGenerations >= this.config.maxConcurrent) {
      logger.warn('Max concurrent generations reached, waiting...');
      await this.waitForSlot();
    }

    this.activeGenerations++;

    try {
      // Build optimized prompt from segment
      const prompt = this.buildPromptFromSegment(segmentText, visualKeywords);

      logger.info({ prompt, duration: options.duration || this.config.duration }, 'Starting Kling generation');

      // Create generation task
      const taskId = await this.createGenerationTask(prompt, {
        duration: options.duration || this.config.duration,
        aspectRatio: options.aspectRatio || this.config.aspectRatio,
        mode: options.mode || this.config.mode,
        negativePrompt: options.negativePrompt,
      });

      // Poll for completion
      const result = await this.pollTaskCompletion(taskId);

      if (!result.success || !result.videoUrl) {
        return {
          success: false,
          videoUrl: null,
          localPath: null,
          duration: 0,
          cost: this.calculateCost(options.duration || this.config.duration, options.mode || this.config.mode),
          error: result.error || 'Generation failed',
          taskId,
        };
      }

      // Download the generated video
      mkdirSync(outputDir, { recursive: true });
      const localPath = await this.downloadVideo(result.videoUrl, outputDir);

      const duration = options.duration || this.config.duration;

      return {
        success: true,
        videoUrl: result.videoUrl,
        localPath,
        duration,
        cost: this.calculateCost(duration, options.mode || this.config.mode),
        error: null,
        taskId,
      };
    } finally {
      this.activeGenerations--;
    }
  }

  /**
   * Build an optimized video generation prompt from narration segment.
   */
  private buildPromptFromSegment(segmentText: string, visualKeywords: string[]): string {
    // Extract key visual elements from the narration
    const visualPrompt = this.extractVisualDescription(segmentText);

    // Combine with provided keywords
    const keywords = visualKeywords.length > 0
      ? visualKeywords.join(', ')
      : '';

    // Build cinematic prompt
    let prompt = visualPrompt;

    if (keywords) {
      prompt = `${keywords}. ${prompt}`;
    }

    // Add cinematic quality modifiers
    prompt += '. Cinematic, high quality, smooth motion, professional footage';

    // Limit prompt length (Kling has limits)
    if (prompt.length > 500) {
      prompt = prompt.substring(0, 497) + '...';
    }

    return prompt;
  }

  /**
   * Extract visual description from narration text.
   * Converts spoken narrative into visual scene description.
   */
  private extractVisualDescription(text: string): string {
    // Remove filler words and convert to visual description
    const cleaned = text
      .replace(/\b(um|uh|like|you know|actually|basically|literally)\b/gi, '')
      .replace(/[""]/g, '"')
      .trim();

    // Detect subject matter and create appropriate visual prompt
    const lowerText = cleaned.toLowerCase();

    // Nature/wildlife content
    if (this.containsAny(lowerText, ['animal', 'creature', 'wildlife', 'species', 'predator', 'prey'])) {
      return this.buildNaturePrompt(cleaned);
    }

    // Ocean/marine content
    if (this.containsAny(lowerText, ['ocean', 'sea', 'underwater', 'marine', 'fish', 'coral', 'reef', 'deep'])) {
      return this.buildOceanPrompt(cleaned);
    }

    // Space/astronomy content
    if (this.containsAny(lowerText, ['space', 'star', 'planet', 'galaxy', 'universe', 'cosmic', 'asteroid'])) {
      return this.buildSpacePrompt(cleaned);
    }

    // Science/educational content
    if (this.containsAny(lowerText, ['science', 'experiment', 'research', 'discover', 'study', 'microscope'])) {
      return this.buildSciencePrompt(cleaned);
    }

    // Default: create descriptive scene from text
    return this.buildGenericPrompt(cleaned);
  }

  private containsAny(text: string, keywords: string[]): boolean {
    return keywords.some(kw => text.includes(kw));
  }

  private buildNaturePrompt(text: string): string {
    // Extract animal name if present
    const animals = [
      'octopus', 'tardigrade', 'jellyfish', 'whale', 'dolphin', 'shark',
      'lion', 'tiger', 'elephant', 'eagle', 'owl', 'snake', 'frog',
      'butterfly', 'bee', 'spider', 'crab', 'lobster', 'squid',
    ];

    const foundAnimal = animals.find(a => text.toLowerCase().includes(a));

    if (foundAnimal) {
      return `A ${foundAnimal} in its natural habitat, wildlife documentary style, National Geographic quality`;
    }

    return `Wildlife scene, nature documentary footage, lush natural environment`;
  }

  private buildOceanPrompt(text: string): string {
    const marineLife = ['fish', 'coral', 'shark', 'whale', 'dolphin', 'jellyfish', 'octopus', 'squid'];
    const found = marineLife.find(m => text.toLowerCase().includes(m));

    if (found) {
      return `${found} swimming in deep blue ocean, underwater cinematography, crystal clear water, bioluminescent lighting`;
    }

    return `Underwater ocean scene, deep sea exploration, Blue Planet documentary style`;
  }

  private buildSpacePrompt(text: string): string {
    const spaceObjects = ['star', 'planet', 'galaxy', 'nebula', 'asteroid', 'comet', 'moon', 'sun'];
    const found = spaceObjects.find(s => text.toLowerCase().includes(s));

    if (found) {
      return `${found} in outer space, NASA telescope imagery style, cosmic scale, stunning celestial view`;
    }

    return `Outer space panorama, stars and galaxies, cosmic journey, interstellar cinematography`;
  }

  private buildSciencePrompt(text: string): string {
    return `Scientific visualization, educational documentary style, detailed close-up, microscopic or macro view`;
  }

  private buildGenericPrompt(text: string): string {
    // Extract the first sentence or main concept
    const firstSentence = text.split(/[.!?]/)[0].trim();

    // Keep it visual and descriptive
    if (firstSentence.length > 100) {
      return firstSentence.substring(0, 100) + ', cinematic visualization';
    }

    return `${firstSentence}, documentary style, professional footage`;
  }

  /**
   * Create a generation task via PiAPI.
   */
  private async createGenerationTask(
    prompt: string,
    options: {
      duration: 5 | 10;
      aspectRatio: string;
      mode: 'standard' | 'pro';
      negativePrompt?: string;
    }
  ): Promise<string> {
    let endpoint: string;
    let requestBody: Record<string, unknown>;

    if (this.useNativeAPI) {
      // Native Kling API format
      endpoint = `${this.config.baseUrl}/v1/videos/text2video`;

      // Models that support std/pro modes
      const modelsWithModes = ['kling-v1-6', 'kling-v2-0', 'kling-v2-1'];
      const supportsMode = modelsWithModes.includes(this.config.model);

      requestBody = {
        prompt,
        negative_prompt: options.negativePrompt || 'blurry, low quality, distorted, watermark, text overlay',
        cfg_scale: 0.5,
        duration: String(options.duration),
        model_name: this.config.model,
        aspect_ratio: options.aspectRatio,
        ...(supportsMode && { mode: options.mode === 'standard' ? 'std' : 'pro' }),
      };

      logger.debug({ model: this.config.model, supportsMode }, 'Model config');
    } else {
      // PiAPI format
      const versionMap: Record<string, string> = {
        'kling-v1': '1.0',
        'kling-v1-5': '1.5',
        'kling-v1-6': '1.6',
        'kling-v2': '2.0',
        'kling-v2-1': '2.1',
      };
      const version = versionMap[this.config.model] || '1.5';

      endpoint = `${this.config.baseUrl}/api/v1/task`;
      requestBody = {
        model: 'kling',
        task_type: 'video_generation',
        input: {
          prompt,
          negative_prompt: options.negativePrompt || 'blurry, low quality, distorted, watermark, text overlay',
          cfg_scale: '0.5',
          duration: options.duration,
          aspect_ratio: options.aspectRatio,
          mode: options.mode === 'standard' ? 'std' : 'pro',
          version,
        },
        config: {
          service_mode: 'public',
        },
      };
    }

    logger.debug({ endpoint, requestBody, useNativeAPI: this.useNativeAPI }, 'Sending Kling API request');

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: this.getAuthHeaders(),
      body: JSON.stringify(requestBody),
    });

    const responseText = await response.text();

    if (!response.ok) {
      logger.error({ status: response.status, responseText }, 'Kling API request failed');
      throw new Error(`Kling API request failed: ${response.status} ${responseText}`);
    }

    let data: PiAPITaskResponse;
    try {
      data = JSON.parse(responseText);
    } catch {
      throw new Error(`Failed to parse Kling API response: ${responseText}`);
    }

    // Handle different response formats
    const taskId = data.data?.task_id || (data as unknown as { task_id?: string }).task_id;
    if (!taskId) {
      throw new Error(`No task_id in response: ${responseText}`);
    }

    logger.info({ taskId }, 'Kling task created');
    return taskId;
  }

  /**
   * Poll for task completion.
   */
  private async pollTaskCompletion(taskId: string): Promise<{ success: boolean; videoUrl: string | null; error: string | null }> {
    const startTime = Date.now();
    const pollInterval = 5000; // 5 seconds

    // Different endpoints for native vs PiAPI
    const endpoint = this.useNativeAPI
      ? `${this.config.baseUrl}/v1/videos/text2video/${taskId}`
      : `${this.config.baseUrl}/api/v1/task/${taskId}`;

    while (Date.now() - startTime < this.config.timeoutMs) {
      const response = await fetch(endpoint, {
        method: 'GET',
        headers: this.getAuthHeaders(),
      });

      if (!response.ok) {
        const errorText = await response.text();
        logger.error({ status: response.status, errorText }, 'Failed to check task status');
        throw new Error(`Failed to check task status: ${response.status} ${errorText}`);
      }

      const responseText = await response.text();
      let data: Record<string, unknown>;
      try {
        data = JSON.parse(responseText);
      } catch {
        throw new Error(`Failed to parse status response: ${responseText}`);
      }

      // Handle different response formats
      const status = (data.data as Record<string, unknown>)?.status
        || (data as Record<string, unknown>).task_status
        || (data as Record<string, unknown>).status;

      logger.debug({ taskId, status, data }, 'Task status check');

      // Normalize status values (native API uses different casing)
      const normalizedStatus = String(status).toLowerCase();

      if (normalizedStatus === 'completed' || normalizedStatus === 'succeed') {
        // Extract video URL from different possible locations
        const output = (data.data as Record<string, unknown>)?.output || data.task_result || data.output;
        const outputObj = output as Record<string, unknown> | undefined;
        const works = outputObj?.works as Array<{ video?: { url?: string } }> | undefined;
        const videos = outputObj?.videos as Array<{ url?: string }> | undefined;

        const videoUrl = outputObj?.video_url as string | undefined
          || works?.[0]?.video?.url
          || videos?.[0]?.url
          || null;

        return {
          success: true,
          videoUrl,
          error: null,
        };
      }

      if (normalizedStatus === 'failed' || normalizedStatus === 'fail') {
        const errorMsg = ((data.data as Record<string, unknown>)?.error as Record<string, unknown>)?.message
          || (data as Record<string, unknown>).error_message
          || 'Generation failed';
        return {
          success: false,
          videoUrl: null,
          error: String(errorMsg),
        };
      }

      if (['pending', 'processing', 'staged', 'submitted', 'running'].includes(normalizedStatus)) {
        logger.debug({ taskId, status: normalizedStatus }, 'Generation in progress...');
        await this.sleep(pollInterval);
        continue;
      }

      logger.warn({ taskId, status }, 'Unknown task status');
      await this.sleep(pollInterval);
    }

    return {
      success: false,
      videoUrl: null,
      error: `Generation timed out after ${this.config.timeoutMs}ms`,
    };
  }

  /**
   * Download video from URL to local path.
   */
  private async downloadVideo(url: string, outputDir: string): Promise<string> {
    const response = await fetch(url);

    if (!response.ok) {
      throw new Error(`Failed to download video: ${response.status}`);
    }

    const buffer = await response.arrayBuffer();
    const fileName = `kling_${randomBytes(6).toString('hex')}.mp4`;
    const localPath = resolve(outputDir, fileName);

    writeFileSync(localPath, Buffer.from(buffer));

    logger.debug({ localPath, size: buffer.byteLength }, 'Video downloaded');

    return localPath;
  }

  /**
   * Calculate cost for a generation.
   */
  private calculateCost(duration: 5 | 10, mode: 'standard' | 'pro'): number {
    // PiAPI pricing (approximate)
    if (mode === 'standard') {
      return duration === 5 ? 0.13 : 0.26;
    } else {
      return duration === 5 ? 0.49 : 0.98;
    }
  }

  /**
   * Wait for a generation slot to become available.
   */
  private async waitForSlot(): Promise<void> {
    while (this.activeGenerations >= this.config.maxConcurrent) {
      await this.sleep(1000);
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

/**
 * Factory function to create a Kling provider.
 */
export function createKlingProvider(config: KlingProviderConfig): KlingVisualProvider {
  return new KlingVisualProvider(config);
}

/**
 * Generate visual prompts for all segments in a script.
 * This ensures each video clip matches its narration perfectly.
 */
export function generateSegmentPrompts(
  segments: Array<{ id: string; text: string; visualKeywords?: string[] }>
): Map<string, string> {
  const provider = new KlingVisualProvider({ apiKey: 'dummy' }); // Just for prompt generation
  const prompts = new Map<string, string>();

  for (const segment of segments) {
    const prompt = (provider as any).buildPromptFromSegment(
      segment.text,
      segment.visualKeywords || []
    );
    prompts.set(segment.id, prompt);
  }

  return prompts;
}
