/**
 * Narrative TTS Stage
 *
 * Converts the narrative script to speech using TTS providers.
 * Generates audio for each segment and tracks timing.
 */

import { resolve } from 'path';
import { mkdirSync, writeFileSync } from 'fs';
import { logger } from '../../../utils/logger.js';
import { TTSProvider, TTSResult } from '../../../providers/interfaces/tts.js';
import { ScriptOutput, TTSOutput, NarrativeTTSConfig } from '../../blueprint/schema-narrative.js';
import { getDuration, concatenateAudio } from '../../../utils/ffmpeg.js';

export interface NarrativeTTSInput {
  jobId: string;
  script: ScriptOutput;
  ttsConfig: NarrativeTTSConfig;
  outputDir: string;
}

/**
 * Run TTS stage to convert script to audio
 */
export async function runNarrativeTTSStage(
  input: NarrativeTTSInput,
  ttsProvider: TTSProvider
): Promise<TTSOutput> {
  const { jobId, script, ttsConfig, outputDir } = input;

  logger.info(
    { jobId, segments: script.segments.length, provider: ttsProvider.name },
    'Starting narrative TTS stage'
  );

  // Create output directory
  const audioDir = resolve(outputDir, 'audio');
  mkdirSync(audioDir, { recursive: true });

  const segmentAudioPaths: string[] = [];
  const segmentTimings: TTSOutput['segmentTimings'] = [];
  let totalCost = 0;
  let currentTime = 0;

  // Generate audio for each segment
  for (const segment of script.segments) {
    logger.debug(
      { jobId, segmentId: segment.id, wordCount: segment.wordCount },
      'Generating TTS for segment'
    );

    const segmentPath = resolve(audioDir, `segment_${segment.id}.mp3`);

    try {
      const result = await ttsProvider.synthesize(segment.text, {
        voice: ttsConfig.voiceId,
        speed: ttsConfig.speed,
        stability: ttsConfig.stability,
        similarity: ttsConfig.similarityBoost,
        outputFormat: 'mp3',
      });

      // Write audio buffer to file
      writeFileSync(segmentPath, result.audioBuffer);

      // Get actual duration from the audio file
      const actualDuration = await getDuration(segmentPath);

      segmentAudioPaths.push(segmentPath);

      segmentTimings.push({
        segmentId: segment.id,
        startTime: currentTime,
        endTime: currentTime + actualDuration,
      });

      currentTime += actualDuration;
      totalCost += result.cost || 0;

      logger.debug(
        { jobId, segmentId: segment.id, duration: actualDuration },
        'Segment TTS completed'
      );
    } catch (error) {
      logger.error({ error, jobId, segmentId: segment.id }, 'TTS failed for segment');
      throw error;
    }

    // Small delay to avoid rate limiting
    await new Promise(r => setTimeout(r, 100));
  }

  // Concatenate all segment audio into one file
  const fullAudioPath = resolve(audioDir, 'narration.mp3');

  logger.info({ jobId, segmentCount: segmentAudioPaths.length }, 'Concatenating audio segments');

  await concatenateAudioFiles(segmentAudioPaths, fullAudioPath);

  // Get final duration
  const totalDuration = await getDuration(fullAudioPath);

  // Generate timing manifest
  const timingPath = resolve(audioDir, 'timing.json');
  writeFileSync(timingPath, JSON.stringify({
    segmentTimings,
    totalDuration,
    totalCost,
  }, null, 2));

  logger.info(
    { jobId, duration: totalDuration, cost: totalCost, segments: segmentTimings.length },
    'Narrative TTS stage completed'
  );

  return {
    audioPath: fullAudioPath,
    duration: totalDuration,
    segmentTimings,
  };
}

/**
 * Concatenate multiple audio files into one
 */
async function concatenateAudioFiles(
  inputPaths: string[],
  outputPath: string
): Promise<void> {
  if (inputPaths.length === 0) {
    throw new Error('No audio files to concatenate');
  }

  if (inputPaths.length === 1) {
    // Just copy the single file
    const { copyFileSync } = await import('fs');
    copyFileSync(inputPaths[0], outputPath);
    return;
  }

  // Use FFmpeg to concatenate
  await concatenateAudio(inputPaths, outputPath, { crossfadeMs: 0 });
}

/**
 * Estimate TTS cost for a script
 */
export function estimateTTSCost(
  script: ScriptOutput,
  provider: 'elevenlabs' | 'openai'
): number {
  const charCount = script.fullScript.length;

  if (provider === 'elevenlabs') {
    // $0.30 per 1000 characters
    return (charCount / 1000) * 0.30;
  } else {
    // OpenAI: $0.03 per 1000 characters (tts-1-hd)
    return (charCount / 1000) * 0.03;
  }
}
