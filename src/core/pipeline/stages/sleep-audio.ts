/**
 * Sleep Audio Stage - Theme-Aware Audio Mixing
 *
 * Creates layered audio for sleep/ambient videos by:
 * - Analyzing the video theme to determine optimal audio mix
 * - Selecting music that matches the theme (or no music for some themes)
 * - Adding ambient sounds that match the location (ocean, stream, birds, etc.)
 * - Using seamless crossfade looping for all ambient sounds
 *
 * All audio is perfectly mixed and looped to match the target video duration.
 */

import { writeFileSync, mkdirSync, existsSync, readdirSync } from 'fs';
import { resolve, extname } from 'path';
import { JobContext } from '../job.js';
import { mixMultipleAudio, probe, createSeamlessLoop } from '../../../utils/ffmpeg.js';
import { ConceptOutput } from './concept.js';
import { analyzeThemeForAudio, ThemeAudioConfig, describeAudioConfig } from './theme-audio.js';
import type { WeatherType, SleepAudioConfig } from '../../blueprint/schema-sleep.js';

export interface SleepAudioInput {
  /** Output from concept stage */
  concept: ConceptOutput;
  /** Target duration in seconds (from loop stage) */
  targetDurationSeconds: number;
}

export interface MusicTrackWithTimestamp {
  name: string;
  artist: string;
  startSeconds: number;
  durationSeconds: number;
}

export interface SleepAudioOutput {
  /** Path to the mixed audio file */
  mixedAudioPath: string;
  /** Duration in seconds */
  durationSeconds: number;
  /** Music track used */
  musicTrack: {
    name: string;
    path: string;
    volume: number;
  } | null;
  /** Playlist with timestamps for description */
  playlist: MusicTrackWithTimestamp[];
  /** Ambient sounds used */
  ambientSounds: Array<{
    name: string;
    type: string;
    path: string;
    volume: number;
  }>;
  /** Total audio layers */
  layerCount: number;
  /** Theme audio configuration used */
  themeConfig: ThemeAudioConfig;
  /** Title suffix for music indication */
  titleSuffix: string;
  /** Whether music is included */
  hasMusic: boolean;
}

// Extended sound type that includes additional theme-specific sounds
type ExtendedSoundType = WeatherType | 'stream' | 'birds' | 'crickets' | 'waves_gentle' | 'forest';

/**
 * Map sound types to directory names in assets/sounds.
 */
const SOUND_DIR_MAPPING: Record<ExtendedSoundType, string[]> = {
  rain: ['rain'],
  thunderstorm: ['thunder', 'rain'],
  snowstorm: ['wind'],
  light_snow: ['wind'],
  wind: ['wind'],
  fireplace: ['fire'],
  ocean_waves: ['water'],
  night_ambience: ['nature'],
  city_ambience: ['city'],
  // Extended types
  stream: ['water'],
  birds: ['nature'],
  crickets: ['nature'],
  waves_gentle: ['water'],
  forest: ['nature'],
};

/**
 * Find a sound file for a given type.
 */
async function findSoundForType(
  type: ExtendedSoundType,
  logger: JobContext['logger']
): Promise<string | null> {
  const dirNames = SOUND_DIR_MAPPING[type] || [type];

  for (const dirName of dirNames) {
    const soundsDir = resolve(process.cwd(), 'assets', 'sounds', dirName);

    if (!existsSync(soundsDir)) {
      continue;
    }

    const files = readdirSync(soundsDir);
    const audioFiles = files.filter(f =>
      ['.mp3', '.wav', '.ogg', '.m4a', '.flac'].some(ext => f.endsWith(ext))
    );

    if (audioFiles.length > 0) {
      // Pick a random file from available options
      const randomFile = audioFiles[Math.floor(Math.random() * audioFiles.length)];
      return resolve(soundsDir, randomFile);
    }
  }

  logger.warn({ type }, 'No sound file found for type');
  return null;
}

/**
 * Find music tracks that match the theme's moods.
 */
async function findThemeMusic(
  context: JobContext,
  themeConfig: ThemeAudioConfig,
  targetDurationSeconds: number
): Promise<Array<{ path: string; name: string; durationSeconds: number }>> {
  const { providers, logger } = context;

  if (!themeConfig.music.enabled) {
    logger.info('Music disabled for this theme');
    return [];
  }

  const searchMoods = themeConfig.music.moods.filter(m => m !== 'none');

  try {
    // Search for tracks matching the theme's moods
    let tracks = await providers.music.search({ mood: searchMoods });

    // If no mood matches, try individual moods
    if (tracks.length === 0) {
      for (const mood of searchMoods) {
        const moodTracks = await providers.music.search({ mood: [mood] });
        tracks.push(...moodTracks);
      }
    }

    // If still no matches, get all tracks
    if (tracks.length === 0) {
      tracks = await providers.music.listAllTracks();
    }

    if (tracks.length === 0) {
      logger.warn('No music tracks available');
      return [];
    }

    logger.info(
      { trackCount: tracks.length, moods: searchMoods },
      'Found music tracks for theme'
    );

    // Shuffle and build playlist
    const shuffled = [...tracks].sort(() => Math.random() - 0.5);
    const playlist: Array<{ path: string; name: string; durationSeconds: number }> = [];
    let totalDuration = 0;

    let index = 0;
    while (totalDuration < targetDurationSeconds) {
      const track = shuffled[index % shuffled.length];
      playlist.push({
        path: track.path,
        name: track.name,
        durationSeconds: track.durationSeconds,
      });
      totalDuration += track.durationSeconds;
      index++;

      if (index > 0 && index % shuffled.length === 0) {
        shuffled.sort(() => Math.random() - 0.5);
      }
    }

    return playlist;
  } catch (error) {
    logger.warn({ error }, 'Failed to find theme music');
    return [];
  }
}

/**
 * Concatenate music tracks with crossfades.
 */
async function concatenateMusicTracks(
  playlist: Array<{ path: string; name: string; durationSeconds: number }>,
  outputPath: string,
  targetDurationSeconds: number,
  logger: JobContext['logger']
): Promise<MusicTrackWithTimestamp[]> {
  const { exec } = await import('child_process');
  const { promisify } = await import('util');
  const { writeFileSync: writeFile, unlinkSync } = await import('fs');
  const execAsync = promisify(exec);

  const crossfadeDuration = 3;

  logger.info(
    { trackCount: playlist.length, targetDuration: targetDurationSeconds },
    'Concatenating music tracks with crossfades'
  );

  // Build timestamps
  const tracksWithTimestamps: MusicTrackWithTimestamp[] = [];
  let currentTime = 0;

  for (const track of playlist) {
    if (currentTime >= targetDurationSeconds) break;

    tracksWithTimestamps.push({
      name: track.name.replace(/[-_]/g, ' '),
      artist: 'Kevin MacLeod',
      startSeconds: currentTime,
      durationSeconds: track.durationSeconds,
    });

    currentTime += track.durationSeconds - crossfadeDuration; // Account for crossfade overlap
  }

  // Create concat list
  const concatListPath = outputPath.replace('.mp3', '_concat.txt');
  const concatList = playlist.map(t => `file '${t.path}'`).join('\n');
  writeFile(concatListPath, concatList);

  try {
    const tempConcatPath = outputPath.replace('.mp3', '_temp.mp3');

    // Concatenate tracks
    await execAsync(
      `ffmpeg -y -f concat -safe 0 -i "${concatListPath}" -c:a libmp3lame -q:a 2 "${tempConcatPath}"`,
      { maxBuffer: 10 * 1024 * 1024 }
    );

    // Trim and add fades
    const fadeOutStart = Math.max(0, targetDurationSeconds - 15);
    await execAsync(
      `ffmpeg -y -i "${tempConcatPath}" -t ${targetDurationSeconds} -af "afade=t=in:st=0:d=5,afade=t=out:st=${fadeOutStart}:d=15" -c:a libmp3lame -q:a 2 "${outputPath}"`,
      { maxBuffer: 10 * 1024 * 1024 }
    );

    // Cleanup
    try {
      unlinkSync(concatListPath);
      unlinkSync(tempConcatPath);
    } catch { /* ignore */ }

    logger.info({ outputPath, trackCount: tracksWithTimestamps.length }, 'Music concatenated');
  } catch (error) {
    logger.error({ error }, 'Failed to concatenate music');
    throw error;
  }

  return tracksWithTimestamps;
}

/**
 * Run the sleep audio stage with theme-aware mixing.
 */
export async function runSleepAudioStage(
  context: JobContext,
  input: SleepAudioInput
): Promise<SleepAudioOutput> {
  const { blueprint, outputDir, logger } = context;

  const sleepConfig = blueprint.sleepContent;
  if (!sleepConfig) {
    throw new Error('Sleep content configuration is required');
  }

  logger.info(
    { weather: input.concept.weather, location: input.concept.scene.setting },
    'Starting theme-aware sleep audio stage'
  );

  // Create audio directory
  const audioDir = resolve(outputDir, 'audio');
  mkdirSync(audioDir, { recursive: true });

  const targetDuration = input.targetDurationSeconds;

  // Analyze theme to determine optimal audio configuration
  const themeConfig = analyzeThemeForAudio({
    location: input.concept.scene.setting,
    weather: input.concept.titleVariables.weather,
    concept: input.concept.concept,
  });

  logger.info(
    { themeConfig: describeAudioConfig(themeConfig) },
    'Theme audio configuration'
  );

  // Collect audio tracks to mix
  const tracks: Array<{ path: string; volume: number; loop: boolean }> = [];

  // --- MUSIC ---
  let musicTrackInfo: SleepAudioOutput['musicTrack'] = null;
  let playlistWithTimestamps: MusicTrackWithTimestamp[] = [];

  if (themeConfig.music.enabled) {
    const playlist = await findThemeMusic(context, themeConfig, targetDuration);

    if (playlist.length > 0) {
      const concatenatedMusicPath = resolve(audioDir, 'concatenated_music.mp3');
      playlistWithTimestamps = await concatenateMusicTracks(
        playlist,
        concatenatedMusicPath,
        targetDuration,
        logger
      );

      tracks.push({
        path: concatenatedMusicPath,
        volume: themeConfig.music.volume,
        loop: false,
      });

      musicTrackInfo = {
        name: `Playlist (${playlistWithTimestamps.length} tracks)`,
        path: concatenatedMusicPath,
        volume: themeConfig.music.volume,
      };

      logger.info(
        { trackCount: playlistWithTimestamps.length, volume: themeConfig.music.volume },
        'Added theme-matched music'
      );
    }
  }

  // --- AMBIENT SOUNDS ---
  const ambientSoundInfo: SleepAudioOutput['ambientSounds'] = [];

  for (const soundConfig of themeConfig.ambientSounds) {
    const soundPath = await findSoundForType(soundConfig.type as ExtendedSoundType, logger);

    if (soundPath) {
      // Create a seamlessly looped version of this sound
      const loopedSoundPath = resolve(audioDir, `looped_${soundConfig.type}.mp3`);

      logger.info(
        { type: soundConfig.type, source: soundPath },
        'Creating seamless loop for ambient sound'
      );

      await createSeamlessLoop(
        soundPath,
        loopedSoundPath,
        targetDuration,
        3 // 3 second crossfade
      );

      tracks.push({
        path: loopedSoundPath,
        volume: soundConfig.volume,
        loop: false, // Already looped with crossfades
      });

      ambientSoundInfo.push({
        name: soundConfig.type,
        type: soundConfig.type,
        path: loopedSoundPath,
        volume: soundConfig.volume,
      });

      logger.debug(
        { type: soundConfig.type, volume: soundConfig.volume, isPrimary: soundConfig.isPrimary },
        'Added ambient sound'
      );
    }
  }

  // Handle no tracks case
  if (tracks.length === 0) {
    logger.warn('No audio tracks found, generating silent audio');
    const silentAudioPath = resolve(audioDir, 'mixed_audio.aac');

    const { exec } = await import('child_process');
    const { promisify } = await import('util');
    const execAsync = promisify(exec);

    await execAsync(
      `ffmpeg -y -f lavfi -i anullsrc=r=44100:cl=stereo -t ${targetDuration} -c:a aac "${silentAudioPath}"`
    );

    return {
      mixedAudioPath: silentAudioPath,
      durationSeconds: targetDuration,
      musicTrack: null,
      playlist: [],
      ambientSounds: [],
      layerCount: 0,
      themeConfig,
      titleSuffix: 'No Music',
      hasMusic: false,
    };
  }

  // --- MIX ALL TRACKS ---
  const mixedAudioPath = resolve(audioDir, 'mixed_audio.aac');

  const audioConfig = sleepConfig.audio;
  const fadeInSeconds = audioConfig?.music?.fadeInSeconds || 5;
  const fadeOutSeconds = audioConfig?.music?.fadeOutSeconds || 15;

  logger.info(
    { trackCount: tracks.length, fadeIn: fadeInSeconds, fadeOut: fadeOutSeconds },
    'Mixing all audio tracks'
  );

  await mixMultipleAudio(
    tracks,
    mixedAudioPath,
    targetDuration,
    {
      fadeInSeconds,
      fadeOutSeconds,
      normalize: true,
    }
  );

  // Verify output
  if (!existsSync(mixedAudioPath)) {
    throw new Error('Sleep audio stage failed: output file not created');
  }

  const probeResult = await probe(mixedAudioPath);

  const output: SleepAudioOutput = {
    mixedAudioPath,
    durationSeconds: probeResult.format.duration,
    musicTrack: musicTrackInfo,
    playlist: playlistWithTimestamps,
    ambientSounds: ambientSoundInfo,
    layerCount: tracks.length,
    themeConfig,
    titleSuffix: themeConfig.titleSuffix,
    hasMusic: themeConfig.music.enabled && playlistWithTimestamps.length > 0,
  };

  // Save manifest
  writeFileSync(
    resolve(audioDir, 'audio_manifest.json'),
    JSON.stringify(output, null, 2)
  );

  logger.info(
    {
      layerCount: tracks.length,
      durationSeconds: output.durationSeconds,
      hasMusic: output.hasMusic,
      titleSuffix: output.titleSuffix,
      ambientSoundCount: ambientSoundInfo.length,
    },
    'Theme-aware sleep audio stage completed'
  );

  return output;
}
