import { readdirSync, existsSync, mkdirSync } from 'fs';
import { resolve, extname, basename } from 'path';
import {
  MusicProvider,
  MusicProviderConfig,
  MusicTrack,
  MusicSearchOptions,
  MusicMixOptions,
} from '../interfaces/music.js';
import { logger } from '../../utils/logger.js';
import { probe, runFFmpeg } from '../../utils/ffmpeg.js';

const AUDIO_EXTENSIONS = ['.mp3', '.wav', '.ogg', '.m4a', '.flac'];

export class RoyaltyFreeMusicProvider implements MusicProvider {
  readonly name = 'royalty_free';
  private libraryPath: string;
  private categories: Record<string, string[]>;
  private trackCache: Map<string, MusicTrack> = new Map();
  private initialized = false;

  constructor(config: MusicProviderConfig) {
    this.libraryPath = config.libraryPath;
    this.categories = config.categories || {};
  }

  private async initialize(): Promise<void> {
    if (this.initialized) return;

    if (!existsSync(this.libraryPath)) {
      logger.warn({ path: this.libraryPath }, 'Music library path does not exist');
      this.initialized = true;
      return;
    }

    const files = readdirSync(this.libraryPath);

    for (const file of files) {
      const ext = extname(file).toLowerCase();
      if (!AUDIO_EXTENSIONS.includes(ext)) continue;

      const filePath = resolve(this.libraryPath, file);
      const id = basename(file, ext);

      try {
        const probeResult = await probe(filePath);
        const track: MusicTrack = {
          id,
          name: id.replace(/[-_]/g, ' '),
          path: filePath,
          durationSeconds: probeResult.format.duration,
          license: 'Royalty-Free',
          mood: this.inferMoodFromFilename(id),
        };

        this.trackCache.set(id, track);
      } catch (error) {
        logger.warn({ file, error }, 'Failed to probe audio file');
      }
    }

    this.initialized = true;
    logger.debug({ trackCount: this.trackCache.size }, 'Music library initialized');
  }

  private inferMoodFromFilename(filename: string): string[] {
    const moods: string[] = [];
    const lower = filename.toLowerCase();

    const moodKeywords: Record<string, string[]> = {
      upbeat: ['upbeat', 'happy', 'energetic', 'fun', 'positive'],
      light: ['light', 'soft', 'gentle'],
      trendy: ['trendy', 'modern', 'chill', 'hip', 'beat'],
      dramatic: ['dramatic', 'epic', 'intense', 'powerful'],
      relaxing: ['relax', 'peaceful', 'soothing'],
      // Sleep/Ambient moods
      sleepy: ['sleep', 'sleepy', 'dreamy', 'lullaby', 'night', 'nighttime'],
      ambient: ['ambient', 'atmosphere', 'atmospheric', 'drone', 'pad', 'ethereal'],
      lofi: ['lofi', 'lo-fi', 'lowfi', 'chillhop', 'study'],
      cozy: ['cozy', 'warm', 'comfort', 'fireplace', 'cabin', 'cottage'],
      calm: ['calm', 'tranquil', 'serene', 'quiet', 'still'],
      meditation: ['meditation', 'meditate', 'zen', 'mindful', 'yoga', 'spa'],
      // Theme-specific moods for sleep content
      piano: ['piano', 'keys', 'keyboard'],
      zen: ['zen', 'japanese', 'eastern', 'asia', 'oriental'],
      ethereal: ['ethereal', 'mystical', 'magical', 'fantasy', 'fairy', 'elf'],
    };

    for (const [mood, keywords] of Object.entries(moodKeywords)) {
      if (keywords.some((kw) => lower.includes(kw))) {
        moods.push(mood);
      }
    }

    // Auto-assign moods based on filename prefixes
    if (lower.startsWith('sleep') && !moods.includes('calm')) {
      moods.push('calm');
      moods.push('sleepy');
    }
    if (lower.includes('ambient') && !moods.includes('ambient')) {
      moods.push('ambient');
    }
    // Theme-specific prefix detection
    if (lower.startsWith('zen-') || lower.startsWith('zen_')) {
      if (!moods.includes('zen')) moods.push('zen');
      if (!moods.includes('meditation')) moods.push('meditation');
      if (!moods.includes('calm')) moods.push('calm');
    }
    if (lower.startsWith('fantasy-') || lower.startsWith('fantasy_')) {
      if (!moods.includes('fantasy')) moods.push('fantasy');
      if (!moods.includes('ethereal')) moods.push('ethereal');
      if (!moods.includes('mystical')) moods.push('mystical');
    }
    if (lower.startsWith('lofi-') || lower.startsWith('lofi_') || lower.startsWith('lo-fi')) {
      if (!moods.includes('lofi')) moods.push('lofi');
      if (!moods.includes('calm')) moods.push('calm');
    }
    if (lower.startsWith('calm-') || lower.startsWith('calm_')) {
      if (!moods.includes('calm')) moods.push('calm');
      if (!moods.includes('relaxing')) moods.push('relaxing');
    }
    if (lower.includes('piano')) {
      if (!moods.includes('piano')) moods.push('piano');
    }
    if (lower.includes('meditation')) {
      if (!moods.includes('meditation')) moods.push('meditation');
    }

    return moods;
  }

  async search(options: MusicSearchOptions): Promise<MusicTrack[]> {
    await this.initialize();

    let tracks = Array.from(this.trackCache.values());

    // Filter by mood
    if (options.mood && options.mood.length > 0) {
      tracks = tracks.filter((track) =>
        options.mood!.some((m) => track.mood?.includes(m))
      );
    }

    // Filter by duration
    if (options.minDuration) {
      tracks = tracks.filter((t) => t.durationSeconds >= options.minDuration!);
    }
    if (options.maxDuration) {
      tracks = tracks.filter((t) => t.durationSeconds <= options.maxDuration!);
    }

    // Filter by genre
    if (options.genre) {
      tracks = tracks.filter((t) =>
        t.genre?.toLowerCase().includes(options.genre!.toLowerCase())
      );
    }

    return tracks;
  }

  async getTrackById(id: string): Promise<MusicTrack | null> {
    await this.initialize();
    return this.trackCache.get(id) || null;
  }

  async getRandomTrack(options?: MusicSearchOptions): Promise<MusicTrack | null> {
    const tracks = await this.search(options || {});
    if (tracks.length === 0) return null;

    const randomIndex = Math.floor(Math.random() * tracks.length);
    return tracks[randomIndex];
  }

  async listAllTracks(): Promise<MusicTrack[]> {
    await this.initialize();
    return Array.from(this.trackCache.values());
  }

  async mixWithVideo(options: MusicMixOptions): Promise<string> {
    const { track, videoPath, outputPath, volume, duckingDb, fadeInMs, fadeOutMs, loopToFit } = options;

    // Get video info and check for audio stream
    const videoProbe = await probe(videoPath);
    const videoDuration = videoProbe.format.duration;
    const hasAudioStream = videoProbe.streams.some((s) => s.codecType === 'audio');

    // Build audio filter
    const filters: string[] = [];

    // Volume adjustment
    filters.push(`volume=${volume}`);

    // Fade in/out
    if (fadeInMs) {
      filters.push(`afade=t=in:st=0:d=${fadeInMs / 1000}`);
    }
    if (fadeOutMs) {
      const fadeStart = videoDuration - fadeOutMs / 1000;
      filters.push(`afade=t=out:st=${fadeStart}:d=${fadeOutMs / 1000}`);
    }

    const musicInputOptions: string[] = [];
    if (loopToFit && track.durationSeconds < videoDuration) {
      const loopCount = Math.ceil(videoDuration / track.durationSeconds);
      musicInputOptions.push('-stream_loop', String(loopCount));
    }

    let filterComplex: string;

    if (hasAudioStream) {
      // Mix music with existing audio (voice)
      filterComplex = [
        `[1:a]${filters.join(',')}[music]`,
        `[0:a]volume=1[voice]`,
        `[music][voice]amix=inputs=2:duration=first:dropout_transition=3,dynaudnorm=p=0.9[aout]`,
      ].join(';');
    } else {
      // No existing audio - just add music with normalization
      logger.debug('Video has no audio stream, adding music only');
      filterComplex = `[1:a]${filters.join(',')},dynaudnorm=p=0.9[aout]`;
    }

    await runFFmpeg({
      inputs: [
        { path: videoPath },
        { path: track.path, options: musicInputOptions },
      ],
      filterComplex,
      outputs: [{
        path: outputPath,
        options: [
          '-map', '0:v',
          '-map', '[aout]',
          '-c:v', 'copy',
          '-c:a', 'aac',
          '-b:a', '192k',
          '-t', String(videoDuration),
        ],
      }],
    });

    logger.debug(
      { track: track.name, outputPath, hadExistingAudio: hasAudioStream },
      'Music mixed with video'
    );

    return outputPath;
  }
}

export function createRoyaltyFreeMusicProvider(
  config: MusicProviderConfig
): MusicProvider {
  return new RoyaltyFreeMusicProvider(config);
}
