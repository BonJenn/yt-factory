/**
 * Narrative Compose Stage
 *
 * Combines generated images with Ken Burns effects, syncs to audio timing,
 * and adds background music with ducking. Produces the final video without captions.
 */

import { resolve } from 'path';
import { mkdirSync, existsSync, unlinkSync } from 'fs';
import { logger } from '../../../utils/logger.js';
import {
  TTSOutput,
  GeneratedImage,
  NarrativeComposeConfig,
} from '../../blueprint/schema-narrative.js';
import {
  applyKenBurnsEffect,
  concatenateClips,
  muxVideoAndAudio,
  mixAudioWithDucking,
  applyVideoFades,
  probe,
} from '../../../utils/ffmpeg.js';

export interface NarrativeComposeInput {
  jobId: string;
  ttsOutput: TTSOutput;
  images: GeneratedImage[];
  composeConfig: NarrativeComposeConfig;
  outputDir: string;
  musicPath?: string;
  /** Fade in duration for music in seconds */
  fadeInSeconds?: number;
  /** Fade out duration for music/video in seconds */
  fadeOutSeconds?: number;
}

export interface NarrativeComposeOutput {
  videoPath: string;
  duration: number;
}

type KenBurnsDirection = 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right' | 'pan_up' | 'pan_down';

/**
 * Get Ken Burns effect direction for variety
 */
function getKenBurnsDirection(index: number, mood: string): KenBurnsDirection {
  // Mood-based direction preferences
  const moodDirections: Record<string, KenBurnsDirection[]> = {
    tense: ['zoom_in', 'zoom_in', 'pan_left'],
    suspenseful: ['zoom_in', 'pan_right', 'zoom_in'],
    mysterious: ['zoom_out', 'pan_left', 'zoom_in'],
    dramatic: ['zoom_in', 'zoom_out', 'pan_right'],
    sad: ['zoom_out', 'pan_down', 'zoom_out'],
    eerie: ['zoom_in', 'pan_left', 'zoom_out'],
    neutral: ['zoom_in', 'pan_right', 'zoom_out', 'pan_left'],
    dark: ['zoom_in', 'pan_left', 'zoom_in'],
    hopeful: ['zoom_out', 'pan_up', 'pan_right'],
  };

  const directions = moodDirections[mood.toLowerCase()] || moodDirections.neutral;
  return directions[index % directions.length];
}

/**
 * Run compose stage to create video from images and audio
 */
export async function runNarrativeComposeStage(
  input: NarrativeComposeInput
): Promise<NarrativeComposeOutput> {
  const { jobId, ttsOutput, images, composeConfig, outputDir, musicPath, fadeInSeconds = 3, fadeOutSeconds = 5 } = input;

  logger.info(
    { jobId, segments: images.length, hasMusicPath: !!musicPath },
    'Starting narrative compose stage'
  );

  // Create output directories
  const videoDir = resolve(outputDir, 'video');
  const tempDir = resolve(outputDir, 'temp');
  mkdirSync(videoDir, { recursive: true });
  mkdirSync(tempDir, { recursive: true });

  const tempFiles: string[] = [];

  try {
    // Step 1: Create video clips from images with Ken Burns effect
    const clipPaths: string[] = [];

    for (let i = 0; i < images.length; i++) {
      const image = images[i];
      const timing = ttsOutput.segmentTimings.find(t => t.segmentId === image.segmentId);

      if (!timing) {
        logger.warn({ segmentId: image.segmentId }, 'No timing found for segment');
        continue;
      }

      const duration = timing.endTime - timing.startTime;
      const clipPath = resolve(tempDir, `clip_${image.segmentId}.mp4`);

      // Determine Ken Burns direction based on mood and variety
      const direction = getKenBurnsDirection(i, 'neutral'); // TODO: Get mood from segment

      logger.debug(
        { segmentId: image.segmentId, duration, direction },
        'Creating Ken Burns clip'
      );

      await applyKenBurnsEffect(image.path, clipPath, {
        duration,
        width: composeConfig.width,
        height: composeConfig.height,
        zoomStart: 1.0,
        zoomEnd: composeConfig.kenBurnsZoom,
        direction,
        fps: composeConfig.fps,
      });

      clipPaths.push(clipPath);
      tempFiles.push(clipPath);
    }

    if (clipPaths.length === 0) {
      throw new Error('No video clips were created');
    }

    // Step 2: Concatenate all clips with crossfade transitions
    const concatenatedPath = resolve(tempDir, 'concatenated.mp4');

    logger.info({ clipCount: clipPaths.length }, 'Concatenating video clips');

    await concatenateClips(clipPaths, concatenatedPath, {
      transition: composeConfig.transitionType === 'crossfade' ? 'fade' : 'none',
      transitionDuration: composeConfig.transitionDuration,
    });
    tempFiles.push(concatenatedPath);

    // Step 3: Mix audio (voice + music with ducking if music provided)
    let finalAudioPath = ttsOutput.audioPath;

    if (musicPath && existsSync(musicPath)) {
      const mixedAudioPath = resolve(tempDir, 'mixed_audio.aac');

      logger.info({ musicPath }, 'Mixing audio with background music');

      await mixAudioWithDucking(
        ttsOutput.audioPath,
        musicPath,
        mixedAudioPath,
        {
          musicVolume: composeConfig.musicVolume,
          duckingDb: composeConfig.duckingDb,
          voiceVolume: 1.0,
          fadeInSeconds,
          fadeOutSeconds,
        }
      );

      finalAudioPath = mixedAudioPath;
      tempFiles.push(mixedAudioPath);
    }

    // Step 4: Mux video and audio together
    const muxedPath = resolve(tempDir, 'muxed.mp4');

    logger.info('Muxing video and audio');

    await muxVideoAndAudio(
      concatenatedPath,
      finalAudioPath,
      muxedPath,
      {
        videoCodec: 'copy',
        audioCodec: 'aac',
      }
    );
    tempFiles.push(muxedPath);

    // Step 5: Apply video fade out to black for clean ending
    const outputPath = resolve(videoDir, 'narrative_video.mp4');

    logger.info({ fadeOutSeconds }, 'Applying video fade to black');

    await applyVideoFades(muxedPath, outputPath, {
      fadeInSeconds: 0, // No fade in - start strong
      fadeOutSeconds,
      fadeToBlack: true,
    });

    // Get final duration
    const finalProbe = await probe(outputPath);
    const duration = finalProbe.format.duration;

    logger.info(
      { jobId, outputPath, duration },
      'Narrative compose stage completed'
    );

    return {
      videoPath: outputPath,
      duration,
    };

  } finally {
    // Cleanup temp files
    for (const tempFile of tempFiles) {
      try {
        if (existsSync(tempFile)) {
          unlinkSync(tempFile);
        }
      } catch {
        // Ignore cleanup errors
      }
    }

    // Try to remove temp directory if empty
    try {
      const { rmdirSync } = await import('fs');
      rmdirSync(tempDir);
    } catch {
      // Directory not empty or other error
    }
  }
}

/**
 * Compose with custom segment ordering (for non-linear narratives)
 */
export async function runNarrativeComposeWithOrder(
  input: NarrativeComposeInput,
  segmentOrder: number[]
): Promise<NarrativeComposeOutput> {
  // Reorder images according to specified order
  const reorderedImages = segmentOrder
    .map(id => input.images.find(img => img.segmentId === id))
    .filter((img): img is GeneratedImage => img !== undefined);

  // Reorder timings to match
  const reorderedTimings = segmentOrder
    .map(id => input.ttsOutput.segmentTimings.find(t => t.segmentId === id))
    .filter((t): t is TTSOutput['segmentTimings'][0] => t !== undefined);

  // Create modified input with reordered data
  const modifiedInput: NarrativeComposeInput = {
    ...input,
    images: reorderedImages,
    ttsOutput: {
      ...input.ttsOutput,
      segmentTimings: reorderedTimings,
    },
  };

  return runNarrativeComposeStage(modifiedInput);
}

/**
 * Estimate compose stage duration based on segment count
 */
export function estimateComposeTime(segmentCount: number): number {
  // Rough estimate: 10 seconds per segment for Ken Burns + 30 seconds for concat/mux
  return (segmentCount * 10) + 30;
}
