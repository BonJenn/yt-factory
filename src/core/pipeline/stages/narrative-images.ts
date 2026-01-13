/**
 * Narrative Images Stage
 *
 * Generates AI images for each segment of the narrative script.
 * Uses image generation providers (DALL-E, Midjourney, etc.) to create
 * visuals that match the script content and mood.
 */

import { resolve } from 'path';
import { mkdirSync, writeFileSync, existsSync } from 'fs';
import { logger } from '../../../utils/logger.js';
import {
  ScriptOutput,
  NarrativeImagesConfig,
  GeneratedImage,
} from '../../blueprint/schema-narrative.js';

export interface ImageProvider {
  name: string;
  generateImage(prompt: string, options: ImageGenerationOptions): Promise<ImageResult>;
}

export interface ImageGenerationOptions {
  width?: number;
  height?: number;
  style?: string;
  quality?: 'standard' | 'hd';
  negativePrompt?: string;
}

export interface ImageResult {
  buffer: Buffer;
  url?: string;
  revisedPrompt?: string;
  cost?: number;
}

export interface NarrativeImagesInput {
  jobId: string;
  script: ScriptOutput;
  imagesConfig: NarrativeImagesConfig;
  outputDir: string;
  /** Visual style from script for continuity across all images */
  visualStyle?: string;
}

export interface NarrativeImagesOutput {
  images: GeneratedImage[];
  totalCost: number;
}

/**
 * Build an enhanced prompt for image generation based on segment content
 */
function buildImagePrompt(
  basePrompt: string,
  mood: string,
  style: string,
  stylePrefix: string,
  visualStyle?: string
): string {
  // Mood-specific enhancements
  const moodEnhancements: Record<string, string> = {
    tense: 'high contrast, dramatic shadows, moody atmosphere',
    suspenseful: 'dim lighting, mysterious atmosphere, cinematic composition',
    mysterious: 'fog, shadows, ethereal lighting, enigmatic mood',
    dramatic: 'intense lighting, bold composition, emotional impact',
    sad: 'muted colors, soft lighting, melancholic atmosphere',
    eerie: 'unsettling atmosphere, dark tones, ominous shadows',
    neutral: 'balanced lighting, clear composition',
    dark: 'low-key lighting, deep shadows, noir aesthetic',
    hopeful: 'warm lighting, soft glow, uplifting atmosphere',
    chilling: 'cold color palette, stark lighting, foreboding',
    somber: 'subdued colors, gentle shadows, reflective mood',
    intriguing: 'mysterious lighting, interesting composition, thought-provoking',
    enigmatic: 'ambiguous atmosphere, shadowy, puzzling mood',
    disturbing: 'uncomfortable shadows, uneasy composition, unsettling',
    speculative: 'dreamlike quality, uncertain atmosphere',
    puzzling: 'complex composition, layered elements, mysterious',
    reflective: 'contemplative lighting, calm atmosphere',
    engaging: 'inviting composition, warm undertones',
    inviting: 'welcoming atmosphere, accessible composition',
    haunting: 'ghostly atmosphere, lingering shadows, memorable',
    anxious: 'unsettled composition, tension in lighting',
  };

  // Style-specific enhancements
  const styleEnhancements: Record<string, string> = {
    cinematic: 'cinematic composition, film grain, movie still, 35mm photography',
    documentary: 'documentary style, realistic, journalistic photo',
    noir: 'film noir style, black and white, high contrast shadows',
    vintage: 'vintage photograph, retro aesthetic, aged film look',
    modern: 'modern digital photography, clean, sharp details',
    artistic: 'artistic interpretation, stylized, painterly qualities',
  };

  const moodText = moodEnhancements[mood.toLowerCase()] || moodEnhancements.neutral;
  const styleText = styleEnhancements[style.toLowerCase()] || styleEnhancements.cinematic;

  // Combine all elements, with visual style taking priority for consistency
  const enhancedPrompt = [
    stylePrefix,
    visualStyle ? `[Visual Style: ${visualStyle}]` : '',
    basePrompt,
    moodText,
    styleText,
    // Allow human figures but avoid identifiable faces for legal reasons
    'people shown as silhouettes or from behind, no direct faces, no text, no watermarks, no logos',
  ].filter(Boolean).join(', ');

  return enhancedPrompt;
}

/**
 * Generate negative prompt based on content style
 */
function buildNegativePrompt(style: string): string {
  const baseNegative = [
    'text',
    'watermark',
    'logo',
    'signature',
    'blurry',
    'low quality',
    'distorted',
    'disfigured',
    'bad anatomy',
    'extra limbs',
    'cartoon',
    'anime',
  ];

  // Style-specific negatives
  const styleNegatives: Record<string, string[]> = {
    cinematic: ['amateur', 'snapshot', 'phone photo'],
    documentary: ['fantasy', 'surreal', 'stylized'],
    noir: ['color', 'bright', 'cheerful'],
    vintage: ['modern', 'digital', 'HDR'],
    modern: ['vintage', 'old', 'retro'],
    artistic: ['photorealistic', 'stock photo'],
  };

  const extras = styleNegatives[style.toLowerCase()] || [];
  return [...baseNegative, ...extras].join(', ');
}

/**
 * Run narrative images stage to generate visuals for each segment
 */
export async function runNarrativeImagesStage(
  input: NarrativeImagesInput,
  imageProvider: ImageProvider
): Promise<NarrativeImagesOutput> {
  const { jobId, script, imagesConfig, outputDir, visualStyle } = input;

  // Use visual style from input, or fall back to script's visual style
  const effectiveVisualStyle = visualStyle || script.visualStyle;

  logger.info(
    { jobId, segments: script.segments.length, provider: imageProvider.name },
    'Starting narrative images stage'
  );

  // Create output directory
  const imagesDir = resolve(outputDir, 'images');
  mkdirSync(imagesDir, { recursive: true });

  const images: GeneratedImage[] = [];
  let totalCost = 0;

  // Generate image for each segment
  for (const segment of script.segments) {
    logger.debug(
      { jobId, segmentId: segment.id, prompt: segment.imagePrompt.substring(0, 50) },
      'Generating image for segment'
    );

    const imagePath = resolve(imagesDir, `segment_${segment.id}.png`);

    // Check if image already exists (for resume capability)
    if (existsSync(imagePath)) {
      logger.debug({ segmentId: segment.id }, 'Using existing image');
      images.push({
        segmentId: segment.id,
        path: imagePath,
        prompt: segment.imagePrompt,
      });
      continue;
    }

    try {
      // Build enhanced prompt with visual style for continuity
      const enhancedPrompt = buildImagePrompt(
        segment.imagePrompt,
        segment.mood,
        imagesConfig.style,
        imagesConfig.stylePrefix || '',
        effectiveVisualStyle
      );

      // Generate the image
      const result = await imageProvider.generateImage(enhancedPrompt, {
        width: imagesConfig.width,
        height: imagesConfig.height,
        quality: imagesConfig.quality,
        negativePrompt: buildNegativePrompt(imagesConfig.style),
      });

      // Write image to file
      writeFileSync(imagePath, result.buffer);

      images.push({
        segmentId: segment.id,
        path: imagePath,
        prompt: segment.imagePrompt,
        revisedPrompt: result.revisedPrompt,
      });

      totalCost += result.cost || 0;

      logger.debug(
        { segmentId: segment.id, cost: result.cost },
        'Segment image generated'
      );
    } catch (error) {
      logger.error({ error, jobId, segmentId: segment.id }, 'Image generation failed');
      throw error;
    }

    // Rate limiting delay between generations
    await new Promise(r => setTimeout(r, 500));
  }

  // Save image manifest
  const manifestPath = resolve(imagesDir, 'manifest.json');
  writeFileSync(manifestPath, JSON.stringify({
    images,
    totalCost,
    config: imagesConfig,
  }, null, 2));

  logger.info(
    { jobId, imageCount: images.length, totalCost },
    'Narrative images stage completed'
  );

  return {
    images,
    totalCost,
  };
}

/**
 * Estimate cost of image generation
 */
export function estimateImagesCost(
  segmentCount: number,
  provider: 'dalle3' | 'dalle2' | 'midjourney',
  quality: 'standard' | 'hd' = 'standard'
): number {
  const pricing: Record<string, Record<string, number>> = {
    dalle3: { standard: 0.04, hd: 0.08 },
    dalle2: { standard: 0.02, hd: 0.02 },
    midjourney: { standard: 0.05, hd: 0.10 },
  };

  const pricePerImage = pricing[provider]?.[quality] || 0.04;
  return segmentCount * pricePerImage;
}
