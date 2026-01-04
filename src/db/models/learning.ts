import { getDatabase } from '../sqlite.js';

export interface LearningSignal {
  id: number;
  channelSlug: string;
  jobId?: string;
  clusterId: string;
  format: 'short' | 'long';
  templateId?: string;
  topicFamilyId?: string;
  hookStyle?: string;
  signalDate: string;
  metricName: string;
  metricValue: number;
  weight: number;
  createdAt: string;
}

export interface PolicyWeight {
  id: number;
  channelSlug: string;
  clusterId: string;
  weight: number;
  winStreak: number;
  lossStreak: number;
  lastUsedAt?: string;
  cooldownUntil?: string;
  updatedAt: string;
}

export interface ClusterScore {
  id: number;
  channelSlug: string;
  clusterId: string;
  format: 'short' | 'long';
  templateId?: string;
  topicFamilyId?: string;
  hookStyle?: string;
  totalVideos: number;
  avgViews: number;
  avgWatchTime: number;
  avgCtr: number;
  avgSubsGained: number;
  score: number;
  rank?: number;
  updatedAt: string;
}

export function recordLearningSignal(signal: Omit<LearningSignal, 'id' | 'createdAt'>): void {
  const db = getDatabase();
  const stmt = db.prepare(`
    INSERT INTO learning_signals (
      channel_slug, job_id, cluster_id, format, template_id, topic_family_id,
      hook_style, signal_date, metric_name, metric_value, weight
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    signal.channelSlug,
    signal.jobId || null,
    signal.clusterId,
    signal.format,
    signal.templateId || null,
    signal.topicFamilyId || null,
    signal.hookStyle || null,
    signal.signalDate,
    signal.metricName,
    signal.metricValue,
    signal.weight
  );
}

export function getSignalsForCluster(
  channelSlug: string,
  clusterId: string,
  lookbackDays: number
): LearningSignal[] {
  const db = getDatabase();
  const cutoffDate = new Date(Date.now() - lookbackDays * 24 * 60 * 60 * 1000)
    .toISOString()
    .split('T')[0];

  const stmt = db.prepare(`
    SELECT * FROM learning_signals
    WHERE channel_slug = ? AND cluster_id = ? AND signal_date >= ?
    ORDER BY signal_date DESC
  `);

  const rows = stmt.all(channelSlug, clusterId, cutoffDate) as Record<string, unknown>[];
  return rows.map(mapRowToSignal);
}

export function getPolicyWeight(channelSlug: string, clusterId: string): PolicyWeight | null {
  const db = getDatabase();
  const stmt = db.prepare(`
    SELECT * FROM policy_weights WHERE channel_slug = ? AND cluster_id = ?
  `);
  const row = stmt.get(channelSlug, clusterId) as Record<string, unknown> | undefined;

  if (!row) return null;

  return mapRowToPolicyWeight(row);
}

export function getAllPolicyWeights(channelSlug: string): PolicyWeight[] {
  const db = getDatabase();
  const stmt = db.prepare(`
    SELECT * FROM policy_weights WHERE channel_slug = ? ORDER BY weight DESC
  `);
  const rows = stmt.all(channelSlug) as Record<string, unknown>[];
  return rows.map(mapRowToPolicyWeight);
}

export function updatePolicyWeight(
  channelSlug: string,
  clusterId: string,
  updates: Partial<Omit<PolicyWeight, 'id' | 'channelSlug' | 'clusterId' | 'updatedAt'>>
): void {
  const db = getDatabase();
  const now = new Date().toISOString();

  const existing = getPolicyWeight(channelSlug, clusterId);

  if (existing) {
    const stmt = db.prepare(`
      UPDATE policy_weights SET
        weight = COALESCE(?, weight),
        win_streak = COALESCE(?, win_streak),
        loss_streak = COALESCE(?, loss_streak),
        last_used_at = COALESCE(?, last_used_at),
        cooldown_until = ?,
        updated_at = ?
      WHERE channel_slug = ? AND cluster_id = ?
    `);
    stmt.run(
      updates.weight ?? null,
      updates.winStreak ?? null,
      updates.lossStreak ?? null,
      updates.lastUsedAt ?? null,
      updates.cooldownUntil ?? null,
      now,
      channelSlug,
      clusterId
    );
  } else {
    const stmt = db.prepare(`
      INSERT INTO policy_weights (
        channel_slug, cluster_id, weight, win_streak, loss_streak,
        last_used_at, cooldown_until, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      channelSlug,
      clusterId,
      updates.weight ?? 1.0,
      updates.winStreak ?? 0,
      updates.lossStreak ?? 0,
      updates.lastUsedAt ?? null,
      updates.cooldownUntil ?? null,
      now
    );
  }
}

export function boostWinner(channelSlug: string, clusterId: string, boostFactor: number): void {
  const current = getPolicyWeight(channelSlug, clusterId);
  const newWeight = Math.min(10, (current?.weight ?? 1) * boostFactor);

  updatePolicyWeight(channelSlug, clusterId, {
    weight: newWeight,
    winStreak: (current?.winStreak ?? 0) + 1,
    lossStreak: 0,
  });
}

export function decayLoser(channelSlug: string, clusterId: string, decayFactor: number): void {
  const current = getPolicyWeight(channelSlug, clusterId);
  const newWeight = Math.max(0.1, (current?.weight ?? 1) * decayFactor);

  updatePolicyWeight(channelSlug, clusterId, {
    weight: newWeight,
    winStreak: 0,
    lossStreak: (current?.lossStreak ?? 0) + 1,
  });
}

export function updateClusterScore(score: Omit<ClusterScore, 'id' | 'updatedAt'>): void {
  const db = getDatabase();
  const now = new Date().toISOString();

  const stmt = db.prepare(`
    INSERT INTO cluster_scoreboard (
      channel_slug, cluster_id, format, template_id, topic_family_id, hook_style,
      total_videos, avg_views, avg_watch_time, avg_ctr, avg_subs_gained, score, rank, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(channel_slug, cluster_id) DO UPDATE SET
      format = excluded.format,
      template_id = excluded.template_id,
      topic_family_id = excluded.topic_family_id,
      hook_style = excluded.hook_style,
      total_videos = excluded.total_videos,
      avg_views = excluded.avg_views,
      avg_watch_time = excluded.avg_watch_time,
      avg_ctr = excluded.avg_ctr,
      avg_subs_gained = excluded.avg_subs_gained,
      score = excluded.score,
      rank = excluded.rank,
      updated_at = excluded.updated_at
  `);

  stmt.run(
    score.channelSlug,
    score.clusterId,
    score.format,
    score.templateId || null,
    score.topicFamilyId || null,
    score.hookStyle || null,
    score.totalVideos,
    score.avgViews,
    score.avgWatchTime,
    score.avgCtr,
    score.avgSubsGained,
    score.score,
    score.rank ?? null,
    now
  );
}

export function getClusterScoreboard(channelSlug: string): ClusterScore[] {
  const db = getDatabase();
  const stmt = db.prepare(`
    SELECT * FROM cluster_scoreboard
    WHERE channel_slug = ?
    ORDER BY score DESC
  `);
  const rows = stmt.all(channelSlug) as Record<string, unknown>[];
  return rows.map(mapRowToClusterScore);
}

export function getTopClusters(channelSlug: string, limit: number): ClusterScore[] {
  const db = getDatabase();
  const stmt = db.prepare(`
    SELECT * FROM cluster_scoreboard
    WHERE channel_slug = ?
    ORDER BY score DESC
    LIMIT ?
  `);
  const rows = stmt.all(channelSlug, limit) as Record<string, unknown>[];
  return rows.map(mapRowToClusterScore);
}

export interface AnalyticsSnapshot {
  videoId: string;
  views: number;
  watchTimeMinutes: number;
  averageViewDuration: number;
  likes: number;
  comments: number;
  shares: number;
  subscribersGained: number;
  ctr: number;
  collectedAt: string;
}

export function getRecentSnapshots(channelSlug: string, limit: number = 50): AnalyticsSnapshot[] {
  const db = getDatabase();
  const rows = db.prepare(`
    SELECT
      video_id,
      views,
      watch_time_minutes,
      avg_view_duration,
      likes,
      comments,
      0 as shares,
      subscribers_gained,
      ctr,
      snapshot_date as collected_at
    FROM analytics_snapshots
    WHERE channel_slug = ?
    ORDER BY snapshot_date DESC
    LIMIT ?
  `).all(channelSlug, limit) as Record<string, unknown>[];

  return rows.map(row => ({
    videoId: row.video_id as string,
    views: row.views as number || 0,
    watchTimeMinutes: row.watch_time_minutes as number || 0,
    averageViewDuration: row.avg_view_duration as number || 0,
    likes: row.likes as number || 0,
    comments: row.comments as number || 0,
    shares: row.shares as number || 0,
    subscribersGained: row.subscribers_gained as number || 0,
    ctr: row.ctr as number || 0,
    collectedAt: row.collected_at as string,
  }));
}

export function getLatestSnapshot(videoId: string): AnalyticsSnapshot | null {
  const db = getDatabase();
  const row = db.prepare(`
    SELECT
      video_id,
      views,
      watch_time_minutes,
      avg_view_duration,
      likes,
      comments,
      0 as shares,
      subscribers_gained,
      ctr,
      snapshot_date as collected_at
    FROM analytics_snapshots
    WHERE video_id = ?
    ORDER BY snapshot_date DESC
    LIMIT 1
  `).get(videoId) as Record<string, unknown> | undefined;

  if (!row) return null;

  return {
    videoId: row.video_id as string,
    views: row.views as number || 0,
    watchTimeMinutes: row.watch_time_minutes as number || 0,
    averageViewDuration: row.avg_view_duration as number || 0,
    likes: row.likes as number || 0,
    comments: row.comments as number || 0,
    shares: row.shares as number || 0,
    subscribersGained: row.subscribers_gained as number || 0,
    ctr: row.ctr as number || 0,
    collectedAt: row.collected_at as string,
  };
}

export function resetPolicyWeights(channelSlug: string): void {
  const db = getDatabase();
  db.prepare(`DELETE FROM policy_weights WHERE channel_slug = ?`).run(channelSlug);
}

export function resetClusterScoreboard(channelSlug: string): void {
  const db = getDatabase();
  db.prepare(`DELETE FROM cluster_scoreboard WHERE channel_slug = ?`).run(channelSlug);
}

function mapRowToSignal(row: Record<string, unknown>): LearningSignal {
  return {
    id: row.id as number,
    channelSlug: row.channel_slug as string,
    jobId: row.job_id as string | undefined,
    clusterId: row.cluster_id as string,
    format: row.format as 'short' | 'long',
    templateId: row.template_id as string | undefined,
    topicFamilyId: row.topic_family_id as string | undefined,
    hookStyle: row.hook_style as string | undefined,
    signalDate: row.signal_date as string,
    metricName: row.metric_name as string,
    metricValue: row.metric_value as number,
    weight: row.weight as number,
    createdAt: row.created_at as string,
  };
}

function mapRowToPolicyWeight(row: Record<string, unknown>): PolicyWeight {
  return {
    id: row.id as number,
    channelSlug: row.channel_slug as string,
    clusterId: row.cluster_id as string,
    weight: row.weight as number,
    winStreak: row.win_streak as number,
    lossStreak: row.loss_streak as number,
    lastUsedAt: row.last_used_at as string | undefined,
    cooldownUntil: row.cooldown_until as string | undefined,
    updatedAt: row.updated_at as string,
  };
}

function mapRowToClusterScore(row: Record<string, unknown>): ClusterScore {
  return {
    id: row.id as number,
    channelSlug: row.channel_slug as string,
    clusterId: row.cluster_id as string,
    format: row.format as 'short' | 'long',
    templateId: row.template_id as string | undefined,
    topicFamilyId: row.topic_family_id as string | undefined,
    hookStyle: row.hook_style as string | undefined,
    totalVideos: row.total_videos as number,
    avgViews: row.avg_views as number,
    avgWatchTime: row.avg_watch_time as number,
    avgCtr: row.avg_ctr as number,
    avgSubsGained: row.avg_subs_gained as number,
    score: row.score as number,
    rank: row.rank as number | undefined,
    updatedAt: row.updated_at as string,
  };
}
