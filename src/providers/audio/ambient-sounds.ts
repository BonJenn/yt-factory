/**
 * Ambient Sounds Provider
 *
 * Provides access to a library of ambient sounds for sleep/ambient content.
 * Supports rain, thunder, wind, fire, ocean, and nature sounds.
 */

import { readdirSync, existsSync } from 'fs';
import { resolve, extname, basename } from 'path';
import {
  AmbientSoundProvider,
  AmbientSoundProviderConfig,
  AmbientSound,
  AmbientSoundSearchOptions,
  AmbientSoundMixOptions,
} from '../interfaces/ambient-sound.js';
import type { WeatherType } from '../../core/blueprint/schema-sleep.js';
import { logger } from '../../utils/logger.js';
import { probe, runFFmpeg } from '../../utils/ffmpeg.js';

const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.ogg', '.m4a', '.flac'];

/** Default mapping of weather types to directory names */
const DEFAULT_CATEGORY_MAPPING: Record<WeatherType, string> = {
  rain: 'rain',
  thunderstorm: 'thunder',
  snowstorm: 'wind',
  light_snow: 'wind',
  wind: 'wind',
  fireplace: 'fire',
  ocean_waves: 'water',
  night_ambience: 'nature',
  city_ambience: 'city',
};

/** Default suggested volumes for each weather type */
const DEFAULT_VOLUMES: Record<WeatherType, number> = {
  rain: 0.4,
  thunderstorm: 0.25,
  snowstorm: 0.3,
  light_snow: 0.2,
  wind: 0.3,
  fireplace: 0.35,
  ocean_waves: 0.35,
  night_ambience: 0.2,
  city_ambience: 0.15,
};

export class LocalAmbientSoundProvider implements AmbientSoundProvider {
  readonly name = 'local_ambient';
  private libraryPath: string;
  private categoryMapping: Record<WeatherType, string>;
  private soundCache: Map<string, AmbientSound> = new Map();
  private soundsByType: Map<WeatherType, AmbientSound[]> = new Map();
  private initialized = false;

  constructor(config: AmbientSoundProviderConfig) {
    this.libraryPath = config.libraryPath;
    this.categoryMapping = {
      ...DEFAULT_CATEGORY_MAPPING,
      ...config.categoryMapping,
    };
  }

  private async initialize(): Promise<void> {
    if (this.initialized) return;

    if (!existsSync(this.libraryPath)) {
      logger.warn({ path: this.libraryPath }, 'Ambient sounds library path does not exist');
      this.initialized = true;
      return;
    }

    // Scan each category directory
    for (const [weatherType, dirName] of Object.entries(this.categoryMapping)) {
      const categoryPath = resolve(this.libraryPath, dirName);

      if (!existsSync(categoryPath)) {
        logger.debug({ category: dirName }, 'Category directory does not exist');
        continue;
      }

      const files = readdirSync(categoryPath);

      for (const file of files) {
        const ext = extname(file).toLowerCase();
        if (!AUDIO_EXTENSIONS.includes(ext)) continue;

        const filePath = resolve(categoryPath, file);
        const id = `${dirName}_${basename(file, ext)}`;

        try {
          const probeResult = await probe(filePath);
          const sound: AmbientSound = {
            id,
            name: basename(file, ext).replace(/[-_]/g, ' '),
            path: filePath,
            durationSeconds: probeResult.format.duration,
            type: weatherType as WeatherType,
            seamlessLoop: this.isSeamlessLoop(file),
            suggestedVolume: DEFAULT_VOLUMES[weatherType as WeatherType] || 0.3,
            license: 'Royalty-Free',
          };

          this.soundCache.set(id, sound);

          // Add to type mapping
          const existing = this.soundsByType.get(weatherType as WeatherType) || [];
          existing.push(sound);
          this.soundsByType.set(weatherType as WeatherType, existing);
        } catch (error) {
          logger.warn({ file, error }, 'Failed to probe ambient sound file');
        }
      }
    }

    this.initialized = true;
    logger.info({ soundCount: this.soundCache.size }, 'Ambient sounds library initialized');
  }

  /**
   * Check if a filename indicates a seamless loop.
   */
  private isSeamlessLoop(filename: string): boolean {
    const lower = filename.toLowerCase();
    return lower.includes('loop') || lower.includes('seamless');
  }

  async search(options: AmbientSoundSearchOptions): Promise<AmbientSound[]> {
    await this.initialize();

    let sounds = Array.from(this.soundCache.values());

    // Filter by type
    if (options.type) {
      const types = Array.isArray(options.type) ? options.type : [options.type];
      sounds = sounds.filter((s) => types.includes(s.type));
    }

    // Filter by duration
    if (options.minDuration) {
      sounds = sounds.filter((s) => s.durationSeconds >= options.minDuration!);
    }

    // Filter by seamless
    if (options.seamlessOnly) {
      sounds = sounds.filter((s) => s.seamlessLoop);
    }

    return sounds;
  }

  async getSoundById(id: string): Promise<AmbientSound | null> {
    await this.initialize();
    return this.soundCache.get(id) || null;
  }

  async getRandomSound(type: WeatherType): Promise<AmbientSound | null> {
    await this.initialize();

    const sounds = this.soundsByType.get(type) || [];
    if (sounds.length === 0) return null;

    const randomIndex = Math.floor(Math.random() * sounds.length);
    return sounds[randomIndex];
  }

  async getSoundsForWeather(weather: WeatherType): Promise<AmbientSound[]> {
    await this.initialize();
    return this.soundsByType.get(weather) || [];
  }

  async listAllSounds(): Promise<AmbientSound[]> {
    await this.initialize();
    return Array.from(this.soundCache.values());
  }

  /**
   * Mix multiple ambient sounds into a single audio file.
   */
  async mixSounds(options: AmbientSoundMixOptions): Promise<string> {
    const {
      sounds,
      outputPath,
      targetDurationSeconds,
      fadeInSeconds = 5,
      fadeOutSeconds = 15,
      crossfadeLoopMs = 2000,
    } = options;

    if (sounds.length === 0) {
      throw new Error('No sounds provided for mixing');
    }

    // Build FFmpeg inputs and filter graph
    const inputs = sounds.map(({ sound }) => {
      // Calculate loop count for each sound
      const loopCount = Math.ceil(targetDurationSeconds / sound.durationSeconds) + 1;
      return {
        path: sound.path,
        options: ['-stream_loop', String(loopCount)],
      };
    });

    // Build filter complex for mixing
    const filterParts: string[] = [];

    // Apply volume and crossfade to each input
    sounds.forEach(({ sound, volume }, index) => {
      // Volume adjustment with potential crossfade for seamless looping
      let filter = `[${index}:a]volume=${volume}`;

      // Add crossfade for smoother looping if not seamless
      if (!sound.seamlessLoop && crossfadeLoopMs > 0) {
        const crossfadeSec = crossfadeLoopMs / 1000;
        filter += `,afade=t=in:st=0:d=${crossfadeSec}`;
      }

      filter += `[a${index}]`;
      filterParts.push(filter);
    });

    // Mix all tracks together
    const mixInputs = sounds.map((_, i) => `[a${i}]`).join('');
    filterParts.push(
      `${mixInputs}amix=inputs=${sounds.length}:duration=longest:dropout_transition=3[mixed]`
    );

    // Trim to target duration and apply master fades
    filterParts.push(
      `[mixed]atrim=0:${targetDurationSeconds},` +
      `afade=t=in:st=0:d=${fadeInSeconds},` +
      `afade=t=out:st=${targetDurationSeconds - fadeOutSeconds}:d=${fadeOutSeconds},` +
      `dynaudnorm=p=0.9[out]`
    );

    const filterComplex = filterParts.join(';');

    await runFFmpeg({
      inputs,
      filterComplex,
      outputs: [{
        path: outputPath,
        options: [
          '-map', '[out]',
          '-c:a', 'aac',
          '-b:a', '192k',
        ],
      }],
    });

    logger.info(
      { outputPath, soundCount: sounds.length, durationSeconds: targetDurationSeconds },
      'Ambient sounds mixed'
    );

    return outputPath;
  }
}

/**
 * Factory function to create an ambient sound provider.
 */
export function createAmbientSoundProvider(
  config: AmbientSoundProviderConfig
): AmbientSoundProvider {
  return new LocalAmbientSoundProvider(config);
}
