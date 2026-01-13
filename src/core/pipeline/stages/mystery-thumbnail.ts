/**
 * Mystery/True Crime Thumbnail Generator
 *
 * Creates cinematic thumbnails for unsolved cases content:
 * - Subject photo on one side (from web search)
 * - Dark, atmospheric background
 * - Hook text (2-4 words)
 * - Cold color grading
 */

import { resolve } from 'path';
import { existsSync, mkdirSync, writeFileSync, unlinkSync } from 'fs';
import { logger } from '../../../utils/logger.js';
import { runFFmpeg } from '../../../utils/ffmpeg.js';
import {
  searchAndDownloadSubjectPhoto,
  isImageSearchConfigured,
  extractPersonName,
} from '../../../providers/images/image-search.js';

export interface MysteryThumbnailInput {
  jobId: string;
  topic: string;
  title: string;
  outputDir: string;
  /** Optional: path to a pre-downloaded subject photo */
  subjectPhotoPath?: string;
}

export interface MysteryThumbnailOutput {
  thumbnailPath: string;
  hookText: string;
}

// Hook text options for mystery/true crime thumbnails
const HOOK_TEXTS = [
  'VANISHED',
  'STILL MISSING',
  'NO TRACE',
  'WHAT HAPPENED?',
  'UNSOLVED',
  'WHERE ARE THEY?',
  'COLD CASE',
  'NO ANSWERS',
  'THE TRUTH?',
  'DISAPPEARED',
  'GONE',
  'WHO DID IT?',
  'MYSTERY',
  'HAUNTING',
];

/**
 * Select appropriate hook text based on topic
 */
function selectHookText(topic: string, title: string): string {
  const text = (topic + ' ' + title).toLowerCase();

  if (text.includes('disappear') || text.includes('vanish') || text.includes('missing')) {
    return ['VANISHED', 'STILL MISSING', 'NO TRACE', 'WHERE ARE THEY?', 'GONE'][Math.floor(Math.random() * 5)];
  }
  if (text.includes('murder') || text.includes('kill') || text.includes('death')) {
    return ['WHO DID IT?', 'UNSOLVED', 'NO ANSWERS', 'COLD CASE', 'THE TRUTH?'][Math.floor(Math.random() * 5)];
  }
  if (text.includes('mystery') || text.includes('strange') || text.includes('bizarre')) {
    return ['WHAT HAPPENED?', 'MYSTERY', 'UNSOLVED', 'NO ANSWERS'][Math.floor(Math.random() * 4)];
  }

  // Default random selection
  return HOOK_TEXTS[Math.floor(Math.random() * HOOK_TEXTS.length)];
}

/**
 * Search for subject photo using web search
 */
async function searchSubjectPhoto(topic: string): Promise<string | null> {
  try {
    // Check if image search is configured
    if (!isImageSearchConfigured()) {
      logger.info('Image search not configured - set GOOGLE_SEARCH_API_KEY/GOOGLE_SEARCH_CX, SERPAPI_KEY, or BING_SEARCH_API_KEY');
      return null;
    }

    const personName = extractPersonName(topic);
    logger.info({ topic, personName }, 'Searching for subject photo');

    const result = await searchAndDownloadSubjectPhoto(topic, {
      preferPortrait: true,
      minWidth: 400,
    });

    if (result) {
      logger.info({ path: result.path, personName }, 'Subject photo found');
      return result.path;
    }

    return null;
  } catch (error) {
    logger.warn({ error, topic }, 'Failed to search for subject photo');
    return null;
  }
}

/**
 * Generate mystery thumbnail using FFmpeg
 * Creates a dark, cinematic thumbnail with hook text
 */
export async function generateMysteryThumbnail(
  input: MysteryThumbnailInput
): Promise<MysteryThumbnailOutput> {
  const { jobId, topic, title, outputDir, subjectPhotoPath } = input;

  logger.info({ jobId, topic }, 'Generating mystery thumbnail');

  const thumbnailDir = resolve(outputDir, 'thumbnail');
  mkdirSync(thumbnailDir, { recursive: true });

  const outputPath = resolve(thumbnailDir, 'thumbnail.jpg');
  const hookText = selectHookText(topic, title);

  // Try to find a subject photo
  let photoPath = subjectPhotoPath;
  if (!photoPath) {
    photoPath = await searchSubjectPhoto(topic);
  }

  if (photoPath && existsSync(photoPath)) {
    // Generate thumbnail with subject photo
    await generateThumbnailWithPhoto(photoPath, outputPath, hookText, topic);
  } else {
    // Generate text-only atmospheric thumbnail
    await generateAtmosphericThumbnail(outputPath, hookText, topic, title);
  }

  logger.info({ jobId, outputPath, hookText }, 'Mystery thumbnail generated');

  return {
    thumbnailPath: outputPath,
    hookText,
  };
}

/**
 * Generate thumbnail with subject photo composited
 */
async function generateThumbnailWithPhoto(
  photoPath: string,
  outputPath: string,
  hookText: string,
  topic: string
): Promise<void> {
  // Escape text for FFmpeg drawtext filter
  const escapedText = hookText
    .replace(/\\/g, '\\\\\\\\')
    .replace(/'/g, "'\\''")
    .replace(/:/g, '\\:');

  // Complex filter:
  // 1. Create dark gradient background (1280x720)
  // 2. Scale and position subject photo on right side
  // 3. Apply cold color grading
  // 4. Add hook text on left side
  // 5. Add film grain overlay
  const filterComplex = [
    // Create dark gradient background
    `color=c=0x0a1628:s=1280x720:d=1[bg]`,
    // Scale photo to fit right side (maintain aspect, max 500px wide)
    `[0:v]scale=500:-1:force_original_aspect_ratio=decrease[photo]`,
    // Overlay photo on right side with slight offset
    `[bg][photo]overlay=W-w-50:(H-h)/2[composed]`,
    // Apply cold color grading (blues/teals)
    `[composed]colorbalance=bs=0.15:bm=0.1:bh=0.05:ss=-0.1:sm=-0.1[graded]`,
    // Add film grain
    `[graded]noise=c0s=8:c0f=t[grained]`,
    // Add vignette for cinematic look
    `[grained]vignette=PI/4[vignetted]`,
    // Add hook text - bold white with red shadow
    `[vignetted]drawtext=text='${escapedText}':fontfile=/System/Library/Fonts/Supplemental/Impact.ttf:fontsize=96:fontcolor=white:borderw=4:bordercolor=black:x=60:y=(h-th)/2[final]`,
  ].join(';');

  await runFFmpeg({
    inputs: [{ path: photoPath }],
    filterComplex,
    outputs: [{
      path: outputPath,
      options: ['-map', '[final]', '-frames:v', '1', '-q:v', '2'],
    }],
  });
}

/**
 * Generate atmospheric thumbnail without subject photo
 * Uses dark gradient with prominent text
 */
async function generateAtmosphericThumbnail(
  outputPath: string,
  hookText: string,
  topic: string,
  title: string
): Promise<void> {
  // Escape text for FFmpeg
  const escapedHook = hookText
    .replace(/\\/g, '\\\\\\\\')
    .replace(/'/g, "'\\''")
    .replace(/:/g, '\\:');

  // Create shorter subtitle from topic
  const subtitle = topic.length > 40 ? topic.substring(0, 37) + '...' : topic;
  const escapedSubtitle = subtitle
    .replace(/\\/g, '\\\\\\\\')
    .replace(/'/g, "'\\''")
    .replace(/:/g, '\\:');

  // Filter: dark cinematic background with text
  const filterComplex = [
    // Create dark blue gradient background
    `color=c=0x0a1628:s=1280x720:d=1[bg1]`,
    `color=c=0x1a2f4a:s=1280x720:d=1[bg2]`,
    `[bg1][bg2]blend=all_mode=overlay:all_opacity=0.5[bg]`,
    // Add noise/grain
    `[bg]noise=c0s=12:c0f=t[grained]`,
    // Add vignette
    `[grained]vignette=PI/3.5[vignetted]`,
    // Add main hook text (large, bold, white)
    `[vignetted]drawtext=text='${escapedHook}':fontfile=/System/Library/Fonts/Supplemental/Impact.ttf:fontsize=120:fontcolor=white:borderw=5:bordercolor=0x000000:x=(w-tw)/2:y=(h-th)/2-40[text1]`,
    // Add subtitle (smaller, below main text)
    `[text1]drawtext=text='${escapedSubtitle}':fontfile=/System/Library/Fonts/Supplemental/Arial.ttf:fontsize=36:fontcolor=0xcccccc:x=(w-tw)/2:y=(h-th)/2+80[final]`,
  ].join(';');

  await runFFmpeg({
    inputs: [],
    filterComplex,
    outputs: [{
      path: outputPath,
      options: ['-map', '[final]', '-frames:v', '1', '-q:v', '2'],
    }],
  });
}

/**
 * Check if a channel should use mystery thumbnails
 */
export function shouldUseMysteryThumbnail(channelSlug: string, style?: string): boolean {
  // Enable for unsolved-cases channel or true_crime style
  const mysteryChannels = ['unsolved-cases', 'unsolved', 'mystery', 'true-crime'];
  const mysteryStyles = ['true_crime', 'mystery', 'conspiracy'];

  if (mysteryChannels.some(c => channelSlug.toLowerCase().includes(c))) {
    return true;
  }

  if (style && mysteryStyles.includes(style)) {
    return true;
  }

  return false;
}
