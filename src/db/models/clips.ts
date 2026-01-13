/**
 * Clips Catalog Model
 *
 * Tracks all generated video clips for Shorts generation.
 * Clips are categorized by location type and tagged for easy querying.
 */

import { getDatabase } from '../sqlite.js';

export interface Clip {
  id: number;
  channelSlug: string;
  jobId: string | null;
  filePath: string;
  thumbnailPath: string | null;
  durationSeconds: number;
  location: string;
  weather: string | null;
  concept: string | null;
  category: string | null;
  tags: string[];
  usedInShorts: number;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface ClipInsert {
  channelSlug: string;
  jobId?: string;
  filePath: string;
  thumbnailPath?: string;
  durationSeconds: number;
  location: string;
  weather?: string;
  concept?: string;
  category?: string;
  tags?: string[];
}

interface ClipRow {
  id: number;
  channel_slug: string;
  job_id: string | null;
  file_path: string;
  thumbnail_path: string | null;
  duration_seconds: number;
  location: string;
  weather: string | null;
  concept: string | null;
  category: string | null;
  tags: string | null;
  used_in_shorts: number;
  last_used_at: string | null;
  created_at: string;
}

function rowToClip(row: ClipRow): Clip {
  return {
    id: row.id,
    channelSlug: row.channel_slug,
    jobId: row.job_id,
    filePath: row.file_path,
    thumbnailPath: row.thumbnail_path,
    durationSeconds: row.duration_seconds,
    location: row.location,
    weather: row.weather,
    concept: row.concept,
    category: row.category,
    tags: row.tags ? JSON.parse(row.tags) : [],
    usedInShorts: row.used_in_shorts,
    lastUsedAt: row.last_used_at,
    createdAt: row.created_at,
  };
}

/**
 * Infer category from location string.
 */
export function inferCategory(location: string): string {
  const lower = location.toLowerCase();

  // Fantasy/magical
  if (/hogwarts|hobbit|shire|ghibli|wizard|dragon|enchanted|fairy|castle|steampunk/.test(lower)) {
    return 'fantasy';
  }

  // Space/sci-fi
  if (/space|lunar|moon|mars|orbit|submarine|underwater|airship|cloud city/.test(lower)) {
    return 'scifi';
  }

  // Royal/historical
  if (/king|queen|palace|pharaoh|emperor|tsar|victorian|chateau|samurai|feudal/.test(lower)) {
    return 'royal';
  }

  // Luxury/urban
  if (/penthouse|apartment|loft|highrise|nyc|paris|tokyo|dubai|malibu|monaco/.test(lower)) {
    return 'luxury';
  }

  // Vehicles/transport
  if (/train|orient express|airplane|plane|cruise|yacht|boat|airstream/.test(lower)) {
    return 'vehicle';
  }

  // Tropical/beach
  if (/tropical|bali|maldives|hawaii|caribbean|cabana|bungalow|island|beach/.test(lower)) {
    return 'tropical';
  }

  // Nature/outdoor
  if (/forest|tent|camping|hammock|safari|desert|mountain|lake|wilderness/.test(lower)) {
    return 'nature';
  }

  // Cozy/traditional
  if (/cabin|cottage|grandma|farmhouse|lodge|ryokan|fireplace|bookshop|library/.test(lower)) {
    return 'cozy';
  }

  // Nostalgic/emotional
  if (/childhood|dream|wanted as a kid|finally afford/.test(lower)) {
    return 'nostalgic';
  }

  return 'other';
}

/**
 * Generate tags from location and weather.
 */
export function generateTags(location: string, weather?: string): string[] {
  const tags: string[] = [];
  const lower = location.toLowerCase();
  const weatherLower = weather?.toLowerCase() || '';

  // Location-based tags
  if (lower.includes('rain')) tags.push('rain');
  if (lower.includes('snow')) tags.push('snow');
  if (lower.includes('fire')) tags.push('fireplace');
  if (lower.includes('ocean') || lower.includes('beach')) tags.push('ocean');
  if (lower.includes('forest') || lower.includes('woods')) tags.push('forest');
  if (lower.includes('city') || lower.includes('urban')) tags.push('city');
  if (lower.includes('cozy') || lower.includes('cabin')) tags.push('cozy');
  if (lower.includes('luxury') || lower.includes('penthouse')) tags.push('luxury');
  if (lower.includes('night')) tags.push('night');

  // Weather-based tags
  if (weatherLower.includes('thunder')) tags.push('thunderstorm');
  if (weatherLower.includes('rain')) tags.push('rain');
  if (weatherLower.includes('snow')) tags.push('snow');
  if (weatherLower.includes('wind')) tags.push('wind');
  if (weatherLower.includes('fire')) tags.push('fireplace');

  return [...new Set(tags)]; // Dedupe
}

/**
 * Insert a new clip into the catalog.
 */
export function insertClip(clip: ClipInsert): number {
  const db = getDatabase();

  const category = clip.category || inferCategory(clip.location);
  const tags = clip.tags || generateTags(clip.location, clip.weather);

  const stmt = db.prepare(`
    INSERT INTO clips (
      channel_slug, job_id, file_path, thumbnail_path, duration_seconds,
      location, weather, concept, category, tags
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const result = stmt.run(
    clip.channelSlug,
    clip.jobId || null,
    clip.filePath,
    clip.thumbnailPath || null,
    clip.durationSeconds,
    clip.location,
    clip.weather || null,
    clip.concept || null,
    category,
    JSON.stringify(tags)
  );

  return result.lastInsertRowid as number;
}

/**
 * Get clips by category.
 */
export function getClipsByCategory(
  channelSlug: string,
  category: string,
  limit: number = 10
): Clip[] {
  const db = getDatabase();

  const stmt = db.prepare(`
    SELECT * FROM clips
    WHERE channel_slug = ? AND category = ?
    ORDER BY used_in_shorts ASC, RANDOM()
    LIMIT ?
  `);

  const rows = stmt.all(channelSlug, category, limit) as ClipRow[];
  return rows.map(rowToClip);
}

/**
 * Get random clips, preferring less-used ones.
 */
export function getRandomClips(
  channelSlug: string,
  count: number = 3,
  excludeIds: number[] = []
): Clip[] {
  const db = getDatabase();

  const excludePlaceholders = excludeIds.length > 0
    ? `AND id NOT IN (${excludeIds.map(() => '?').join(',')})`
    : '';

  const stmt = db.prepare(`
    SELECT * FROM clips
    WHERE channel_slug = ? ${excludePlaceholders}
    ORDER BY used_in_shorts ASC, RANDOM()
    LIMIT ?
  `);

  const params = excludeIds.length > 0
    ? [channelSlug, ...excludeIds, count]
    : [channelSlug, count];

  const rows = stmt.all(...params) as ClipRow[];
  return rows.map(rowToClip);
}

/**
 * Get clips matching specific criteria.
 */
export function queryClips(
  channelSlug: string,
  options: {
    category?: string;
    tag?: string;
    location?: string;
    minCount?: number;
    excludeIds?: number[];
  }
): Clip[] {
  const db = getDatabase();
  const conditions: string[] = ['channel_slug = ?'];
  const params: (string | number)[] = [channelSlug];

  if (options.category) {
    conditions.push('category = ?');
    params.push(options.category);
  }

  if (options.tag) {
    conditions.push('tags LIKE ?');
    params.push(`%"${options.tag}"%`);
  }

  if (options.location) {
    conditions.push('location LIKE ?');
    params.push(`%${options.location}%`);
  }

  if (options.excludeIds && options.excludeIds.length > 0) {
    conditions.push(`id NOT IN (${options.excludeIds.map(() => '?').join(',')})`);
    params.push(...options.excludeIds);
  }

  const limit = options.minCount || 10;
  params.push(limit);

  const stmt = db.prepare(`
    SELECT * FROM clips
    WHERE ${conditions.join(' AND ')}
    ORDER BY used_in_shorts ASC, RANDOM()
    LIMIT ?
  `);

  const rows = stmt.all(...params) as ClipRow[];
  return rows.map(rowToClip);
}

/**
 * Mark clips as used in a Short.
 */
export function markClipsUsed(clipIds: number[]): void {
  const db = getDatabase();

  const stmt = db.prepare(`
    UPDATE clips
    SET used_in_shorts = used_in_shorts + 1,
        last_used_at = datetime('now')
    WHERE id = ?
  `);

  for (const id of clipIds) {
    stmt.run(id);
  }
}

/**
 * Get total clip count for a channel.
 */
export function getClipCount(channelSlug: string): number {
  const db = getDatabase();

  const stmt = db.prepare(`
    SELECT COUNT(*) as count FROM clips WHERE channel_slug = ?
  `);

  const result = stmt.get(channelSlug) as { count: number };
  return result.count;
}

/**
 * Get clip counts by category.
 */
export function getClipCountsByCategory(channelSlug: string): Record<string, number> {
  const db = getDatabase();

  const stmt = db.prepare(`
    SELECT category, COUNT(*) as count
    FROM clips
    WHERE channel_slug = ?
    GROUP BY category
  `);

  const rows = stmt.all(channelSlug) as { category: string; count: number }[];
  const result: Record<string, number> = {};

  for (const row of rows) {
    result[row.category] = row.count;
  }

  return result;
}

/**
 * Get a clip by ID.
 */
export function getClipById(id: number): Clip | null {
  const db = getDatabase();

  const stmt = db.prepare('SELECT * FROM clips WHERE id = ?');
  const row = stmt.get(id) as ClipRow | undefined;

  return row ? rowToClip(row) : null;
}

/**
 * Delete old clips that are no longer on disk.
 */
export function cleanupMissingClips(channelSlug: string): number {
  const db = getDatabase();
  const { existsSync } = require('fs');

  const stmt = db.prepare('SELECT id, file_path FROM clips WHERE channel_slug = ?');
  const rows = stmt.all(channelSlug) as { id: number; file_path: string }[];

  const deleteStmt = db.prepare('DELETE FROM clips WHERE id = ?');
  let deleted = 0;

  for (const row of rows) {
    if (!existsSync(row.file_path)) {
      deleteStmt.run(row.id);
      deleted++;
    }
  }

  return deleted;
}
