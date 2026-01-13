/**
 * DALL-E Image Provider
 *
 * Uses OpenAI's DALL-E API for generating narrative images.
 */

import { logger } from '../../utils/logger.js';
import { getEnv } from '../../utils/config.js';
import {
  ImageProvider,
  ImageGenerationOptions,
  ImageResult,
} from '../../core/pipeline/stages/narrative-images.js';

export class DalleImageProvider implements ImageProvider {
  readonly name = 'dalle';
  private apiKey: string;
  private model: 'dall-e-3' | 'dall-e-2';
  private baseUrl = 'https://api.openai.com/v1/images/generations';

  constructor(config?: {
    apiKey?: string;
    model?: 'dall-e-3' | 'dall-e-2';
  }) {
    this.apiKey = config?.apiKey || getEnv('OPENAI_API_KEY');
    this.model = config?.model || 'dall-e-3';
  }

  async generateImage(prompt: string, options: ImageGenerationOptions): Promise<ImageResult> {
    const {
      width = 1792,
      height = 1024,
      quality = 'standard',
    } = options;

    // Map dimensions to DALL-E 3 supported sizes
    const size = this.mapToSupportedSize(width, height);

    const startTime = Date.now();

    // Try original prompt first, fallback to sanitized if content policy blocks it
    let currentPrompt = prompt;
    let attempts = 0;
    const maxAttempts = 2;

    while (attempts < maxAttempts) {
      attempts++;

      try {
        const response = await fetch(this.baseUrl, {
          method: 'POST',
          headers: {
            'Authorization': `Bearer ${this.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: this.model,
            prompt: currentPrompt,
            n: 1,
            size,
            quality: this.model === 'dall-e-3' ? quality : undefined,
            response_format: 'b64_json',
          }),
        });

        if (!response.ok) {
          const errorText = await response.text();

          // Check if it's a content policy violation
          if (errorText.includes('content_policy_violation') && attempts < maxAttempts) {
            logger.warn({ originalPrompt: prompt.substring(0, 100) }, 'Content policy violation, retrying with sanitized prompt');
            // Create a safer, more generic prompt
            currentPrompt = this.sanitizePrompt(prompt);
            continue;
          }

          throw new Error(`DALL-E API error: ${response.status} - ${errorText}`);
        }

      const data = await response.json() as {
        data: Array<{
          b64_json: string;
          revised_prompt?: string;
        }>;
      };

      const imageData = data.data[0];
      const buffer = Buffer.from(imageData.b64_json, 'base64');

      const cost = this.estimateCost(quality as 'standard' | 'hd');

      logger.debug(
        {
          model: this.model,
          size,
          quality,
          durationMs: Date.now() - startTime,
          cost,
        },
        'DALL-E image generated'
      );

      return {
        buffer,
        revisedPrompt: imageData.revised_prompt,
        cost,
      };
    } catch (error) {
      logger.error({ error, prompt: prompt.substring(0, 100) }, 'DALL-E generation failed');
      throw error;
    }
  }

  // Should never reach here, but TypeScript needs this
  throw new Error('DALL-E generation failed after all attempts');
  }

  /**
   * Sanitize prompt to remove content that may violate DALL-E's content policy
   * Returns a generic atmospheric prompt that should always pass
   */
  private sanitizePrompt(prompt: string): string {
    // Extract any location/setting hints from original prompt for context
    const locationPatterns = [
      /(mountain|forest|snow|cabin|tent|pass|trail|wilderness)/gi,
      /(russia|siberia|ural|soviet|northern)/gi,
      /(night|dark|cold|winter|frozen)/gi,
      /(mysterious|eerie|haunting|abandoned)/gi,
      /(1959|1950s|vintage|historical)/gi,
    ];

    const extractedTerms: string[] = [];
    for (const pattern of locationPatterns) {
      const matches = prompt.match(pattern);
      if (matches) {
        extractedTerms.push(...matches.slice(0, 2)); // Take max 2 matches per category
      }
    }

    // Build a safe atmospheric prompt
    const safeContext = extractedTerms.length > 0
      ? extractedTerms.slice(0, 5).join(' ')
      : 'remote wilderness winter night';

    const sanitized = `Cinematic photograph, moody lighting, film grain, dark atmosphere, ${safeContext} landscape, fog, dramatic sky, documentary cinematography style, no people, atmospheric wide shot`;

    logger.debug({ original: prompt.substring(0, 50), sanitized: sanitized.substring(0, 50) }, 'Prompt sanitized to safe atmospheric version');

    return sanitized;
  }

  /**
   * Map requested dimensions to DALL-E supported sizes
   */
  private mapToSupportedSize(width: number, height: number): string {
    // DALL-E 3 supported sizes
    const sizes = {
      '1024x1024': 1024 * 1024,
      '1792x1024': 1792 * 1024,
      '1024x1792': 1024 * 1792,
    };

    // DALL-E 2 supported sizes
    if (this.model === 'dall-e-2') {
      return '1024x1024';
    }

    // For DALL-E 3, pick the closest aspect ratio
    const aspectRatio = width / height;

    if (aspectRatio > 1.5) {
      return '1792x1024'; // Landscape
    } else if (aspectRatio < 0.67) {
      return '1024x1792'; // Portrait
    } else {
      return '1024x1024'; // Square
    }
  }

  /**
   * Estimate cost per image
   */
  private estimateCost(quality: 'standard' | 'hd'): number {
    const pricing = {
      'dall-e-3': { standard: 0.04, hd: 0.08 },
      'dall-e-2': { standard: 0.02, hd: 0.02 },
    };

    return pricing[this.model]?.[quality] || 0.04;
  }
}

export function createDalleImageProvider(config?: {
  apiKey?: string;
  model?: 'dall-e-3' | 'dall-e-2';
}): ImageProvider {
  return new DalleImageProvider(config);
}
