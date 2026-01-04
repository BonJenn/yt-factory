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

// Pipeline stages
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
  research?: ResearchOutput;
  plan?: PlanOutput;
  script?: ScriptOutput;
  tts?: TTSOutput;
  visuals?: VisualsOutput;
  edit?: EditOutput;
  packaging?: PackagingOutput;
  upload?: UploadOutput;
}

const STAGE_ORDER: CheckpointStage[] = [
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

  // Find where to resume from
  let startStageIndex = 0;
  for (const checkpoint of checkpoints) {
    if (checkpoint.status === 'completed') {
      const stageIndex = STAGE_ORDER.indexOf(checkpoint.stage);
      if (stageIndex >= startStageIndex) {
        startStageIndex = stageIndex + 1;
        // Load state from checkpoint
        await loadStateFromCheckpoint(context, state, checkpoint.stage);
      }
    }
  }

  // Run remaining stages
  for (let i = startStageIndex; i < STAGE_ORDER.length; i++) {
    const stage = STAGE_ORDER[i];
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
        state.visuals = await runVisualsStage(context, state.script!, state.tts!);
        break;

      case 'edit':
        state.edit = await runEditStage(context, state);
        break;

      case 'packaging':
        state.packaging = await runPackagingStage(context, state);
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
