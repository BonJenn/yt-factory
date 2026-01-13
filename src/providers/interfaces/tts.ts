export interface TTSVoice {
  id: string;
  name: string;
  language: string;
  gender?: 'male' | 'female' | 'neutral';
  style?: string;
}

export interface TTSOptions {
  voice: string;
  speed?: number; // 0.5 - 2.0
  pitch?: number; // 0.5 - 2.0
  stability?: number; // 0 - 1 (for voice consistency)
  similarity?: number; // 0 - 1 (for voice similarity)
  outputFormat?: 'mp3' | 'wav' | 'ogg';
}

// Re-export WordTiming from word-timing.ts
import { WordTiming } from './word-timing.js';
export type { WordTiming };

export interface TTSResult {
  audioBuffer: Buffer;
  durationSeconds: number;
  format: string;
  characterCount: number;
  wordTimings?: WordTiming[];
  cost?: number;
}

export interface TTSProvider {
  readonly name: string;

  synthesize(text: string, options: TTSOptions): Promise<TTSResult>;

  getAvailableVoices(): Promise<TTSVoice[]>;

  estimateDuration(text: string, wpm: number): number;

  estimateCost(characterCount: number): number;
}

export interface TTSProviderConfig {
  apiKey: string;
  defaultVoice?: string;
  defaultSpeed?: number;
  timeout?: number;
}
