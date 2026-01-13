/**
 * Shorts Generator Stage
 *
 * Generates YouTube Shorts from the clip catalog using templates.
 * Each Short combines multiple clips with text overlays.
 */

import { resolve, dirname } from 'path';
import { mkdirSync, existsSync, readdirSync } from 'fs';
import { logger } from '../../../utils/logger.js';
import {
  getClipsByCategory,
  getRandomClips,
  queryClips,
  getClipCountsByCategory,
  markClipsUsed,
  type Clip,
} from '../../../db/models/clips.js';
import { getDatabase } from '../../../db/sqlite.js';
import {
  SHORTS_TEMPLATES,
  selectRandomTemplate,
  type ShortsTemplate,
} from './shorts-templates.js';
import {
  createShort,
  type TextOverlay,
} from '../../../utils/ffmpeg.js';

/**
 * Get a random upbeat/lofi music file for Shorts.
 * Shorts need more engaging music than the calm long-form content.
 */
function getRandomShortsMusic(): string | undefined {
  const musicDir = resolve(process.cwd(), 'assets', 'music');

  if (!existsSync(musicDir)) {
    return undefined;
  }

  try {
    const files = readdirSync(musicDir).filter(f => {
      // Prefer lofi and upbeat tracks for Shorts
      const name = f.toLowerCase();
      return (f.endsWith('.mp3') || f.endsWith('.wav')) &&
        (name.includes('lofi') || name.includes('funky') || name.includes('jazz') ||
         name.includes('vibing') || name.includes('8bit'));
    });

    if (files.length > 0) {
      const randomFile = files[Math.floor(Math.random() * files.length)];
      return resolve(musicDir, randomFile);
    }

    // Fallback to any music file if no lofi found
    const allMusic = readdirSync(musicDir).filter(f =>
      (f.endsWith('.mp3') || f.endsWith('.wav')) && !f.includes('sleep') && !f.includes('meditation')
    );

    if (allMusic.length > 0) {
      const randomFile = allMusic[Math.floor(Math.random() * allMusic.length)];
      return resolve(musicDir, randomFile);
    }
  } catch {
    // Ignore errors
  }

  return undefined;
}

export interface ShortsGeneratorOptions {
  /** Channel slug */
  channelSlug: string;
  /** Output directory for generated shorts */
  outputDir: string;
  /** Number of shorts to generate */
  count?: number;
  /** Specific template ID to use (optional) */
  templateId?: string;
  /** Minimum clips required in catalog before generating */
  minClipsRequired?: number;
}

export interface GeneratedShort {
  id: number;
  templateId: string;
  templateName: string;
  title: string;
  filePath: string;
  clipIds: number[];
  durationSeconds: number;
}

/**
 * Generate a title for the Short based on template and clips.
 */
function generateTitle(template: ShortsTemplate, clips: Clip[]): string {
  // Use hook text as base, clean it up for title
  let title = template.hookText
    .replace(/[✨💎🏡🧘💭👀🌧️❄️🏙️🌲💨😴💀💜🛏️]/g, '')
    .trim();

  // Add location if single clip
  if (clips.length === 1 && clips[0].location) {
    title += ` - ${clips[0].location}`;
  }

  // Truncate if too long
  if (title.length > 100) {
    title = title.substring(0, 97) + '...';
  }

  return title;
}

/**
 * Select clips for a template.
 */
function selectClipsForTemplate(
  channelSlug: string,
  template: ShortsTemplate
): Clip[] {
  const clips: Clip[] = [];

  if (template.preferredCategories && template.preferredCategories.length > 0) {
    // Get clips from preferred categories
    for (const category of template.preferredCategories) {
      const categoryClips = getClipsByCategory(channelSlug, category, template.clipCount);
      clips.push(...categoryClips);

      if (clips.length >= template.clipCount) {
        break;
      }
    }

    // If not enough, fill with random clips
    if (clips.length < template.clipCount) {
      const excludeIds = clips.map(c => c.id);
      const additional = getRandomClips(
        channelSlug,
        template.clipCount - clips.length,
        excludeIds
      );
      clips.push(...additional);
    }
  } else {
    // Get random clips
    const randomClips = getRandomClips(channelSlug, template.clipCount);
    clips.push(...randomClips);
  }

  // Shuffle to add variety
  return clips.sort(() => Math.random() - 0.5).slice(0, template.clipCount);
}

/**
 * Build clip configurations with overlays for a template.
 */
function buildClipConfigs(
  template: ShortsTemplate,
  clips: Clip[]
): Array<{ path: string; duration: number; overlays?: TextOverlay[] }> {
  return clips.map((clip, index) => {
    const overlays: TextOverlay[] = [];

    if (template.showNumbers) {
      // Show number overlay centered
      overlays.push({
        text: String(index + 1),
        x: '(w-text_w)/2',
        y: 'h*0.38',
        fontSize: 140,
        fontColor: 'white',
        borderWidth: 5,
        borderColor: 'black',
        shadowX: 4,
        shadowY: 4,
      });

      // Show location text below the number (closer to number)
      if (template.showLocationText && clip.location) {
        overlays.push({
          text: clip.location.toUpperCase(),
          x: '(w-text_w)/2',
          y: 'h*0.50',
          fontSize: 64,
          fontColor: 'white',
          borderWidth: 4,
          borderColor: 'black',
          shadowX: 3,
          shadowY: 3,
        });
      }
    } else if (template.clipOverlays && template.clipOverlays[index]) {
      // Use predefined overlay text
      overlays.push({
        text: template.clipOverlays[index],
        x: '(w-text_w)/2',
        y: 'h*0.45',
        fontSize: 64,
        fontColor: 'white',
        borderWidth: 3,
        borderColor: 'black',
        shadowX: 3,
        shadowY: 3,
      });
    }

    return {
      path: clip.filePath,
      duration: template.clipDuration,
      overlays: overlays.length > 0 ? overlays : undefined,
    };
  });
}

/**
 * Save generated short to database.
 */
function saveShort(
  channelSlug: string,
  template: ShortsTemplate,
  title: string,
  filePath: string,
  clipIds: number[],
  durationSeconds: number
): number {
  const db = getDatabase();

  const stmt = db.prepare(`
    INSERT INTO shorts (
      channel_slug, template, title, file_path, clip_ids, duration_seconds
    ) VALUES (?, ?, ?, ?, ?, ?)
  `);

  const result = stmt.run(
    channelSlug,
    template.id,
    title,
    filePath,
    JSON.stringify(clipIds),
    durationSeconds
  );

  return result.lastInsertRowid as number;
}

/**
 * Generate a single Short.
 */
async function generateSingleShort(
  channelSlug: string,
  outputDir: string,
  template?: ShortsTemplate
): Promise<GeneratedShort | null> {
  // Get clip counts by category
  const clipCounts = getClipCountsByCategory(channelSlug);
  const totalClips = Object.values(clipCounts).reduce((a, b) => a + b, 0);

  if (totalClips < 1) {
    logger.warn('No clips available in catalog');
    return null;
  }

  // Select template if not provided
  const selectedTemplate = template || selectRandomTemplate(clipCounts);

  // Check if we have enough clips for this template
  if (totalClips < selectedTemplate.clipCount) {
    logger.warn(
      { templateId: selectedTemplate.id, required: selectedTemplate.clipCount, available: totalClips },
      'Not enough clips for template'
    );
    return null;
  }

  // Select clips
  const clips = selectClipsForTemplate(channelSlug, selectedTemplate);

  if (clips.length < selectedTemplate.clipCount) {
    logger.warn(
      { templateId: selectedTemplate.id, required: selectedTemplate.clipCount, selected: clips.length },
      'Could not select enough clips'
    );
    return null;
  }

  // Verify all clip files exist
  for (const clip of clips) {
    if (!existsSync(clip.filePath)) {
      logger.warn({ clipId: clip.id, path: clip.filePath }, 'Clip file not found, skipping');
      return null;
    }
  }

  // Generate title
  const title = generateTitle(selectedTemplate, clips);

  // Build clip configurations
  const clipConfigs = buildClipConfigs(selectedTemplate, clips);

  // Generate output filename
  const timestamp = Date.now();
  const shortFilename = `short_${selectedTemplate.id}_${timestamp}.mp4`;
  const outputPath = resolve(outputDir, shortFilename);

  // Ensure output directory exists
  mkdirSync(dirname(outputPath), { recursive: true });

  // Get upbeat music for this Short
  const shortsMusic = getRandomShortsMusic();

  logger.info(
    { templateId: selectedTemplate.id, clipCount: clips.length, outputPath, hasAudio: !!shortsMusic },
    'Generating Short'
  );

  // Generate the Short
  await createShort(clipConfigs, outputPath, {
    hookText: selectedTemplate.hookText,
    hookEmoji: selectedTemplate.hookEmoji,
    hookDuration: 3,
    ctaText: selectedTemplate.ctaText,
    ctaEmoji: selectedTemplate.ctaEmoji,
    ctaDuration: 2,
    audioPath: shortsMusic,
    audioVolume: 0.7,
  });

  // Mark clips as used
  const clipIds = clips.map(c => c.id);
  markClipsUsed(clipIds);

  // Save to database
  const shortId = saveShort(
    channelSlug,
    selectedTemplate,
    title,
    outputPath,
    clipIds,
    selectedTemplate.totalDuration
  );

  logger.info(
    { shortId, templateId: selectedTemplate.id, title },
    'Short generated successfully'
  );

  return {
    id: shortId,
    templateId: selectedTemplate.id,
    templateName: selectedTemplate.name,
    title,
    filePath: outputPath,
    clipIds,
    durationSeconds: selectedTemplate.totalDuration,
  };
}

/**
 * Generate multiple Shorts.
 */
export async function generateShorts(
  options: ShortsGeneratorOptions
): Promise<GeneratedShort[]> {
  const {
    channelSlug,
    outputDir,
    count = 1,
    templateId,
    minClipsRequired = 3,
  } = options;

  // Check if we have enough clips
  const clipCounts = getClipCountsByCategory(channelSlug);
  const totalClips = Object.values(clipCounts).reduce((a, b) => a + b, 0);

  if (totalClips < minClipsRequired) {
    logger.info(
      { totalClips, required: minClipsRequired },
      'Not enough clips in catalog to generate Shorts'
    );
    return [];
  }

  logger.info({ channelSlug, count, totalClips }, 'Starting Shorts generation');

  // Get specific template if requested
  let template: ShortsTemplate | undefined;
  if (templateId) {
    template = SHORTS_TEMPLATES.find(t => t.id === templateId);
    if (!template) {
      logger.warn({ templateId }, 'Template not found, using random selection');
    }
  }

  const generated: GeneratedShort[] = [];

  for (let i = 0; i < count; i++) {
    try {
      const short = await generateSingleShort(channelSlug, outputDir, template);
      if (short) {
        generated.push(short);
      }
    } catch (error) {
      logger.error({ error, index: i }, 'Failed to generate Short');
    }
  }

  logger.info(
    { requested: count, generated: generated.length },
    'Shorts generation completed'
  );

  return generated;
}

/**
 * Get pending shorts that haven't been published yet.
 */
export function getPendingShorts(channelSlug: string, limit: number = 10): Array<{
  id: number;
  templateId: string;
  title: string;
  filePath: string;
  durationSeconds: number;
  createdAt: string;
}> {
  const db = getDatabase();

  const stmt = db.prepare(`
    SELECT id, template as templateId, title, file_path as filePath,
           duration_seconds as durationSeconds, created_at as createdAt
    FROM shorts
    WHERE channel_slug = ? AND status = 'pending'
    ORDER BY created_at ASC
    LIMIT ?
  `);

  return stmt.all(channelSlug, limit) as Array<{
    id: number;
    templateId: string;
    title: string;
    filePath: string;
    durationSeconds: number;
    createdAt: string;
  }>;
}

/**
 * Mark a short as published.
 */
export function markShortPublished(shortId: number, videoId: string): void {
  const db = getDatabase();

  const stmt = db.prepare(`
    UPDATE shorts
    SET status = 'published', video_id = ?, published_at = datetime('now')
    WHERE id = ?
  `);

  stmt.run(videoId, shortId);
}

/**
 * Get shorts statistics for a channel.
 */
export function getShortsStats(channelSlug: string): {
  total: number;
  pending: number;
  published: number;
  byTemplate: Record<string, number>;
} {
  const db = getDatabase();

  const totalStmt = db.prepare('SELECT COUNT(*) as count FROM shorts WHERE channel_slug = ?');
  const total = (totalStmt.get(channelSlug) as { count: number }).count;

  const pendingStmt = db.prepare(
    "SELECT COUNT(*) as count FROM shorts WHERE channel_slug = ? AND status = 'pending'"
  );
  const pending = (pendingStmt.get(channelSlug) as { count: number }).count;

  const byTemplateStmt = db.prepare(`
    SELECT template, COUNT(*) as count
    FROM shorts
    WHERE channel_slug = ?
    GROUP BY template
  `);
  const templateRows = byTemplateStmt.all(channelSlug) as Array<{ template: string; count: number }>;

  const byTemplate: Record<string, number> = {};
  for (const row of templateRows) {
    byTemplate[row.template] = row.count;
  }

  return {
    total,
    pending,
    published: total - pending,
    byTemplate,
  };
}
