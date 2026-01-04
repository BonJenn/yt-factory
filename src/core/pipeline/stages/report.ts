import { writeFileSync, readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { JobContext, PipelineState } from '../job.js';
import { getCostSummary, formatCostSummary } from '../../../db/models/cost.js';
import { recordVideoHistory, recordCooldown } from '../../../db/models/history.js';

export interface JobReport {
  jobId: string;
  channelSlug: string;
  videoId?: string;
  watchUrl?: string;
  format: string;
  status: 'completed' | 'failed';
  createdAt: string;
  completedAt: string;

  content: {
    theme: string;
    angle: string;
    templateId: string;
    topicFamilyId: string;
    clusterId: string;
    durationSeconds: number;
    title: string;
    hook: string;
  };

  compliance: {
    allChecksPassed: boolean;
    stages: Record<string, { passed: boolean; score?: number }>;
  };

  originality: {
    passed: boolean;
    themeOnCooldown: boolean;
    templateOnCooldown: boolean;
    topicFamilyOnCooldown: boolean;
  };

  costs: {
    estimated: Record<string, number>;
    actual: Record<string, number>;
    totalEstimated: number;
    totalActual: number;
  };

  abTest?: {
    enabled: boolean;
    variantCount: number;
    status: string;
  };

  outputFiles: string[];
}

export async function runReportStage(
  context: JobContext,
  state: PipelineState
): Promise<void> {
  const { blueprint, outputDir, logger, job } = context;

  logger.info('Generating final report');

  // Get cost summaries
  const estimatedCosts = getCostSummary(job.id, 'estimate');
  const actualCosts = getCostSummary(job.id, 'actual');

  // Check compliance results
  const complianceStages: Record<string, { passed: boolean; score?: number }> = {};
  const complianceDir = resolve(outputDir, 'compliance');

  for (const stage of ['prompt_check', 'plan_check', 'script_check', 'packaging_check', 'qa_check']) {
    const checkPath = resolve(complianceDir, `${stage}.json`);
    if (existsSync(checkPath)) {
      try {
        const check = JSON.parse(readFileSync(checkPath, 'utf-8'));
        complianceStages[stage] = {
          passed: check.passed ?? true,
          score: check.score,
        };
      } catch {
        complianceStages[stage] = { passed: true };
      }
    }
  }

  const allChecksPassed = Object.values(complianceStages).every(c => c.passed);

  // Build report
  const report: JobReport = {
    jobId: job.id,
    channelSlug: job.channelSlug,
    videoId: state.upload?.videoId,
    watchUrl: state.upload?.watchUrl,
    format: job.format,
    status: 'completed',
    createdAt: job.createdAt,
    completedAt: new Date().toISOString(),

    content: {
      theme: state.plan!.theme,
      angle: state.plan!.angle,
      templateId: state.plan!.templateId,
      topicFamilyId: state.plan!.topicFamilyId,
      clusterId: state.plan!.clusterId,
      durationSeconds: state.edit!.durationSeconds,
      title: state.packaging!.finalTitle,
      hook: state.script!.hook,
    },

    compliance: {
      allChecksPassed,
      stages: complianceStages,
    },

    originality: {
      passed: state.plan!.originalityCheck.passed,
      themeOnCooldown: state.plan!.originalityCheck.themeOnCooldown,
      templateOnCooldown: state.plan!.originalityCheck.templateOnCooldown,
      topicFamilyOnCooldown: state.plan!.originalityCheck.topicFamilyOnCooldown,
    },

    costs: {
      estimated: estimatedCosts.byCategory,
      actual: actualCosts.byCategory,
      totalEstimated: estimatedCosts.total,
      totalActual: actualCosts.total,
    },

    abTest: blueprint.abTesting.enabled ? {
      enabled: true,
      variantCount: state.packaging!.selectedVariants.length,
      status: 'running',
    } : undefined,

    outputFiles: listOutputFiles(outputDir),
  };

  // Save report
  writeFileSync(
    resolve(outputDir, 'report.json'),
    JSON.stringify(report, null, 2)
  );

  // Save cost files
  writeFileSync(
    resolve(outputDir, 'cost_estimate.json'),
    JSON.stringify(estimatedCosts, null, 2)
  );
  writeFileSync(
    resolve(outputDir, 'cost_actual.json'),
    JSON.stringify(actualCosts, null, 2)
  );

  // Record in video history for originality tracking
  recordVideoHistory({
    channelSlug: job.channelSlug,
    jobId: job.id,
    videoId: state.upload?.videoId,
    format: job.format,
    templateId: state.plan!.templateId,
    topicFamilyId: state.plan!.topicFamilyId,
    theme: state.plan!.theme,
    angle: state.plan!.angle,
    hookStyle: state.plan!.hookStyle,
    title: state.packaging!.finalTitle,
    hookText: state.script!.hook,
    scriptContent: state.script!.rawMarkdown,
  });

  // Record cooldowns
  const cooldowns = blueprint.originality.cooldowns;

  recordCooldown(
    job.channelSlug,
    'theme',
    state.plan!.theme,
    cooldowns.themeReuseCooldownVideos
  );

  recordCooldown(
    job.channelSlug,
    'topic_family',
    state.plan!.topicFamilyId,
    cooldowns.topicFamilyCooldownVideos
  );

  recordCooldown(
    job.channelSlug,
    'template',
    state.plan!.templateId,
    cooldowns.templateCooldownVideos
  );

  // Print summary
  logger.info('='.repeat(50));
  logger.info('JOB COMPLETED');
  logger.info('='.repeat(50));
  logger.info(`Job ID: ${job.id}`);
  logger.info(`Video ID: ${state.upload?.videoId || 'N/A'}`);
  logger.info(`Watch URL: ${state.upload?.watchUrl || 'N/A'}`);
  logger.info(`Format: ${job.format}`);
  logger.info(`Duration: ${state.edit!.durationSeconds.toFixed(1)}s`);
  logger.info(`Title: ${state.packaging!.finalTitle}`);
  logger.info('');
  logger.info('Costs:');
  logger.info(formatCostSummary(actualCosts));
  logger.info('='.repeat(50));
}

function listOutputFiles(outputDir: string): string[] {
  const files: string[] = [];
  const { readdirSync, statSync } = require('fs');

  function walkDir(dir: string, prefix = ''): void {
    const entries = readdirSync(dir);
    for (const entry of entries) {
      const fullPath = resolve(dir, entry);
      const relativePath = prefix ? `${prefix}/${entry}` : entry;

      if (statSync(fullPath).isDirectory()) {
        walkDir(fullPath, relativePath);
      } else {
        files.push(relativePath);
      }
    }
  }

  try {
    walkDir(outputDir);
  } catch {
    // Ignore errors
  }

  return files;
}
