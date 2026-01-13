/**
 * Backfill Clip Catalog
 *
 * Scans existing job output directories and adds clips to the catalog.
 */

import { resolve } from 'path';
import { existsSync, readdirSync, readFileSync } from 'fs';
import { getDatabase, initializeDatabase } from '../src/db/sqlite.js';
import { insertClip } from '../src/db/models/clips.js';
import { probe } from '../src/utils/ffmpeg.js';

interface ConceptData {
  concept: string;
  titleVariables: {
    location: string;
    weather: string;
  };
}

async function backfillClips() {
  // Initialize database
  initializeDatabase();

  const db = getDatabase();
  const channelSlug = 'cozy-sleep';

  // Get all completed jobs
  const stmt = db.prepare(`
    SELECT id, output_dir FROM jobs
    WHERE channel_slug = ? AND status = 'completed' AND output_dir IS NOT NULL
  `);
  const jobs = stmt.all(channelSlug) as Array<{ id: string; output_dir: string }>;

  console.log(`Found ${jobs.length} completed jobs to scan\n`);

  let added = 0;
  let skipped = 0;
  let errors = 0;

  for (const job of jobs) {
    const visualsDir = resolve(job.output_dir, 'visuals');
    const conceptPath = resolve(job.output_dir, 'concept', 'concept.json');

    // Skip if directories don't exist
    if (!existsSync(visualsDir) || !existsSync(conceptPath)) {
      skipped++;
      continue;
    }

    // Load concept data
    let conceptData: ConceptData;
    try {
      const conceptJson = readFileSync(conceptPath, 'utf-8');
      conceptData = JSON.parse(conceptJson);
    } catch (err) {
      console.log(`  ⚠️  ${job.id}: Failed to parse concept.json`);
      errors++;
      continue;
    }

    // Find video files in visuals directory
    const files = readdirSync(visualsDir).filter(f => f.endsWith('.mp4'));

    for (const file of files) {
      const filePath = resolve(visualsDir, file);

      // Check if already in catalog
      const existsStmt = db.prepare('SELECT id FROM clips WHERE file_path = ?');
      const existing = existsStmt.get(filePath);
      if (existing) {
        skipped++;
        continue;
      }

      // Get duration
      let durationSeconds = 10; // Default
      try {
        const probeResult = await probe(filePath);
        durationSeconds = probeResult.format.duration;
      } catch {
        // Use default
      }

      // Insert clip
      try {
        insertClip({
          channelSlug,
          jobId: job.id,
          filePath,
          durationSeconds,
          location: conceptData.titleVariables.location,
          weather: conceptData.titleVariables.weather,
          concept: conceptData.concept,
        });
        added++;
        console.log(`  ✅ Added: ${conceptData.titleVariables.location}`);
      } catch (err) {
        console.log(`  ❌ Failed: ${filePath}`);
        errors++;
      }
    }
  }

  console.log(`\n📊 Results:`);
  console.log(`   Added: ${added} clips`);
  console.log(`   Skipped: ${skipped} (already exists or missing files)`);
  console.log(`   Errors: ${errors}`);
}

backfillClips().catch(console.error);
