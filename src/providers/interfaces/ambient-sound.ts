/**
 * Ambient Sound Provider Interface
 *
 * For sleep/ambient content channels that need layered
 * atmospheric sounds (rain, thunder, fire, etc.)
 */

import type { WeatherType } from '../../core/blueprint/schema-sleep.js';

export interface AmbientSound {
  id: string;
  name: string;
  path: string;
  durationSeconds: number;
  type: WeatherType;
  /** Whether the sound loops seamlessly */
  seamlessLoop: boolean;
  /** Volume suggestion (0-1) */
  suggestedVolume: number;
  license: string;
  attribution?: string;
}

export interface AmbientSoundSearchOptions {
  type?: WeatherType | WeatherType[];
  minDuration?: number;
  seamlessOnly?: boolean;
}

export interface AmbientSoundMixOptions {
  sounds: Array<{
    sound: AmbientSound;
    volume: number;
  }>;
  outputPath: string;
  targetDurationSeconds: number;
  fadeInSeconds?: number;
  fadeOutSeconds?: number;
  crossfadeLoopMs?: number;
}

export interface AmbientSoundProvider {
  readonly name: string;

  /**
   * Search for ambient sounds by type.
   */
  search(options: AmbientSoundSearchOptions): Promise<AmbientSound[]>;

  /**
   * Get a sound by ID.
   */
  getSoundById(id: string): Promise<AmbientSound | null>;

  /**
   * Get random sound(s) matching the specified type(s).
   */
  getRandomSound(type: WeatherType): Promise<AmbientSound | null>;

  /**
   * Get sounds for a weather type (can return multiple for layering).
   */
  getSoundsForWeather(weather: WeatherType): Promise<AmbientSound[]>;

  /**
   * List all available sounds.
   */
  listAllSounds(): Promise<AmbientSound[]>;

  /**
   * Mix multiple ambient sounds into a single audio file.
   * Handles looping, volume mixing, and fades.
   */
  mixSounds(options: AmbientSoundMixOptions): Promise<string>;
}

export interface AmbientSoundProviderConfig {
  /** Path to the ambient sounds library */
  libraryPath: string;
  /** Mapping of weather types to sound directories */
  categoryMapping?: Partial<Record<WeatherType, string>>;
}
