import Database from 'better-sqlite3';
import { existsSync, mkdirSync } from 'fs';
import { dirname } from 'path';
import { getDatabasePath } from '../utils/config.js';
import { logger } from '../utils/logger.js';

let db: Database.Database | null = null;

export function getDatabase(): Database.Database {
  if (db) {
    return db;
  }

  const dbPath = getDatabasePath();
  const dbDir = dirname(dbPath);

  if (!existsSync(dbDir)) {
    mkdirSync(dbDir, { recursive: true });
  }

  db = new Database(dbPath);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');

  logger.debug({ path: dbPath }, 'Database connected');

  return db;
}

export function closeDatabase(): void {
  if (db) {
    db.close();
    db = null;
    logger.debug('Database closed');
  }
}

export function initializeDatabase(): void {
  const database = getDatabase();

  // Jobs table
  database.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      channel_slug TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      format TEXT NOT NULL,
      prompt TEXT,
      template_id TEXT,
      topic_family_id TEXT,
      theme TEXT,
      angle TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      started_at TEXT,
      completed_at TEXT,
      error TEXT,
      output_dir TEXT,
      video_id TEXT,
      metadata TEXT
    )
  `);

  // Checkpoints table
  database.exec(`
    CREATE TABLE IF NOT EXISTS checkpoints (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      stage TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      started_at TEXT,
      completed_at TEXT,
      error TEXT,
      output_path TEXT,
      metadata TEXT,
      UNIQUE(job_id, stage)
    )
  `);

  // Costs table
  database.exec(`
    CREATE TABLE IF NOT EXISTS costs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      category TEXT NOT NULL,
      amount REAL NOT NULL,
      units TEXT,
      quantity REAL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Scheduler state table
  database.exec(`
    CREATE TABLE IF NOT EXISTS scheduler_state (
      channel_slug TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'stopped',
      current_preset TEXT,
      last_run_at TEXT,
      next_run_at TEXT,
      pause_reason TEXT,
      error_count INTEGER DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Scheduler locks table
  database.exec(`
    CREATE TABLE IF NOT EXISTS scheduler_locks (
      channel_slug TEXT PRIMARY KEY,
      locked_at TEXT NOT NULL DEFAULT (datetime('now')),
      locked_by TEXT NOT NULL,
      expires_at TEXT NOT NULL
    )
  `);

  // A/B test variants table
  database.exec(`
    CREATE TABLE IF NOT EXISTS ab_variants (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      variant_type TEXT NOT NULL,
      variant_index INTEGER NOT NULL,
      title TEXT,
      thumbnail_path TEXT,
      hook TEXT,
      is_active INTEGER DEFAULT 0,
      is_winner INTEGER DEFAULT 0,
      impressions INTEGER DEFAULT 0,
      views INTEGER DEFAULT 0,
      watch_time_minutes REAL DEFAULT 0,
      ctr REAL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(job_id, variant_type, variant_index)
    )
  `);

  // A/B test rotations table
  database.exec(`
    CREATE TABLE IF NOT EXISTS ab_rotations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      variant_id INTEGER NOT NULL REFERENCES ab_variants(id) ON DELETE CASCADE,
      started_at TEXT NOT NULL DEFAULT (datetime('now')),
      ended_at TEXT,
      impressions_start INTEGER DEFAULT 0,
      impressions_end INTEGER
    )
  `);

  // A/B test decisions table
  database.exec(`
    CREATE TABLE IF NOT EXISTS ab_decisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      job_id TEXT NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
      decision_method TEXT NOT NULL,
      winner_variant_id INTEGER REFERENCES ab_variants(id),
      confidence REAL,
      metrics TEXT,
      decided_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Analytics snapshots table
  database.exec(`
    CREATE TABLE IF NOT EXISTS analytics_snapshots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_slug TEXT NOT NULL,
      video_id TEXT NOT NULL,
      job_id TEXT REFERENCES jobs(id) ON DELETE SET NULL,
      snapshot_date TEXT NOT NULL,
      views INTEGER DEFAULT 0,
      watch_time_minutes REAL DEFAULT 0,
      impressions INTEGER DEFAULT 0,
      ctr REAL DEFAULT 0,
      avg_view_duration REAL DEFAULT 0,
      subscribers_gained INTEGER DEFAULT 0,
      likes INTEGER DEFAULT 0,
      comments INTEGER DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(channel_slug, video_id, snapshot_date)
    )
  `);

  // Learning signals table
  database.exec(`
    CREATE TABLE IF NOT EXISTS learning_signals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_slug TEXT NOT NULL,
      job_id TEXT REFERENCES jobs(id) ON DELETE SET NULL,
      cluster_id TEXT NOT NULL,
      format TEXT NOT NULL,
      template_id TEXT,
      topic_family_id TEXT,
      hook_style TEXT,
      signal_date TEXT NOT NULL,
      metric_name TEXT NOT NULL,
      metric_value REAL NOT NULL,
      weight REAL DEFAULT 1.0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Policy weights table
  database.exec(`
    CREATE TABLE IF NOT EXISTS policy_weights (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_slug TEXT NOT NULL,
      cluster_id TEXT NOT NULL,
      weight REAL DEFAULT 1.0,
      win_streak INTEGER DEFAULT 0,
      loss_streak INTEGER DEFAULT 0,
      last_used_at TEXT,
      cooldown_until TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(channel_slug, cluster_id)
    )
  `);

  // Cluster scoreboard table
  database.exec(`
    CREATE TABLE IF NOT EXISTS cluster_scoreboard (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_slug TEXT NOT NULL,
      cluster_id TEXT NOT NULL,
      format TEXT NOT NULL,
      template_id TEXT,
      topic_family_id TEXT,
      hook_style TEXT,
      total_videos INTEGER DEFAULT 0,
      avg_views REAL DEFAULT 0,
      avg_watch_time REAL DEFAULT 0,
      avg_ctr REAL DEFAULT 0,
      avg_subs_gained REAL DEFAULT 0,
      score REAL DEFAULT 0,
      rank INTEGER,
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(channel_slug, cluster_id)
    )
  `);

  // Video history table (for originality tracking)
  database.exec(`
    CREATE TABLE IF NOT EXISTS video_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_slug TEXT NOT NULL,
      job_id TEXT REFERENCES jobs(id) ON DELETE SET NULL,
      video_id TEXT,
      format TEXT NOT NULL,
      template_id TEXT,
      topic_family_id TEXT,
      theme TEXT,
      angle TEXT,
      hook_style TEXT,
      title TEXT,
      hook_text TEXT,
      script_hash TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Cooldown history table
  database.exec(`
    CREATE TABLE IF NOT EXISTS cooldown_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_slug TEXT NOT NULL,
      item_type TEXT NOT NULL,
      item_id TEXT NOT NULL,
      used_at TEXT NOT NULL DEFAULT (datetime('now')),
      cooldown_until TEXT NOT NULL
    )
  `);

  // Fact bank table
  database.exec(`
    CREATE TABLE IF NOT EXISTS fact_bank (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_slug TEXT NOT NULL,
      claim TEXT NOT NULL,
      verified INTEGER DEFAULT 0,
      confidence REAL DEFAULT 0,
      sources TEXT,
      topic_family_id TEXT,
      theme TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Clips catalog table (for Shorts generation)
  database.exec(`
    CREATE TABLE IF NOT EXISTS clips (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_slug TEXT NOT NULL,
      job_id TEXT REFERENCES jobs(id) ON DELETE SET NULL,
      file_path TEXT NOT NULL,
      thumbnail_path TEXT,
      duration_seconds REAL NOT NULL,
      location TEXT NOT NULL,
      weather TEXT,
      concept TEXT,
      category TEXT,
      tags TEXT,
      used_in_shorts INTEGER DEFAULT 0,
      last_used_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Shorts table (tracking generated shorts)
  database.exec(`
    CREATE TABLE IF NOT EXISTS shorts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      channel_slug TEXT NOT NULL,
      template TEXT NOT NULL,
      title TEXT,
      file_path TEXT NOT NULL,
      clip_ids TEXT NOT NULL,
      duration_seconds REAL NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      video_id TEXT,
      published_at TEXT,
      views INTEGER DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    )
  `);

  // Create indexes
  database.exec(`
    CREATE INDEX IF NOT EXISTS idx_jobs_channel ON jobs(channel_slug);
    CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
    CREATE INDEX IF NOT EXISTS idx_checkpoints_job ON checkpoints(job_id);
    CREATE INDEX IF NOT EXISTS idx_costs_job ON costs(job_id);
    CREATE INDEX IF NOT EXISTS idx_analytics_channel_video ON analytics_snapshots(channel_slug, video_id);
    CREATE INDEX IF NOT EXISTS idx_learning_channel_cluster ON learning_signals(channel_slug, cluster_id);
    CREATE INDEX IF NOT EXISTS idx_history_channel ON video_history(channel_slug);
    CREATE INDEX IF NOT EXISTS idx_cooldown_channel_type ON cooldown_history(channel_slug, item_type);
    CREATE INDEX IF NOT EXISTS idx_clips_channel ON clips(channel_slug);
    CREATE INDEX IF NOT EXISTS idx_clips_category ON clips(category);
    CREATE INDEX IF NOT EXISTS idx_clips_location ON clips(location);
    CREATE INDEX IF NOT EXISTS idx_shorts_channel ON shorts(channel_slug);
    CREATE INDEX IF NOT EXISTS idx_shorts_status ON shorts(status);
  `);

  logger.info('Database initialized');
}

export { Database };
