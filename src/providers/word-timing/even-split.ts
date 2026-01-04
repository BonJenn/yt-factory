/**
 * Even Split Word Timing Provider
 *
 * Simple fallback that evenly distributes word timings across the audio duration.
 * Used when TTS native timestamps and Whisper alignment are not available.
 */

import { spawn } from 'child_process';
import {
  WordTimingProvider,
  WordTimingResult,
  WordTimingOptions,
  generateEvenSplitTimings,
} from '../interfaces/word-timing.js';

export class EvenSplitWordTimingProvider implements WordTimingProvider {
  readonly name = 'even_split';

  async isAvailable(): Promise<boolean> {
    // Always available as the fallback
    return true;
  }

  async getWordTimings(
    audioPath: string,
    transcript: string,
    options: WordTimingOptions = {}
  ): Promise<WordTimingResult> {
    const durationMs = await this.getAudioDuration(audioPath);
    return generateEvenSplitTimings(transcript, durationMs, options);
  }

  private async getAudioDuration(audioPath: string): Promise<number> {
    return new Promise((resolve) => {
      const proc = spawn('ffprobe', [
        '-v', 'quiet',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        audioPath,
      ]);

      let stdout = '';

      proc.stdout?.on('data', (data) => {
        stdout += data.toString();
      });

      proc.on('close', (code) => {
        if (code === 0 && stdout.trim()) {
          resolve(parseFloat(stdout.trim()) * 1000);
        } else {
          resolve(30000); // Default 30 seconds
        }
      });

      proc.on('error', () => {
        resolve(30000);
      });
    });
  }
}

export function createEvenSplitWordTimingProvider(): WordTimingProvider {
  return new EvenSplitWordTimingProvider();
}
