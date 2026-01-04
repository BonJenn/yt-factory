import { Blueprint } from '../blueprint/schema.js';
import { loadBlueprint } from '../blueprint/loader.js';
import { createProviders } from '../../providers/index.js';
import { runJob, RunJobOptions } from '../pipeline/job.js';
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
import { logger } from '../../utils/logger.js';
import { selectNextContent } from './content-planner.js';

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
    this.checkIntervalMs = config.checkIntervalMs || 60000; // 1 minute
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
      const loadResult = loadBlueprint(this.channelSlug);
      const maxFailures = loadResult.blueprint?.publishing.safetyLimits.maxFailuresBeforePause || 3;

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
        this.log.info('Running daily analytics');

        const loadResult = loadBlueprint(this.channelSlug);
        if (loadResult.success && loadResult.blueprint) {
          const providers = createProviders();
          await runDailyAnalytics(this.channelSlug, loadResult.blueprint, providers);
          this.lastAnalyticsRun = now;
        }
      }
    }
  }

  private async maybeCreateContent(): Promise<void> {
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
    } catch (error) {
      this.log.error({ error }, 'Failed to create content');
      throw error;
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
