/**
 * Narrative Content Schema
 *
 * Schema definitions for narrative/story-based content like true crime,
 * mystery stories, historical documentaries, etc.
 */

import { z } from 'zod';

/**
 * TTS (Text-to-Speech) configuration
 */
export const NarrativeTTSConfigSchema = z.object({
  provider: z.enum(['elevenlabs', 'openai']).default('elevenlabs'),
  voiceId: z.string().describe('Voice ID for the TTS provider'),
  speed: z.number().min(0.5).max(2.0).default(1.0),
  stability: z.number().min(0).max(1).default(0.5).optional(),
  similarityBoost: z.number().min(0).max(1).default(0.75).optional(),
});

export type NarrativeTTSConfig = z.infer<typeof NarrativeTTSConfigSchema>;

/**
 * Image generation style configuration
 */
export const NarrativeImageStyleSchema = z.object({
  aesthetic: z.enum(['realistic', 'cinematic', 'noir', 'vintage', 'illustration', 'documentary']).default('cinematic'),
  colorPalette: z.enum(['dark', 'muted', 'dramatic', 'desaturated', 'warm', 'cold']).default('dark'),
  consistencyKeywords: z.array(z.string()).default([]),
});

export type NarrativeImageStyle = z.infer<typeof NarrativeImageStyleSchema>;

/**
 * Image generation configuration
 */
export const NarrativeImagesConfigSchema = z.object({
  provider: z.enum(['dalle', 'flux', 'midjourney']).default('dalle'),
  width: z.number().default(1792),
  height: z.number().default(1024),
  quality: z.enum(['standard', 'hd']).default('standard'),
  style: z.string().default('cinematic'),
  stylePrefix: z.string().optional(),
});

export type NarrativeImagesConfig = z.infer<typeof NarrativeImagesConfigSchema>;

/**
 * Video composition configuration
 */
export const NarrativeComposeConfigSchema = z.object({
  width: z.number().default(1920),
  height: z.number().default(1080),
  fps: z.number().default(30),
  kenBurnsZoom: z.number().min(1.0).max(1.3).default(1.08),
  transitionType: z.enum(['crossfade', 'cut', 'fade']).default('crossfade'),
  transitionDuration: z.number().default(0.8),
  musicVolume: z.number().min(0).max(1).default(0.12),
  duckingDb: z.number().min(-30).max(0).default(-14),
});

export type NarrativeComposeConfig = z.infer<typeof NarrativeComposeConfigSchema>;

/**
 * Video composition effects
 */
export const NarrativeEffectsConfigSchema = z.object({
  kenBurns: z.boolean().default(true),
  kenBurnsIntensity: z.number().min(1.0).max(1.3).default(1.08),
  kenBurnsDirection: z.enum(['zoom_in', 'zoom_out', 'random']).default('random'),
  transitions: z.enum(['crossfade', 'fade_black', 'fade_white', 'cut']).default('crossfade'),
  transitionDuration: z.number().min(0.3).max(3.0).default(1.0),
});

export type NarrativeEffectsConfig = z.infer<typeof NarrativeEffectsConfigSchema>;

/**
 * Music and audio configuration
 */
export const NarrativeMusicConfigSchema = z.object({
  enabled: z.boolean().default(true),
  mood: z.array(z.string()).default(['dark', 'tense', 'mysterious']),
  volume: z.number().min(0).max(1).default(0.12),
  duckingEnabled: z.boolean().default(true),
  duckingDb: z.number().min(-30).max(0).default(-14),
  fadeInSeconds: z.number().default(3),
  fadeOutSeconds: z.number().default(5),
});

export type NarrativeMusicConfig = z.infer<typeof NarrativeMusicConfigSchema>;

/**
 * Caption/subtitle configuration
 */
export const NarrativeCaptionsConfigSchema = z.object({
  enabled: z.boolean().default(true),
  format: z.enum(['srt', 'ass']).default('ass'),
  fontSize: z.number().default(24),
  fontColor: z.string().default('&HFFFFFF'),
  highlightColor: z.string().default('&H00FFFF'),
  outlineColor: z.string().default('&H000000'),
  outlineWidth: z.number().default(2),
  position: z.enum(['bottom', 'center', 'top']).default('bottom'),
  marginV: z.number().default(50),
  maxWordsPerLine: z.number().default(6),
  maxCharsPerLine: z.number().default(45),
  transcriptionProvider: z.enum(['whisper', 'assemblyai']).default('whisper'),
});

export type NarrativeCaptionsConfig = z.infer<typeof NarrativeCaptionsConfigSchema>;

/**
 * Topic/story configuration
 */
export const NarrativeTopicSchema = z.object({
  category: z.string(),
  items: z.array(z.string()),
  weight: z.number().default(1),
});

export type NarrativeTopic = z.infer<typeof NarrativeTopicSchema>;

/**
 * Script generation configuration
 */
export const NarrativeScriptConfigSchema = z.object({
  tone: z.enum(['suspenseful', 'documentary', 'dramatic', 'eerie', 'serious', 'conversational']).default('suspenseful'),
  narratorStyle: z.enum(['serious', 'conversational', 'dramatic', 'mysterious']).default('serious'),
  includeHook: z.boolean().default(true),
  includeCallToAction: z.boolean().default(true),
  wordsPerMinute: z.number().default(150),
});

export type NarrativeScriptConfig = z.infer<typeof NarrativeScriptConfigSchema>;

/**
 * Main narrative content configuration
 */
export const NarrativeContentSchema = z.object({
  enabled: z.boolean().default(false),

  // Content type
  style: z.enum(['true_crime', 'mystery', 'horror_fiction', 'historical', 'documentary', 'conspiracy']).default('true_crime'),

  // Duration
  targetDurationMinutes: z.number().min(3).max(45).default(12),

  // Script generation
  script: NarrativeScriptConfigSchema.default({}),

  // Voice/TTS
  tts: NarrativeTTSConfigSchema,

  // Image generation
  images: NarrativeImagesConfigSchema.default({}),

  // Video composition
  compose: NarrativeComposeConfigSchema.default({}),

  // Video effects (legacy, use compose instead)
  effects: NarrativeEffectsConfigSchema.default({}).optional(),

  // Music
  music: NarrativeMusicConfigSchema.default({}),

  // Captions
  captions: NarrativeCaptionsConfigSchema.default({}),

  // Topics pool for random selection
  topics: z.array(NarrativeTopicSchema).default([]),

  // Research settings
  research: z.object({
    enabled: z.boolean().default(true),
    useWebSearch: z.boolean().default(true),
    maxSources: z.number().default(5),
  }).default({}),

  // Cost limits
  maxCostPerVideo: z.number().default(2.0),
});

export type NarrativeContent = z.infer<typeof NarrativeContentSchema>;

/**
 * Script segment - a chunk of the narrative with timing and visual info
 */
export interface ScriptSegment {
  id: number;
  text: string;
  imagePrompt: string;
  estimatedDuration: number;
  mood: string;
  wordCount: number;
}

/**
 * Full script output from the script generation stage
 */
export interface ScriptOutput {
  title: string;
  description: string;
  fullScript: string;
  segments: ScriptSegment[];
  wordCount: number;
  estimatedDuration: number;
  tags: string[];
  /** Visual style guide for consistent image generation */
  visualStyle?: string;
}

/**
 * Word-level timing for precise captions
 */
export interface WordTiming {
  word: string;
  start: number;
  end: number;
}

/**
 * TTS output with timing information
 */
export interface TTSOutput {
  audioPath: string;
  duration: number;
  segmentTimings: Array<{
    segmentId: number;
    startTime: number;
    endTime: number;
  }>;
  wordTimings?: WordTiming[];
}

/**
 * Generated image output
 */
export interface GeneratedImage {
  segmentId: number;
  path: string;
  prompt: string;
  provider?: string;
  revisedPrompt?: string;
}

/**
 * Images stage output
 */
export interface NarrativeImagesOutput {
  images: GeneratedImage[];
  totalCost: number;
}

/**
 * Compose stage output
 */
export interface ComposeOutput {
  videoPath: string;
  duration: number;
  resolution: {
    width: number;
    height: number;
  };
}

/**
 * Caption entry for VTT/SRT generation
 */
export interface CaptionEntry {
  index: number;
  startTime: number;
  endTime: number;
  text: string;
}
