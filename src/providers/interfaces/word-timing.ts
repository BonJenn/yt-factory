/**
 * Word Timing Provider Interface
 *
 * Provides word-level timestamps for precise caption synchronization.
 * Can use TTS native timestamps, forced alignment (Whisper), or even splitting.
 */

export interface WordTiming {
  word: string;
  startMs: number;
  endMs: number;
  confidence?: number;
}

export interface WordTimingResult {
  words: WordTiming[];
  totalDurationMs: number;
  provider: string;
}

export interface WordTimingOptions {
  /** Minimum duration for a word in milliseconds */
  minWordDurationMs?: number;
  /** Whether to merge very short words with neighbors */
  mergeShortWords?: boolean;
  /** Threshold for short word merging (word length) */
  shortWordThreshold?: number;
  /** Sync offset in milliseconds (negative = show earlier) */
  syncOffsetMs?: number;
  /** Language code for transcription */
  language?: string;
}

export interface WordTimingProvider {
  readonly name: string;

  /**
   * Get word-level timestamps for the given audio and transcript
   * @param audioPath Path to the audio file (WAV or MP3)
   * @param transcript The text that was spoken
   * @param options Configuration options
   */
  getWordTimings(
    audioPath: string,
    transcript: string,
    options?: WordTimingOptions
  ): Promise<WordTimingResult>;

  /**
   * Check if the provider is available (dependencies installed, etc.)
   */
  isAvailable(): Promise<boolean>;
}

export interface WordTimingProviderConfig {
  /** Path to Whisper model or binary */
  modelPath?: string;
  /** Whisper model size: tiny, base, small, medium, large */
  modelSize?: 'tiny' | 'base' | 'small' | 'medium' | 'large';
  /** Device to use: cpu, cuda, metal */
  device?: 'cpu' | 'cuda' | 'metal';
  /** Number of threads for CPU inference */
  threads?: number;
}

/**
 * Normalize word timings to ensure they are valid and monotonically increasing
 */
export function normalizeWordTimings(
  words: WordTiming[],
  options: WordTimingOptions = {}
): WordTiming[] {
  const {
    minWordDurationMs = 80,
    mergeShortWords = true,
    shortWordThreshold = 2,
    syncOffsetMs = 0,
  } = options;

  if (words.length === 0) return [];

  const normalized: WordTiming[] = [];
  let lastEndMs = 0;

  for (let i = 0; i < words.length; i++) {
    const word = words[i];

    // Apply sync offset
    let startMs = word.startMs + syncOffsetMs;
    let endMs = word.endMs + syncOffsetMs;

    // Clamp to non-negative
    startMs = Math.max(0, startMs);
    endMs = Math.max(startMs + minWordDurationMs, endMs);

    // Ensure monotonically increasing
    if (startMs < lastEndMs) {
      startMs = lastEndMs;
      endMs = Math.max(startMs + minWordDurationMs, endMs);
    }

    // Ensure minimum duration
    if (endMs - startMs < minWordDurationMs) {
      endMs = startMs + minWordDurationMs;
    }

    // Check if we should merge with previous word
    if (
      mergeShortWords &&
      normalized.length > 0 &&
      word.word.length <= shortWordThreshold
    ) {
      const prev = normalized[normalized.length - 1];
      // Merge if the gap is small or word is very short
      if (startMs - prev.endMs < 100 || word.word.length <= 1) {
        prev.word = `${prev.word} ${word.word}`;
        prev.endMs = endMs;
        lastEndMs = endMs;
        continue;
      }
    }

    normalized.push({
      word: word.word,
      startMs,
      endMs,
      confidence: word.confidence,
    });

    lastEndMs = endMs;
  }

  return normalized;
}

/**
 * Generate even-split word timings when no alignment is available
 */
export function generateEvenSplitTimings(
  transcript: string,
  totalDurationMs: number,
  options: WordTimingOptions = {}
): WordTimingResult {
  const { syncOffsetMs = 0 } = options;

  const words = transcript.split(/[\s—]+/).filter((w) => w.length > 0);
  if (words.length === 0) {
    return { words: [], totalDurationMs, provider: 'even_split' };
  }

  const timePerWord = totalDurationMs / words.length;
  const timings: WordTiming[] = [];

  for (let i = 0; i < words.length; i++) {
    const startMs = i * timePerWord + syncOffsetMs;
    const endMs = startMs + timePerWord;

    timings.push({
      word: words[i],
      startMs: Math.max(0, startMs),
      endMs: Math.max(0, endMs),
      confidence: 1.0,
    });
  }

  return {
    words: normalizeWordTimings(timings, options),
    totalDurationMs,
    provider: 'even_split',
  };
}
