import {
  TTSProvider,
  TTSProviderConfig,
  TTSOptions,
  TTSResult,
  TTSVoice,
} from '../interfaces/tts.js';
import { logger } from '../../utils/logger.js';
import { getEnv } from '../../utils/config.js';

export class ElevenLabsProvider implements TTSProvider {
  readonly name = 'elevenlabs';
  private apiKey: string;
  private defaultVoice: string;
  private baseUrl = 'https://api.elevenlabs.io/v1';

  constructor(config?: Partial<TTSProviderConfig>) {
    this.apiKey = config?.apiKey || getEnv('ELEVENLABS_API_KEY');
    this.defaultVoice = config?.defaultVoice || process.env.ELEVENLABS_VOICE_ID || '21m00Tcm4TlvDq8ikWAM';
  }

  async synthesize(text: string, options: TTSOptions): Promise<TTSResult> {
    const voiceId = options.voice || this.defaultVoice;
    const url = `${this.baseUrl}/text-to-speech/${voiceId}`;

    const startTime = Date.now();

    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: {
          'Accept': 'audio/mpeg',
          'Content-Type': 'application/json',
          'xi-api-key': this.apiKey,
        },
        body: JSON.stringify({
          text,
          model_id: 'eleven_turbo_v2_5',
          voice_settings: {
            stability: options.stability ?? 0.5,
            similarity_boost: options.similarity ?? 0.75,
            style: 0,
            use_speaker_boost: true,
          },
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`ElevenLabs API error: ${response.status} - ${errorText}`);
      }

      const arrayBuffer = await response.arrayBuffer();
      const audioBuffer = Buffer.from(arrayBuffer);

      // Estimate duration based on text length and speech rate
      // Average speaking rate is ~150 words per minute
      const wordCount = text.split(/\s+/).length;
      const estimatedDuration = (wordCount / 150) * 60;

      logger.debug(
        {
          voiceId,
          characterCount: text.length,
          durationMs: Date.now() - startTime,
        },
        'TTS synthesis successful'
      );

      return {
        audioBuffer,
        durationSeconds: estimatedDuration,
        format: 'mp3',
        characterCount: text.length,
        cost: this.estimateCost(text.length),
      };
    } catch (error) {
      logger.error({ error, voiceId }, 'TTS synthesis failed');
      throw error;
    }
  }

  async getAvailableVoices(): Promise<TTSVoice[]> {
    const url = `${this.baseUrl}/voices`;

    try {
      const response = await fetch(url, {
        headers: {
          'xi-api-key': this.apiKey,
        },
      });

      if (!response.ok) {
        throw new Error(`Failed to fetch voices: ${response.status}`);
      }

      const data = await response.json() as {
        voices: Array<{
          voice_id: string;
          name: string;
          labels?: { gender?: string; accent?: string };
        }>;
      };

      return data.voices.map((voice) => ({
        id: voice.voice_id,
        name: voice.name,
        language: 'en',
        gender: voice.labels?.gender as 'male' | 'female' | 'neutral' | undefined,
        style: voice.labels?.accent,
      }));
    } catch (error) {
      logger.error({ error }, 'Failed to fetch available voices');
      throw error;
    }
  }

  estimateDuration(text: string, wpm: number): number {
    const wordCount = text.split(/\s+/).length;
    return (wordCount / wpm) * 60;
  }

  estimateCost(characterCount: number): number {
    // ElevenLabs pricing: approximately $0.30 per 1000 characters
    return (characterCount / 1000) * 0.30;
  }
}

export function createElevenLabsProvider(
  config?: Partial<TTSProviderConfig>
): TTSProvider {
  return new ElevenLabsProvider(config);
}
