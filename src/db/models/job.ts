import { getDatabase } from '../sqlite.js';
import { nanoid } from 'nanoid';

export type JobStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';
export type JobFormat = 'short' | 'long';

export interface Job {
  id: string;
  channelSlug: string;
  status: JobStatus;
  format: JobFormat;
  prompt?: string;
  templateId?: string;
  topicFamilyId?: string;
  theme?: string;
  angle?: string;
  createdAt: string;
  updatedAt: string;
  startedAt?: string;
  completedAt?: string;
  error?: string;
  outputDir?: string;
  videoId?: string;
  metadata?: Record<string, unknown>;
}

export interface CreateJobParams {
  channelSlug: string;
  format: JobFormat;
  prompt?: string;
  templateId?: string;
  topicFamilyId?: string;
  theme?: string;
  angle?: string;
  metadata?: Record<string, unknown>;
}

export function createJob(params: CreateJobParams): Job {
  const db = getDatabase();
  const id = nanoid(12);
  const now = new Date().toISOString();

  const stmt = db.prepare(`
    INSERT INTO jobs (id, channel_slug, status, format, prompt, template_id, topic_family_id, theme, angle, created_at, updated_at, metadata)
    VALUES (?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    id,
    params.channelSlug,
    params.format,
    params.prompt || null,
    params.templateId || null,
    params.topicFamilyId || null,
    params.theme || null,
    params.angle || null,
    now,
    now,
    params.metadata ? JSON.stringify(params.metadata) : null
  );

  return getJob(id)!;
}

export function getJob(id: string): Job | null {
  const db = getDatabase();
  const stmt = db.prepare('SELECT * FROM jobs WHERE id = ?');
  const row = stmt.get(id) as Record<string, unknown> | undefined;

  if (!row) return null;

  return mapRowToJob(row);
}

export function getJobsByChannel(channelSlug: string, limit = 100): Job[] {
  const db = getDatabase();
  const stmt = db.prepare(`
    SELECT * FROM jobs WHERE channel_slug = ? ORDER BY created_at DESC LIMIT ?
  `);
  const rows = stmt.all(channelSlug, limit) as Record<string, unknown>[];

  return rows.map(mapRowToJob);
}

export function getJobsByStatus(status: JobStatus, channelSlug?: string): Job[] {
  const db = getDatabase();
  let stmt;
  let rows: Record<string, unknown>[];

  if (channelSlug) {
    stmt = db.prepare('SELECT * FROM jobs WHERE status = ? AND channel_slug = ? ORDER BY created_at DESC');
    rows = stmt.all(status, channelSlug) as Record<string, unknown>[];
  } else {
    stmt = db.prepare('SELECT * FROM jobs WHERE status = ? ORDER BY created_at DESC');
    rows = stmt.all(status) as Record<string, unknown>[];
  }

  return rows.map(mapRowToJob);
}

export function updateJobStatus(id: string, status: JobStatus, error?: string): void {
  const db = getDatabase();
  const now = new Date().toISOString();

  let stmt;
  if (status === 'running') {
    stmt = db.prepare('UPDATE jobs SET status = ?, started_at = ?, updated_at = ? WHERE id = ?');
    stmt.run(status, now, now, id);
  } else if (status === 'completed' || status === 'failed') {
    stmt = db.prepare('UPDATE jobs SET status = ?, completed_at = ?, error = ?, updated_at = ? WHERE id = ?');
    stmt.run(status, now, error || null, now, id);
  } else {
    stmt = db.prepare('UPDATE jobs SET status = ?, updated_at = ? WHERE id = ?');
    stmt.run(status, now, id);
  }
}

export function updateJobOutput(id: string, outputDir: string): void {
  const db = getDatabase();
  const stmt = db.prepare('UPDATE jobs SET output_dir = ?, updated_at = ? WHERE id = ?');
  stmt.run(outputDir, new Date().toISOString(), id);
}

export function updateJobVideoId(id: string, videoId: string): void {
  const db = getDatabase();
  const stmt = db.prepare('UPDATE jobs SET video_id = ?, updated_at = ? WHERE id = ?');
  stmt.run(videoId, new Date().toISOString(), id);
}

export function updateJobMetadata(id: string, metadata: Record<string, unknown>): void {
  const db = getDatabase();
  const stmt = db.prepare('UPDATE jobs SET metadata = ?, updated_at = ? WHERE id = ?');
  stmt.run(JSON.stringify(metadata), new Date().toISOString(), id);
}

function mapRowToJob(row: Record<string, unknown>): Job {
  return {
    id: row.id as string,
    channelSlug: row.channel_slug as string,
    status: row.status as JobStatus,
    format: row.format as JobFormat,
    prompt: row.prompt as string | undefined,
    templateId: row.template_id as string | undefined,
    topicFamilyId: row.topic_family_id as string | undefined,
    theme: row.theme as string | undefined,
    angle: row.angle as string | undefined,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
    startedAt: row.started_at as string | undefined,
    completedAt: row.completed_at as string | undefined,
    error: row.error as string | undefined,
    outputDir: row.output_dir as string | undefined,
    videoId: row.video_id as string | undefined,
    metadata: row.metadata ? JSON.parse(row.metadata as string) : undefined,
  };
}
