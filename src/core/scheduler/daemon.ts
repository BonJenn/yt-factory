import { Blueprint } from '../blueprint/schema.js';
import { loadBlueprint, detectChannelType } from '../blueprint/loader.js';
import { createProviders } from '../../providers/index.js';
import { runJob, RunJobOptions } from '../pipeline/job.js';
import { runNarrativeJob } from '../pipeline/narrative-job.js';
import { runDailyAnalytics } from '../learning/analytics-brain.js';
import {
  getSchedulerState,
  createOrUpdateSchedulerState,
  acquireSchedulerLock,
  releaseSchedulerLock,
  incrementErrorCount,
  resetErrorCount,
  SchedulerStatus,
} from '../../db/models/scheduler.js';
import { getJobsByStatus } from '../../db/models/job.js';
import { getClipCount } from '../../db/models/clips.js';
import { generateShorts, markShortPublished } from '../pipeline/stages/shorts-generator.js';
import { createYouTubeUploadProvider } from '../../providers/upload/youtube.js';
import { logger } from '../../utils/logger.js';
import { existsSync } from 'fs';
import { selectNextContent } from './content-planner.js';
import { resolve } from 'path';

export interface SchedulerConfig {
  channelSlug: string;
  checkIntervalMs?: number;
  maxConcurrentJobs?: number;
}

export class SchedulerDaemon {
  private channelSlug: string;
  private checkIntervalMs: number;
  private maxConcurrentJobs: number;
  private isRunning = false;
  private lockId: string | null = null;
  private intervalHandle: NodeJS.Timeout | null = null;
  private lastAnalyticsRun: Date | null = null;
  private log = logger.child({ component: 'scheduler' });

  constructor(config: SchedulerConfig) {
    this.channelSlug = config.channelSlug;
    this.checkIntervalMs = config.checkIntervalMs || 30 * 60 * 1000; // 30 minutes
    this.maxConcurrentJobs = config.maxConcurrentJobs || 1;
  }

  async start(): Promise<void> {
    this.log.info({ channel: this.channelSlug }, 'Starting scheduler daemon');

    // Acquire lock
    const lock = acquireSchedulerLock(this.channelSlug, 600000); // 10 minute lock
    if (!lock) {
      throw new Error('Failed to acquire scheduler lock - another instance may be running');
    }
    this.lockId = lock.lockedBy;

    // Update state
    createOrUpdateSchedulerState(this.channelSlug, { status: 'running' });
    this.isRunning = true;

    // Start the main loop
    await this.tick();
    this.intervalHandle = setInterval(() => this.tick(), this.checkIntervalMs);

    this.log.info({ channel: this.channelSlug }, 'Scheduler daemon started');
  }

  async stop(): Promise<void> {
    this.log.info({ channel: this.channelSlug }, 'Stopping scheduler daemon');

    this.isRunning = false;

    if (this.intervalHandle) {
      clearInterval(this.intervalHandle);
      this.intervalHandle = null;
    }

    if (this.lockId) {
      releaseSchedulerLock(this.channelSlug, this.lockId);
      this.lockId = null;
    }

    createOrUpdateSchedulerState(this.channelSlug, { status: 'stopped' });

    this.log.info({ channel: this.channelSlug }, 'Scheduler daemon stopped');
  }

  async pause(reason: string): Promise<void> {
    this.log.info({ channel: this.channelSlug, reason }, 'Pausing scheduler');
    createOrUpdateSchedulerState(this.channelSlug, {
      status: 'paused',
      pauseReason: reason,
    });
  }

  async resume(): Promise<void> {
    this.log.info({ channel: this.channelSlug }, 'Resuming scheduler');
    createOrUpdateSchedulerState(this.channelSlug, {
      status: 'running',
      pauseReason: undefined,
    });
    resetErrorCount(this.channelSlug);
  }

  async emergencyStop(reason: string): Promise<void> {
    this.log.error({ channel: this.channelSlug, reason }, 'EMERGENCY STOP');
    await this.pause(`EMERGENCY: ${reason}`);
    await this.stop();
  }

  private async tick(): Promise<void> {
    if (!this.isRunning) return;

    const state = getSchedulerState(this.channelSlug);
    if (!state || state.status !== 'running') {
      return;
    }

    try {
      // Check if it's time for daily analytics
      await this.maybeRunDailyAnalytics();

      // Check if we should create new content
      await this.maybeCreateContent();

      // Reset error count on successful tick
      resetErrorCount(this.channelSlug);
    } catch (error) {
      this.log.error({ error }, 'Scheduler tick failed');

      const errorCount = incrementErrorCount(this.channelSlug);

      // Get max failures from blueprint (default to 3 for narrative channels)
      let maxFailures = 3;
      const channelType = detectChannelType(this.channelSlug);
      if (channelType !== 'narrative') {
        const loadResult = loadBlueprint(this.channelSlug);
        maxFailures = loadResult.blueprint?.publishing.safetyLimits.maxFailuresBeforePause || 3;
      }

      if (errorCount >= maxFailures) {
        await this.pause(`Too many errors (${errorCount})`);
      }
    }
  }

  private async maybeRunDailyAnalytics(): Promise<void> {
    const now = new Date();
    const hourOfDay = now.getHours();

    // Run analytics once per day, around 6 AM
    if (hourOfDay === 6) {
      if (!this.lastAnalyticsRun || this.lastAnalyticsRun.getDate() !== now.getDate()) {
        // Skip analytics for sleep/ambient and narrative channels
        const channelType = detectChannelType(this.channelSlug);
        if (channelType === 'sleep_ambient' || channelType === 'narrative') {
          this.lastAnalyticsRun = now;
          return;
        }

        const loadResult = loadBlueprint(this.channelSlug);
        if (!loadResult.success || !loadResult.blueprint) {
          return;
        }

        this.log.info('Running daily analytics');
        const providers = createProviders();
        await runDailyAnalytics(this.channelSlug, loadResult.blueprint, providers);
        this.lastAnalyticsRun = now;
      }
    }
  }

  private async maybeCreateContent(): Promise<void> {
    // First detect channel type to determine pipeline
    const channelType = detectChannelType(this.channelSlug);

    // Handle narrative channels with their own pipeline
    if (channelType === 'narrative') {
      await this.maybeCreateNarrativeContent();
      return;
    }

    const loadResult = loadBlueprint(this.channelSlug);
    if (!loadResult.success || !loadResult.blueprint) {
      return;
    }

    const blueprint = loadResult.blueprint;
    const state = getSchedulerState(this.channelSlug);

    // Check if we're within rate limits
    if (!this.canPublish(blueprint, state)) {
      return;
    }

    // Check running jobs
    const runningJobs = getJobsByStatus('running', this.channelSlug);
    if (runningJobs.length >= this.maxConcurrentJobs) {
      return;
    }

    // Select what to create next
    const nextContent = await selectNextContent(this.channelSlug, blueprint);
    if (!nextContent) {
      this.log.debug('No content to create at this time');
      return;
    }

    // Create the job
    this.log.info(
      { format: nextContent.format, theme: nextContent.theme },
      'Creating new content'
    );

    try {
      await runJob({
        channelSlug: this.channelSlug,
        prompt: nextContent.prompt,
        forceFormat: nextContent.format,
      });

      // Update last run time
      createOrUpdateSchedulerState(this.channelSlug, {
        lastRunAt: new Date().toISOString(),
      });

      // Generate Shorts after successful long-form video (for sleep/ambient channels)
      if (blueprint.channel.type === 'sleep_ambient') {
        await this.maybeGenerateShorts(blueprint);
      }
    } catch (error) {
      this.log.error({ error }, 'Failed to create content');
      throw error;
    }
  }

  private async maybeCreateNarrativeContent(): Promise<void> {
    const state = getSchedulerState(this.channelSlug);

    // Check minimum time between runs (24 hours for narrative content)
    if (state?.lastRunAt) {
      const lastRun = new Date(state.lastRunAt);
      const hoursSinceLastRun = (Date.now() - lastRun.getTime()) / (1000 * 60 * 60);
      if (hoursSinceLastRun < 24) {
        this.log.debug(
          { hoursSinceLastRun },
          'Too soon since last narrative content'
        );
        return;
      }
    }

    // Check running jobs
    const runningJobs = getJobsByStatus('running', this.channelSlug);
    if (runningJobs.length >= this.maxConcurrentJobs) {
      return;
    }

    this.log.info('Creating narrative content');

    try {
      await runNarrativeJob({
        channelSlug: this.channelSlug,
      });

      // Update last run time
      createOrUpdateSchedulerState(this.channelSlug, {
        lastRunAt: new Date().toISOString(),
      });
    } catch (error) {
      this.log.error({ error }, 'Failed to create narrative content');
      throw error;
    }
  }

  private async maybeGenerateShorts(blueprint: Blueprint): Promise<void> {
    const shortsPerVideo = blueprint.sleepContent?.shortsPerVideo ?? 3;

    if (shortsPerVideo <= 0) {
      return;
    }

    // Check if we have enough clips
    const clipCount = getClipCount(this.channelSlug);
    if (clipCount < 3) {
      this.log.debug({ clipCount }, 'Not enough clips for Shorts generation yet');
      return;
    }

    this.log.info({ count: shortsPerVideo }, 'Generating Shorts after long-form video');

    try {
      const channelDir = resolve(process.cwd(), 'channels', this.channelSlug);
      const shortsDir = resolve(channelDir, 'shorts');

      const generated = await generateShorts({
        channelSlug: this.channelSlug,
        outputDir: shortsDir,
        count: shortsPerVideo,
        minClipsRequired: 3,
      });

      this.log.info(
        { generated: generated.length, requested: shortsPerVideo },
        'Shorts generation completed'
      );

      // Upload generated Shorts to YouTube
      if (generated.length > 0) {
        await this.uploadShorts(generated, blueprint);
      }
    } catch (error) {
      // Don't fail the whole job if Shorts generation fails
      this.log.warn({ error }, 'Shorts generation failed (non-fatal)');
    }
  }

  private async uploadShorts(
    shorts: Array<{ id: number; title: string; filePath: string; templateId: string }>,
    blueprint: Blueprint
  ): Promise<void> {
    const uploader = createYouTubeUploadProvider();

    if (!uploader.isAuthenticated()) {
      this.log.warn('YouTube not authenticated, skipping Shorts upload');
      return;
    }

    this.log.info({ count: shorts.length }, 'Uploading Shorts to YouTube');

    for (const short of shorts) {
      try {
        // Check if file exists
        if (!existsSync(short.filePath)) {
          this.log.warn({ shortId: short.id, path: short.filePath }, 'Short file not found, skipping');
          continue;
        }

        // Clean up title (remove newlines, add #Shorts tag)
        const title = short.title.replace(/\n/g, ' ').trim() + ' #Shorts';

        // Build description
        const description = `${short.title.replace(/\n/g, ' ')}\n\n` +
          `🌙 Full length sleep videos on our channel!\n\n` +
          `#Shorts #sleep #cozy #ambient #relaxing`;

        // Upload to YouTube
        this.log.info({ shortId: short.id, title }, 'Uploading Short');

        const result = await uploader.upload(short.filePath, {
          title,
          description,
          tags: ['Shorts', 'sleep', 'cozy', 'ambient', 'relaxing', 'rain', 'asmr'],
          privacyStatus: 'public',
          categoryId: '22', // People & Blogs
        });

        // Mark as published
        markShortPublished(short.id, result.videoId);

        this.log.info(
          { shortId: short.id, videoId: result.videoId, watchUrl: result.watchUrl },
          'Short uploaded successfully'
        );

        // Small delay between uploads
        await new Promise(r => setTimeout(r, 5000));
      } catch (error) {
        this.log.warn({ error, shortId: short.id }, 'Failed to upload Short (non-fatal)');
      }
    }
  }

  private canPublish(blueprint: Blueprint, state: ReturnType<typeof getSchedulerState>): boolean {
    const presetName = state?.currentPreset || blueprint.publishing.selectedPreset;
    const preset = blueprint.publishing.cadencePresets.find(p => p.name === presetName);

    if (!preset) {
      return false;
    }

    const safetyLimits = blueprint.publishing.safetyLimits;

    // Check if we're in ramp-up period
    const channelAge = this.getChannelAgeDays();
    const inRampUp = channelAge < safetyLimits.rampUpDays;

    // During ramp-up, limit to 1 per day
    if (inRampUp && state?.lastRunAt) {
      const lastRun = new Date(state.lastRunAt);
      const hoursSinceLastRun = (Date.now() - lastRun.getTime()) / (1000 * 60 * 60);
      if (hoursSinceLastRun < 24) {
        return false;
      }
    }

    // Check hours between publishes
    if (state?.lastRunAt) {
      const lastRun = new Date(state.lastRunAt);
      const hoursSinceLastRun = (Date.now() - lastRun.getTime()) / (1000 * 60 * 60);

      // Add jitter
      const jitterHours = (Math.random() * blueprint.publishing.jitterMinutes * 2 - blueprint.publishing.jitterMinutes) / 60;
      const minHours = preset.minHoursBetweenPublishes + jitterHours;

      if (hoursSinceLastRun < minHours) {
        return false;
      }
    }

    // Check rolling 24h limit
    const recentJobs = getJobsByStatus('completed', this.channelSlug)
      .filter(j => {
        if (!j.completedAt) return false;
        const completedAt = new Date(j.completedAt);
        return (Date.now() - completedAt.getTime()) < 24 * 60 * 60 * 1000;
      });

    if (recentJobs.length >= safetyLimits.maxUploadsPerRolling24h) {
      return false;
    }

    return true;
  }

  private getChannelAgeDays(): number {
    // In production, this would check the first video date
    // For now, return a reasonable default
    return 30;
  }

  getStatus(): {
    isRunning: boolean;
    state: ReturnType<typeof getSchedulerState>;
  } {
    return {
      isRunning: this.isRunning,
      state: getSchedulerState(this.channelSlug),
    };
  }
}

export function createScheduler(config: SchedulerConfig): SchedulerDaemon {
  return new SchedulerDaemon(config);
}
