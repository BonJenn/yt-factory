import { getDatabase } from '../sqlite.js';
import { createHash } from 'crypto';

export interface VideoHistoryEntry {
  id: number;
  channelSlug: string;
  jobId?: string;
  videoId?: string;
  format: 'short' | 'long';
  templateId?: string;
  topicFamilyId?: string;
  theme?: string;
  angle?: string;
  hookStyle?: string;
  title?: string;
  hookText?: string;
  scriptHash?: string;
  createdAt: string;
}

export interface CooldownEntry {
  id: number;
  channelSlug: string;
  itemType: 'theme' | 'topic_family' | 'template';
  itemId: string;
  usedAt: string;
  cooldownUntil: string;
}

export function recordVideoHistory(
  entry: Omit<VideoHistoryEntry, 'id' | 'createdAt' | 'scriptHash'> & { scriptContent?: string }
): void {
  const db = getDatabase();
  const scriptHash = entry.scriptContent
    ? createHash('sha256').update(entry.scriptContent).digest('hex').substring(0, 16)
    : null;

  const stmt = db.prepare(`
    INSERT INTO video_history (
      channel_slug, job_id, video_id, format, template_id, topic_family_id,
      theme, angle, hook_style, title, hook_text, script_hash
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  stmt.run(
    entry.channelSlug,
    entry.jobId || null,
    entry.videoId || null,
    entry.format,
    entry.templateId || null,
    entry.topicFamilyId || null,
    entry.theme || null,
    entry.angle || null,
    entry.hookStyle || null,
    entry.title || null,
    entry.hookText || null,
    scriptHash
  );
}

export function getVideoHistory(
  channelSlug: string,
  limit: number = 200
): VideoHistoryEntry[] {
  const db = getDatabase();
  const stmt = db.prepare(`
    SELECT * FROM video_history
    WHERE channel_slug = ?
    ORDER BY created_at DESC
    LIMIT ?
  `);
  const rows = stmt.all(channelSlug, limit) as Record<string, unknown>[];
  return rows.map(mapRowToHistoryEntry);
}

export function getRecentThemes(channelSlug: string, limit: number = 30): string[] {
  const db = getDatabase();
  const stmt = db.prepare(`
    SELECT DISTINCT theme FROM video_history
    WHERE channel_slug = ? AND theme IS NOT NULL
    ORDER BY created_at DESC
    LIMIT ?
  `);
  const rows = stmt.all(channelSlug, limit) as Array<{ theme: string }>;
  return rows.map((r) => r.theme);
}

export function getRecentTopicFamilies(channelSlug: string, limit: number = 10): string[] {
  const db = getDatabase();
  const stmt = db.prepare(`
    SELECT DISTINCT topic_family_id FROM video_history
    WHERE channel_slug = ? AND topic_family_id IS NOT NULL
    ORDER BY created_at DESC
    LIMIT ?
  `);
  const rows = stmt.all(channelSlug, limit) as Array<{ topic_family_id: string }>;
  return rows.map((r) => r.topic_family_id);
}

export function getRecentTemplates(channelSlug: string, limit: number = 5): string[] {
  const db = getDatabase();
  const stmt = db.prepare(`
    SELECT DISTINCT template_id FROM video_history
    WHERE channel_slug = ? AND template_id IS NOT NULL
    ORDER BY created_at DESC
    LIMIT ?
  `);
  const rows = stmt.all(channelSlug, limit) as Array<{ template_id: string }>;
  return rows.map((r) => r.template_id);
}

export function getRecentTitles(channelSlug: string, limit: number = 50): string[] {
  const db = getDatabase();
  const stmt = db.prepare(`
    SELECT title FROM video_history
    WHERE channel_slug = ? AND title IS NOT NULL
    ORDER BY created_at DESC
    LIMIT ?
  `);
  const rows = stmt.all(channelSlug, limit) as Array<{ title: string }>;
  return rows.map((r) => r.title);
}

export function getRecentHooks(channelSlug: string, limit: number = 50): string[] {
  const db = getDatabase();
  const stmt = db.prepare(`
    SELECT hook_text FROM video_history
    WHERE channel_slug = ? AND hook_text IS NOT NULL
    ORDER BY created_at DESC
    LIMIT ?
  `);
  const rows = stmt.all(channelSlug, limit) as Array<{ hook_text: string }>;
  return rows.map((r) => r.hook_text);
}

export function getWeeklyTemplateUsage(channelSlug: string): Record<string, number> {
  const db = getDatabase();
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const stmt = db.prepare(`
    SELECT template_id, COUNT(*) as count
    FROM video_history
    WHERE channel_slug = ? AND template_id IS NOT NULL AND created_at >= ?
    GROUP BY template_id
  `);
  const rows = stmt.all(channelSlug, weekAgo) as Array<{ template_id: string; count: number }>;

  const usage: Record<string, number> = {};
  for (const row of rows) {
    usage[row.template_id] = row.count;
  }
  return usage;
}

export function getWeeklyTopicFamilyUsage(channelSlug: string): Record<string, number> {
  const db = getDatabase();
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  const stmt = db.prepare(`
    SELECT topic_family_id, COUNT(*) as count
    FROM video_history
    WHERE channel_slug = ? AND topic_family_id IS NOT NULL AND created_at >= ?
    GROUP BY topic_family_id
  `);
  const rows = stmt.all(channelSlug, weekAgo) as Array<{ topic_family_id: string; count: number }>;

  const usage: Record<string, number> = {};
  for (const row of rows) {
    usage[row.topic_family_id] = row.count;
  }
  return usage;
}

// Cooldown functions
export function recordCooldown(
  channelSlug: string,
  itemType: CooldownEntry['itemType'],
  itemId: string,
  cooldownVideos: number
): void {
  const db = getDatabase();
  const now = new Date().toISOString();

  // Calculate cooldown based on average video production rate
  // Estimate ~1 video per day, so cooldown days = cooldown videos
  const cooldownDays = cooldownVideos;
  const cooldownUntil = new Date(Date.now() + cooldownDays * 24 * 60 * 60 * 1000).toISOString();

  const stmt = db.prepare(`
    INSERT INTO cooldown_history (channel_slug, item_type, item_id, used_at, cooldown_until)
    VALUES (?, ?, ?, ?, ?)
  `);
  stmt.run(channelSlug, itemType, itemId, now, cooldownUntil);
}

export function isOnCooldown(
  channelSlug: string,
  itemType: CooldownEntry['itemType'],
  itemId: string
): boolean {
  const db = getDatabase();
  const now = new Date().toISOString();

  const stmt = db.prepare(`
    SELECT 1 FROM cooldown_history
    WHERE channel_slug = ? AND item_type = ? AND item_id = ? AND cooldown_until > ?
    LIMIT 1
  `);
  const row = stmt.get(channelSlug, itemType, itemId, now);
  return !!row;
}

export function getActiveCooldowns(
  channelSlug: string,
  itemType: CooldownEntry['itemType']
): CooldownEntry[] {
  const db = getDatabase();
  const now = new Date().toISOString();

  const stmt = db.prepare(`
    SELECT * FROM cooldown_history
    WHERE channel_slug = ? AND item_type = ? AND cooldown_until > ?
  `);
  const rows = stmt.all(channelSlug, itemType, now) as Record<string, unknown>[];

  return rows.map((row) => ({
    id: row.id as number,
    channelSlug: row.channel_slug as string,
    itemType: row.item_type as CooldownEntry['itemType'],
    itemId: row.item_id as string,
    usedAt: row.used_at as string,
    cooldownUntil: row.cooldown_until as string,
  }));
}

export function cleanupExpiredCooldowns(): number {
  const db = getDatabase();
  const now = new Date().toISOString();

  const stmt = db.prepare('DELETE FROM cooldown_history WHERE cooldown_until < ?');
  const result = stmt.run(now);
  return result.changes;
}

function mapRowToHistoryEntry(row: Record<string, unknown>): VideoHistoryEntry {
  return {
    id: row.id as number,
    channelSlug: row.channel_slug as string,
    jobId: row.job_id as string | undefined,
    videoId: row.video_id as string | undefined,
    format: row.format as 'short' | 'long',
    templateId: row.template_id as string | undefined,
    topicFamilyId: row.topic_family_id as string | undefined,
    theme: row.theme as string | undefined,
    angle: row.angle as string | undefined,
    hookStyle: row.hook_style as string | undefined,
    title: row.title as string | undefined,
    hookText: row.hook_text as string | undefined,
    scriptHash: row.script_hash as string | undefined,
    createdAt: row.created_at as string,
  };
}
