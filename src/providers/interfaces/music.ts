export interface MusicTrack {
  id: string;
  name: string;
  path: string;
  durationSeconds: number;
  bpm?: number;
  key?: string;
  genre?: string;
  mood?: string[];
  license: string;
  attribution?: string;
}

export interface MusicSearchOptions {
  mood?: string[];
  genre?: string;
  minDuration?: number;
  maxDuration?: number;
  bpmRange?: { min: number; max: number };
}

export interface MusicMixOptions {
  track: MusicTrack;
  videoPath: string;
  outputPath: string;
  volume: number; // 0 - 1
  duckingDb: number; // How much to reduce music during speech
  fadeInMs?: number;
  fadeOutMs?: number;
  loopToFit?: boolean;
}

export interface MusicProvider {
  readonly name: string;

  search(options: MusicSearchOptions): Promise<MusicTrack[]>;

  getTrackById(id: string): Promise<MusicTrack | null>;

  getRandomTrack(options?: MusicSearchOptions): Promise<MusicTrack | null>;

  listAllTracks(): Promise<MusicTrack[]>;

  mixWithVideo(options: MusicMixOptions): Promise<string>;
}

export interface MusicProviderConfig {
  libraryPath: string;
  categories?: Record<string, string[]>;
}
