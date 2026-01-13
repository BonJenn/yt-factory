/**
 * Narrative Captions Stage
 *
 * Generates word-level timed captions from audio using AI transcription,
 * then burns them into the video for accessibility and engagement.
 */

import { resolve } from 'path';
import { mkdirSync, writeFileSync, existsSync, readFileSync, unlinkSync } from 'fs';
import { logger } from '../../../utils/logger.js';
import {
  NarrativeCaptionsConfig,
  WordTiming,
} from '../../blueprint/schema-narrative.js';
import { burnSubtitles, probe } from '../../../utils/ffmpeg.js';

export interface TranscriptionProvider {
  name: string;
  transcribe(audioPath: string): Promise<TranscriptionResult>;
}

export interface TranscriptionResult {
  text: string;
  words: WordTiming[];
  language: string;
  cost?: number;
}

export interface NarrativeCaptionsInput {
  jobId: string;
  videoPath: string;
  audioPath: string;
  captionsConfig: NarrativeCaptionsConfig;
  outputDir: string;
  existingWordTimings?: WordTiming[]; // If already have word timings from TTS
}

export interface NarrativeCaptionsOutput {
  videoPath: string;
  subtitlesPath: string;
  wordTimings: WordTiming[];
}

/**
 * Generate SRT subtitles from word timings
 * Groups words into caption blocks for readability
 */
function generateSRT(
  words: WordTiming[],
  maxWordsPerLine: number = 6,
  maxCharsPerLine: number = 40
): string {
  const subtitles: string[] = [];
  let subtitleIndex = 1;
  let currentWords: WordTiming[] = [];
  let currentChars = 0;

  for (const word of words) {
    const wordLength = word.word.length + 1; // +1 for space

    // Check if we need to start a new subtitle block
    const shouldBreak =
      currentWords.length >= maxWordsPerLine ||
      currentChars + wordLength > maxCharsPerLine ||
      (currentWords.length > 0 && word.start - currentWords[currentWords.length - 1].end > 0.5);

    if (shouldBreak && currentWords.length > 0) {
      // Output current block
      subtitles.push(formatSRTBlock(subtitleIndex, currentWords));
      subtitleIndex++;
      currentWords = [];
      currentChars = 0;
    }

    currentWords.push(word);
    currentChars += wordLength;
  }

  // Output final block
  if (currentWords.length > 0) {
    subtitles.push(formatSRTBlock(subtitleIndex, currentWords));
  }

  return subtitles.join('\n\n');
}

/**
 * Format a single SRT subtitle block
 */
function formatSRTBlock(index: number, words: WordTiming[]): string {
  const startTime = formatSRTTime(words[0].start);
  const endTime = formatSRTTime(words[words.length - 1].end);
  const text = words.map(w => w.word).join(' ');

  return `${index}\n${startTime} --> ${endTime}\n${text}`;
}

/**
 * Format time in SRT format (HH:MM:SS,mmm)
 */
function formatSRTTime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  const ms = Math.round((seconds % 1) * 1000);

  return `${pad(hours)}:${pad(minutes)}:${pad(secs)},${pad(ms, 3)}`;
}

function pad(num: number, size: number = 2): string {
  return num.toString().padStart(size, '0');
}

/**
 * Generate ASS subtitles with styling for word-by-word highlight effect
 */
function generateASS(
  words: WordTiming[],
  config: NarrativeCaptionsConfig
): string {
  const {
    fontSize = 24,
    fontColor = '&HFFFFFF',
    highlightColor = '&H00FFFF',
    outlineColor = '&H000000',
    position = 'bottom',
    marginV = 50,
  } = config;

  // ASS header with style definition
  const header = `[Script Info]
Title: Narrative Captions
ScriptType: v4.00+
PlayResX: 1920
PlayResY: 1080
WrapStyle: 0

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,${fontSize},${fontColor},${highlightColor},${outlineColor},&H80000000,1,0,0,0,100,100,0,0,1,2,1,${position === 'bottom' ? 2 : position === 'center' ? 5 : 8},20,20,${marginV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const events: string[] = [];
  const maxWordsPerLine = 6;
  let currentWords: WordTiming[] = [];

  for (let i = 0; i < words.length; i++) {
    currentWords.push(words[i]);

    // Check if we should output this block
    const shouldBreak =
      currentWords.length >= maxWordsPerLine ||
      i === words.length - 1 ||
      (i < words.length - 1 && words[i + 1].start - words[i].end > 0.5);

    if (shouldBreak) {
      // Generate dialogue line for this block
      const startTime = formatASSTime(currentWords[0].start);
      const endTime = formatASSTime(currentWords[currentWords.length - 1].end);
      const text = currentWords.map(w => w.word).join(' ');

      events.push(`Dialogue: 0,${startTime},${endTime},Default,,0,0,0,,${text}`);
      currentWords = [];
    }
  }

  return header + events.join('\n');
}

/**
 * Format time in ASS format (H:MM:SS.cc)
 */
function formatASSTime(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  const cs = Math.round((seconds % 1) * 100);

  return `${hours}:${pad(minutes)}:${pad(secs)}.${pad(cs)}`;
}

/**
 * Run narrative captions stage
 */
export async function runNarrativeCaptionsStage(
  input: NarrativeCaptionsInput,
  transcriptionProvider?: TranscriptionProvider
): Promise<NarrativeCaptionsOutput> {
  const { jobId, videoPath, audioPath, captionsConfig, outputDir, existingWordTimings } = input;

  logger.info(
    { jobId, hasExistingTimings: !!existingWordTimings },
    'Starting narrative captions stage'
  );

  // Create output directories
  const captionsDir = resolve(outputDir, 'captions');
  const videoDir = resolve(outputDir, 'video');
  mkdirSync(captionsDir, { recursive: true });
  mkdirSync(videoDir, { recursive: true });

  let wordTimings: WordTiming[];

  // Step 1: Get word timings (from existing or transcription)
  if (existingWordTimings && existingWordTimings.length > 0) {
    logger.debug('Using existing word timings');
    wordTimings = existingWordTimings;
  } else if (transcriptionProvider) {
    logger.info({ provider: transcriptionProvider.name }, 'Transcribing audio');
    const result = await transcriptionProvider.transcribe(audioPath);
    wordTimings = result.words;
  } else {
    // Fallback: Generate approximate timings from script
    logger.warn('No word timings available, generating approximations');
    wordTimings = await generateApproximateTimings(audioPath);
  }

  // Step 2: Generate subtitle files
  const srtPath = resolve(captionsDir, 'captions.srt');
  const assPath = resolve(captionsDir, 'captions.ass');

  const srtContent = generateSRT(
    wordTimings,
    captionsConfig.maxWordsPerLine,
    captionsConfig.maxCharsPerLine
  );
  writeFileSync(srtPath, srtContent);

  const assContent = generateASS(wordTimings, captionsConfig);
  writeFileSync(assPath, assContent);

  logger.debug({ srtPath, assPath }, 'Subtitle files generated');

  // Step 3: Burn subtitles into video
  const outputVideoPath = resolve(videoDir, 'narrative_captioned.mp4');
  const subtitlesPath = captionsConfig.format === 'ass' ? assPath : srtPath;

  logger.info('Burning subtitles into video');

  await burnSubtitles(
    videoPath,
    subtitlesPath,
    outputVideoPath,
    {
      fontSize: captionsConfig.fontSize,
      fontColor: captionsConfig.fontColor,
      outlineColor: captionsConfig.outlineColor,
      outlineWidth: captionsConfig.outlineWidth,
      position: captionsConfig.position,
      marginV: captionsConfig.marginV,
    }
  );

  // Save word timings for reference
  const timingsPath = resolve(captionsDir, 'word_timings.json');
  writeFileSync(timingsPath, JSON.stringify(wordTimings, null, 2));

  logger.info(
    { jobId, outputVideoPath, wordCount: wordTimings.length },
    'Narrative captions stage completed'
  );

  return {
    videoPath: outputVideoPath,
    subtitlesPath,
    wordTimings,
  };
}

/**
 * Generate approximate word timings when transcription is not available
 * Uses script text and audio duration to estimate timing
 */
async function generateApproximateTimings(audioPath: string): Promise<WordTiming[]> {
  // This is a fallback - real implementation should use actual transcription
  logger.warn('Using approximate word timings - consider using a transcription provider');

  const probeResult = await probe(audioPath);
  const duration = probeResult.format.duration;

  // Return empty array - in production, would parse script and distribute timing
  return [];
}

/**
 * Estimate captions cost based on audio duration
 */
export function estimateCaptionsCost(
  durationSeconds: number,
  provider: 'whisper' | 'assemblyai' | 'rev'
): number {
  const durationMinutes = durationSeconds / 60;

  const pricing: Record<string, number> = {
    whisper: 0.006, // $0.006 per minute
    assemblyai: 0.01, // $0.01 per minute
    rev: 0.25, // $0.25 per minute (human-level accuracy)
  };

  return durationMinutes * (pricing[provider] || 0.006);
}

/**
 * OpenAI Whisper transcription provider
 */
export class WhisperTranscriptionProvider implements TranscriptionProvider {
  readonly name = 'whisper';
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async transcribe(audioPath: string): Promise<TranscriptionResult> {
    const { readFileSync } = await import('fs');
    const { basename } = await import('path');

    // Read file into buffer and create Blob
    const fileBuffer = readFileSync(audioPath);
    const fileName = basename(audioPath);
    const fileBlob = new Blob([fileBuffer], { type: 'audio/mpeg' });

    // Use native FormData (Node 18+)
    const formData = new FormData();
    formData.append('file', fileBlob, fileName);
    formData.append('model', 'whisper-1');
    formData.append('response_format', 'verbose_json');
    formData.append('timestamp_granularities[]', 'word');

    const response = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${this.apiKey}`,
      },
      body: formData,
    });

    if (!response.ok) {
      const errorText = await response.text();
      throw new Error(`Whisper API error: ${response.status} - ${errorText}`);
    }

    const data = await response.json() as {
      text: string;
      language: string;
      words?: Array<{ word: string; start: number; end: number }>;
    };

    const words: WordTiming[] = (data.words || []).map(w => ({
      word: w.word,
      start: w.start,
      end: w.end,
    }));

    // Estimate cost based on audio duration
    const probeResult = await probe(audioPath);
    const durationMinutes = probeResult.format.duration / 60;
    const cost = durationMinutes * 0.006;

    return {
      text: data.text,
      words,
      language: data.language,
      cost,
    };
  }
}
