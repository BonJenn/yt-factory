import { getDatabase } from '../sqlite.js';
import { nanoid } from 'nanoid';

export type SchedulerStatus = 'stopped' | 'running' | 'paused' | 'error';

export interface SchedulerState {
  channelSlug: string;
  status: SchedulerStatus;
  currentPreset?: string;
  lastRunAt?: string;
  nextRunAt?: string;
  pauseReason?: string;
  errorCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface SchedulerLock {
  channelSlug: string;
  lockedAt: string;
  lockedBy: string;
  expiresAt: string;
}

export function getSchedulerState(channelSlug: string): SchedulerState | null {
  const db = getDatabase();
  const stmt = db.prepare('SELECT * FROM scheduler_state WHERE channel_slug = ?');
  const row = stmt.get(channelSlug) as Record<string, unknown> | undefined;

  if (!row) return null;

  return {
    channelSlug: row.channel_slug as string,
    status: row.status as SchedulerStatus,
    currentPreset: row.current_preset as string | undefined,
    lastRunAt: row.last_run_at as string | undefined,
    nextRunAt: row.next_run_at as string | undefined,
    pauseReason: row.pause_reason as string | undefined,
    errorCount: row.error_count as number,
    createdAt: row.created_at as string,
    updatedAt: row.updated_at as string,
  };
}

export function createOrUpdateSchedulerState(
  channelSlug: string,
  updates: Partial<Omit<SchedulerState, 'channelSlug' | 'createdAt' | 'updatedAt'>>
): SchedulerState {
  const db = getDatabase();
  const now = new Date().toISOString();

  const existing = getSchedulerState(channelSlug);

  if (existing) {
    const stmt = db.prepare(`
      UPDATE scheduler_state SET
        status = COALESCE(?, status),
        current_preset = COALESCE(?, current_preset),
        last_run_at = COALESCE(?, last_run_at),
        next_run_at = COALESCE(?, next_run_at),
        pause_reason = ?,
        error_count = COALESCE(?, error_count),
        updated_at = ?
      WHERE channel_slug = ?
    `);
    stmt.run(
      updates.status ?? null,
      updates.currentPreset ?? null,
      updates.lastRunAt ?? null,
      updates.nextRunAt ?? null,
      updates.pauseReason ?? null,
      updates.errorCount ?? null,
      now,
      channelSlug
    );
  } else {
    const stmt = db.prepare(`
      INSERT INTO scheduler_state (channel_slug, status, current_preset, last_run_at, next_run_at, pause_reason, error_count, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    stmt.run(
      channelSlug,
      updates.status || 'stopped',
      updates.currentPreset || null,
      updates.lastRunAt || null,
      updates.nextRunAt || null,
      updates.pauseReason || null,
      updates.errorCount || 0,
      now,
      now
    );
  }

  return getSchedulerState(channelSlug)!;
}

export function incrementErrorCount(channelSlug: string): number {
  const db = getDatabase();
  const stmt = db.prepare(`
    UPDATE scheduler_state SET error_count = error_count + 1, updated_at = ?
    WHERE channel_slug = ?
  `);
  stmt.run(new Date().toISOString(), channelSlug);

  const state = getSchedulerState(channelSlug);
  return state?.errorCount || 0;
}

export function resetErrorCount(channelSlug: string): void {
  const db = getDatabase();
  const stmt = db.prepare(`
    UPDATE scheduler_state SET error_count = 0, updated_at = ?
    WHERE channel_slug = ?
  `);
  stmt.run(new Date().toISOString(), channelSlug);
}

export function acquireSchedulerLock(
  channelSlug: string,
  lockDurationMs: number = 300000 // 5 minutes
): SchedulerLock | null {
  const db = getDatabase();
  const now = new Date();
  const lockerId = `worker_${nanoid(8)}`;
  const expiresAt = new Date(now.getTime() + lockDurationMs).toISOString();

  // Try to clean up expired locks
  const cleanupStmt = db.prepare('DELETE FROM scheduler_locks WHERE expires_at < ?');
  cleanupStmt.run(now.toISOString());

  // Try to acquire lock
  try {
    const stmt = db.prepare(`
      INSERT INTO scheduler_locks (channel_slug, locked_at, locked_by, expires_at)
      VALUES (?, ?, ?, ?)
    `);
    stmt.run(channelSlug, now.toISOString(), lockerId, expiresAt);

    return {
      channelSlug,
      lockedAt: now.toISOString(),
      lockedBy: lockerId,
      expiresAt,
    };
  } catch {
    // Lock already exists
    return null;
  }
}

export function releaseSchedulerLock(channelSlug: string, lockerId: string): boolean {
  const db = getDatabase();
  const stmt = db.prepare('DELETE FROM scheduler_locks WHERE channel_slug = ? AND locked_by = ?');
  const result = stmt.run(channelSlug, lockerId);
  return result.changes > 0;
}

export function extendSchedulerLock(
  channelSlug: string,
  lockerId: string,
  extensionMs: number
): boolean {
  const db = getDatabase();
  const newExpiry = new Date(Date.now() + extensionMs).toISOString();

  const stmt = db.prepare(`
    UPDATE scheduler_locks SET expires_at = ?
    WHERE channel_slug = ? AND locked_by = ?
  `);
  const result = stmt.run(newExpiry, channelSlug, lockerId);
  return result.changes > 0;
}

export function isSchedulerLocked(channelSlug: string): boolean {
  const db = getDatabase();
  const stmt = db.prepare(`
    SELECT 1 FROM scheduler_locks
    WHERE channel_slug = ? AND expires_at > ?
  `);
  const row = stmt.get(channelSlug, new Date().toISOString());
  return !!row;
}
