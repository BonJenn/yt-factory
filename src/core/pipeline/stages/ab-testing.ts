import { writeFileSync, mkdirSync } from 'fs';
import { resolve } from 'path';
import { JobContext, PipelineState } from '../job.js';
import { getDatabase } from '../../../db/sqlite.js';

export interface ABVariantRecord {
  jobId: string;
  variantType: 'title' | 'thumbnail';
  variantIndex: number;
  title?: string;
  thumbnailPath?: string;
  hook?: string;
  isActive: boolean;
  isWinner: boolean;
}

export async function runABTestingStage(
  context: JobContext,
  state: PipelineState
): Promise<void> {
  const { blueprint, outputDir, logger, job } = context;

  if (!blueprint.abTesting.enabled) {
    logger.info('A/B testing disabled, skipping');
    return;
  }

  const abDir = resolve(outputDir, 'ab_test');
  mkdirSync(abDir, { recursive: true });

  logger.info('Setting up A/B test');

  const abConfig = job.format === 'short'
    ? blueprint.abTesting.shorts
    : blueprint.abTesting.longform;

  if (!abConfig) {
    logger.info('No A/B config for format, skipping');
    return;
  }

  const db = getDatabase();

  // Register variants in database
  const variants = state.packaging!.selectedVariants;

  for (let i = 0; i < variants.length; i++) {
    const variant = variants[i];

    const stmt = db.prepare(`
      INSERT INTO ab_variants (job_id, variant_type, variant_index, title, thumbnail_path, hook, is_active, is_winner)
      VALUES (?, 'title', ?, ?, ?, ?, ?, 0)
    `);

    stmt.run(
      job.id,
      i,
      variant.title,
      variant.thumbnailId || null,
      variant.hook || null,
      variant.isDefault ? 1 : 0
    );
  }

  // Record initial rotation
  const activeVariant = variants.find(v => v.isDefault);
  if (activeVariant) {
    const variantRow = db.prepare(`
      SELECT id FROM ab_variants WHERE job_id = ? AND variant_index = 0
    `).get(job.id) as { id: number } | undefined;

    if (variantRow) {
      db.prepare(`
        INSERT INTO ab_rotations (job_id, variant_id, started_at, impressions_start)
        VALUES (?, ?, datetime('now'), 0)
      `).run(job.id, variantRow.id);
    }
  }

  // Write test configuration
  const testConfig = {
    jobId: job.id,
    videoId: state.upload!.videoId,
    format: job.format,
    variants: variants.map((v, i) => ({
      index: i,
      title: v.title,
      thumbnailId: v.thumbnailId,
      isActive: v.isDefault,
    })),
    config: {
      durationDays: abConfig.durationDays,
      rotationHours: abConfig.rotationHours,
      primaryMetric: abConfig.primaryMetric,
      minImpressionsPerVariant: abConfig.minImpressionsPerVariant,
      decisionMethod: abConfig.decisionMethod,
    },
    startedAt: new Date().toISOString(),
    status: 'running',
  };

  writeFileSync(
    resolve(abDir, 'config.json'),
    JSON.stringify(testConfig, null, 2)
  );

  // Initialize metrics CSV
  const csvHeader = 'date,variant_index,impressions,views,watch_time_minutes,ctr,avg_view_duration\n';
  writeFileSync(resolve(abDir, 'metrics.csv'), csvHeader);

  logger.info(
    { variantCount: variants.length, durationDays: abConfig.durationDays },
    'A/B test setup completed'
  );
}

export async function rotateABVariant(jobId: string): Promise<void> {
  const db = getDatabase();

  // Get current active variant
  const currentActive = db.prepare(`
    SELECT id, variant_index FROM ab_variants
    WHERE job_id = ? AND is_active = 1
  `).get(jobId) as { id: number; variant_index: number } | undefined;

  if (!currentActive) return;

  // Get all variants
  const allVariants = db.prepare(`
    SELECT id, variant_index FROM ab_variants
    WHERE job_id = ? ORDER BY variant_index
  `).all(jobId) as Array<{ id: number; variant_index: number }>;

  if (allVariants.length <= 1) return;

  // Find next variant
  const nextIndex = (currentActive.variant_index + 1) % allVariants.length;
  const nextVariant = allVariants.find(v => v.variant_index === nextIndex);

  if (!nextVariant) return;

  // End current rotation
  db.prepare(`
    UPDATE ab_rotations SET ended_at = datetime('now')
    WHERE job_id = ? AND ended_at IS NULL
  `).run(jobId);

  // Deactivate current, activate next
  db.prepare('UPDATE ab_variants SET is_active = 0 WHERE job_id = ?').run(jobId);
  db.prepare('UPDATE ab_variants SET is_active = 1 WHERE id = ?').run(nextVariant.id);

  // Start new rotation
  db.prepare(`
    INSERT INTO ab_rotations (job_id, variant_id, started_at, impressions_start)
    VALUES (?, ?, datetime('now'), 0)
  `).run(jobId, nextVariant.id);
}

export async function evaluateABTest(jobId: string): Promise<{
  decided: boolean;
  winnerId?: number;
  confidence?: number;
  method: string;
}> {
  const db = getDatabase();

  // Get variants with metrics
  const variants = db.prepare(`
    SELECT * FROM ab_variants WHERE job_id = ?
  `).all(jobId) as Array<{
    id: number;
    variant_index: number;
    impressions: number;
    views: number;
    watch_time_minutes: number;
    ctr: number;
  }>;

  if (variants.length < 2) {
    return { decided: false, method: 'insufficient_variants' };
  }

  // Check if we have enough data
  const minImpressions = 1000; // Default
  const hasEnoughData = variants.every(v => v.impressions >= minImpressions);

  if (!hasEnoughData) {
    return { decided: false, method: 'insufficient_data' };
  }

  // Simple Bayesian comparison (beta distribution)
  // For CTR: use views/impressions as success rate
  const results = variants.map(v => ({
    id: v.id,
    index: v.variant_index,
    successRate: v.impressions > 0 ? v.views / v.impressions : 0,
    impressions: v.impressions,
  }));

  // Find best performer
  const sorted = [...results].sort((a, b) => b.successRate - a.successRate);
  const best = sorted[0];
  const secondBest = sorted[1];

  // Calculate confidence using beta distribution approximation
  // P(A > B) ≈ Φ((μA - μB) / sqrt(σA² + σB²))
  const betaVar = (p: number, n: number) => (p * (1 - p)) / (n + 1);

  const varA = betaVar(best.successRate, best.impressions);
  const varB = betaVar(secondBest.successRate, secondBest.impressions);

  const zScore = (best.successRate - secondBest.successRate) / Math.sqrt(varA + varB);
  const confidence = normalCDF(zScore);

  // Require 95% confidence
  if (confidence >= 0.95) {
    // Record decision
    db.prepare(`
      INSERT INTO ab_decisions (job_id, decision_method, winner_variant_id, confidence, metrics, decided_at)
      VALUES (?, 'bayesian', ?, ?, ?, datetime('now'))
    `).run(
      jobId,
      best.id,
      confidence,
      JSON.stringify({ zScore, variantResults: results })
    );

    // Mark winner
    db.prepare('UPDATE ab_variants SET is_winner = 1 WHERE id = ?').run(best.id);

    return {
      decided: true,
      winnerId: best.id,
      confidence,
      method: 'bayesian',
    };
  }

  return { decided: false, confidence, method: 'bayesian' };
}

function normalCDF(x: number): number {
  // Approximation of the standard normal CDF
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;

  const sign = x < 0 ? -1 : 1;
  x = Math.abs(x) / Math.sqrt(2);

  const t = 1.0 / (1.0 + p * x);
  const y = 1.0 - (((((a5 * t + a4) * t) + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);

  return 0.5 * (1.0 + sign * y);
}
