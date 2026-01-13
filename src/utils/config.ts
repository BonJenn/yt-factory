import { readFileSync, existsSync } from 'fs';
import yaml from 'js-yaml';
import { z } from 'zod';
import { resolve } from 'path';
import dotenv from 'dotenv';

// Load environment variables
dotenv.config();

const VoiceConfigSchema = z.object({
  providerId: z.string(),
  name: z.string(),
});

const ProviderConfigSchema = z.object({
  llm: z.object({
    type: z.string().default('openai'),
    model: z.string().default('gpt-4o'),
    temperature: z.number().default(0.7),
    maxTokens: z.number().default(4096),
  }),
  tts: z.object({
    type: z.string().default('elevenlabs'),
    defaultVoice: z.string().default('bright_female'),
    voices: z.record(VoiceConfigSchema).default({}),
  }),
  visual: z.object({
    type: z.string().default('pexels'),
    localStubPath: z.string().optional(),
    maxResultsPerQuery: z.number().default(20),
    preferredResolutions: z.object({
      longform: z.string().default('1920x1080'),
      shorts: z.string().default('1080x1920'),
    }).default({}),
    // Kling AI settings
    klingModel: z.string().optional(),
    klingMode: z.enum(['standard', 'pro']).optional(),
    klingDuration: z.union([z.literal(5), z.literal(10)]).optional(),
    klingAspectRatio: z.enum(['16:9', '9:16', '1:1']).optional(),
    preferGeneration: z.boolean().optional(),
    maxCostPerVideo: z.number().optional(),
    // Runway AI settings
    runwayVideoModel: z.string().optional(),
    runwayImageModel: z.string().optional(),
    runwayDuration: z.union([z.literal(4), z.literal(5), z.literal(6), z.literal(8), z.literal(10)]).optional(),
    runwayAspectRatio: z.enum(['16:9', '9:16', '1:1']).optional(),
    // Local gen settings
    maxGenerationDuration: z.number().optional(),
    generationTimeout: z.number().optional(),
  }),
  music: z.object({
    type: z.string().default('royalty_free'),
    libraryPath: z.string().default('./assets/music'),
    categories: z.record(z.array(z.string())).default({}),
  }),
  upload: z.object({
    type: z.string().default('youtube'),
    credentialsPath: z.string().default('./credentials/youtube_oauth.json'),
    tokenPath: z.string().default('./credentials/youtube_token.json'),
  }),
  analytics: z.object({
    type: z.string().default('youtube_analytics'),
    credentialsPath: z.string().default('./credentials/youtube_oauth.json'),
    tokenPath: z.string().default('./credentials/youtube_token.json'),
  }),
  research: z.object({
    type: z.string().default('tavily'),
    maxResults: z.number().default(10),
    searchDepth: z.string().default('advanced'),
  }),
});

const FFmpegConfigSchema = z.object({
  path: z.string().default('ffmpeg'),
  probePath: z.string().default('ffprobe'),
  threads: z.number().default(4),
  preset: z.string().default('medium'),
  videoCodec: z.string().default('libx264'),
  audioCodec: z.string().default('aac'),
  audioBitrate: z.string().default('192k'),
  crf: z.number().default(23),
  pixelFormat: z.string().default('yuv420p'),
});

const OutputConfigSchema = z.object({
  basePath: z.string().default('./out'),
  cleanupAfterDays: z.number().default(30),
  keepSuccessfulJobs: z.boolean().default(true),
});

const DatabaseConfigSchema = z.object({
  path: z.string().default('./data/yt-factory.db'),
  backupEnabled: z.boolean().default(true),
  backupIntervalHours: z.number().default(24),
});

const LoggingConfigSchema = z.object({
  level: z.string().default('info'),
  pretty: z.boolean().default(true),
  file: z.string().optional(),
  maxFiles: z.number().default(10),
  maxSize: z.string().default('10MB'),
});

const CostConfigSchema = z.object({
  llm: z.object({
    inputTokensPer1k: z.number().default(0.005),
    outputTokensPer1k: z.number().default(0.015),
  }),
  tts: z.object({
    perCharacter: z.number().default(0.00003),
  }),
  visual: z.object({
    perRequest: z.number().default(0),
    perDownload: z.number().default(0),
  }),
  research: z.object({
    perQuery: z.number().default(0.01),
  }),
});

const RateLimitConfigSchema = z.object({
  requestsPerMinute: z.number(),
  tokensPerMinute: z.number().optional(),
  charactersPerMinute: z.number().optional(),
});

const RateLimitsConfigSchema = z.object({
  llm: RateLimitConfigSchema.default({ requestsPerMinute: 60, tokensPerMinute: 150000 }),
  tts: RateLimitConfigSchema.default({ requestsPerMinute: 30, charactersPerMinute: 100000 }),
  visual: RateLimitConfigSchema.default({ requestsPerMinute: 200 }),
  research: RateLimitConfigSchema.default({ requestsPerMinute: 20 }),
});

export const ConfigSchema = z.object({
  version: z.string().default('1.0'),
  providers: ProviderConfigSchema,
  ffmpeg: FFmpegConfigSchema.default({}),
  output: OutputConfigSchema.default({}),
  database: DatabaseConfigSchema.default({}),
  logging: LoggingConfigSchema.default({}),
  costs: CostConfigSchema.default({
    llm: { inputTokensPer1k: 0.005, outputTokensPer1k: 0.015 },
    tts: { perCharacter: 0.00003 },
    visual: { perRequest: 0, perDownload: 0 },
    research: { perQuery: 0.01 },
  }),
  rateLimits: RateLimitsConfigSchema.default({
    llm: { requestsPerMinute: 60, tokensPerMinute: 150000 },
    tts: { requestsPerMinute: 30, charactersPerMinute: 100000 },
    visual: { requestsPerMinute: 200 },
    research: { requestsPerMinute: 20 },
  }),
});

export type Config = z.infer<typeof ConfigSchema>;

let cachedConfig: Config | null = null;

export function loadConfig(configPath?: string): Config {
  if (cachedConfig) {
    return cachedConfig;
  }

  const defaultPath = resolve(process.cwd(), 'config.yaml');
  const path = configPath || defaultPath;

  if (!existsSync(path)) {
    // Return defaults if no config file exists
    cachedConfig = ConfigSchema.parse({
      providers: {
        llm: {},
        tts: {},
        visual: {},
        music: {},
        upload: {},
        analytics: {},
        research: {},
      },
    });
    return cachedConfig;
  }

  const content = readFileSync(path, 'utf-8');
  const parsed = yaml.load(content) as Record<string, unknown>;
  cachedConfig = ConfigSchema.parse(parsed);
  return cachedConfig;
}

export function getEnv(key: string, defaultValue?: string): string {
  const value = process.env[key];
  if (value === undefined && defaultValue === undefined) {
    throw new Error(`Environment variable ${key} is required`);
  }
  return value ?? defaultValue!;
}

export function getEnvOptional(key: string): string | undefined {
  return process.env[key];
}

export function getOutputDir(): string {
  return process.env.OUTPUT_DIR || './out';
}

export function getChannelsDir(): string {
  return process.env.CHANNELS_DIR || './channels';
}

export function getDatabasePath(): string {
  return process.env.DATABASE_PATH || './data/yt-factory.db';
}

export function clearConfigCache(): void {
  cachedConfig = null;
}
