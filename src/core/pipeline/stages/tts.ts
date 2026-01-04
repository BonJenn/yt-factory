import { writeFileSync, mkdirSync } from 'fs';
import { resolve } from 'path';
import { JobContext } from '../job.js';
import { ScriptOutput, ScriptSegment } from './script.js';

// Map friendly voice names to ElevenLabs voice IDs
// Falls back to env var or defaults for names that aren't real IDs
function resolveVoiceId(voiceName: string): string {
  // If it looks like a real ElevenLabs voice ID (21+ chars alphanumeric), use it
  if (/^[a-zA-Z0-9]{21,}$/.test(voiceName)) {
    return voiceName;
  }

  // For friendly names, use the env var or a default
  const envVoice = process.env.ELEVENLABS_VOICE_ID;
  if (envVoice) {
    return envVoice;
  }

  // Default to Rachel (a popular ElevenLabs voice)
  return '21m00Tcm4TlvDq8ikWAM';
}

export interface TTSSegment {
  segmentId: string;
  audioPath: string;
  durationSeconds: number;
  text: string;
}

export interface TTSOutput {
  segments: TTSSegment[];
  totalDurationSeconds: number;
}

export async function runTTSStage(
  context: JobContext,
  script: ScriptOutput
): Promise<TTSOutput> {
  const { blueprint, providers, outputDir, logger, job } = context;

  const narrationDir = resolve(outputDir, 'narration');
  mkdirSync(narrationDir, { recursive: true });

  logger.info({ segmentCount: script.segments.length }, 'Starting TTS stage');

  const formatConfig = job.format === 'short'
    ? blueprint.format.shorts
    : blueprint.format.longform;

  const voiceConfig = formatConfig?.narration.voiceDefaults;
  const voiceName = voiceConfig?.voice || 'bright_female';
  const voice = resolveVoiceId(voiceName);

  const ttsSegments: TTSSegment[] = [];
  let totalDuration = 0;

  for (const segment of script.segments) {
    if (!segment.text.trim()) continue;

    const audioPath = resolve(narrationDir, `${segment.id}.mp3`);

    try {
      const result = await providers.tts.synthesize(segment.text, {
        voice,
        speed: 1.0,
      });

      writeFileSync(audioPath, result.audioBuffer);

      const ttsSegment: TTSSegment = {
        segmentId: segment.id,
        audioPath,
        durationSeconds: result.durationSeconds,
        text: segment.text,
      };

      ttsSegments.push(ttsSegment);
      totalDuration += result.durationSeconds;

      // Track cost
      context.costTracker.record(
        'tts',
        providers.tts.estimateCost(result.characterCount),
        'characters',
        result.characterCount
      );

      logger.debug(
        { segmentId: segment.id, duration: result.durationSeconds },
        'TTS segment generated'
      );
    } catch (error) {
      logger.error({ segmentId: segment.id, error }, 'TTS synthesis failed');
      throw error;
    }
  }

  const output: TTSOutput = {
    segments: ttsSegments,
    totalDurationSeconds: totalDuration,
  };

  // Save TTS manifest
  writeFileSync(
    resolve(narrationDir, 'manifest.json'),
    JSON.stringify(output, null, 2)
  );

  logger.info(
    { totalDuration, segmentCount: ttsSegments.length },
    'TTS stage completed'
  );

  return output;
}
