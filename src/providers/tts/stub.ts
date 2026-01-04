import { writeFileSync } from 'fs';
import { resolve } from 'path';
import {
  TTSProvider,
  TTSOptions,
  TTSResult,
  TTSVoice,
} from '../interfaces/tts.js';
import { logger } from '../../utils/logger.js';

/**
 * Stub TTS provider for testing without API calls.
 * Generates silent audio files with correct duration estimates.
 */
export class StubTTSProvider implements TTSProvider {
  readonly name = 'stub';

  async synthesize(text: string, options: TTSOptions): Promise<TTSResult> {
    const wordCount = text.split(/\s+/).length;
    const wpm = 165; // Default WPM
    const durationSeconds = (wordCount / wpm) * 60;

    // Generate a minimal valid WAV file header for silent audio
    const sampleRate = 44100;
    const numChannels = 1;
    const bitsPerSample = 16;
    const numSamples = Math.ceil(sampleRate * durationSeconds);
    const dataSize = numSamples * numChannels * (bitsPerSample / 8);
    const fileSize = 36 + dataSize;

    const buffer = Buffer.alloc(44 + dataSize);

    // RIFF header
    buffer.write('RIFF', 0);
    buffer.writeUInt32LE(fileSize, 4);
    buffer.write('WAVE', 8);

    // fmt chunk
    buffer.write('fmt ', 12);
    buffer.writeUInt32LE(16, 16); // chunk size
    buffer.writeUInt16LE(1, 20); // audio format (PCM)
    buffer.writeUInt16LE(numChannels, 22);
    buffer.writeUInt32LE(sampleRate, 24);
    buffer.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28); // byte rate
    buffer.writeUInt16LE(numChannels * (bitsPerSample / 8), 32); // block align
    buffer.writeUInt16LE(bitsPerSample, 34);

    // data chunk
    buffer.write('data', 36);
    buffer.writeUInt32LE(dataSize, 40);
    // Audio data is already zero (silence)

    logger.debug(
      {
        voice: options.voice,
        characterCount: text.length,
        durationSeconds,
      },
      'Stub TTS synthesis (silent audio)'
    );

    return {
      audioBuffer: buffer,
      durationSeconds,
      format: 'wav',
      characterCount: text.length,
    };
  }

  async getAvailableVoices(): Promise<TTSVoice[]> {
    return [
      {
        id: 'stub_bright_female',
        name: 'Stub Bright Female',
        language: 'en',
        gender: 'female',
        style: 'bright',
      },
      {
        id: 'stub_calm_male',
        name: 'Stub Calm Male',
        language: 'en',
        gender: 'male',
        style: 'calm',
      },
    ];
  }

  estimateDuration(text: string, wpm: number): number {
    const wordCount = text.split(/\s+/).length;
    return (wordCount / wpm) * 60;
  }

  estimateCost(characterCount: number): number {
    // Stub provider has no cost
    return 0;
  }
}

export function createStubTTSProvider(): TTSProvider {
  return new StubTTSProvider();
}
