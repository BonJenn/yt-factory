/**
 * Narrative Job Runner
 *
 * Orchestrates the narrative content pipeline stages:
 * 1. Script Generation (LLM)
 * 2. TTS (Text-to-Speech)
 * 3. Image Generation (DALL-E/etc)
 * 4. Compose (Ken Burns + audio mixing)
 * 5. Captions (word-level subtitles)
 * 6. Packaging (title, description, tags)
 * 7. Upload (YouTube)
 */

import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'fs';
import { resolve } from 'path';
import yaml from 'js-yaml';
import { logger, createJobLogger } from '../../utils/logger.js';
import { getOutputDir, getEnv } from '../../utils/config.js';
import {
  createJob,
  getJob,
  updateJobStatus,
  updateJobOutput,
  Job,
} from '../../db/models/job.js';
import {
  createCheckpoint,
  updateCheckpointStatus,
  getCheckpointsForJob,
  CheckpointStage,
} from '../../db/models/checkpoint.js';

// Narrative pipeline stages
import {
  runNarrativeScriptStage,
  NarrativeScriptInput,
} from './stages/narrative-script.js';
import {
  runNarrativeTTSStage,
  NarrativeTTSInput,
} from './stages/narrative-tts.js';
import {
  runNarrativeImagesStage,
  NarrativeImagesInput,
  NarrativeImagesOutput,
  ImageProvider,
} from './stages/narrative-images.js';
import {
  runNarrativeComposeStage,
  NarrativeComposeInput,
  NarrativeComposeOutput,
} from './stages/narrative-compose.js';
import {
  runNarrativeCaptionsStage,
  NarrativeCaptionsInput,
  NarrativeCaptionsOutput,
  WhisperTranscriptionProvider,
} from './stages/narrative-captions.js';

// Types
import {
  NarrativeContent,
  ScriptOutput,
  TTSOutput,
  GeneratedImage,
} from '../blueprint/schema-narrative.js';

// Providers
import { createElevenLabsProvider } from '../../providers/tts/elevenlabs.js';
import { createOpenAITTSProvider } from '../../providers/tts/openai-tts.js';
import { createDalleImageProvider } from '../../providers/images/dalle.js';
import { LLMProvider } from '../../providers/interfaces/llm.js';

export interface NarrativeJobOptions {
  channelSlug: string;
  topic?: string; // Specific topic, or will pick from topics pool
  targetDurationMinutes?: number;
}

export interface NarrativeJobContext {
  jobId: string;
  channelSlug: string;
  config: NarrativeContent;
  uploadConfig: BlueprintUploadConfig;
  outputDir: string;
  logger: ReturnType<typeof createJobLogger>;
}

export interface NarrativePipelineState {
  topic?: string;
  script?: ScriptOutput;
  tts?: TTSOutput;
  images?: NarrativeImagesOutput;
  compose?: NarrativeComposeOutput;
  captions?: NarrativeCaptionsOutput;
  packaging?: NarrativePackagingOutput;
}

export interface NarrativePackagingOutput {
  title: string;
  description: string;
  tags: string[];
  thumbnailPath?: string;
}

// Stage order for narrative pipeline
const NARRATIVE_STAGE_ORDER: CheckpointStage[] = [
  'script' as CheckpointStage,
  'tts' as CheckpointStage,
  'visuals' as CheckpointStage, // Using 'visuals' for images
  'edit' as CheckpointStage, // Using 'edit' for compose
  'captions' as CheckpointStage, // Add captions/subtitles
  'packaging' as CheckpointStage,
  'upload' as CheckpointStage,
];

/**
 * Upload configuration from blueprint
 */
export interface BlueprintUploadConfig {
  enabled: boolean;
  tokenPath?: string;
  schedule?: {
    frequency: string;
    time: string;
    timezone: string;
  };
  category?: string;
  defaultTags?: string[];
}

/**
 * Load narrative configuration from blueprint
 */
async function loadNarrativeConfig(channelSlug: string): Promise<{
  config: NarrativeContent;
  uploadConfig: BlueprintUploadConfig;
  blueprintPath: string;
}> {
  const possiblePaths = [
    resolve(process.cwd(), 'channels', channelSlug, 'blueprint.yaml'),
    resolve(process.cwd(), 'channels', channelSlug, 'blueprint.yml'),
  ];

  for (const blueprintPath of possiblePaths) {
    if (existsSync(blueprintPath)) {
      const content = readFileSync(blueprintPath, 'utf-8');
      const blueprint = yaml.load(content) as Record<string, unknown>;

      // Extract narrative config
      const narrativeConfig = blueprint.narrative as NarrativeContent;
      if (!narrativeConfig) {
        throw new Error(`Blueprint at ${blueprintPath} does not have narrative configuration`);
      }

      // Extract upload config
      const uploadConfig = (blueprint.upload || { enabled: false }) as BlueprintUploadConfig;

      return { config: narrativeConfig, uploadConfig, blueprintPath };
    }
  }

  throw new Error(`No blueprint found for channel: ${channelSlug}`);
}

/**
 * Select a topic from the topics pool or use provided topic
 */
function selectTopic(config: NarrativeContent, providedTopic?: string): string {
  if (providedTopic) {
    return providedTopic;
  }

  // Get all topics from the pool
  const allTopics: string[] = [];
  for (const category of config.topics || []) {
    for (const item of category.items) {
      // Add based on weight
      for (let i = 0; i < (category.weight || 1); i++) {
        allTopics.push(item);
      }
    }
  }

  if (allTopics.length === 0) {
    throw new Error('No topics available in configuration');
  }

  // Random selection
  const randomIndex = Math.floor(Math.random() * allTopics.length);
  return allTopics[randomIndex];
}

/**
 * Create TTS provider based on configuration
 */
function createTTSProvider(config: NarrativeContent) {
  const ttsConfig = config.tts;

  if (ttsConfig.provider === 'openai') {
    return createOpenAITTSProvider({
      defaultVoice: ttsConfig.voiceId,
    });
  }

  // Default to ElevenLabs
  return createElevenLabsProvider({
    defaultVoice: ttsConfig.voiceId,
  });
}

/**
 * Create image provider based on configuration
 */
function createImageProvider(config: NarrativeContent): ImageProvider {
  const imagesConfig = config.images;

  // Currently only DALL-E is implemented
  return createDalleImageProvider({
    model: 'dall-e-3',
  });
}

/**
 * Create LLM provider for script generation
 */
async function createLLMProvider(): Promise<LLMProvider> {
  // Use OpenAI GPT-4 for script generation
  const apiKey = getEnv('OPENAI_API_KEY');

  return {
    name: 'openai',
    model: 'gpt-4o',

    async complete(messages, options = {}) {
      const response = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: 'gpt-4o',
          max_tokens: options.maxTokens || 4000,
          temperature: options.temperature || 0.8,
          messages: messages.map(m => ({
            role: m.role,
            content: m.content,
          })),
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`OpenAI API error: ${response.status} - ${errorText}`);
      }

      const data = await response.json() as {
        choices: Array<{ message: { content: string }; finish_reason: string }>;
        usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
      };

      return {
        content: data.choices[0]?.message?.content || '',
        finishReason: 'stop' as const,
        usage: {
          promptTokens: data.usage?.prompt_tokens || 0,
          completionTokens: data.usage?.completion_tokens || 0,
          totalTokens: data.usage?.total_tokens || 0,
        },
      };
    },

    async completeJson<T>(messages, schema, options = {}) {
      const result = await this.complete(messages, options);
      try {
        const data = JSON.parse(result.content) as T;
        return { data, usage: result.usage };
      } catch {
        throw new Error('Failed to parse JSON response from LLM');
      }
    },

    estimateTokens(text: string): number {
      // Rough estimate: 4 chars per token
      return Math.ceil(text.length / 4);
    },
  };
}

/**
 * Run the narrative pipeline
 */
export async function runNarrativeJob(options: NarrativeJobOptions): Promise<Job> {
  const { channelSlug, topic: providedTopic, targetDurationMinutes } = options;

  // Load configuration
  const { config, uploadConfig, blueprintPath } = await loadNarrativeConfig(channelSlug);

  // Create job
  const job = createJob({
    channelSlug,
    format: 'long',
    prompt: providedTopic,
  });

  const jobLogger = createJobLogger(job.id);
  jobLogger.info({ channelSlug, providedTopic }, 'Starting narrative job');

  // Create output directory
  const outputDir = resolve(getOutputDir(), job.id);
  mkdirSync(outputDir, { recursive: true });
  updateJobOutput(job.id, outputDir);

  // Save blueprint snapshot
  writeFileSync(
    resolve(outputDir, 'blueprint_snapshot.yaml'),
    readFileSync(blueprintPath, 'utf-8')
  );

  // Create context
  const context: NarrativeJobContext = {
    jobId: job.id,
    channelSlug,
    config,
    uploadConfig,
    outputDir,
    logger: jobLogger,
  };

  // Initialize state
  const state: NarrativePipelineState = {};

  try {
    updateJobStatus(job.id, 'running');

    // Select topic
    state.topic = selectTopic(config, providedTopic);
    jobLogger.info({ topic: state.topic }, 'Topic selected');

    // Get completed checkpoints for resume
    const checkpoints = getCheckpointsForJob(job.id);
    const completedStages = new Set(
      checkpoints
        .filter(c => c.status === 'completed')
        .map(c => c.stage)
    );

    // Run pipeline stages
    for (const stage of NARRATIVE_STAGE_ORDER) {
      if (completedStages.has(stage)) {
        jobLogger.info({ stage }, 'Skipping completed stage');
        await loadStateFromCheckpoint(context, state, stage);
        continue;
      }

      await runNarrativeStage(context, state, stage);
    }

    updateJobStatus(job.id, 'completed');
    jobLogger.info('Narrative job completed successfully');

  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    updateJobStatus(job.id, 'failed', errorMessage);
    jobLogger.error({ error }, 'Narrative job failed');
    throw error;
  }

  return getJob(job.id)!;
}

/**
 * Run a single pipeline stage
 */
async function runNarrativeStage(
  context: NarrativeJobContext,
  state: NarrativePipelineState,
  stage: CheckpointStage
): Promise<void> {
  const { jobId, config, outputDir, logger: jobLogger } = context;

  createCheckpoint(jobId, stage);
  updateCheckpointStatus(jobId, stage, 'running');

  jobLogger.info({ stage }, 'Starting narrative stage');

  try {
    switch (stage) {
      // ========== Script Generation ==========
      case 'script': {
        if (!state.topic) {
          throw new Error('No topic selected');
        }

        const llmProvider = await createLLMProvider();
        const targetDuration = config.targetDurationMinutes || 12;

        const scriptInput: NarrativeScriptInput = {
          jobId,
          topic: state.topic,
          style: config.style,
          targetDurationMinutes: targetDuration,
          scriptConfig: config.script,
          outputDir,
        };

        state.script = await runNarrativeScriptStage(scriptInput, llmProvider);

        // Save script output
        writeFileSync(
          resolve(outputDir, 'script.json'),
          JSON.stringify(state.script, null, 2)
        );
        break;
      }

      // ========== TTS (Text-to-Speech) ==========
      case 'tts': {
        if (!state.script) {
          throw new Error('Script stage must complete before TTS');
        }

        const ttsProvider = createTTSProvider(config);

        const ttsInput: NarrativeTTSInput = {
          jobId,
          script: state.script,
          ttsConfig: config.tts,
          outputDir,
        };

        state.tts = await runNarrativeTTSStage(ttsInput, ttsProvider);

        // Save TTS output
        writeFileSync(
          resolve(outputDir, 'tts.json'),
          JSON.stringify({
            audioPath: state.tts.audioPath,
            duration: state.tts.duration,
            segmentTimings: state.tts.segmentTimings,
          }, null, 2)
        );
        break;
      }

      // ========== Image Generation (visuals) ==========
      case 'visuals': {
        if (!state.script) {
          throw new Error('Script stage must complete before images');
        }

        const imageProvider = createImageProvider(config);

        const imagesInput: NarrativeImagesInput = {
          jobId,
          script: state.script,
          imagesConfig: config.images,
          outputDir,
        };

        state.images = await runNarrativeImagesStage(imagesInput, imageProvider);

        // Save images manifest
        writeFileSync(
          resolve(outputDir, 'images.json'),
          JSON.stringify(state.images, null, 2)
        );
        break;
      }

      // ========== Compose (edit) ==========
      case 'edit': {
        if (!state.tts || !state.images) {
          throw new Error('TTS and images stages must complete before compose');
        }

        // Find background music (optional)
        let musicPath: string | undefined;
        if (config.music?.enabled) {
          // Try to find music in assets
          const musicMoods = config.music.mood || ['dark', 'tense'];
          for (const mood of musicMoods) {
            const possiblePath = resolve(process.cwd(), 'assets', 'music', mood);
            if (existsSync(possiblePath)) {
              // Get first music file
              const { readdirSync } = await import('fs');
              const files = readdirSync(possiblePath).filter(f =>
                f.endsWith('.mp3') || f.endsWith('.wav')
              );
              if (files.length > 0) {
                musicPath = resolve(possiblePath, files[0]);
                break;
              }
            }
          }
        }

        const composeInput: NarrativeComposeInput = {
          jobId,
          ttsOutput: state.tts,
          images: state.images.images,
          composeConfig: config.compose,
          outputDir,
          musicPath,
          fadeInSeconds: config.music.fadeInSeconds,
          fadeOutSeconds: config.music.fadeOutSeconds,
        };

        state.compose = await runNarrativeComposeStage(composeInput);

        // Save compose output
        writeFileSync(
          resolve(outputDir, 'compose.json'),
          JSON.stringify(state.compose, null, 2)
        );
        break;
      }

      // ========== Packaging ==========
      case 'packaging': {
        if (!state.script || !state.compose) {
          throw new Error('Script and compose stages must complete before packaging');
        }

        // Generate packaging from script
        state.packaging = {
          title: state.script.title,
          description: state.script.description,
          tags: state.script.tags,
        };

        // Check if this channel should use mystery-style thumbnails
        const { shouldUseMysteryThumbnail, generateMysteryThumbnail } = await import('./stages/mystery-thumbnail.js');

        if (shouldUseMysteryThumbnail(context.channelSlug, config.style)) {
          // Use cinematic mystery thumbnail
          jobLogger.info('Using mystery thumbnail style');
          const result = await generateMysteryThumbnail({
            jobId,
            topic: state.topic || state.script.title,
            title: state.script.title,
            outputDir,
          });
          state.packaging.thumbnailPath = result.thumbnailPath;
        } else {
          // Default: generate thumbnail from first frame
          const { generateThumbnail } = await import('../../utils/ffmpeg.js');
          const thumbnailPath = resolve(outputDir, 'thumbnail.jpg');

          await generateThumbnail(state.compose.videoPath, thumbnailPath, {
            text: state.script.title.slice(0, 50),
            timestamp: 5,
            fontSize: 64,
            position: 'center',
          });

          state.packaging.thumbnailPath = thumbnailPath;
        }

        // Save packaging output
        writeFileSync(
          resolve(outputDir, 'packaging.json'),
          JSON.stringify(state.packaging, null, 2)
        );
        break;
      }

      // ========== Captions ==========
      case 'captions': {
        if (!state.compose || !state.tts) {
          throw new Error('Compose and TTS stages must complete before captions');
        }

        // Check if captions are enabled
        if (!config.captions?.enabled) {
          jobLogger.info('Captions disabled, skipping');
          break;
        }

        const transcriptionProvider = new WhisperTranscriptionProvider(
          getEnv('OPENAI_API_KEY')
        );

        const captionsInput: NarrativeCaptionsInput = {
          jobId,
          videoPath: state.compose.videoPath,
          audioPath: state.tts.audioPath,
          captionsConfig: config.captions,
          outputDir,
          existingWordTimings: state.tts.wordTimings,
        };

        state.captions = await runNarrativeCaptionsStage(
          captionsInput,
          transcriptionProvider
        );

        // Update compose video path to captioned version
        state.compose.videoPath = state.captions.videoPath;

        // Save captions output
        writeFileSync(
          resolve(outputDir, 'captions.json'),
          JSON.stringify({
            videoPath: state.captions.videoPath,
            subtitlesPath: state.captions.subtitlesPath,
            wordCount: state.captions.wordTimings.length,
          }, null, 2)
        );
        break;
      }

      // ========== Upload ==========
      case 'upload': {
        if (!state.compose || !state.packaging) {
          throw new Error('Compose and packaging stages must complete before upload');
        }

        // Check if upload is enabled in blueprint
        const { uploadConfig } = context;
        if (!uploadConfig.enabled) {
          jobLogger.info('Upload disabled, skipping');
          break;
        }

        // Import upload provider with custom token path if specified
        const { createYouTubeUploadProvider } = await import('../../providers/upload/youtube.js');
        const uploadProvider = createYouTubeUploadProvider({
          tokenPath: uploadConfig.tokenPath,
        });

        // Check authentication
        if (!uploadProvider.isAuthenticated()) {
          jobLogger.error('YouTube not authenticated. Run auth flow first.');
          throw new Error('YouTube authentication required. Set tokenPath in blueprint or run auth flow.');
        }

        const result = await uploadProvider.upload(
          state.compose.videoPath,
          {
            title: state.packaging.title,
            description: state.packaging.description,
            tags: [...state.packaging.tags, ...(uploadConfig.defaultTags || [])],
            categoryId: uploadConfig.category === 'Entertainment' ? '24' : '22',
            thumbnailPath: state.packaging.thumbnailPath,
            privacyStatus: 'public',
          }
        );

        jobLogger.info({ videoId: result.videoId, url: result.watchUrl }, 'Video uploaded to YouTube');
        break;
      }
    }

    updateCheckpointStatus(jobId, stage, 'completed');
    jobLogger.info({ stage }, 'Narrative stage completed');

  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    updateCheckpointStatus(jobId, stage, 'failed', errorMessage);
    jobLogger.error({ stage, error }, 'Narrative stage failed');
    throw error;
  }
}

/**
 * Load state from checkpoint for resuming
 */
async function loadStateFromCheckpoint(
  context: NarrativeJobContext,
  state: NarrativePipelineState,
  stage: CheckpointStage
): Promise<void> {
  const { outputDir, logger: jobLogger } = context;

  try {
    switch (stage) {
      case 'script': {
        const scriptPath = resolve(outputDir, 'script.json');
        if (existsSync(scriptPath)) {
          state.script = JSON.parse(readFileSync(scriptPath, 'utf-8'));
        }
        break;
      }

      case 'tts': {
        const ttsPath = resolve(outputDir, 'tts.json');
        if (existsSync(ttsPath)) {
          state.tts = JSON.parse(readFileSync(ttsPath, 'utf-8'));
        }
        break;
      }

      case 'visuals': {
        const imagesPath = resolve(outputDir, 'images.json');
        if (existsSync(imagesPath)) {
          state.images = JSON.parse(readFileSync(imagesPath, 'utf-8'));
        }
        break;
      }

      case 'edit': {
        const composePath = resolve(outputDir, 'compose.json');
        if (existsSync(composePath)) {
          state.compose = JSON.parse(readFileSync(composePath, 'utf-8'));
        }
        break;
      }

      case 'captions': {
        const captionsPath = resolve(outputDir, 'captions.json');
        if (existsSync(captionsPath)) {
          const captionsData = JSON.parse(readFileSync(captionsPath, 'utf-8'));
          state.captions = captionsData;
          // Update compose video path to captioned version
          if (state.compose && captionsData.videoPath) {
            state.compose.videoPath = captionsData.videoPath;
          }
        }
        break;
      }

      case 'packaging': {
        const packagingPath = resolve(outputDir, 'packaging.json');
        if (existsSync(packagingPath)) {
          state.packaging = JSON.parse(readFileSync(packagingPath, 'utf-8'));
        }
        break;
      }
    }
  } catch (error) {
    jobLogger.warn({ stage, error }, 'Failed to load state from checkpoint');
  }
}

/**
 * Resume a narrative job from where it left off
 */
export async function resumeNarrativeJob(jobId: string): Promise<Job> {
  const job = getJob(jobId);
  if (!job) {
    throw new Error(`Job ${jobId} not found`);
  }

  if (job.status === 'completed') {
    throw new Error(`Job ${jobId} is already completed`);
  }

  const { config, uploadConfig } = await loadNarrativeConfig(job.channelSlug);
  const jobLogger = createJobLogger(jobId);

  jobLogger.info('Resuming narrative job');

  const context: NarrativeJobContext = {
    jobId,
    channelSlug: job.channelSlug,
    config,
    uploadConfig,
    outputDir: job.outputDir!,
    logger: jobLogger,
  };

  const state: NarrativePipelineState = {};

  // Load topic from script if available
  const scriptPath = resolve(job.outputDir!, 'script.json');
  if (existsSync(scriptPath)) {
    const script = JSON.parse(readFileSync(scriptPath, 'utf-8')) as ScriptOutput;
    state.topic = script.title;
  }

  try {
    updateJobStatus(jobId, 'running');

    const checkpoints = getCheckpointsForJob(jobId);
    const completedStages = new Set(
      checkpoints
        .filter(c => c.status === 'completed')
        .map(c => c.stage)
    );

    for (const stage of NARRATIVE_STAGE_ORDER) {
      if (completedStages.has(stage)) {
        await loadStateFromCheckpoint(context, state, stage);
        continue;
      }

      await runNarrativeStage(context, state, stage);
    }

    updateJobStatus(jobId, 'completed');
    jobLogger.info('Narrative job resumed and completed');

  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    updateJobStatus(jobId, 'failed', errorMessage);
    jobLogger.error({ error }, 'Resumed narrative job failed');
    throw error;
  }

  return getJob(jobId)!;
}

/**
 * Estimate cost for a narrative job
 */
export function estimateNarrativeJobCost(config: NarrativeContent): {
  script: number;
  tts: number;
  images: number;
  captions: number;
  total: number;
} {
  const durationMinutes = config.targetDurationMinutes || 12;
  const wordsPerMinute = config.script?.wordsPerMinute || 150;
  const wordCount = durationMinutes * wordsPerMinute;
  const charCount = wordCount * 5.5; // Average 5.5 chars per word (including spaces)

  // Script cost (Claude Sonnet)
  // ~1K input tokens ($0.003) + ~4K output tokens ($0.06)
  const scriptCost = 0.06;

  // TTS cost
  const ttsProvider = config.tts?.provider || 'elevenlabs';
  const ttsCostPer1k = ttsProvider === 'elevenlabs' ? 0.30 : 0.03;
  const ttsCost = (charCount / 1000) * ttsCostPer1k;

  // Images cost (DALL-E 3)
  const segmentCount = Math.ceil(wordCount / 100); // ~100 words per segment
  const imageCost = segmentCount * 0.04; // $0.04 per image (standard quality)

  // Captions cost (Whisper)
  const captionsCost = durationMinutes * 0.006; // $0.006 per minute

  return {
    script: scriptCost,
    tts: ttsCost,
    images: imageCost,
    captions: captionsCost,
    total: scriptCost + ttsCost + imageCost + captionsCost,
  };
}
