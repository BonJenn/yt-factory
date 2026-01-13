/**
 * Loop Stage - Sleep/Ambient Content
 *
 * Takes a short AI-generated video clip (5-10 seconds) and loops it
 * into hours-long content for sleep/ambient videos.
 */

import { writeFileSync, mkdirSync, existsSync } from 'fs';
import { resolve } from 'path';
import { JobContext } from '../job.js';
import { loopVideo, probe } from '../../../utils/ffmpeg.js';

export interface LoopInput {
  /** Path to the source video clip */
  clipPath: string;
  /** Duration of source clip in seconds */
  clipDurationSeconds: number;
}

export interface LoopOutput {
  /** Path to the looped video file */
  loopedVideoPath: string;
  /** Final duration in seconds */
  durationSeconds: number;
  /** Final duration in hours */
  durationHours: number;
  /** Number of loop iterations */
  loopCount: number;
  /** Source clip duration */
  sourceClipDuration: number;
}

/**
 * Run the loop stage to extend video to target duration.
 */
export async function runLoopStage(
  context: JobContext,
  input: LoopInput
): Promise<LoopOutput> {
  const { blueprint, outputDir, logger } = context;

  const sleepConfig = blueprint.sleepContent;
  if (!sleepConfig) {
    throw new Error('Sleep content configuration is required for loop stage');
  }

  logger.info({ clipPath: input.clipPath }, 'Starting loop stage');

  // Create loop directory
  const loopDir = resolve(outputDir, 'loop');
  mkdirSync(loopDir, { recursive: true });

  // Get target duration from config
  const targetHours = sleepConfig.visuals?.targetDurationHours || 3;
  const targetDurationSeconds = targetHours * 3600;

  // Get source clip duration if not provided
  let sourceClipDuration = input.clipDurationSeconds;
  if (!sourceClipDuration) {
    const probeResult = await probe(input.clipPath);
    sourceClipDuration = probeResult.format.duration;
  }

  // Calculate loop count
  const loopCount = Math.ceil(targetDurationSeconds / sourceClipDuration);

  logger.info(
    {
      sourceClipDuration,
      targetDurationSeconds,
      targetHours,
      loopCount,
    },
    'Calculated loop parameters'
  );

  // Output path for looped video
  const loopedVideoPath = resolve(loopDir, 'looped_video.mp4');

  // Get crossfade and trim settings for seamless looping
  const crossfadeMs = sleepConfig.visuals?.loopCrossfadeMs || 1000;
  const trimStartSeconds = sleepConfig.visuals?.loopTrimStartSeconds || 1.5;

  // Loop the video with crossfades for seamless transitions
  await loopVideo(
    input.clipPath,
    loopedVideoPath,
    targetDurationSeconds,
    {
      crossfadeMs,
      trimStartSeconds,
      // Use copy codec for speed unless crossfade is needed
      codec: crossfadeMs > 0 ? 'h264' : 'copy',
    }
  );

  // Verify output
  if (!existsSync(loopedVideoPath)) {
    throw new Error('Loop stage failed: output file not created');
  }

  // Get actual duration of output
  const outputProbe = await probe(loopedVideoPath);
  const actualDuration = outputProbe.format.duration;

  const output: LoopOutput = {
    loopedVideoPath,
    durationSeconds: actualDuration,
    durationHours: actualDuration / 3600,
    loopCount,
    sourceClipDuration,
  };

  // Save loop manifest
  writeFileSync(
    resolve(loopDir, 'loop_manifest.json'),
    JSON.stringify(output, null, 2)
  );

  logger.info(
    {
      durationHours: output.durationHours.toFixed(2),
      loopCount,
      outputPath: loopedVideoPath,
    },
    'Loop stage completed'
  );

  return output;
}

/**
 * Helper to format duration for display.
 */
export function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);

  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  if (minutes > 0) {
    return `${minutes}m ${secs}s`;
  }
  return `${secs}s`;
}
