/**
 * Sleep Edit Stage - Sleep/Ambient Content
 *
 * Final composition stage that combines:
 * - Looped video
 * - Mixed audio (music + ambient sounds)
 *
 * This is a simplified version of the regular edit stage,
 * since sleep content doesn't need captions, transitions,
 * or complex composition.
 */

import { writeFileSync, mkdirSync, existsSync, statSync } from 'fs';
import { resolve } from 'path';
import { JobContext } from '../job.js';
import { muxVideoAndAudio, probe, generateThumbnail } from '../../../utils/ffmpeg.js';
import { LoopOutput } from './loop.js';
import { SleepAudioOutput } from './sleep-audio.js';
import { ConceptOutput } from './concept.js';

export interface SleepEditInput {
  /** Output from concept stage */
  concept: ConceptOutput;
  /** Output from loop stage */
  loop: LoopOutput;
  /** Output from sleep audio stage */
  audio: SleepAudioOutput;
}

export interface SleepEditOutput {
  /** Path to the final video file */
  finalVideoPath: string;
  /** Path to the thumbnail image */
  thumbnailPath: string;
  /** Duration in seconds */
  durationSeconds: number;
  /** Duration in hours */
  durationHours: number;
  /** File size in bytes */
  fileSizeBytes: number;
  /** File size formatted */
  fileSizeFormatted: string;
  /** Video resolution */
  resolution: {
    width: number;
    height: number;
  };
  /** Bitrate info */
  bitrate: {
    video: number;
    audio: number;
    total: number;
  };
}

/**
 * Format file size for display.
 */
function formatFileSize(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let unitIndex = 0;
  let size = bytes;

  while (size >= 1024 && unitIndex < units.length - 1) {
    size /= 1024;
    unitIndex++;
  }

  return `${size.toFixed(2)} ${units[unitIndex]}`;
}

/**
 * Run the sleep edit stage.
 */
export async function runSleepEditStage(
  context: JobContext,
  input: SleepEditInput
): Promise<SleepEditOutput> {
  const { outputDir, logger, job } = context;

  logger.info('Starting sleep edit stage');

  // Create edit directory
  const editDir = resolve(outputDir, 'edit');
  mkdirSync(editDir, { recursive: true });

  // Output paths
  const finalVideoPath = resolve(editDir, `${job.id}_final.mp4`);

  // Mux video and audio
  logger.info(
    {
      videoPath: input.loop.loopedVideoPath,
      audioPath: input.audio.mixedAudioPath,
    },
    'Muxing video and audio'
  );

  await muxVideoAndAudio(
    input.loop.loopedVideoPath,
    input.audio.mixedAudioPath,
    finalVideoPath,
    {
      // Use shorter of video/audio duration
      durationSeconds: Math.min(
        input.loop.durationSeconds,
        input.audio.durationSeconds
      ),
      videoCodec: 'copy',
      audioCodec: 'aac',
    }
  );

  // Verify output
  if (!existsSync(finalVideoPath)) {
    throw new Error('Sleep edit stage failed: output file not created');
  }

  // Get file info
  const fileStats = statSync(finalVideoPath);
  const probeResult = await probe(finalVideoPath);

  // Generate thumbnail with duration text overlay
  const durationHours = Math.round(probeResult.format.duration / 3600);
  const thumbnailPath = resolve(editDir, 'thumbnail.jpg');
  const thumbnailText = `${durationHours} HOURS`;

  logger.info({ thumbnailText }, 'Generating thumbnail with text overlay');

  await generateThumbnail(finalVideoPath, thumbnailPath, {
    text: thumbnailText,
    timestamp: 3, // Capture frame at 3 seconds
    fontSize: 96,
    fontColor: 'white',
    backgroundColor: 'black@0.7',
    position: 'bottom-left',
    fontBold: true,
  });

  // Extract video stream info
  const videoStream = probeResult.streams.find(s => s.codecType === 'video');
  const audioStream = probeResult.streams.find(s => s.codecType === 'audio');

  const resolution = {
    width: videoStream?.width || 1920,
    height: videoStream?.height || 1080,
  };

  const bitrate = {
    video: videoStream?.bitRate || 0,
    audio: audioStream?.bitRate || 192000,
    total: probeResult.format.bitRate,
  };

  const output: SleepEditOutput = {
    finalVideoPath,
    thumbnailPath,
    durationSeconds: probeResult.format.duration,
    durationHours: probeResult.format.duration / 3600,
    fileSizeBytes: fileStats.size,
    fileSizeFormatted: formatFileSize(fileStats.size),
    resolution,
    bitrate,
  };

  // Save edit manifest
  writeFileSync(
    resolve(editDir, 'edit_manifest.json'),
    JSON.stringify(output, null, 2)
  );

  // Also create a symlink/copy for easier access
  const readableName = `sleep_video_${Math.round(output.durationHours)}h.mp4`;
  const readablePath = resolve(editDir, readableName);

  try {
    const { copyFileSync } = await import('fs');
    // Create a hardlink for efficiency (same file, different name)
    const { linkSync } = await import('fs');
    try {
      linkSync(finalVideoPath, readablePath);
    } catch {
      // If hardlink fails, just note the path
      logger.debug('Could not create hardlink, using original path');
    }
  } catch (error) {
    logger.debug({ error }, 'Could not create readable name link');
  }

  logger.info(
    {
      finalVideoPath,
      durationHours: output.durationHours.toFixed(2),
      fileSize: output.fileSizeFormatted,
      resolution: `${resolution.width}x${resolution.height}`,
    },
    'Sleep edit stage completed'
  );

  return output;
}

/**
 * Create a preview clip from the final video.
 */
export async function createPreviewClip(
  context: JobContext,
  finalVideoPath: string,
  options: {
    durationSeconds?: number;
    startSeconds?: number;
  } = {}
): Promise<string> {
  const { outputDir, logger } = context;
  const { durationSeconds = 60, startSeconds = 10 } = options;

  const previewPath = resolve(outputDir, 'edit', 'preview_clip.mp4');

  const { runFFmpeg } = await import('../../../utils/ffmpeg.js');

  await runFFmpeg({
    inputs: [{
      path: finalVideoPath,
      options: ['-ss', String(startSeconds)],
    }],
    outputs: [{
      path: previewPath,
      options: [
        '-t', String(durationSeconds),
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '23',
        '-c:a', 'aac',
        '-b:a', '128k',
      ],
    }],
  });

  logger.info({ previewPath, durationSeconds }, 'Preview clip created');

  return previewPath;
}
