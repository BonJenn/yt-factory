import { getDatabase } from '../sqlite.js';

const getDb = getDatabase;

export interface ABTest {
  id: string;
  channelSlug: string;
  videoId: string;
  testType: 'thumbnail' | 'title';
  status: 'active' | 'completed' | 'cancelled';
  createdAt: string;
  completedAt: string | null;
}

export interface ABVariant {
  id: string;
  testId: string;
  variantId: string;
  value: string;
  impressions: number;
  clicks: number;
  watchTimeSeconds: number;
  createdAt: string;
}

export interface ABDecision {
  id: string;
  testId: string;
  videoId: string;
  winnerVariantId: string | null;
  confidence: number;
  reason: string;
  decidedAt: string;
}

export function createTest(test: Omit<ABTest, 'completedAt'>): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO ab_variants (id, channel_slug, video_id, test_type, status, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(test.id, test.channelSlug, test.videoId, test.testType, test.status, test.createdAt);
}

export function getActiveTests(channelSlug: string): ABTest[] {
  const db = getDb();
  const query = channelSlug
    ? `SELECT * FROM ab_variants WHERE channel_slug = ? AND status = 'active' GROUP BY id`
    : `SELECT * FROM ab_variants WHERE status = 'active' GROUP BY id`;

  const rows = channelSlug
    ? db.prepare(query).all(channelSlug) as Record<string, unknown>[]
    : db.prepare(query).all() as Record<string, unknown>[];

  return rows.map(mapRowToTest);
}

export function getTestVariants(testId: string): ABVariant[] {
  const db = getDb();
  const rows = db.prepare(`
    SELECT * FROM ab_variants WHERE test_id = ?
  `).all(testId) as Record<string, unknown>[];

  return rows.map(row => ({
    id: row.id as string,
    testId: row.test_id as string,
    variantId: row.variant_id as string,
    value: row.value as string,
    impressions: row.impressions as number || 0,
    clicks: row.clicks as number || 0,
    watchTimeSeconds: row.watch_time_seconds as number || 0,
    createdAt: row.created_at as string,
  }));
}

export function updateVariantMetrics(
  testId: string,
  variantId: string,
  metrics: { impressions?: number; clicks?: number; watchTimeSeconds?: number }
): void {
  const db = getDb();
  const sets: string[] = [];
  const values: unknown[] = [];

  if (metrics.impressions !== undefined) {
    sets.push('impressions = impressions + ?');
    values.push(metrics.impressions);
  }
  if (metrics.clicks !== undefined) {
    sets.push('clicks = clicks + ?');
    values.push(metrics.clicks);
  }
  if (metrics.watchTimeSeconds !== undefined) {
    sets.push('watch_time_seconds = watch_time_seconds + ?');
    values.push(metrics.watchTimeSeconds);
  }

  if (sets.length > 0) {
    values.push(testId, variantId);
    db.prepare(`
      UPDATE ab_variants SET ${sets.join(', ')} WHERE test_id = ? AND variant_id = ?
    `).run(...values);
  }
}

export function recordDecision(decision: ABDecision): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO ab_decisions (id, test_id, video_id, winner_variant_id, confidence, reason, decided_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    decision.id,
    decision.testId,
    decision.videoId,
    decision.winnerVariantId,
    decision.confidence,
    decision.reason,
    decision.decidedAt
  );

  // Mark test as completed
  db.prepare(`
    UPDATE ab_variants SET status = 'completed' WHERE test_id = ?
  `).run(decision.testId);
}

export function getTestDecision(testId: string): ABDecision | null {
  const db = getDb();
  const row = db.prepare(`
    SELECT * FROM ab_decisions WHERE test_id = ?
  `).get(testId) as Record<string, unknown> | undefined;

  if (!row) return null;

  return {
    id: row.id as string,
    testId: row.test_id as string,
    videoId: row.video_id as string,
    winnerVariantId: row.winner_variant_id as string | null,
    confidence: row.confidence as number,
    reason: row.reason as string,
    decidedAt: row.decided_at as string,
  };
}

export function getAllDecisions(channelSlug: string): ABDecision[] {
  const db = getDb();
  const rows = db.prepare(`
    SELECT d.* FROM ab_decisions d
    JOIN ab_variants v ON d.test_id = v.test_id
    WHERE v.channel_slug = ?
    GROUP BY d.id
    ORDER BY d.decided_at DESC
  `).all(channelSlug) as Record<string, unknown>[];

  return rows.map(row => ({
    id: row.id as string,
    testId: row.test_id as string,
    videoId: row.video_id as string,
    winnerVariantId: row.winner_variant_id as string | null,
    confidence: row.confidence as number,
    reason: row.reason as string,
    decidedAt: row.decided_at as string,
  }));
}

function mapRowToTest(row: Record<string, unknown>): ABTest {
  return {
    id: row.id as string,
    channelSlug: row.channel_slug as string,
    videoId: row.video_id as string,
    testType: row.test_type as 'thumbnail' | 'title',
    status: row.status as 'active' | 'completed' | 'cancelled',
    createdAt: row.created_at as string,
    completedAt: row.completed_at as string | null,
  };
}
