import { writeFileSync, mkdirSync } from 'fs';
import { resolve } from 'path';
import { Blueprint } from '../blueprint/schema.js';
import { Providers } from '../../providers/index.js';
import { getChannelDir, ensureLearningDir } from '../blueprint/loader.js';
import { logger } from '../../utils/logger.js';
import { getDatabase } from '../../db/sqlite.js';
import {
  recordLearningSignal,
  updatePolicyWeight,
  updateClusterScore,
  boostWinner,
  decayLoser,
  getAllPolicyWeights,
  getClusterScoreboard,
} from '../../db/models/learning.js';
import { VideoMetrics, TimeRange } from '../../providers/interfaces/analytics.js';

export interface DailyLearningReport {
  date: string;
  channelSlug: string;
  videoCount: number;
  metrics: {
    totalViews: number;
    totalWatchTime: number;
    avgCtr: number;
    totalSubsGained: number;
  };
  clusterPerformance: ClusterPerformance[];
  decisions: LearningDecision[];
  policyUpdates: PolicyUpdate[];
}

export interface ClusterPerformance {
  clusterId: string;
  format: 'short' | 'long';
  videoCount: number;
  avgViews: number;
  avgWatchTime: number;
  avgCtr: number;
  score: number;
  trend: 'up' | 'down' | 'stable';
}

export interface LearningDecision {
  type: 'boost' | 'decay' | 'explore' | 'suppress';
  clusterId: string;
  reason: string;
  oldWeight: number;
  newWeight: number;
}

export interface PolicyUpdate {
  clusterId: string;
  weight: number;
  winStreak: number;
  lossStreak: number;
}

export async function runDailyAnalytics(
  channelSlug: string,
  blueprint: Blueprint,
  providers: Providers
): Promise<DailyLearningReport> {
  const log = logger.child({ channel: channelSlug });
  log.info('Running daily analytics brain');

  const learningDir = ensureLearningDir(channelSlug);
  const today = new Date().toISOString().split('T')[0];

  // Sync analytics data
  await syncAnalytics(channelSlug, blueprint, providers);

  // Compute cluster performance
  const clusterPerformance = await computeClusterPerformance(channelSlug, blueprint);

  // Make learning decisions
  const decisions = makeLearningDecisions(channelSlug, blueprint, clusterPerformance);

  // Apply decisions
  for (const decision of decisions) {
    applyDecision(channelSlug, decision);
  }

  // Get updated policy weights
  const policyWeights = getAllPolicyWeights(channelSlug);
  const policyUpdates: PolicyUpdate[] = policyWeights.map(pw => ({
    clusterId: pw.clusterId,
    weight: pw.weight,
    winStreak: pw.winStreak,
    lossStreak: pw.lossStreak,
  }));

  // Calculate aggregate metrics
  const aggregateMetrics = await getAggregateMetrics(channelSlug, blueprint);

  const report: DailyLearningReport = {
    date: today,
    channelSlug,
    videoCount: clusterPerformance.reduce((sum, c) => sum + c.videoCount, 0),
    metrics: aggregateMetrics,
    clusterPerformance,
    decisions,
    policyUpdates,
  };

  // Save reports
  writeFileSync(
    resolve(learningDir, `daily_${today}.json`),
    JSON.stringify(report, null, 2)
  );

  writeFileSync(
    resolve(learningDir, 'cluster_scoreboard.json'),
    JSON.stringify(getClusterScoreboard(channelSlug), null, 2)
  );

  writeFileSync(
    resolve(learningDir, 'policy_weights.json'),
    JSON.stringify(policyUpdates, null, 2)
  );

  log.info(
    { decisions: decisions.length, clusters: clusterPerformance.length },
    'Daily analytics completed'
  );

  return report;
}

async function syncAnalytics(
  channelSlug: string,
  blueprint: Blueprint,
  providers: Providers
): Promise<void> {
  const db = getDatabase();

  // Get videos from this channel that need analytics
  const videos = db.prepare(`
    SELECT job_id, video_id FROM jobs
    WHERE channel_slug = ? AND video_id IS NOT NULL AND status = 'completed'
    ORDER BY created_at DESC
    LIMIT 100
  `).all(channelSlug) as Array<{ job_id: string; video_id: string }>;

  const today = new Date();
  const lookbackDays = Math.max(...blueprint.adaptiveLearning.lookbackWindowsDays);

  const timeRange: TimeRange = {
    startDate: new Date(today.getTime() - lookbackDays * 24 * 60 * 60 * 1000)
      .toISOString().split('T')[0],
    endDate: today.toISOString().split('T')[0],
  };

  for (const video of videos) {
    try {
      const metrics = await providers.analytics.getVideoMetrics(video.video_id, timeRange);

      // Store in analytics snapshots
      db.prepare(`
        INSERT INTO analytics_snapshots (
          channel_slug, video_id, job_id, snapshot_date,
          views, watch_time_minutes, impressions, ctr,
          avg_view_duration, subscribers_gained, likes, comments
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(channel_slug, video_id, snapshot_date) DO UPDATE SET
          views = excluded.views,
          watch_time_minutes = excluded.watch_time_minutes,
          impressions = excluded.impressions,
          ctr = excluded.ctr,
          avg_view_duration = excluded.avg_view_duration,
          subscribers_gained = excluded.subscribers_gained,
          likes = excluded.likes,
          comments = excluded.comments
      `).run(
        channelSlug,
        video.video_id,
        video.job_id,
        timeRange.endDate,
        metrics.views,
        metrics.watchTimeMinutes,
        metrics.impressions,
        metrics.impressionsCtr,
        metrics.averageViewDuration,
        metrics.subscribersGained,
        metrics.likes,
        metrics.comments
      );
    } catch (error) {
      logger.warn({ videoId: video.video_id, error }, 'Failed to sync analytics');
    }
  }
}

async function computeClusterPerformance(
  channelSlug: string,
  blueprint: Blueprint
): Promise<ClusterPerformance[]> {
  const db = getDatabase();

  // Get all videos with their clusters and metrics
  const results = db.prepare(`
    SELECT
      j.format,
      j.template_id,
      j.topic_family_id,
      h.hook_style,
      COUNT(*) as video_count,
      AVG(a.views) as avg_views,
      AVG(a.watch_time_minutes) as avg_watch_time,
      AVG(a.ctr) as avg_ctr,
      AVG(a.subscribers_gained) as avg_subs
    FROM jobs j
    LEFT JOIN video_history h ON j.id = h.job_id
    LEFT JOIN analytics_snapshots a ON j.video_id = a.video_id
    WHERE j.channel_slug = ?
      AND j.status = 'completed'
      AND j.video_id IS NOT NULL
      AND a.snapshot_date >= date('now', '-28 days')
    GROUP BY j.format, j.template_id, j.topic_family_id, h.hook_style
    HAVING COUNT(*) >= 2
  `).all(channelSlug) as Array<{
    format: 'short' | 'long';
    template_id: string;
    topic_family_id: string;
    hook_style: string;
    video_count: number;
    avg_views: number;
    avg_watch_time: number;
    avg_ctr: number;
    avg_subs: number;
  }>;

  const performances: ClusterPerformance[] = [];

  for (const row of results) {
    const clusterId = `${row.format}_${row.topic_family_id}_${row.template_id}_${row.hook_style}`;

    // Calculate composite score
    const goals = blueprint.adaptiveLearning.goals;
    const primaryMetric = row.format === 'short' ? goals.shortsPrimary : goals.longformPrimary;

    let score = 0;
    switch (primaryMetric) {
      case 'views':
        score = row.avg_views / 1000; // Normalize
        break;
      case 'watch_time':
      case 'watch_time_per_impression':
        score = row.avg_watch_time;
        break;
      case 'ctr':
        score = row.avg_ctr * 100;
        break;
      default:
        score = row.avg_views / 1000;
    }

    // Update cluster scoreboard
    updateClusterScore({
      channelSlug,
      clusterId,
      format: row.format,
      templateId: row.template_id,
      topicFamilyId: row.topic_family_id,
      hookStyle: row.hook_style,
      totalVideos: row.video_count,
      avgViews: row.avg_views,
      avgWatchTime: row.avg_watch_time,
      avgCtr: row.avg_ctr,
      avgSubsGained: row.avg_subs,
      score,
    });

    // Determine trend (simplified - would need historical data)
    const trend: 'up' | 'down' | 'stable' = 'stable';

    performances.push({
      clusterId,
      format: row.format,
      videoCount: row.video_count,
      avgViews: row.avg_views,
      avgWatchTime: row.avg_watch_time,
      avgCtr: row.avg_ctr,
      score,
      trend,
    });
  }

  return performances.sort((a, b) => b.score - a.score);
}

function makeLearningDecisions(
  channelSlug: string,
  blueprint: Blueprint,
  performances: ClusterPerformance[]
): LearningDecision[] {
  const decisions: LearningDecision[] = [];
  const config = blueprint.adaptiveLearning;
  const currentWeights = getAllPolicyWeights(channelSlug);
  const weightMap = new Map(currentWeights.map(w => [w.clusterId, w]));

  if (performances.length < 2) {
    return decisions;
  }

  // Calculate percentiles
  const scores = performances.map(p => p.score);
  const median = scores[Math.floor(scores.length / 2)];
  const p75 = scores[Math.floor(scores.length * 0.25)];
  const p25 = scores[Math.floor(scores.length * 0.75)];

  for (const perf of performances) {
    const currentWeight = weightMap.get(perf.clusterId);
    const oldWeight = currentWeight?.weight || 1.0;

    // Check for winners (top 25%)
    if (perf.score >= p75) {
      const winStreak = (currentWeight?.winStreak || 0) + 1;

      if (winStreak >= config.guardrails.requireWinStreakDays) {
        const newWeight = Math.min(10, oldWeight * config.exploitation.winnerBoostFactor);
        decisions.push({
          type: 'boost',
          clusterId: perf.clusterId,
          reason: `Top performer with ${winStreak} day win streak`,
          oldWeight,
          newWeight,
        });
      }
    }

    // Check for losers (bottom 25%)
    if (perf.score <= p25) {
      const lossStreak = (currentWeight?.lossStreak || 0) + 1;

      if (lossStreak >= 2) {
        const newWeight = Math.max(0.1, oldWeight * config.exploitation.loserDecayFactor);
        decisions.push({
          type: 'decay',
          clusterId: perf.clusterId,
          reason: `Underperformer with ${lossStreak} day loss streak`,
          oldWeight,
          newWeight,
        });
      }
    }
  }

  // Enforce diversity caps
  const clusterCounts: Record<string, number> = {};
  for (const perf of performances) {
    clusterCounts[perf.clusterId] = (clusterCounts[perf.clusterId] || 0) + perf.videoCount;
  }

  const totalVideos = Object.values(clusterCounts).reduce((a, b) => a + b, 0);
  const maxPercent = config.guardrails.capSingleClusterPercent;

  for (const [clusterId, count] of Object.entries(clusterCounts)) {
    const percent = (count / totalVideos) * 100;
    if (percent > maxPercent) {
      decisions.push({
        type: 'suppress',
        clusterId,
        reason: `Cluster at ${percent.toFixed(0)}% of videos (cap: ${maxPercent}%)`,
        oldWeight: weightMap.get(clusterId)?.weight || 1.0,
        newWeight: 0.5,
      });
    }
  }

  return decisions;
}

function applyDecision(channelSlug: string, decision: LearningDecision): void {
  switch (decision.type) {
    case 'boost':
      updatePolicyWeight(channelSlug, decision.clusterId, {
        weight: decision.newWeight,
        winStreak: 1, // Reset after applying
        lossStreak: 0,
      });
      break;

    case 'decay':
      updatePolicyWeight(channelSlug, decision.clusterId, {
        weight: decision.newWeight,
        winStreak: 0,
        lossStreak: 1,
      });
      break;

    case 'suppress':
      updatePolicyWeight(channelSlug, decision.clusterId, {
        weight: decision.newWeight,
        cooldownUntil: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
      });
      break;

    case 'explore':
      // No change, just note for exploration
      break;
  }
}

// Class wrapper for CLI usage
export interface DailyAnalyticsRun {
  winners: Array<{ videoId: string; performanceScore: number }>;
  losers: Array<{ videoId: string; performanceScore: number }>;
  signals: Array<{ clusterId: string; direction: 'positive' | 'negative'; magnitude: number; reason: string }>;
  policyUpdates: Array<{ clusterId: string; oldWeight: number; newWeight: number }>;
  totalVideosAnalyzed: number;
}

export class AnalyticsBrain {
  constructor(private channelSlug: string) {}

  recordSnapshot(
    videoId: string,
    metrics: { views: number; watchTimeMinutes: number; averageViewDuration: number; likes: number; comments: number; shares: number; subscribersGained: number; ctr: number }
  ): void {
    const db = getDatabase();
    const today = new Date().toISOString().split('T')[0];

    db.prepare(`
      INSERT INTO analytics_snapshots (
        channel_slug, video_id, snapshot_date,
        views, watch_time_minutes, impressions, ctr,
        avg_view_duration, subscribers_gained, likes, comments
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(channel_slug, video_id, snapshot_date) DO UPDATE SET
        views = excluded.views,
        watch_time_minutes = excluded.watch_time_minutes,
        ctr = excluded.ctr,
        avg_view_duration = excluded.avg_view_duration,
        subscribers_gained = excluded.subscribers_gained,
        likes = excluded.likes,
        comments = excluded.comments
    `).run(
      this.channelSlug,
      videoId,
      today,
      metrics.views,
      metrics.watchTimeMinutes,
      Math.round(metrics.views / Math.max(metrics.ctr, 0.01)),
      metrics.ctr,
      metrics.averageViewDuration,
      metrics.subscribersGained,
      metrics.likes,
      metrics.comments
    );
  }

  runDailyAnalysis(blueprint: Blueprint): DailyAnalyticsRun {
    const db = getDatabase();

    // Get recent video performance
    const videos = db.prepare(`
      SELECT
        a.video_id,
        j.template_id,
        j.topic_family_id,
        a.views,
        a.watch_time_minutes,
        a.ctr
      FROM analytics_snapshots a
      JOIN jobs j ON a.video_id = j.video_id
      WHERE a.channel_slug = ?
        AND a.snapshot_date >= date('now', '-7 days')
      ORDER BY a.views DESC
    `).all(this.channelSlug) as Array<{
      video_id: string;
      template_id: string;
      topic_family_id: string;
      views: number;
      watch_time_minutes: number;
      ctr: number;
    }>;

    if (videos.length === 0) {
      return {
        winners: [],
        losers: [],
        signals: [],
        policyUpdates: [],
        totalVideosAnalyzed: 0,
      };
    }

    // Calculate median performance
    const viewsSorted = [...videos].sort((a, b) => a.views - b.views);
    const medianViews = viewsSorted[Math.floor(viewsSorted.length / 2)].views;

    const winners: DailyAnalyticsRun['winners'] = [];
    const losers: DailyAnalyticsRun['losers'] = [];
    const signals: DailyAnalyticsRun['signals'] = [];

    for (const video of videos) {
      const score = video.views / Math.max(medianViews, 1);

      if (score >= 1.5) {
        winners.push({ videoId: video.video_id, performanceScore: score });
        signals.push({
          clusterId: `template_${video.template_id}`,
          direction: 'positive',
          magnitude: score - 1,
          reason: `Video outperformed median by ${((score - 1) * 100).toFixed(0)}%`,
        });
      } else if (score <= 0.5) {
        losers.push({ videoId: video.video_id, performanceScore: score });
        signals.push({
          clusterId: `template_${video.template_id}`,
          direction: 'negative',
          magnitude: 1 - score,
          reason: `Video underperformed median by ${((1 - score) * 100).toFixed(0)}%`,
        });
      }
    }

    // Apply policy updates
    const policyUpdates: DailyAnalyticsRun['policyUpdates'] = [];
    const currentWeights = getAllPolicyWeights(this.channelSlug);
    const weightMap = new Map(currentWeights.map(w => [w.clusterId, w.weight]));

    const learningRate = 0.1; // Default learning rate

    for (const signal of signals) {
      const oldWeight = weightMap.get(signal.clusterId) || 1.0;
      const adjustment = signal.direction === 'positive'
        ? 1 + (signal.magnitude * learningRate)
        : 1 - (signal.magnitude * learningRate);
      const newWeight = Math.max(0.1, Math.min(10, oldWeight * adjustment));

      if (oldWeight !== newWeight) {
        updatePolicyWeight(this.channelSlug, signal.clusterId, { weight: newWeight });
        policyUpdates.push({ clusterId: signal.clusterId, oldWeight, newWeight });
      }
    }

    return {
      winners,
      losers,
      signals,
      policyUpdates,
      totalVideosAnalyzed: videos.length,
    };
  }
}

async function getAggregateMetrics(
  channelSlug: string,
  _blueprint: Blueprint
): Promise<DailyLearningReport['metrics']> {
  const db = getDatabase();

  const result = db.prepare(`
    SELECT
      SUM(views) as total_views,
      SUM(watch_time_minutes) as total_watch_time,
      AVG(ctr) as avg_ctr,
      SUM(subscribers_gained) as total_subs
    FROM analytics_snapshots
    WHERE channel_slug = ?
      AND snapshot_date >= date('now', '-7 days')
  `).get(channelSlug) as {
    total_views: number;
    total_watch_time: number;
    avg_ctr: number;
    total_subs: number;
  } | undefined;

  return {
    totalViews: result?.total_views || 0,
    totalWatchTime: result?.total_watch_time || 0,
    avgCtr: result?.avg_ctr || 0,
    totalSubsGained: result?.total_subs || 0,
  };
}
