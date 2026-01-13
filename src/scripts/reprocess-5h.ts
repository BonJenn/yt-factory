/**
 * Reprocess existing Runway clips to 5 hours and re-upload
 *
 * FAST APPROACH:
 * 1. Create a short master loop (~30s) with crossfades
 * 2. Use -stream_loop to extend to 5 hours (fast copy, no re-encoding)
 */

import { resolve } from 'path';
import { existsSync, mkdirSync, readFileSync } from 'fs';
import { execSync, spawn } from 'child_process';
import { loopVideo, mixMultipleAudio, muxVideoAndAudio, getDuration } from '../utils/ffmpeg.js';
import { YouTubeUploadProvider } from '../providers/upload/youtube.js';
import type { VideoMetadata } from '../providers/interfaces/upload.js';

interface ConceptOutput {
  concept: string;
  weather: string;
  titleVariables: {
    concept: string;
    location: string;
    weather: string;
    duration: string;
  };
  suggestedTags: string[];
}

const JOBS_TO_REPROCESS = [
  { jobId: 'rDS2IlWjGcqD', clipPath: 'visuals/runway_99f2a0c2d943.mp4' },  // Treehouse library (rain)
  { jobId: 'oNX8cshdsmWF', clipPath: 'visuals/runway_7b03584c3e77.mp4' },  // Librarian's nook (wind)
  { jobId: 'bBF0v--hSgME', clipPath: 'visuals/runway_7cd7e7a76984.mp4' },  // Lighthouse library (ocean)
  { jobId: 'BQa_DlCPpfo1', clipPath: 'visuals/runway_5cbc36af3f19.mp4' },  // Lighthouse cottage (rain)
];

const TARGET_DURATION_HOURS = 5;
const TARGET_DURATION_SECONDS = TARGET_DURATION_HOURS * 3600; // 18000 seconds

/**
 * Create a seamless master loop segment (about 30s) with crossfades,
 * then use stream_loop to extend to target duration.
 */
async function createFastLoop(
  inputPath: string,
  outputPath: string,
  targetDurationSeconds: number
): Promise<void> {
  const clipDuration = await getDuration(inputPath);
  const trimStartSeconds = 1.5;
  const crossfadeSec = 2;

  // Create a short master loop with 4 segments (~30 seconds)
  // This gives us: clip1 + crossfade + clip2 + crossfade + clip3 + crossfade + clip4
  const masterLoopPath = outputPath.replace('.mp4', '_master.mp4');

  if (!existsSync(masterLoopPath)) {
    console.log('  Creating master loop segment with crossfades...');

    // Trimmed duration for clips after the first
    const trimmedDuration = clipDuration - trimStartSeconds;

    // Build a 4-segment crossfade (about 30 seconds total)
    const filterComplex = `
      [0:v][1:v]xfade=transition=fade:duration=${crossfadeSec}:offset=${clipDuration - crossfadeSec}[v1];
      [v1][2:v]xfade=transition=fade:duration=${crossfadeSec}:offset=${clipDuration + trimmedDuration - 2*crossfadeSec}[v2];
      [v2][3:v]xfade=transition=fade:duration=${crossfadeSec}:offset=${clipDuration + 2*trimmedDuration - 3*crossfadeSec}[vout]
    `.replace(/\s+/g, '');

    const cmd = [
      'ffmpeg', '-y',
      '-i', `"${inputPath}"`,
      '-ss', String(trimStartSeconds), '-i', `"${inputPath}"`,
      '-ss', String(trimStartSeconds), '-i', `"${inputPath}"`,
      '-ss', String(trimStartSeconds), '-i', `"${inputPath}"`,
      '-filter_complex', `"${filterComplex}"`,
      '-map', '[vout]',
      '-c:v', 'libx264', '-preset', 'fast', '-crf', '23',
      '-pix_fmt', 'yuv420p',
      `"${masterLoopPath}"`
    ];

    execSync(cmd.join(' '), { stdio: 'inherit', shell: '/bin/bash' });
    console.log('  Master loop created');
  } else {
    console.log('  Master loop already exists, skipping...');
  }

  // Now use stream_loop to extend to target duration
  const masterDuration = await getDuration(masterLoopPath);
  const loopCount = Math.ceil(targetDurationSeconds / masterDuration);

  console.log(`  Extending master loop (${masterDuration.toFixed(1)}s) to ${TARGET_DURATION_HOURS} hours using stream_loop...`);

  const streamLoopCmd = [
    'ffmpeg', '-y',
    '-stream_loop', String(loopCount),
    '-i', `"${masterLoopPath}"`,
    '-t', String(targetDurationSeconds),
    '-c', 'copy',
    `"${outputPath}"`
  ];

  execSync(streamLoopCmd.join(' '), { stdio: 'inherit', shell: '/bin/bash' });
  console.log('  Video loop completed');
}

async function reprocessJob(jobId: string, clipRelPath: string): Promise<string | null> {
  const baseDir = resolve(process.cwd(), 'out', jobId);
  const clipPath = resolve(baseDir, clipRelPath);

  if (!existsSync(clipPath)) {
    console.error(`Clip not found: ${clipPath}`);
    return null;
  }

  // Load concept
  const conceptPath = resolve(baseDir, 'concept/concept.json');
  const concept: ConceptOutput = JSON.parse(readFileSync(conceptPath, 'utf-8'));

  console.log(`\n========================================`);
  console.log(`Processing: ${concept.concept}`);
  console.log(`========================================`);

  // Create 5h output directory
  const outputDir = resolve(baseDir, '5h');
  mkdirSync(outputDir, { recursive: true });

  // Step 1: Create fast loop video
  console.log('Step 1: Creating 5-hour video loop...');
  const loopedPath = resolve(outputDir, 'looped_5h.mp4');

  if (!existsSync(loopedPath)) {
    await createFastLoop(clipPath, loopedPath, TARGET_DURATION_SECONDS);
  } else {
    console.log('  Looped video already exists, skipping...');
  }

  // Step 2: Create 5-hour audio mix
  console.log('Step 2: Creating 5-hour audio mix...');
  const audioPath = resolve(outputDir, 'audio_5h.aac');

  if (!existsSync(audioPath)) {
    // Find appropriate ambient sound based on weather
    const soundsDir = resolve(process.cwd(), 'assets/sounds');
    let ambientFile: string | null = null;

    if (concept.weather === 'rain' || concept.weather === 'thunderstorm') {
      const rainPath = resolve(soundsDir, 'rain/rain-storm.mp3');
      if (existsSync(rainPath)) ambientFile = rainPath;
    } else if (concept.weather === 'ocean_waves') {
      const oceanPath = resolve(soundsDir, 'water/ocean-waves.mp3');
      if (existsSync(oceanPath)) ambientFile = oceanPath;
    } else if (concept.weather === 'wind') {
      const windPath = resolve(soundsDir, 'wind/wind-trees.mp3');
      if (existsSync(windPath)) ambientFile = windPath;
    }

    // Fallback to rain
    if (!ambientFile) {
      const rainPath = resolve(soundsDir, 'rain/rain-storm.mp3');
      if (existsSync(rainPath)) ambientFile = rainPath;
    }

    if (ambientFile) {
      await mixMultipleAudio(
        [{ path: ambientFile, volume: 0.4, loop: true }],
        audioPath,
        TARGET_DURATION_SECONDS
      );
      console.log('  Audio mixed successfully');
    } else {
      console.warn('  No ambient sound found, skipping audio...');
    }
  } else {
    console.log('  Audio already exists, skipping...');
  }

  // Step 3: Mux video + audio
  console.log('Step 3: Muxing video and audio...');
  const finalPath = resolve(outputDir, `${jobId}_5h_final.mp4`);

  if (!existsSync(finalPath)) {
    if (existsSync(audioPath)) {
      await muxVideoAndAudio(loopedPath, audioPath, finalPath);
    } else {
      // Just copy video if no audio
      execSync(`cp "${loopedPath}" "${finalPath}"`);
    }
    console.log('  Final video created');
  } else {
    console.log('  Final video already exists, skipping...');
  }

  // Step 4: Upload to YouTube
  console.log('Step 4: Uploading to YouTube...');

  const uploader = new YouTubeUploadProvider({
    tokenPath: './credentials/youtube_token.json',
  });

  if (!uploader.isAuthenticated()) {
    console.error('YouTube not authenticated');
    return null;
  }

  // Update duration in title
  const title = `${concept.concept} | 5 Hours | Sleep Sounds`;
  const description = `${concept.concept}

Perfect for:
- Falling asleep
- Deep relaxation
- Study sessions
- Reading
- Meditation
- Work focus
- Anxiety relief

5 hours of uninterrupted ambient atmosphere.

Best experienced with headphones for immersive sound.

New cozy ambient videos every day!

#sleep #relaxing #ambient #cozy #rainsounds`;

  const metadata: VideoMetadata = {
    title: title.slice(0, 100),
    description,
    tags: concept.suggestedTags,
    privacyStatus: 'public',
    categoryId: '10', // Music category
  };

  const result = await uploader.upload(finalPath, metadata);

  console.log(`\nUploaded: https://youtube.com/watch?v=${result.videoId}`);
  return result.videoId;
}

async function main() {
  console.log('Reprocessing videos to 5 hours each (FAST MODE)...\n');

  const results: { jobId: string; videoId?: string | null; error?: string }[] = [];

  for (const job of JOBS_TO_REPROCESS) {
    try {
      const videoId = await reprocessJob(job.jobId, job.clipPath);
      results.push({ jobId: job.jobId, videoId });
    } catch (error) {
      console.error(`Error processing ${job.jobId}:`, error);
      results.push({ jobId: job.jobId, error: String(error) });
    }
  }

  console.log('\n========================================');
  console.log('RESULTS');
  console.log('========================================');
  for (const r of results) {
    if (r.videoId) {
      console.log(`${r.jobId}: https://youtube.com/watch?v=${r.videoId}`);
    } else {
      console.log(`${r.jobId}: FAILED - ${r.error || 'Unknown error'}`);
    }
  }
}

main().catch(console.error);
