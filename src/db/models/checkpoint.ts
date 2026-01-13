import { getDatabase } from '../sqlite.js';

export type CheckpointStage =
  // Educational content stages
  | 'research'
  | 'plan'
  | 'script'
  | 'tts'
  | 'visuals'
  | 'edit'
  | 'captions'
  | 'packaging'
  | 'upload'
  | 'ab_testing'
  | 'report'
  // Sleep/Ambient content stages
  | 'concept'
  | 'loop'
  | 'sleep_audio'
  | 'sleep_edit';

export type CheckpointStatus = 'pending' | 'running' | 'completed' | 'failed' | 'skipped';

export interface Checkpoint {
  id: number;
  jobId: string;
  stage: CheckpointStage;
  status: CheckpointStatus;
  startedAt?: string;
  completedAt?: string;
  error?: string;
  outputPath?: string;
  metadata?: Record<string, unknown>;
}

export function createCheckpoint(
  jobId: string,
  stage: CheckpointStage
): Checkpoint {
  const db = getDatabase();

  const stmt = db.prepare(`
    INSERT INTO checkpoints (job_id, stage, status)
    VALUES (?, ?, 'pending')
    ON CONFLICT(job_id, stage) DO UPDATE SET status = 'pending'
  `);
  stmt.run(jobId, stage);

  return getCheckpoint(jobId, stage)!;
}

export function getCheckpoint(
  jobId: string,
  stage: CheckpointStage
): Checkpoint | null {
  const db = getDatabase();
  const stmt = db.prepare('SELECT * FROM checkpoints WHERE job_id = ? AND stage = ?');
  const row = stmt.get(jobId, stage) as Record<string, unknown> | undefined;

  if (!row) return null;

  return mapRowToCheckpoint(row);
}

export function getCheckpointsForJob(jobId: string): Checkpoint[] {
  const db = getDatabase();
  const stmt = db.prepare('SELECT * FROM checkpoints WHERE job_id = ? ORDER BY id');
  const rows = stmt.all(jobId) as Record<string, unknown>[];

  return rows.map(mapRowToCheckpoint);
}

export function updateCheckpointStatus(
  jobId: string,
  stage: CheckpointStage,
  status: CheckpointStatus,
  error?: string
): void {
  const db = getDatabase();
  const now = new Date().toISOString();

  if (status === 'running') {
    const stmt = db.prepare(`
      UPDATE checkpoints SET status = ?, started_at = ? WHERE job_id = ? AND stage = ?
    `);
    stmt.run(status, now, jobId, stage);
  } else if (status === 'completed' || status === 'failed') {
    const stmt = db.prepare(`
      UPDATE checkpoints SET status = ?, completed_at = ?, error = ? WHERE job_id = ? AND stage = ?
    `);
    stmt.run(status, now, error || null, jobId, stage);
  } else {
    const stmt = db.prepare('UPDATE checkpoints SET status = ? WHERE job_id = ? AND stage = ?');
    stmt.run(status, jobId, stage);
  }
}

export function updateCheckpointOutput(
  jobId: string,
  stage: CheckpointStage,
  outputPath: string,
  metadata?: Record<string, unknown>
): void {
  const db = getDatabase();
  const stmt = db.prepare(`
    UPDATE checkpoints SET output_path = ?, metadata = ? WHERE job_id = ? AND stage = ?
  `);
  stmt.run(
    outputPath,
    metadata ? JSON.stringify(metadata) : null,
    jobId,
    stage
  );
}

export function getLastCompletedStage(jobId: string): CheckpointStage | null {
  const db = getDatabase();
  const stmt = db.prepare(`
    SELECT stage FROM checkpoints
    WHERE job_id = ? AND status = 'completed'
    ORDER BY id DESC LIMIT 1
  `);
  const row = stmt.get(jobId) as { stage: string } | undefined;

  return row ? (row.stage as CheckpointStage) : null;
}

export function canResumeFrom(jobId: string, stage: CheckpointStage): boolean {
  const stageOrder: CheckpointStage[] = [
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

  const lastCompleted = getLastCompletedStage(jobId);
  if (!lastCompleted) return stage === 'research';

  const lastIndex = stageOrder.indexOf(lastCompleted);
  const targetIndex = stageOrder.indexOf(stage);

  return targetIndex <= lastIndex + 1;
}

function mapRowToCheckpoint(row: Record<string, unknown>): Checkpoint {
  return {
    id: row.id as number,
    jobId: row.job_id as string,
    stage: row.stage as CheckpointStage,
    status: row.status as CheckpointStatus,
    startedAt: row.started_at as string | undefined,
    completedAt: row.completed_at as string | undefined,
    error: row.error as string | undefined,
    outputPath: row.output_path as string | undefined,
    metadata: row.metadata ? JSON.parse(row.metadata as string) : undefined,
  };
}
