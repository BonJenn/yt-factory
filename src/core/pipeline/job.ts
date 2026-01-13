import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { resolve } from 'path';
import yaml from 'js-yaml';
import { Blueprint } from '../blueprint/schema.js';
import { loadBlueprint } from '../blueprint/loader.js';
import { createProviders, Providers } from '../../providers/index.js';
import {
  createJob,
  getJob,
  updateJobStatus,
  updateJobOutput,
  Job,
  JobFormat,
} from '../../db/models/job.js';
import {
  createCheckpoint,
  updateCheckpointStatus,
  updateCheckpointOutput,
  getCheckpointsForJob,
  CheckpointStage,
} from '../../db/models/checkpoint.js';
import { getOutputDir } from '../../utils/config.js';
import { createJobLogger } from '../../utils/logger.js';
import { CostEstimator, CostTracker } from '../cost/index.js';

// Pipeline stages - Educational content
import { runResearchStage, ResearchOutput } from './stages/research.js';
import { runPlanStage, PlanOutput } from './stages/plan.js';
import { runScriptStage, ScriptOutput } from './stages/script.js';
import { runTTSStage, TTSOutput } from './stages/tts.js';
import { runVisualsStage, VisualsOutput } from './stages/visuals.js';
import { runEditStage, EditOutput } from './stages/edit.js';
import { runPackagingStage, PackagingOutput } from './stages/packaging.js';
import { runUploadStage, UploadOutput } from './stages/upload.js';
import { runABTestingStage } from './stages/ab-testing.js';
import { runReportStage } from './stages/report.js';

// Pipeline stages - Sleep/Ambient content
import { runConceptStage, ConceptOutput } from './stages/concept.js';
import { runLoopStage, LoopOutput } from './stages/loop.js';
import { runSleepAudioStage, SleepAudioOutput } from './stages/sleep-audio.js';
import { runSleepEditStage, SleepEditOutput } from './stages/sleep-edit.js';

export interface JobContext {
  job: Job;
  blueprint: Blueprint;
  providers: Providers;
  outputDir: string;
  logger: ReturnType<typeof createJobLogger>;
  costTracker: CostTracker;
}

export interface RunJobOptions {
  channelSlug: string;
  prompt?: string;
  length?: string;
  forceFormat?: 'short' | 'long';
}

export interface EstimateJobOptions extends RunJobOptions {}

export interface PipelineState {
  // Educational content stages
  research?: ResearchOutput;
  plan?: PlanOutput;
  script?: ScriptOutput;
  tts?: TTSOutput;
  visuals?: VisualsOutput;
  edit?: EditOutput;
  packaging?: PackagingOutput;
  upload?: UploadOutput;

  // Sleep/Ambient content stages
  concept?: ConceptOutput;
  loop?: LoopOutput;
  sleepAudio?: SleepAudioOutput;
  sleepEdit?: SleepEditOutput;
}

// Educational content pipeline stages
const EDUCATIONAL_STAGE_ORDER: CheckpointStage[] = [
  'research',
  'plan',
  'script',
  'tts',
  'visuals',
  'edit',
  'packaging',
  'upload',
  'ab_testing',
  'report',
];

// Sleep/Ambient content pipeline stages
const SLEEP_STAGE_ORDER: CheckpointStage[] = [
  'concept',
  'visuals',
  'loop',
  'sleep_audio',
  'sleep_edit',
  'packaging',
  'upload',
];

// Default stage order (educational)
const STAGE_ORDER: CheckpointStage[] = EDUCATIONAL_STAGE_ORDER;

/**
 * Get the appropriate stage order based on channel type.
 */
function getStageOrder(blueprint: Blueprint): CheckpointStage[] {
  if (blueprint.channel.type === 'sleep_ambient') {
    return SLEEP_STAGE_ORDER;
  }
  return EDUCATIONAL_STAGE_ORDER;
}

export async function estimateJob(options: EstimateJobOptions): Promise<{
  format: JobFormat;
  estimatedCost: Record<string, number>;
  breakdown: string;
}> {
  const loadResult = loadBlueprint(options.channelSlug);
  if (!loadResult.success || !loadResult.blueprint) {
    throw new Error(loadResult.error || 'Failed to load blueprint');
  }

  const blueprint = loadResult.blueprint;
  const providers = createProviders();

  // Determine format
  const format = determineFormat(blueprint, options.forceFormat, options.length);

  // Create cost estimator
  const estimator = new CostEstimator(blueprint, providers);

  // Estimate costs
  const estimate = await estimator.estimate({
    format,
    prompt: options.prompt,
    length: options.length,
  });

  return estimate;
}

export async function runJob(options: RunJobOptions): Promise<Job> {
  const loadResult = loadBlueprint(options.channelSlug);
  if (!loadResult.success || !loadResult.blueprint) {
    throw new Error(loadResult.error || 'Failed to load blueprint');
  }

  const blueprint = loadResult.blueprint;
  const providers = createProviders();

  // Determine format
  const format = determineFormat(blueprint, options.forceFormat, options.length);

  // Create job in database
  const job = createJob({
    channelSlug: options.channelSlug,
    format,
    prompt: options.prompt,
  });

  const logger = createJobLogger(job.id);
  logger.info({ format, prompt: options.prompt }, 'Job created');

  // Create output directory
  const outputDir = resolve(getOutputDir(), job.id);
  mkdirSync(outputDir, { recursive: true });
  updateJobOutput(job.id, outputDir);

  // Save blueprint snapshot
  const blueprintPath = resolve(outputDir, 'blueprint_snapshot.yaml');
  writeFileSync(blueprintPath, yaml.dump(blueprint));

  // Create compliance directory
  mkdirSync(resolve(outputDir, 'compliance'), { recursive: true });

  // Create cost tracker
  const costTracker = new CostTracker(job.id);

  // Create context
  const context: JobContext = {
    job: getJob(job.id)!,
    blueprint,
    providers,
    outputDir,
    logger,
    costTracker,
  };

  try {
    await runPipeline(context, options);

    updateJobStatus(job.id, 'completed');
    logger.info('Job completed successfully');
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    updateJobStatus(job.id, 'failed', errorMessage);
    logger.error({ error }, 'Job failed');
    throw error;
  }

  return getJob(job.id)!;
}

export async function resumeJob(jobId: string): Promise<Job> {
  const job = getJob(jobId);
  if (!job) {
    throw new Error(`Job ${jobId} not found`);
  }

  if (job.status === 'completed') {
    throw new Error(`Job ${jobId} is already completed`);
  }

  const loadResult = loadBlueprint(job.channelSlug);
  if (!loadResult.success || !loadResult.blueprint) {
    throw new Error(loadResult.error || 'Failed to load blueprint');
  }

  const logger = createJobLogger(jobId);
  logger.info('Resuming job');

  const providers = createProviders();
  const costTracker = new CostTracker(jobId);

  const context: JobContext = {
    job,
    blueprint: loadResult.blueprint,
    providers,
    outputDir: job.outputDir!,
    logger,
    costTracker,
  };

  try {
    await runPipeline(context, { channelSlug: job.channelSlug, prompt: job.prompt });
    updateJobStatus(jobId, 'completed');
    logger.info('Job resumed and completed');
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    updateJobStatus(jobId, 'failed', errorMessage);
    logger.error({ error }, 'Resumed job failed');
    throw error;
  }

  return getJob(jobId)!;
}

async function runPipeline(context: JobContext, options: RunJobOptions): Promise<void> {
  updateJobStatus(context.job.id, 'running');

  const state: PipelineState = {};
  const checkpoints = getCheckpointsForJob(context.job.id);

  // Get stage order based on channel type
  const stageOrder = getStageOrder(context.blueprint);

  context.logger.info(
    { channelType: context.blueprint.channel.type, stageCount: stageOrder.length },
    'Running pipeline'
  );

  // Find where to resume from
  let startStageIndex = 0;
  for (const checkpoint of checkpoints) {
    if (checkpoint.status === 'completed') {
      const stageIndex = stageOrder.indexOf(checkpoint.stage);
      if (stageIndex >= startStageIndex) {
        startStageIndex = stageIndex + 1;
        // Load state from checkpoint
        await loadStateFromCheckpoint(context, state, checkpoint.stage);
      }
    }
  }

  // Run remaining stages
  for (let i = startStageIndex; i < stageOrder.length; i++) {
    const stage = stageOrder[i];
    await runStage(context, state, stage, options);
  }
}

async function runStage(
  context: JobContext,
  state: PipelineState,
  stage: CheckpointStage,
  options: RunJobOptions
): Promise<void> {
  createCheckpoint(context.job.id, stage);
  updateCheckpointStatus(context.job.id, stage, 'running');

  context.logger.info({ stage }, 'Starting stage');

  try {
    switch (stage) {
      // ========== Educational Content Stages ==========
      case 'research':
        state.research = await runResearchStage(context, options);
        break;

      case 'plan':
        state.plan = await runPlanStage(context, state.research!, options);
        break;

      case 'script':
        state.script = await runScriptStage(context, state.plan!);
        break;

      case 'tts':
        state.tts = await runTTSStage(context, state.script!);
        break;

      case 'visuals':
        // Handle both educational and sleep content visuals
        if (context.blueprint.channel.type === 'sleep_ambient') {
          state.visuals = await runSleepVisualsStage(context, state);
        } else {
          state.visuals = await runVisualsStage(context, state.script!, state.tts!);
        }
        break;

      case 'edit':
        state.edit = await runEditStage(context, state);
        break;

      case 'packaging':
        // Handle both educational and sleep content packaging
        if (context.blueprint.channel.type === 'sleep_ambient') {
          state.packaging = await runSleepPackagingStage(context, state);
        } else {
          state.packaging = await runPackagingStage(context, state);
        }
        break;

      case 'upload':
        state.upload = await runUploadStage(context, state);
        break;

      case 'ab_testing':
        await runABTestingStage(context, state);
        break;

      case 'report':
        await runReportStage(context, state);
        break;

      // ========== Sleep/Ambient Content Stages ==========
      case 'concept':
        state.concept = await runConceptStage(context);
        break;

      case 'loop':
        if (!state.visuals) {
          throw new Error('Loop stage requires visuals stage to complete first');
        }
        // Get the first asset from the first segment
        const firstSegment = state.visuals.segments[0];
        const firstAsset = firstSegment?.assets[0];
        state.loop = await runLoopStage(context, {
          clipPath: firstAsset?.localPath || '',
          clipDurationSeconds: firstAsset?.duration || 10,
        });
        break;

      case 'sleep_audio':
        if (!state.concept || !state.loop) {
          throw new Error('Sleep audio stage requires concept and loop stages');
        }
        state.sleepAudio = await runSleepAudioStage(context, {
          concept: state.concept,
          targetDurationSeconds: state.loop.durationSeconds,
        });
        break;

      case 'sleep_edit':
        if (!state.concept || !state.loop || !state.sleepAudio) {
          throw new Error('Sleep edit stage requires concept, loop, and sleep audio stages');
        }
        state.sleepEdit = await runSleepEditStage(context, {
          concept: state.concept,
          loop: state.loop,
          audio: state.sleepAudio,
        });
        break;
    }

    updateCheckpointStatus(context.job.id, stage, 'completed');
    context.logger.info({ stage }, 'Stage completed');
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    updateCheckpointStatus(context.job.id, stage, 'failed', errorMessage);
    context.logger.error({ stage, error }, 'Stage failed');
    throw error;
  }
}

async function loadStateFromCheckpoint(
  context: JobContext,
  state: PipelineState,
  stage: CheckpointStage
): Promise<void> {
  const { readFileSync } = await import('fs');

  switch (stage) {
    case 'research':
      const researchPath = resolve(context.outputDir, 'research', 'viral_playbook.json');
      if (existsSync(researchPath)) {
        state.research = JSON.parse(readFileSync(researchPath, 'utf-8'));
      }
      break;

    case 'plan':
      const planPath = resolve(context.outputDir, 'plan.json');
      if (existsSync(planPath)) {
        state.plan = JSON.parse(readFileSync(planPath, 'utf-8'));
      }
      break;

    case 'script':
      const scriptPath = resolve(context.outputDir, 'script.json');
      if (existsSync(scriptPath)) {
        state.script = JSON.parse(readFileSync(scriptPath, 'utf-8'));
      }
      break;

    // Add other stages as needed
  }
}

function determineFormat(
  blueprint: Blueprint,
  forceFormat?: 'short' | 'long',
  length?: string
): JobFormat {
  if (forceFormat) {
    return forceFormat;
  }

  // Parse length if provided
  if (length) {
    const seconds = parseLengthToSeconds(length);
    if (seconds <= 60) {
      return 'short';
    }
    return 'long';
  }

  // Use blueprint defaults
  if (blueprint.format.type === 'shorts') {
    return 'short';
  }
  if (blueprint.format.type === 'longform') {
    return 'long';
  }

  // For 'both', use content mix preference
  const { shortsPercent } = blueprint.growthMode.contentMix.targetMix;
  return shortsPercent >= 50 ? 'short' : 'long';
}

function parseLengthToSeconds(length: string): number {
  const match = length.match(/^(\d+(?:\.\d+)?)\s*(s|m|h|sec|min|hour)?$/i);
  if (!match) {
    // Try parsing as just a number (assume seconds)
    const num = parseFloat(length);
    return isNaN(num) ? 60 : num;
  }

  const value = parseFloat(match[1]);
  const unit = (match[2] || 's').toLowerCase();

  switch (unit) {
    case 'h':
    case 'hour':
      return value * 3600;
    case 'm':
    case 'min':
      return value * 60;
    default:
      return value;
  }
}

// ============================================
// Sleep/Ambient Content Helpers
// ============================================

/**
 * Run visuals stage for sleep content.
 * Generates a single AI video clip using Kling.
 */
async function runSleepVisualsStage(
  context: JobContext,
  state: PipelineState
): Promise<VisualsOutput> {
  const { blueprint, outputDir, providers, logger, costTracker } = context;

  if (!state.concept) {
    throw new Error('Sleep visuals stage requires concept stage to complete first');
  }

  const sleepConfig = blueprint.sleepContent;
  if (!sleepConfig) {
    throw new Error('Sleep content configuration is required');
  }

  const { mkdirSync, writeFileSync } = await import('fs');
  const { resolve } = await import('path');

  const visualsDir = resolve(outputDir, 'visuals');
  mkdirSync(visualsDir, { recursive: true });

  logger.info({ concept: state.concept.concept }, 'Generating sleep visual clip');

  // Get visual config
  const visualConfig = sleepConfig.visuals || {};
  const clipDuration = visualConfig.clipDurationSeconds || 10;
  const aspectRatio = visualConfig.aspectRatio || '16:9';
  const mode = visualConfig.generationMode || 'standard';

  // Check if visual provider supports generation
  const visualProvider = providers.visual;

  // Create a rights ledger for asset tracking
  const { createRightsLedger } = await import('../../utils/rights-ledger.js');
  const rightsLedger = createRightsLedger(context.job.id, outputDir);

  // Try to use Kling mixed provider's generateFromSegment if available
  if ('getVisualForSegment' in visualProvider) {
    const klingProvider = visualProvider as any;

    const result = await klingProvider.getVisualForSegment(
      {
        id: 'sleep_clip',
        text: state.concept.visualPrompt,
        visualKeywords: state.concept.suggestedTags.slice(0, 5),
        durationSeconds: clipDuration,
      },
      visualsDir,
      { aspectRatio, mode }
    );

    if (result.asset && result.localPath) {
      // Track cost
      if (result.cost > 0) {
        costTracker.record('visual', result.cost, 'ai_generation', 1);
      }

      // Record in rights ledger
      rightsLedger.addAsset({
        assetId: result.asset.id,
        assetType: 'video',
        sourceUrl: result.asset.url || result.localPath,
        provider: result.source === 'kling' ? 'kling_ai' : 'pexels',
        license: result.asset.license || 'ai_generated',
        attribution: result.asset.attribution,
        usedInSegments: ['sleep_clip'],
        localPath: result.localPath,
      });

      const output: VisualsOutput = {
        segments: [{
          segmentId: 'sleep_clip',
          assets: [{
            assetId: result.asset.id,
            type: 'video',
            localPath: result.localPath,
            duration: clipDuration,
            startTime: 0,
            endTime: clipDuration,
          }],
          totalDuration: clipDuration,
        }],
        rightsLedger,
      };

      writeFileSync(
        resolve(visualsDir, 'visuals_manifest.json'),
        JSON.stringify({ segments: output.segments }, null, 2)
      );

      // Track clip in catalog for Shorts generation
      try {
        const { insertClip } = await import('../../db/models/clips.js');
        insertClip({
          channelSlug: blueprint.channel.slug,
          jobId: context.job.id,
          filePath: result.localPath,
          durationSeconds: clipDuration,
          location: state.concept.titleVariables.location,
          weather: state.concept.titleVariables.weather,
          concept: state.concept.concept,
        });
        logger.debug('Clip added to catalog for Shorts generation');
      } catch (err) {
        logger.warn({ err }, 'Failed to add clip to catalog (non-fatal)');
      }

      logger.info({ source: result.source, cost: result.cost }, 'Sleep visual clip generated');

      return output;
    }
  }

  // Fallback: search for stock footage
  logger.warn('AI generation not available, falling back to stock footage');

  const searchResult = await visualProvider.search({
    query: state.concept.suggestedTags.slice(0, 3).join(' ') + ' cozy ambient',
    type: 'video',
    orientation: aspectRatio === '9:16' ? 'portrait' : 'landscape',
    minDuration: 5,
    perPage: 5,
    safeSearch: true,
  });

  if (searchResult.assets.length === 0) {
    throw new Error('No visual assets found for sleep content');
  }

  const asset = searchResult.assets[0];
  const downloadResult = await visualProvider.download(asset, visualsDir);

  // Record in rights ledger
  rightsLedger.addAsset({
    assetId: asset.id,
    assetType: 'video',
    sourceUrl: asset.url,
    provider: asset.source || 'pexels',
    license: asset.license || 'pexels_license',
    attribution: asset.attribution,
    usedInSegments: ['sleep_clip'],
    localPath: downloadResult.localPath,
  });

  const output: VisualsOutput = {
    segments: [{
      segmentId: 'sleep_clip',
      assets: [{
        assetId: asset.id,
        type: 'video',
        localPath: downloadResult.localPath,
        duration: asset.duration || 10,
        startTime: 0,
        endTime: asset.duration || 10,
      }],
      totalDuration: asset.duration || 10,
    }],
    rightsLedger,
  };

  writeFileSync(
    resolve(visualsDir, 'visuals_manifest.json'),
    JSON.stringify({ segments: output.segments }, null, 2)
  );

  // Track clip in catalog for Shorts generation
  try {
    const { insertClip } = await import('../../db/models/clips.js');
    insertClip({
      channelSlug: blueprint.channel.slug,
      jobId: context.job.id,
      filePath: downloadResult.localPath,
      durationSeconds: asset.duration || 10,
      location: state.concept!.titleVariables.location,
      weather: state.concept!.titleVariables.weather,
      concept: state.concept!.concept,
    });
    logger.debug('Stock footage clip added to catalog for Shorts generation');
  } catch (err) {
    logger.warn({ err }, 'Failed to add clip to catalog (non-fatal)');
  }

  return output;
}

/**
 * Format seconds as HH:MM:SS timestamp.
 */
function formatTimestamp(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const secs = Math.floor(seconds % 60);
  return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Run packaging stage for sleep content.
 * Creates title, description, and tags from concept.
 * Includes music indication in title based on theme audio config.
 */
async function runSleepPackagingStage(
  context: JobContext,
  state: PipelineState
): Promise<PackagingOutput> {
  const { blueprint, outputDir, logger } = context;

  if (!state.concept || !state.sleepEdit) {
    throw new Error('Sleep packaging requires concept and sleep edit stages');
  }

  const { mkdirSync, writeFileSync } = await import('fs');
  const { resolve } = await import('path');

  const packagingDir = resolve(outputDir, 'packaging');
  mkdirSync(packagingDir, { recursive: true });

  const sleepConfig = blueprint.sleepContent;
  const packagingConfig = sleepConfig?.packaging || {};

  // Get music indicator from sleep audio stage
  const hasMusic = state.sleepAudio?.hasMusic ?? false;
  const musicSuffix = state.sleepAudio?.titleSuffix || (hasMusic ? 'with Music' : 'No Music');

  // Build title with music indication
  const titleTemplates = packagingConfig.title?.templates || [
    '{concept} | {duration} Hours | Sleep Sounds',
  ];
  const titleTemplate = titleTemplates[Math.floor(Math.random() * titleTemplates.length)];

  // Replace template variables
  let title = titleTemplate
    .replace('{concept}', state.concept.concept)
    .replace('{location}', state.concept.titleVariables.location)
    .replace('{weather}', state.concept.titleVariables.weather)
    .replace('{duration}', state.concept.titleVariables.duration);

  // Add music suffix to title (after the main content but within character limit)
  // Format: "Concept | 10 Hours | No Music" or "Concept | 10 Hours | with Piano"
  const maxChars = packagingConfig.title?.maxChars || 100;
  const musicIndicator = ` | ${musicSuffix}`;

  // If title + music indicator fits, add it
  if (title.length + musicIndicator.length <= maxChars) {
    title = title + musicIndicator;
  }

  title = title.slice(0, maxChars);

  // Build tracklist section from sleepAudio playlist
  let tracklistSection = '';
  if (state.sleepAudio?.playlist && state.sleepAudio.playlist.length > 0) {
    const trackLines = state.sleepAudio.playlist.map(
      (track) => `${formatTimestamp(track.startSeconds)} - ${track.name} by ${track.artist}`
    );
    tracklistSection = `\n\n🎵 Music Tracklist:\n${trackLines.join('\n')}`;
  }

  // Build attribution section
  const attributionSection = state.sleepAudio?.playlist && state.sleepAudio.playlist.length > 0
    ? `\n\n---\nMusic by Kevin MacLeod (incompetech.com)\nLicensed under Creative Commons: By Attribution 3.0\nhttp://creativecommons.org/licenses/by/3.0/`
    : '';

  // Build description
  const descriptionTemplate = packagingConfig.descriptionTemplate || `{concept}

Perfect for falling asleep and deep relaxation.

#sleep #relaxing #ambient`;

  const baseDescription = descriptionTemplate
    .replace('{concept}', state.concept.concept)
    .replace('{duration}', state.concept.titleVariables.duration);

  // Combine description with tracklist and attribution
  const description = baseDescription + tracklistSection + attributionSection;

  // Build tags
  const tags = [
    ...state.concept.suggestedTags,
    ...(packagingConfig.baseTags || []),
  ].slice(0, 30); // YouTube limit

  // Create a simple title candidate
  const titleCandidate = {
    title,
    score: 1.0,
    reasons: ['Generated from sleep concept template'],
  };

  // Create a simple variant
  const variant = {
    id: 'sleep_default',
    title,
    isDefault: true,
  };

  const output: PackagingOutput = {
    titleCandidates: [titleCandidate],
    thumbnailCandidates: [],
    selectedVariants: [variant],
    finalTitle: title,
    finalDescription: description,
    finalTags: tags,
  };

  writeFileSync(
    resolve(packagingDir, 'packaging.json'),
    JSON.stringify(output, null, 2)
  );

  logger.info({ title }, 'Sleep packaging completed');

  return output;
}
