/**
 * Sleep/Ambient Content Schema Types
 *
 * Defines configuration schemas for sleep/ambient content channels
 * that generate POV cozy atmosphere videos with looped visuals
 * and layered ambient audio.
 */

import { z } from 'zod';

// ============================================
// Scene Types
// ============================================
export const SceneTypeSchema = z.enum([
  'cozy_indoor',     // Cabin, bedroom, living room
  'urban_highrise',  // NYC penthouse, Tokyo apartment, skyline views
  'natural_outdoor', // Forest clearing, beach hut, mountain lodge
  'vehicle',         // Train compartment, plane cabin, car interior
  'fantasy',         // Castle room, spaceship, underwater dome
]);

export const SceneLocationSchema = z.object({
  type: SceneTypeSchema,
  setting: z.string(), // e.g., "luxury NYC penthouse", "Swedish cabin"
  viewDescription: z.string().optional(), // What's visible through windows
  interiorDetails: z.array(z.string()).default([]), // e.g., ["fireplace", "bookshelf", "cozy bed"]
});

// ============================================
// Weather/Atmosphere Types
// ============================================
export const WeatherTypeSchema = z.enum([
  'rain',
  'thunderstorm',
  'snowstorm',
  'light_snow',
  'wind',
  'fireplace',      // Interior warmth effect
  'ocean_waves',    // For coastal settings
  'night_ambience', // Crickets, distant sounds
  'city_ambience',  // Distant traffic, muffled city sounds
]);

// ============================================
// Audio Layer Configuration
// ============================================
export const AmbientSoundLayerSchema = z.object({
  type: WeatherTypeSchema,
  volume: z.number().min(0).max(1).default(0.4),
  loop: z.boolean().default(true),
  fadeInSeconds: z.number().default(3),
  fadeOutSeconds: z.number().default(5),
});

export const MusicLayerSchema = z.object({
  mood: z.enum(['sleepy', 'ambient', 'lofi', 'calm', 'cozy', 'meditation']),
  volume: z.number().min(0).max(1).default(0.15),
  loop: z.boolean().default(true),
  fadeInSeconds: z.number().default(5),
  fadeOutSeconds: z.number().default(15),
});

export const SleepAudioConfigSchema = z.object({
  music: MusicLayerSchema,
  ambientLayers: z.array(AmbientSoundLayerSchema).min(1).max(4),
  masterVolume: z.number().min(0).max(1).default(1.0),
  crossfadeLoopMs: z.number().default(2000), // Crossfade duration for seamless loops
});

// ============================================
// Visual Generation Configuration
// ============================================
export const SleepVisualConfigSchema = z.object({
  /** Duration of the AI-generated clip in seconds */
  clipDurationSeconds: z.number().min(5).max(10).default(10),

  /** Target total video duration in hours (0.01 = ~36 seconds for testing) */
  targetDurationHours: z.number().min(0.01).max(12).default(3),

  /** Aspect ratio for the video */
  aspectRatio: z.enum(['16:9', '9:16', '1:1']).default('16:9'),

  /** Kling generation mode */
  generationMode: z.enum(['standard', 'pro']).default('standard'),

  /** Crossfade duration between loop points (ms) for smoother looping */
  loopCrossfadeMs: z.number().default(1000),

  /** Seconds to trim from start of subsequent loops (skips "rain starting" transitions) */
  loopTrimStartSeconds: z.number().default(1.5),

  /** Whether to add subtle camera movement/parallax */
  addSubtleMotion: z.boolean().default(false),

  /** Visual style keywords to include in prompt */
  styleKeywords: z.array(z.string()).default([
    'cozy',
    'warm lighting',
    'atmospheric',
    'cinematic',
    'peaceful',
    'night time',
  ]),

  /** Things to avoid in generation */
  negativePrompt: z.string().default(
    'people, faces, text, watermark, logo, blurry, distorted, bright harsh lighting, daytime'
  ),
});

// ============================================
// Concept Generation Configuration
// ============================================
export const ConceptTemplateSchema = z.object({
  /** Template string with {location}, {weather}, {detail} placeholders */
  template: z.string(),
  /** Weight for random selection (higher = more likely) */
  weight: z.number().default(1),
});

export const ConceptGenerationConfigSchema = z.object({
  /** Whether to use LLM for concept generation or pick from templates */
  useLLM: z.boolean().default(true),

  /** Base templates for POV concepts */
  templates: z.array(ConceptTemplateSchema).default([
    { template: "POV you're sleeping in a {location} during a {weather}", weight: 2 },
    { template: "POV you're falling asleep in a {location} with {weather} outside", weight: 2 },
    { template: "POV you're cozy in a {location} while {weather} surrounds you", weight: 1 },
    { template: "POV late night in a {location}, {weather} in the background", weight: 1 },
  ]),

  /** Location options for template filling */
  locations: z.array(z.string()).default([
    'luxury NYC penthouse',
    'cozy Swedish cabin',
    'Japanese ryokan',
    'Irish countryside cottage',
    'Parisian attic apartment',
    'Alpine ski lodge',
    'Seattle houseboat',
    'Scottish highland manor',
    'Moroccan riad',
    'Norwegian fjord cabin',
    'Victorian London townhouse',
    'Greek island villa',
    'night train through Europe',
    'rainy Tokyo apartment',
    'Canadian wilderness cabin',
  ]),

  /** Weather/atmosphere options */
  weatherOptions: z.array(z.string()).default([
    'thunderstorm',
    'gentle rain',
    'heavy snowstorm',
    'crackling fireplace',
    'wind howling',
    'distant thunder',
    'light snow falling',
    'ocean waves crashing',
  ]),
});

// ============================================
// Title/Packaging for Sleep Content
// ============================================
export const SleepTitleConfigSchema = z.object({
  /** Title templates with {concept}, {duration}, {weather} placeholders */
  templates: z.array(z.string()).default([
    '{concept} | {duration} | Sleep Sounds',
    '{concept} - {weather} Ambience for Deep Sleep',
    '{concept} | Relaxing {weather} Sounds',
    'Sleep in a {location} | {weather} | {duration}',
  ]),

  /** Include duration in title */
  includeDuration: z.boolean().default(true),

  /** Max title length */
  maxChars: z.number().default(100),
});

export const SleepPackagingConfigSchema = z.object({
  title: SleepTitleConfigSchema.default({}),

  /** Tags to always include */
  baseTags: z.array(z.string()).default([
    'sleep',
    'relaxing',
    'ambient',
    'rain sounds',
    'white noise',
    'cozy',
    'asmr',
    'sleep music',
    'relaxation',
    'meditation',
    'study music',
    'focus',
  ]),

  /** Description template */
  descriptionTemplate: z.string().default(`{concept}

Perfect for:
• Falling asleep
• Deep relaxation
• Study sessions
• Reading
• Meditation
• Work focus

{duration} of uninterrupted ambient atmosphere.

🎧 Best experienced with headphones

#sleep #relaxing #ambient #cozy`),
});

// ============================================
// Complete Sleep Content Configuration
// ============================================
export const SleepContentSchema = z.object({
  /** Enable sleep content mode */
  enabled: z.boolean().default(true),

  /** Scene configuration */
  scene: SceneLocationSchema.optional(),

  /** Audio layers configuration */
  audio: SleepAudioConfigSchema,

  /** Visual generation settings */
  visuals: SleepVisualConfigSchema.default({}),

  /** Concept generation settings */
  concept: ConceptGenerationConfigSchema.default({}),

  /** Packaging settings */
  packaging: SleepPackagingConfigSchema.default({}),

  /** Daily upload schedule (hour in 24h format, UTC) */
  dailyUploadHourUTC: z.number().min(0).max(23).default(20), // 8 PM UTC

  /** Cost limit per video (USD) */
  maxCostPerVideo: z.number().default(5),

  /** Number of Shorts to generate after each long-form video (0 to disable) */
  shortsPerVideo: z.number().min(0).max(10).default(3),
});

// ============================================
// Weather to Sound Mapping
// ============================================
export const WeatherSoundMappingSchema = z.record(
  WeatherTypeSchema,
  z.array(z.string()) // Sound file paths or IDs
);

export const defaultWeatherSoundMapping: Record<string, string[]> = {
  rain: ['rain/gentle-rain.mp3', 'rain/rain-on-window.mp3'],
  thunderstorm: ['rain/heavy-rain.mp3', 'thunder/distant-thunder.mp3'],
  snowstorm: ['wind/howling-wind.mp3', 'wind/blizzard.mp3'],
  light_snow: ['wind/gentle-wind.mp3'],
  wind: ['wind/wind-through-trees.mp3', 'wind/gentle-wind.mp3'],
  fireplace: ['fire/crackling-fire.mp3', 'fire/fireplace-pops.mp3'],
  ocean_waves: ['water/ocean-waves.mp3', 'water/distant-waves.mp3'],
  night_ambience: ['nature/crickets.mp3', 'nature/night-forest.mp3'],
  city_ambience: ['city/distant-traffic.mp3', 'city/muffled-city.mp3'],
};

// ============================================
// Type Exports
// ============================================
export type SceneType = z.infer<typeof SceneTypeSchema>;
export type SceneLocation = z.infer<typeof SceneLocationSchema>;
export type WeatherType = z.infer<typeof WeatherTypeSchema>;
export type AmbientSoundLayer = z.infer<typeof AmbientSoundLayerSchema>;
export type MusicLayer = z.infer<typeof MusicLayerSchema>;
export type SleepAudioConfig = z.infer<typeof SleepAudioConfigSchema>;
export type SleepVisualConfig = z.infer<typeof SleepVisualConfigSchema>;
export type ConceptTemplate = z.infer<typeof ConceptTemplateSchema>;
export type ConceptGenerationConfig = z.infer<typeof ConceptGenerationConfigSchema>;
export type SleepTitleConfig = z.infer<typeof SleepTitleConfigSchema>;
export type SleepPackagingConfig = z.infer<typeof SleepPackagingConfigSchema>;
export type SleepContent = z.infer<typeof SleepContentSchema>;
