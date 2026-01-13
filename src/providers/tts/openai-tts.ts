/**
 * OpenAI TTS Provider
 *
 * Uses OpenAI's text-to-speech API for narration.
 * More affordable than ElevenLabs but with fewer voice options.
 */

import {
  TTSProvider,
  TTSProviderConfig,
  TTSOptions,
  TTSResult,
  TTSVoice,
} from '../interfaces/tts.js';
import { logger } from '../../utils/logger.js';
import { getEnv } from '../../utils/config.js';

// OpenAI TTS voices
const OPENAI_VOICES: TTSVoice[] = [
  { id: 'alloy', name: 'Alloy', language: 'en', gender: 'neutral' },
  { id: 'echo', name: 'Echo', language: 'en', gender: 'male' },
  { id: 'fable', name: 'Fable', language: 'en', gender: 'neutral' },
  { id: 'onyx', name: 'Onyx', language: 'en', gender: 'male' },
  { id: 'nova', name: 'Nova', language: 'en', gender: 'female' },
  { id: 'shimmer', name: 'Shimmer', language: 'en', gender: 'female' },
];

export class OpenAITTSProvider implements TTSProvider {
  readonly name = 'openai-tts';
  private apiKey: string;
  private defaultVoice: string;
  private baseUrl = 'https://api.openai.com/v1';

  constructor(config?: Partial<TTSProviderConfig>) {
    this.apiKey = config?.apiKey || getEnv('OPENAI_API_KEY');
    this.defaultVoice = config?.defaultVoice || 'onyx';
  }

  async synthesize(text: string, options: TTSOptions): Promise<TTSResult> {
    const voice = options.voice || this.defaultVoice;
    const speed = options.speed ?? 1.0;
    const url = `${this.baseUrl}/audio/speech`;

    const startTime = Date.now();

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'tts-1-hd',
          input: text,
          voice: voice,
          speed: speed,
          response_format: 'mp3',
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`OpenAI TTS API error: ${response.status} - ${errorText}`);
      }

      const arrayBuffer = await response.arrayBuffer();
      const audioBuffer = Buffer.from(arrayBuffer);

      // Estimate duration based on text length and speech rate
      // Adjusted for speed setting
      const wordCount = text.split(/\s+/).length;
      const baseDuration = (wordCount / 150) * 60;
      const estimatedDuration = baseDuration / speed;

      logger.debug(
        {
          voice,
          characterCount: text.length,
          speed,
          durationMs: Date.now() - startTime,
        },
        'OpenAI TTS synthesis successful'
      );

      return {
        audioBuffer,
        durationSeconds: estimatedDuration,
        format: 'mp3',
        characterCount: text.length,
        cost: this.estimateCost(text.length),
      };
    } catch (error) {
      logger.error({ error, voice }, 'OpenAI TTS synthesis failed');
      throw error;
    }
  }

  async getAvailableVoices(): Promise<TTSVoice[]> {
    // OpenAI has a fixed set of voices
    return OPENAI_VOICES;
  }

  estimateDuration(text: string, wpm: number): number {
    const wordCount = text.split(/\s+/).length;
    return (wordCount / wpm) * 60;
  }

  estimateCost(characterCount: number): number {
    // OpenAI TTS pricing: $0.015 per 1000 characters for tts-1
    // $0.030 per 1000 characters for tts-1-hd
    return (characterCount / 1000) * 0.03;
  }
}

export function createOpenAITTSProvider(
  config?: Partial<TTSProviderConfig>
): TTSProvider {
  return new OpenAITTSProvider(config);
}
