import { spawn, ChildProcess } from 'child_process';
import { loadConfig } from './config.js';
import { logger } from './logger.js';
import { existsSync, mkdirSync, writeFileSync, unlinkSync } from 'fs';
import { dirname } from 'path';

export interface FFmpegProgress {
  frame: number;
  fps: number;
  time: string;
  speed: string;
  percent?: number;
}

export interface FFmpegOptions {
  inputs: FFmpegInput[];
  outputs: FFmpegOutput[];
  filterComplex?: string;
  overwrite?: boolean;
  onProgress?: (progress: FFmpegProgress) => void;
}

export interface FFmpegInput {
  path: string;
  options?: string[];
}

export interface FFmpegOutput {
  path: string;
  options?: string[];
}

export interface ProbeResult {
  format: {
    filename: string;
    duration: number;
    size: number;
    bitRate: number;
    formatName: string;
  };
  streams: ProbeStream[];
}

export interface ProbeStream {
  index: number;
  codecType: 'video' | 'audio' | 'subtitle';
  codecName: string;
  width?: number;
  height?: number;
  duration?: number;
  bitRate?: number;
  sampleRate?: number;
  channels?: number;
  frameRate?: number;
}

function parseProgressLine(line: string): Partial<FFmpegProgress> {
  const progress: Partial<FFmpegProgress> = {};

  const frameMatch = line.match(/frame=\s*(\d+)/);
  if (frameMatch) progress.frame = parseInt(frameMatch[1], 10);

  const fpsMatch = line.match(/fps=\s*([\d.]+)/);
  if (fpsMatch) progress.fps = parseFloat(fpsMatch[1]);

  const timeMatch = line.match(/time=\s*([\d:.]+)/);
  if (timeMatch) progress.time = timeMatch[1];

  const speedMatch = line.match(/speed=\s*([\d.]+x)/);
  if (speedMatch) progress.speed = speedMatch[1];

  return progress;
}

export async function runFFmpeg(options: FFmpegOptions): Promise<void> {
  const config = loadConfig();
  const ffmpegPath = config.ffmpeg.path;

  const args: string[] = [];

  // Add overwrite flag
  if (options.overwrite !== false) {
    args.push('-y');
  }

  // Add inputs
  for (const input of options.inputs) {
    if (input.options) {
      args.push(...input.options);
    }
    args.push('-i', input.path);
  }

  // Add filter complex
  if (options.filterComplex) {
    args.push('-filter_complex', options.filterComplex);
  }

  // Add outputs
  for (const output of options.outputs) {
    // Ensure output directory exists
    const outputDir = dirname(output.path);
    if (!existsSync(outputDir)) {
      mkdirSync(outputDir, { recursive: true });
    }

    if (output.options) {
      args.push(...output.options);
    }
    args.push(output.path);
  }

  logger.debug({ cmd: ffmpegPath, args }, 'Running FFmpeg');

  return new Promise((resolve, reject) => {
    const process: ChildProcess = spawn(ffmpegPath, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
    });

    let stderr = '';

    process.stderr?.on('data', (data: Buffer) => {
      const line = data.toString();
      stderr += line;

      if (options.onProgress) {
        const progress = parseProgressLine(line);
        if (progress.frame !== undefined) {
          options.onProgress(progress as FFmpegProgress);
        }
      }
    });

    process.on('error', (error) => {
      reject(new Error(`FFmpeg process error: ${error.message}`));
    });

    process.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`FFmpeg exited with code ${code}: ${stderr.slice(-500)}`));
      }
    });
  });
}

export async function probe(filePath: string): Promise<ProbeResult> {
  const config = loadConfig();
  const ffprobePath = config.ffmpeg.probePath;

  const args = [
    '-v', 'quiet',
    '-print_format', 'json',
    '-show_format',
    '-show_streams',
    filePath,
  ];

  return new Promise((resolve, reject) => {
    const process = spawn(ffprobePath, args);
    let stdout = '';
    let stderr = '';

    process.stdout.on('data', (data: Buffer) => {
      stdout += data.toString();
    });

    process.stderr.on('data', (data: Buffer) => {
      stderr += data.toString();
    });

    process.on('error', (error) => {
      reject(new Error(`FFprobe error: ${error.message}`));
    });

    process.on('close', (code) => {
      if (code !== 0) {
        reject(new Error(`FFprobe exited with code ${code}: ${stderr}`));
        return;
      }

      try {
        const data = JSON.parse(stdout);
        const result: ProbeResult = {
          format: {
            filename: data.format.filename,
            duration: parseFloat(data.format.duration || '0'),
            size: parseInt(data.format.size || '0', 10),
            bitRate: parseInt(data.format.bit_rate || '0', 10),
            formatName: data.format.format_name,
          },
          streams: data.streams.map((stream: Record<string, unknown>) => {
            const s: ProbeStream = {
              index: stream.index as number,
              codecType: stream.codec_type as 'video' | 'audio' | 'subtitle',
              codecName: stream.codec_name as string,
            };

            if (stream.width) s.width = stream.width as number;
            if (stream.height) s.height = stream.height as number;
            if (stream.duration) s.duration = parseFloat(stream.duration as string);
            if (stream.bit_rate) s.bitRate = parseInt(stream.bit_rate as string, 10);
            if (stream.sample_rate) s.sampleRate = parseInt(stream.sample_rate as string, 10);
            if (stream.channels) s.channels = stream.channels as number;
            if (stream.r_frame_rate) {
              const [num, den] = (stream.r_frame_rate as string).split('/');
              s.frameRate = parseInt(num, 10) / parseInt(den, 10);
            }

            return s;
          }),
        };
        resolve(result);
      } catch (error) {
        reject(new Error(`Failed to parse FFprobe output: ${error}`));
      }
    });
  });
}

export async function getDuration(filePath: string): Promise<number> {
  const result = await probe(filePath);
  return result.format.duration;
}

/**
 * Generate a thumbnail from a video with optional text overlay.
 * Extracts a frame and adds text using FFmpeg's drawtext filter.
 */
export async function generateThumbnail(
  videoPath: string,
  outputPath: string,
  options: {
    text?: string;
    timestamp?: number; // Seconds into video to capture frame
    fontSize?: number;
    fontColor?: string;
    backgroundColor?: string;
    position?: 'bottom-right' | 'bottom-left' | 'top-right' | 'top-left' | 'center';
    fontBold?: boolean;
  } | number = {} // Support legacy timeSeconds argument
): Promise<void> {
  // Handle legacy API (just a number for timestamp)
  const opts = typeof options === 'number'
    ? { timestamp: options }
    : options;

  const {
    text = '',
    timestamp = 2,
    fontSize = 72,
    fontColor = 'white',
    backgroundColor = 'black@0.6',
    position = 'bottom-right',
    fontBold = false,
  } = opts;

  // Ensure output directory exists
  mkdirSync(dirname(outputPath), { recursive: true });

  // Build filter
  let vf = '';

  if (text) {
    // Position mapping
    let x = '10';
    let y = '10';

    switch (position) {
      case 'bottom-right':
        x = 'w-tw-40';
        y = 'h-th-40';
        break;
      case 'bottom-left':
        x = '40';
        y = 'h-th-40';
        break;
      case 'top-right':
        x = 'w-tw-40';
        y = '40';
        break;
      case 'top-left':
        x = '40';
        y = '40';
        break;
      case 'center':
        x = '(w-tw)/2';
        y = '(h-th)/2';
        break;
    }

    // Use drawtext filter with box background
    // FFmpeg drawtext requires special escaping:
    // - Escape backslashes first, then single quotes, then colons
    const escapedText = text
      .replace(/\\/g, '\\\\\\\\')  // Escape backslashes
      .replace(/'/g, "'\\''")       // Escape single quotes by ending quote, adding escaped quote, restarting quote
      .replace(/:/g, '\\:');        // Escape colons
    const fontParam = fontBold ? ':font=Arial Black' : '';
    vf = `drawtext=text='${escapedText}':fontsize=${fontSize}:fontcolor=${fontColor}:x=${x}:y=${y}:box=1:boxcolor=${backgroundColor}:boxborderw=15${fontParam}`;
  }

  const outputOptions = text
    ? ['-vf', vf, '-frames:v', '1', '-q:v', '2']
    : ['-vframes', '1', '-q:v', '2'];

  await runFFmpeg({
    inputs: [{
      path: videoPath,
      options: ['-ss', timestamp.toString()],
    }],
    outputs: [{
      path: outputPath,
      options: outputOptions,
    }],
  });

  if (text) {
    logger.info({ outputPath, text }, 'Thumbnail generated with text overlay');
  }
}

export async function concatenateVideos(
  inputPaths: string[],
  outputPath: string,
  options?: { transition?: string }
): Promise<void> {
  // Create a concat demuxer file content
  const listContent = inputPaths.map(p => `file '${p}'`).join('\n');
  const listPath = outputPath.replace(/\.[^.]+$/, '_list.txt');

  const { writeFileSync, unlinkSync } = await import('fs');
  writeFileSync(listPath, listContent);

  try {
    await runFFmpeg({
      inputs: [{ path: listPath, options: ['-f', 'concat', '-safe', '0'] }],
      outputs: [{
        path: outputPath,
        options: ['-c', 'copy'],
      }],
    });
  } finally {
    unlinkSync(listPath);
  }
}

export async function mixAudioWithVideo(
  videoPath: string,
  audioPath: string,
  outputPath: string,
  options: {
    audioDuckingDb?: number;
    audioVolume?: number;
    fadeInMs?: number;
    fadeOutMs?: number;
  } = {}
): Promise<void> {
  const { audioDuckingDb = 10, audioVolume = 0.3 } = options;

  const filterComplex = [
    `[1:a]volume=${audioVolume}[music]`,
    `[0:a]volume=1[voice]`,
    `[music][voice]amix=inputs=2:duration=first:dropout_transition=2[aout]`,
  ].join(';');

  await runFFmpeg({
    inputs: [
      { path: videoPath },
      { path: audioPath },
    ],
    filterComplex,
    outputs: [{
      path: outputPath,
      options: [
        '-map', '0:v',
        '-map', '[aout]',
        '-c:v', 'copy',
        '-c:a', 'aac',
        '-b:a', '192k',
      ],
    }],
  });
}

export async function burnInCaptions(
  videoPath: string,
  captionsPath: string,
  outputPath: string,
  style: {
    fontSize?: number;
    fontColor?: string;
    backgroundColor?: string;
    position?: 'bottom' | 'center';
  } = {}
): Promise<void> {
  const {
    fontSize = 48,
    fontColor = 'white',
    backgroundColor = 'black@0.5',
    position = 'bottom',
  } = style;

  const yPosition = position === 'center' ? '(h-text_h)/2' : 'h-th-50';

  // Escape special characters in path for FFmpeg
  const escapedPath = captionsPath.replace(/[:\\]/g, '\\$&');

  const filterComplex = `subtitles='${escapedPath}':force_style='FontSize=${fontSize},PrimaryColour=&HFFFFFF&,BackColour=&H80000000&,Alignment=2,MarginV=50'`;

  await runFFmpeg({
    inputs: [{ path: videoPath }],
    outputs: [{
      path: outputPath,
      options: [
        '-vf', filterComplex,
        '-c:a', 'copy',
      ],
    }],
  });
}

export async function addKenBurnsEffect(
  imagePath: string,
  outputPath: string,
  durationSeconds: number,
  options: {
    width?: number;
    height?: number;
    zoomDirection?: 'in' | 'out';
    panDirection?: 'left' | 'right' | 'up' | 'down';
  } = {}
): Promise<void> {
  const {
    width = 1920,
    height = 1080,
    zoomDirection = 'in',
    panDirection = 'right',
  } = options;

  const fps = 30;
  const frames = durationSeconds * fps;

  // Ken Burns effect using zoompan filter
  const zoomStart = zoomDirection === 'in' ? 1 : 1.2;
  const zoomEnd = zoomDirection === 'in' ? 1.2 : 1;

  let panX = '0';
  let panY = '0';

  switch (panDirection) {
    case 'right':
      panX = `(iw-iw/zoom)/2*on/${frames}`;
      break;
    case 'left':
      panX = `(iw-iw/zoom)/2*(1-on/${frames})`;
      break;
    case 'down':
      panY = `(ih-ih/zoom)/2*on/${frames}`;
      break;
    case 'up':
      panY = `(ih-ih/zoom)/2*(1-on/${frames})`;
      break;
  }

  const filterComplex = [
    `scale=${width * 2}:${height * 2}`,
    `zoompan=z='${zoomStart}+(${zoomEnd}-${zoomStart})*on/${frames}':x='${panX}':y='${panY}':d=${frames}:s=${width}x${height}:fps=${fps}`,
  ].join(',');

  await runFFmpeg({
    inputs: [{ path: imagePath, options: ['-loop', '1'] }],
    outputs: [{
      path: outputPath,
      options: [
        '-vf', filterComplex,
        '-t', durationSeconds.toString(),
        '-c:v', 'libx264',
        '-pix_fmt', 'yuv420p',
      ],
    }],
  });
}

// ============================================
// Sleep/Ambient Content Utilities
// ============================================

/**
 * Loop a video to a target duration with seamless crossfades.
 *
 * For seamless looping, trims the start of subsequent loops (to skip "rain starting" etc.)
 * and crossfades between clips for smooth transitions.
 *
 * @param inputPath - Path to the source video clip
 * @param outputPath - Path for the looped output
 * @param targetDurationSeconds - Target duration in seconds
 * @param options - Optional crossfade and trim settings
 */
export async function loopVideo(
  inputPath: string,
  outputPath: string,
  targetDurationSeconds: number,
  options: {
    crossfadeMs?: number;
    codec?: 'copy' | 'h264';
    trimStartSeconds?: number; // Trim this many seconds from start of subsequent loops
  } = {}
): Promise<void> {
  const { crossfadeMs = 0, codec = 'copy', trimStartSeconds = 1.5 } = options;

  // Get source video duration
  const probeResult = await probe(inputPath);
  const sourceDuration = probeResult.format.duration;

  // Calculate loop count
  const loopCount = Math.ceil(targetDurationSeconds / sourceDuration);

  logger.info(
    { inputPath, targetDurationSeconds, sourceDuration, loopCount, crossfadeMs, trimStartSeconds },
    'Looping video'
  );

  // Use seamless crossfade looping for better quality
  if (crossfadeMs > 0) {
    await loopVideoWithCrossfade(
      inputPath,
      outputPath,
      targetDurationSeconds,
      sourceDuration,
      crossfadeMs,
      trimStartSeconds
    );
  } else {
    // Fast copy mode using stream_loop (no crossfade - visible loop points)
    await runFFmpeg({
      inputs: [{
        path: inputPath,
        options: ['-stream_loop', String(loopCount - 1)],
      }],
      outputs: [{
        path: outputPath,
        options: [
          '-t', String(targetDurationSeconds),
          '-c:v', 'copy',
          '-an', // No audio for video loop
        ],
      }],
    });
  }

  logger.debug({ outputPath, durationSeconds: targetDurationSeconds }, 'Video looped');
}

/**
 * Loop video with crossfades between iterations for seamless looping.
 * Uses xfade filter to blend the end of each clip into the start of the next.
 * Trims the start of subsequent clips to skip transitional content (rain starting, etc.)
 */
async function loopVideoWithCrossfade(
  inputPath: string,
  outputPath: string,
  targetDurationSeconds: number,
  sourceDuration: number,
  crossfadeMs: number,
  trimStartSeconds: number
): Promise<void> {
  const crossfadeSec = crossfadeMs / 1000;

  // For subsequent loops, we trim the start to skip "rain starting" etc.
  const trimmedDuration = sourceDuration - trimStartSeconds;
  const effectiveLoopDuration = trimmedDuration - crossfadeSec;

  logger.info(
    { targetDurationSeconds, sourceDuration, crossfadeSec, trimStartSeconds, trimmedDuration, effectiveLoopDuration },
    'Building crossfade loop'
  );

  // For very short targets, just output the clip
  if (targetDurationSeconds <= sourceDuration) {
    await runFFmpeg({
      inputs: [{ path: inputPath }],
      outputs: [{
        path: outputPath,
        options: [
          '-t', String(targetDurationSeconds),
          '-c:v', 'libx264',
          '-preset', 'fast',
          '-crf', '23',
          '-pix_fmt', 'yuv420p',
          '-an',
        ],
      }],
    });
    return;
  }

  // For long videos, use a two-stage approach:
  // 1. Create a seamless base loop (about 60-90 seconds) with crossfades
  // 2. Stream-loop that base to the target duration

  // Calculate base loop iterations (aim for ~60 seconds or more)
  const baseIterations = Math.max(2, Math.min(10, Math.ceil(60 / sourceDuration)));
  const baseDuration = sourceDuration + (baseIterations - 1) * effectiveLoopDuration;

  // Check if we need the two-stage approach (target > 2x base duration)
  const needsTwoStage = targetDurationSeconds > baseDuration * 2;

  if (needsTwoStage) {
    // Two-stage approach for very long videos
    const tempBasePath = outputPath.replace('.mp4', '_base.mp4');

    logger.info(
      { baseIterations, baseDuration, tempBasePath },
      'Creating seamless base loop for two-stage approach'
    );

    // Stage 1: Create the seamless base loop with crossfades
    await buildCrossfadeChunk(inputPath, tempBasePath, baseIterations, sourceDuration, crossfadeSec, trimStartSeconds);

    // Stage 2: Stream-loop the base to target duration
    const baseProbe = await probe(tempBasePath);
    const actualBaseDuration = baseProbe.format.duration;
    const loopCount = Math.ceil(targetDurationSeconds / actualBaseDuration);

    logger.info(
      { actualBaseDuration, loopCount, targetDurationSeconds },
      'Stream-looping base to target duration'
    );

    await runFFmpeg({
      inputs: [{
        path: tempBasePath,
        options: ['-stream_loop', String(loopCount - 1)],
      }],
      outputs: [{
        path: outputPath,
        options: [
          '-t', String(targetDurationSeconds),
          '-c:v', 'copy',
          '-an',
        ],
      }],
    });

    // Clean up temp file
    const { unlinkSync } = await import('fs');
    try {
      unlinkSync(tempBasePath);
    } catch {
      // Ignore cleanup errors
    }
  } else {
    // Direct crossfade approach for shorter videos
    const totalSegments = Math.ceil((targetDurationSeconds - sourceDuration) / effectiveLoopDuration) + 1;
    logger.info({ totalSegments }, 'Using direct crossfade approach');
    await buildCrossfadeChunk(inputPath, outputPath, totalSegments, sourceDuration, crossfadeSec, trimStartSeconds, targetDurationSeconds);
  }
}

/**
 * Build a crossfade chunk with the specified number of iterations.
 */
async function buildCrossfadeChunk(
  inputPath: string,
  outputPath: string,
  iterations: number,
  sourceDuration: number,
  crossfadeSec: number,
  trimStartSeconds: number,
  maxDuration?: number
): Promise<void> {
  const trimmedDuration = sourceDuration - trimStartSeconds;

  // Build inputs
  const inputs: Array<{ path: string; options?: string[] }> = [];
  inputs.push({ path: inputPath });

  for (let i = 1; i < iterations; i++) {
    inputs.push({
      path: inputPath,
      options: trimStartSeconds > 0 ? ['-ss', String(trimStartSeconds)] : []
    });
  }

  // Build xfade filter chain
  let filterComplex = '';
  let currentOffset = sourceDuration - crossfadeSec;

  if (iterations === 2) {
    filterComplex = `[0:v][1:v]xfade=transition=fade:duration=${crossfadeSec}:offset=${currentOffset}[v]`;
  } else {
    filterComplex = `[0:v][1:v]xfade=transition=fade:duration=${crossfadeSec}:offset=${currentOffset}[xf0]`;
    currentOffset += trimmedDuration - crossfadeSec;

    for (let i = 2; i < iterations - 1; i++) {
      filterComplex += `;[xf${i-2}][${i}:v]xfade=transition=fade:duration=${crossfadeSec}:offset=${currentOffset}[xf${i-1}]`;
      currentOffset += trimmedDuration - crossfadeSec;
    }

    const lastIdx = iterations - 1;
    filterComplex += `;[xf${lastIdx-2}][${lastIdx}:v]xfade=transition=fade:duration=${crossfadeSec}:offset=${currentOffset}[v]`;
  }

  const outputOptions = [
    '-map', '[v]',
    '-c:v', 'libx264',
    '-preset', 'fast',
    '-crf', '23',
    '-pix_fmt', 'yuv420p',
    '-an',
  ];

  if (maxDuration) {
    outputOptions.push('-t', String(maxDuration));
  }

  logger.debug({ filterComplex, inputCount: inputs.length }, 'FFmpeg crossfade filter');

  await runFFmpeg({
    inputs,
    filterComplex,
    outputs: [{
      path: outputPath,
      options: outputOptions,
    }],
  });
}

/**
 * Loop an audio file to a target duration with crossfade.
 *
 * @param inputPath - Path to source audio
 * @param outputPath - Path for looped output
 * @param targetDurationSeconds - Target duration in seconds
 * @param options - Fade and crossfade settings
 */
export async function loopAudio(
  inputPath: string,
  outputPath: string,
  targetDurationSeconds: number,
  options: {
    crossfadeMs?: number;
    fadeInSeconds?: number;
    fadeOutSeconds?: number;
    volume?: number;
  } = {}
): Promise<void> {
  const {
    crossfadeMs = 2000,
    fadeInSeconds = 5,
    fadeOutSeconds = 15,
    volume = 1.0,
  } = options;

  // Get source audio duration
  const probeResult = await probe(inputPath);
  const sourceDuration = probeResult.format.duration;

  // Calculate loop count
  const loopCount = Math.ceil(targetDurationSeconds / sourceDuration) + 1;

  const crossfadeSec = crossfadeMs / 1000;

  // Build audio filter
  const filterParts: string[] = [];

  // Volume adjustment
  if (volume !== 1.0) {
    filterParts.push(`volume=${volume}`);
  }

  // Trim to target duration
  filterParts.push(`atrim=0:${targetDurationSeconds}`);

  // Fade in at start
  if (fadeInSeconds > 0) {
    filterParts.push(`afade=t=in:st=0:d=${fadeInSeconds}`);
  }

  // Fade out at end
  if (fadeOutSeconds > 0) {
    const fadeStart = targetDurationSeconds - fadeOutSeconds;
    filterParts.push(`afade=t=out:st=${fadeStart}:d=${fadeOutSeconds}`);
  }

  // Normalize audio
  filterParts.push('dynaudnorm=p=0.9');

  await runFFmpeg({
    inputs: [{
      path: inputPath,
      options: ['-stream_loop', String(loopCount)],
    }],
    outputs: [{
      path: outputPath,
      options: [
        '-af', filterParts.join(','),
        '-t', String(targetDurationSeconds),
        '-c:a', 'aac',
        '-b:a', '192k',
      ],
    }],
  });

  logger.debug({ outputPath, durationSeconds: targetDurationSeconds }, 'Audio looped');
}

/**
 * Create a seamlessly looping audio file using crossfades.
 * This ensures ambient sounds (rain, wind, etc.) loop without harsh cuts.
 *
 * The technique:
 * 1. Take the original audio
 * 2. Create an overlap at the loop point using crossfade
 * 3. Repeat this seamless segment to fill the target duration
 *
 * @param inputPath - Path to source audio file
 * @param outputPath - Path for looped output
 * @param targetDurationSeconds - Target duration in seconds
 * @param crossfadeSeconds - Duration of crossfade (default 3 seconds)
 */
export async function createSeamlessLoop(
  inputPath: string,
  outputPath: string,
  targetDurationSeconds: number,
  crossfadeSeconds: number = 3
): Promise<void> {
  const probeResult = await probe(inputPath);
  const sourceDuration = probeResult.format.duration;

  // If source is already longer than target, just trim with fades
  if (sourceDuration >= targetDurationSeconds) {
    await runFFmpeg({
      inputs: [{ path: inputPath }],
      outputs: [{
        path: outputPath,
        options: [
          '-t', String(targetDurationSeconds),
          '-c:a', 'libmp3lame',
          '-q:a', '2',
        ],
      }],
    });
    return;
  }

  // Calculate how many loops needed
  const effectiveDuration = sourceDuration - crossfadeSeconds;
  const loopsNeeded = Math.ceil(targetDurationSeconds / effectiveDuration) + 1;

  // Build a complex filter that crossfades each loop iteration
  // For efficiency with long durations, we'll create one seamless loop segment
  // then use stream_loop on that

  // First create a single seamless loop (beginning crossfaded with end)
  const tempSeamlessPath = outputPath.replace(/\.[^.]+$/, '_seamless_temp.mp3');

  // The crossfade filter: overlap the end of the audio with the beginning
  // acrossfade takes two inputs and crossfades between them
  const crossfadeFilter = `[0:a]atrim=0:${sourceDuration - crossfadeSeconds}[a1];` +
    `[0:a]atrim=${sourceDuration - crossfadeSeconds}:${sourceDuration},asetpts=PTS-STARTPTS[a2];` +
    `[0:a]atrim=0:${crossfadeSeconds}[a3];` +
    `[a2][a3]acrossfade=d=${crossfadeSeconds}:c1=tri:c2=tri[faded];` +
    `[a1][faded]concat=n=2:v=0:a=1[out]`;

  await runFFmpeg({
    inputs: [{ path: inputPath }],
    filterComplex: crossfadeFilter,
    outputs: [{
      path: tempSeamlessPath,
      options: [
        '-map', '[out]',
        '-c:a', 'libmp3lame',
        '-q:a', '2',
      ],
    }],
  });

  // Now loop this seamless segment to target duration
  const seamlessProbe = await probe(tempSeamlessPath);
  const seamlessDuration = seamlessProbe.format.duration;
  const finalLoopCount = Math.ceil(targetDurationSeconds / seamlessDuration) + 1;

  await runFFmpeg({
    inputs: [{
      path: tempSeamlessPath,
      options: ['-stream_loop', String(finalLoopCount)],
    }],
    outputs: [{
      path: outputPath,
      options: [
        '-t', String(targetDurationSeconds),
        '-c:a', 'libmp3lame',
        '-q:a', '2',
      ],
    }],
  });

  // Cleanup temp file
  try {
    const { unlinkSync } = await import('fs');
    unlinkSync(tempSeamlessPath);
  } catch {
    // Ignore cleanup errors
  }

  logger.debug(
    { inputPath, outputPath, targetDuration: targetDurationSeconds, crossfade: crossfadeSeconds },
    'Created seamless audio loop with crossfade'
  );
}

/**
 * Mix multiple audio tracks with individual volume control.
 * Perfect for layering music + ambient sounds.
 *
 * @param tracks - Array of audio tracks with volume settings
 * @param outputPath - Path for mixed output
 * @param targetDurationSeconds - Target duration in seconds
 * @param options - Fade and mix settings
 */
export async function mixMultipleAudio(
  tracks: Array<{
    path: string;
    volume: number;
    loop?: boolean;
  }>,
  outputPath: string,
  targetDurationSeconds: number,
  options: {
    fadeInSeconds?: number;
    fadeOutSeconds?: number;
    normalize?: boolean;
  } = {}
): Promise<void> {
  const {
    fadeInSeconds = 5,
    fadeOutSeconds = 15,
    normalize = true,
  } = options;

  if (tracks.length === 0) {
    throw new Error('No audio tracks provided for mixing');
  }

  // Build inputs with optional looping
  const inputs = await Promise.all(tracks.map(async (track) => {
    const inputOptions: string[] = [];

    if (track.loop) {
      const probeResult = await probe(track.path);
      const loopCount = Math.ceil(targetDurationSeconds / probeResult.format.duration) + 1;
      inputOptions.push('-stream_loop', String(loopCount));
    }

    return { path: track.path, options: inputOptions };
  }));

  // Build filter complex
  const filterParts: string[] = [];

  // Apply volume to each track
  tracks.forEach((track, index) => {
    filterParts.push(`[${index}:a]volume=${track.volume}[a${index}]`);
  });

  // Mix all tracks
  const mixInputs = tracks.map((_, i) => `[a${i}]`).join('');
  let mixFilter = `${mixInputs}amix=inputs=${tracks.length}:duration=longest:dropout_transition=3`;

  // Trim to duration
  mixFilter += `,atrim=0:${targetDurationSeconds}`;

  // Apply fades
  if (fadeInSeconds > 0) {
    mixFilter += `,afade=t=in:st=0:d=${fadeInSeconds}`;
  }
  if (fadeOutSeconds > 0) {
    const fadeStart = targetDurationSeconds - fadeOutSeconds;
    mixFilter += `,afade=t=out:st=${fadeStart}:d=${fadeOutSeconds}`;
  }

  // Normalize if requested
  if (normalize) {
    mixFilter += ',dynaudnorm=p=0.9';
  }

  mixFilter += '[out]';
  filterParts.push(mixFilter);

  await runFFmpeg({
    inputs,
    filterComplex: filterParts.join(';'),
    outputs: [{
      path: outputPath,
      options: [
        '-map', '[out]',
        '-c:a', 'aac',
        '-b:a', '192k',
      ],
    }],
  });

  logger.info(
    { outputPath, trackCount: tracks.length, durationSeconds: targetDurationSeconds },
    'Multiple audio tracks mixed'
  );
}

/**
 * Mux a video stream with an audio stream.
 * Simple combination without re-encoding video.
 *
 * @param videoPath - Path to video (can be without audio)
 * @param audioPath - Path to audio track
 * @param outputPath - Path for muxed output
 * @param options - Duration and codec options
 */
export async function muxVideoAndAudio(
  videoPath: string,
  audioPath: string,
  outputPath: string,
  options: {
    durationSeconds?: number;
    videoCodec?: 'copy' | 'h264';
    audioCodec?: 'copy' | 'aac';
  } = {}
): Promise<void> {
  const {
    durationSeconds,
    videoCodec = 'copy',
    audioCodec = 'aac',
  } = options;

  const outputOptions: string[] = [
    '-map', '0:v',
    '-map', '1:a',
    '-c:v', videoCodec === 'copy' ? 'copy' : 'libx264',
    '-c:a', audioCodec === 'copy' ? 'copy' : 'aac',
  ];

  if (audioCodec !== 'copy') {
    outputOptions.push('-b:a', '192k');
  }

  if (durationSeconds) {
    outputOptions.push('-t', String(durationSeconds));
  }

  // Use shortest to stop when shorter stream ends
  outputOptions.push('-shortest');

  await runFFmpeg({
    inputs: [
      { path: videoPath },
      { path: audioPath },
    ],
    outputs: [{
      path: outputPath,
      options: outputOptions,
    }],
  });

  logger.debug({ outputPath }, 'Video and audio muxed');
}

// ============================================================
// SHORTS GENERATION UTILITIES
// ============================================================

export interface TextOverlay {
  text: string;
  x: string | number;
  y: string | number;
  fontSize?: number;
  fontColor?: string;
  fontFile?: string;
  borderWidth?: number;
  borderColor?: string;
  shadowColor?: string;
  shadowX?: number;
  shadowY?: number;
  startTime?: number;
  endTime?: number;
}

/**
 * Crop a video to vertical (9:16) aspect ratio for Shorts.
 * Centers the crop on the video.
 */
export async function cropToVertical(
  inputPath: string,
  outputPath: string,
  options: {
    width?: number;
    height?: number;
  } = {}
): Promise<void> {
  const { width = 1080, height = 1920 } = options;

  // Get input dimensions
  const probeResult = await probe(inputPath);
  const videoStream = probeResult.streams.find(s => s.codecType === 'video');

  if (!videoStream || !videoStream.width || !videoStream.height) {
    throw new Error('Could not determine input video dimensions');
  }

  const inputWidth = videoStream.width;
  const inputHeight = videoStream.height;

  // Calculate crop dimensions to get 9:16 from center
  const targetRatio = 9 / 16;
  const inputRatio = inputWidth / inputHeight;

  let cropWidth: number;
  let cropHeight: number;
  let cropX: number;
  let cropY: number;

  if (inputRatio > targetRatio) {
    // Input is wider - crop width
    cropHeight = inputHeight;
    cropWidth = Math.floor(inputHeight * targetRatio);
    cropX = Math.floor((inputWidth - cropWidth) / 2);
    cropY = 0;
  } else {
    // Input is taller - crop height
    cropWidth = inputWidth;
    cropHeight = Math.floor(inputWidth / targetRatio);
    cropX = 0;
    cropY = Math.floor((inputHeight - cropHeight) / 2);
  }

  // Build filter: crop then scale to target dimensions
  const filter = `crop=${cropWidth}:${cropHeight}:${cropX}:${cropY},scale=${width}:${height}`;

  await runFFmpeg({
    inputs: [{ path: inputPath }],
    outputs: [{
      path: outputPath,
      options: [
        '-vf', filter,
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '23',
        '-c:a', 'aac',
        '-b:a', '128k',
      ],
    }],
  });

  logger.debug({ inputPath, outputPath, cropWidth, cropHeight }, 'Video cropped to vertical');
}

/**
 * Check if text contains emojis.
 */
function containsEmoji(text: string): boolean {
  const emojiRegex = /[\u{1F300}-\u{1F9FF}]|[\u{2600}-\u{26FF}]|[\u{2700}-\u{27BF}]|[\u{1F600}-\u{1F64F}]|[\u{1F680}-\u{1F6FF}]|[\u{1F1E0}-\u{1F1FF}]/u;
  return emojiRegex.test(text);
}

/**
 * Create a text overlay image using ImageMagick (supports emojis via system font).
 */
async function createTextImage(
  text: string,
  outputPath: string,
  options: {
    width: number;
    height: number;
    fontSize?: number;
    fontColor?: string;
    strokeColor?: string;
    strokeWidth?: number;
  }
): Promise<void> {
  const {
    width,
    height,
    fontSize = 64,
    fontColor = 'white',
    strokeColor = 'black',
    strokeWidth = 3,
  } = options;

  // Remove emojis from text since ImageMagick can't render them
  // eslint-disable-next-line no-control-regex
  const cleanText = text.replace(/[\u{1F300}-\u{1F9FF}]|[\u{2600}-\u{26FF}]|[\u{2700}-\u{27BF}]|[\u{1F600}-\u{1F64F}]|[\u{1F680}-\u{1F6FF}]|[\u{1F1E0}-\u{1F1FF}]/gu, '').trim();

  return new Promise((resolve, reject) => {
    const args = [
      '-background', 'none',
      '-size', `${width}x${height}`,
      '-gravity', 'center',
      '-font', 'Helvetica-Bold',
      '-pointsize', String(fontSize),
      '-fill', fontColor,
      '-stroke', strokeColor,
      '-strokewidth', String(strokeWidth),
      `caption:${cleanText}`,
      '-stroke', 'none',
      '-fill', fontColor,
      `caption:${cleanText}`,
      '-composite',
      outputPath,
    ];

    const process = spawn('magick', args, { stdio: ['pipe', 'pipe', 'pipe'] });

    let stderr = '';
    process.stderr?.on('data', (data: Buffer) => {
      stderr += data.toString();
    });

    process.on('error', (error) => {
      reject(new Error(`ImageMagick failed: ${error.message}`));
    });

    process.on('close', (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`ImageMagick exited with code ${code}: ${stderr}`));
      }
    });
  });
}

/**
 * Add an image overlay to a video at a specific position.
 */
async function addImageOverlayToVideo(
  videoPath: string,
  imagePath: string,
  outputPath: string,
  options: {
    x?: string;
    y?: string;
    startTime?: number;
    endTime?: number;
  } = {}
): Promise<void> {
  const { x = '(W-w)/2', y = '(H-h)/2', startTime, endTime } = options;

  let overlayFilter = `overlay=${x}:${y}`;

  // Add enable expression for timing
  if (startTime !== undefined || endTime !== undefined) {
    const conditions: string[] = [];
    if (startTime !== undefined) {
      conditions.push(`gte(t,${startTime})`);
    }
    if (endTime !== undefined) {
      conditions.push(`lte(t,${endTime})`);
    }
    overlayFilter += `:enable='${conditions.join('*')}'`;
  }

  await runFFmpeg({
    inputs: [
      { path: videoPath },
      { path: imagePath },
    ],
    filterComplex: `[0:v][1:v]${overlayFilter}[out]`,
    outputs: [{
      path: outputPath,
      options: [
        '-map', '[out]',
        '-map', '0:a?',
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '23',
        '-c:a', 'copy',
      ],
    }],
  });
}

/**
 * Escape text for FFmpeg drawtext filter.
 */
function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "'\\''")
    .replace(/:/g, '\\:')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/%/g, '\\%');
}

/**
 * Get the path to a bold system font.
 */
function getBoldFontPath(): string {
  // macOS system bold fonts
  const fontPaths = [
    '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
    '/System/Library/Fonts/Helvetica.ttc',
    '/Library/Fonts/Arial Bold.ttf',
    '/System/Library/Fonts/SFNSDisplay-Bold.otf',
  ];

  for (const fontPath of fontPaths) {
    if (existsSync(fontPath)) {
      return fontPath;
    }
  }

  // Fallback - let FFmpeg use default
  return '';
}

/**
 * Build a drawtext filter string.
 */
function buildDrawtextFilter(overlay: TextOverlay): string {
  const parts: string[] = [];

  // Text content
  parts.push(`text='${escapeDrawtext(overlay.text)}'`);

  // Position - ensure centered
  parts.push(`x=${overlay.x}`);
  parts.push(`y=${overlay.y}`);

  // Font settings - use bold font
  parts.push(`fontsize=${overlay.fontSize || 72}`);
  parts.push(`fontcolor=${overlay.fontColor || 'white'}`);

  // Use bold font
  const fontFile = overlay.fontFile || getBoldFontPath();
  if (fontFile) {
    parts.push(`fontfile='${fontFile}'`);
  }

  // Border/outline for better visibility
  if (overlay.borderWidth) {
    parts.push(`borderw=${overlay.borderWidth}`);
    parts.push(`bordercolor=${overlay.borderColor || 'black'}`);
  }

  // Shadow for depth
  if (overlay.shadowX || overlay.shadowY) {
    parts.push(`shadowx=${overlay.shadowX || 2}`);
    parts.push(`shadowy=${overlay.shadowY || 2}`);
    parts.push(`shadowcolor=${overlay.shadowColor || 'black@0.5'}`);
  }

  // Timing
  if (overlay.startTime !== undefined || overlay.endTime !== undefined) {
    const conditions: string[] = [];
    if (overlay.startTime !== undefined) {
      conditions.push(`gte(t\\,${overlay.startTime})`);
    }
    if (overlay.endTime !== undefined) {
      conditions.push(`lte(t\\,${overlay.endTime})`);
    }
    parts.push(`enable='${conditions.join('*')}'`);
  }

  return `drawtext=${parts.join(':')}`;
}

/**
 * Add text overlays to a video.
 * Uses ImageMagick for emoji support, falls back to FFmpeg drawtext for plain text.
 */
export async function addTextOverlays(
  inputPath: string,
  outputPath: string,
  overlays: TextOverlay[]
): Promise<void> {
  if (overlays.length === 0) {
    // No overlays, just copy
    await runFFmpeg({
      inputs: [{ path: inputPath }],
      outputs: [{
        path: outputPath,
        options: ['-c', 'copy'],
      }],
    });
    return;
  }

  // Check if any overlay contains emojis
  const hasEmoji = overlays.some(o => containsEmoji(o.text));

  if (hasEmoji) {
    // Use ImageMagick for emoji support
    const { unlinkSync } = await import('fs');
    const { resolve, dirname: pathDirname } = await import('path');

    // Get video dimensions
    const probeResult = await probe(inputPath);
    const videoStream = probeResult.streams.find(s => s.codecType === 'video');
    const width = videoStream?.width || 1080;
    const height = videoStream?.height || 1920;

    let currentInput = inputPath;
    const tempFiles: string[] = [];

    for (let i = 0; i < overlays.length; i++) {
      const overlay = overlays[i];
      const tempDir = pathDirname(outputPath);
      const imagePath = resolve(tempDir, `text_overlay_${Date.now()}_${i}.png`);
      const tempOutput = i === overlays.length - 1
        ? outputPath
        : resolve(tempDir, `temp_overlay_${Date.now()}_${i}.mp4`);

      // Create text image with ImageMagick
      await createTextImage(overlay.text, imagePath, {
        width,
        height,
        fontSize: overlay.fontSize || 64,
        fontColor: overlay.fontColor || 'white',
        strokeColor: overlay.borderColor || 'black',
        strokeWidth: overlay.borderWidth || 3,
      });
      tempFiles.push(imagePath);

      // Overlay image on video
      await addImageOverlayToVideo(currentInput, imagePath, tempOutput, {
        startTime: overlay.startTime,
        endTime: overlay.endTime,
      });

      if (i < overlays.length - 1) {
        tempFiles.push(tempOutput);
      }
      currentInput = tempOutput;
    }

    // Cleanup temp files
    for (const tempFile of tempFiles) {
      try {
        unlinkSync(tempFile);
      } catch {
        // Ignore cleanup errors
      }
    }

    logger.debug({ outputPath, overlayCount: overlays.length, method: 'imagemagick' }, 'Text overlays added with emoji support');
  } else {
    // Use FFmpeg drawtext for plain text (faster)
    const filters = overlays.map(o => buildDrawtextFilter(o));
    const filterChain = filters.join(',');

    await runFFmpeg({
      inputs: [{ path: inputPath }],
      outputs: [{
        path: outputPath,
        options: [
          '-vf', filterChain,
          '-c:v', 'libx264',
          '-preset', 'fast',
          '-crf', '23',
          '-c:a', 'copy',
        ],
      }],
    });

    logger.debug({ outputPath, overlayCount: overlays.length, method: 'drawtext' }, 'Text overlays added');
  }
}

/**
 * Concatenate multiple video clips into one.
 * All clips should have the same dimensions and codecs.
 */
export async function concatenateClips(
  inputPaths: string[],
  outputPath: string,
  options: {
    transition?: 'none' | 'fade';
    transitionDuration?: number;
  } = {}
): Promise<void> {
  const { transition = 'none', transitionDuration = 0.5 } = options;

  if (inputPaths.length === 0) {
    throw new Error('No input clips provided');
  }

  if (inputPaths.length === 1) {
    // Single clip, just copy
    await runFFmpeg({
      inputs: [{ path: inputPaths[0] }],
      outputs: [{
        path: outputPath,
        options: ['-c', 'copy'],
      }],
    });
    return;
  }

  if (transition === 'none') {
    // Use concat demuxer for fastest concatenation
    const { writeFileSync, unlinkSync } = await import('fs');
    const { resolve, dirname: pathDirname } = await import('path');
    const tempDir = pathDirname(outputPath);
    const listPath = resolve(tempDir, `concat_list_${Date.now()}.txt`);

    // Create concat list file
    const listContent = inputPaths.map(p => `file '${p.replace(/'/g, "'\\''")}'`).join('\n');
    writeFileSync(listPath, listContent);

    try {
      await runFFmpeg({
        inputs: [{
          path: listPath,
          options: ['-f', 'concat', '-safe', '0'],
        }],
        outputs: [{
          path: outputPath,
          options: ['-c', 'copy'],
        }],
      });
    } finally {
      try {
        unlinkSync(listPath);
      } catch {
        // Ignore cleanup errors
      }
    }
  } else {
    // Use xfade filter for transitions
    const inputs = inputPaths.map(p => ({ path: p }));

    // Check if clips have audio streams
    const probeResults = await Promise.all(inputPaths.map(p => probe(p)));
    const hasAudio = probeResults.every(r => r.streams.some(s => s.codecType === 'audio'));

    // Build xfade filter chain
    let filterComplex = '';
    let lastOutput = '[0:v]';
    let currentOffset = 0;

    for (let i = 1; i < inputPaths.length; i++) {
      const prevDuration = probeResults[i - 1].format.duration;
      currentOffset += prevDuration - transitionDuration;

      const outputLabel = i === inputPaths.length - 1 ? '[outv]' : `[v${i}]`;
      filterComplex += `${lastOutput}[${i}:v]xfade=transition=fade:duration=${transitionDuration}:offset=${currentOffset}${outputLabel};`;
      lastOutput = outputLabel;
    }

    // Only concat audio if all clips have audio streams
    const outputOptions: string[] = [
      '-map', '[outv]',
      '-c:v', 'libx264',
      '-preset', 'fast',
      '-crf', '23',
    ];

    if (hasAudio) {
      const audioInputs = inputPaths.map((_, i) => `[${i}:a]`).join('');
      filterComplex += `${audioInputs}concat=n=${inputPaths.length}:v=0:a=1[outa]`;
      outputOptions.push('-map', '[outa]', '-c:a', 'aac', '-b:a', '128k');
    } else {
      // Remove trailing semicolon if no audio
      filterComplex = filterComplex.replace(/;$/, '');
    }

    await runFFmpeg({
      inputs,
      filterComplex,
      outputs: [{
        path: outputPath,
        options: outputOptions,
      }],
    });
  }

  logger.debug({ outputPath, clipCount: inputPaths.length, transition }, 'Clips concatenated');
}

/**
 * Trim a video clip to a specific duration.
 */
export async function trimClip(
  inputPath: string,
  outputPath: string,
  startSeconds: number,
  durationSeconds: number
): Promise<void> {
  await runFFmpeg({
    inputs: [{
      path: inputPath,
      options: ['-ss', String(startSeconds)],
    }],
    outputs: [{
      path: outputPath,
      options: [
        '-t', String(durationSeconds),
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '23',
        '-c:a', 'aac',
        '-b:a', '128k',
      ],
    }],
  });

  logger.debug({ inputPath, outputPath, startSeconds, durationSeconds }, 'Clip trimmed');
}

/**
 * Create a Short from multiple clips with text overlays.
 * This is a high-level function that combines cropping, trimming, overlays, and concatenation.
 */
export async function createShort(
  clips: Array<{
    path: string;
    duration: number;
    overlay?: TextOverlay;
    overlays?: TextOverlay[];
  }>,
  outputPath: string,
  options: {
    hookText?: string;
    hookEmoji?: string;
    hookDuration?: number;
    ctaText?: string;
    ctaEmoji?: string;
    ctaDuration?: number;
    width?: number;
    height?: number;
    audioPath?: string;
    audioVolume?: number;
  } = {}
): Promise<void> {
  const {
    hookText,
    hookEmoji,
    hookDuration = 3,
    ctaText,
    ctaEmoji,
    ctaDuration = 2,
    width = 1080,
    height = 1920,
    audioPath,
    audioVolume = 0.5,
  } = options;

  const { mkdirSync, unlinkSync } = await import('fs');
  const { resolve, dirname: pathDirname } = await import('path');

  const tempDir = pathDirname(outputPath);
  mkdirSync(tempDir, { recursive: true });

  const processedClips: string[] = [];
  const tempFiles: string[] = [];

  try {
    // Process each clip: crop to vertical, trim to duration, add overlay
    for (let i = 0; i < clips.length; i++) {
      const clip = clips[i];
      const tempCropped = resolve(tempDir, `temp_cropped_${i}_${Date.now()}.mp4`);
      const tempTrimmed = resolve(tempDir, `temp_trimmed_${i}_${Date.now()}.mp4`);
      const tempOverlay = resolve(tempDir, `temp_overlay_${i}_${Date.now()}.mp4`);

      // Crop to vertical
      await cropToVertical(clip.path, tempCropped, { width, height });
      tempFiles.push(tempCropped);

      // Trim to duration
      await trimClip(tempCropped, tempTrimmed, 0, clip.duration);
      tempFiles.push(tempTrimmed);

      // Add overlays if specified (supports both single overlay and array)
      const clipOverlays = clip.overlays || (clip.overlay ? [clip.overlay] : []);
      if (clipOverlays.length > 0) {
        await addTextOverlays(tempTrimmed, tempOverlay, clipOverlays);
        tempFiles.push(tempOverlay);
        processedClips.push(tempOverlay);
      } else {
        processedClips.push(tempTrimmed);
      }
    }

    // Create separate hook segment at the start (clip background + hook text + emoji)
    if (hookText && clips.length > 0) {
      const hookClipPath = resolve(tempDir, `temp_hook_clip_${Date.now()}.mp4`);
      let hookFinalPath = resolve(tempDir, `temp_hook_${Date.now()}.mp4`);

      // Use first clip as background, trim to hook duration
      await cropToVertical(clips[0].path, hookClipPath, { width, height });
      tempFiles.push(hookClipPath);

      const hookTrimmedPath = resolve(tempDir, `temp_hook_trimmed_${Date.now()}.mp4`);
      await trimClip(hookClipPath, hookTrimmedPath, 0, hookDuration);
      tempFiles.push(hookTrimmedPath);

      // Add hook text centered (shifted right if emoji is present)
      const hookTextX = hookEmoji ? '(w-text_w)/2+70' : '(w-text_w)/2';
      await addTextOverlays(hookTrimmedPath, hookFinalPath, [{
        text: hookText,
        x: hookTextX,
        y: '(h-text_h)/2',
        fontSize: 64,
        fontColor: 'white',
        borderWidth: 4,
        borderColor: 'black',
        shadowX: 3,
        shadowY: 3,
      }]);
      tempFiles.push(hookFinalPath);

      // Add emoji to the left of text if provided
      if (hookEmoji) {
        const emojiPath = resolve(process.cwd(), 'assets', 'emojis', `${hookEmoji}.png`);
        if (existsSync(emojiPath)) {
          const hookEmojiPath = resolve(tempDir, `temp_hook_emoji_${Date.now()}.mp4`);
          // Scale emoji to 120px and position close to the left of text
          await runFFmpeg({
            inputs: [
              { path: hookFinalPath },
              { path: emojiPath },
            ],
            filterComplex: '[1:v]scale=120:120[emoji];[0:v][emoji]overlay=150:(H/2-60)[out]',
            outputs: [{
              path: hookEmojiPath,
              options: ['-map', '[out]', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'fast', '-crf', '23', '-c:a', 'copy'],
            }],
          });
          tempFiles.push(hookEmojiPath);
          hookFinalPath = hookEmojiPath;
        }
      }

      // Insert at beginning
      processedClips.unshift(hookFinalPath);
    }

    // Create separate CTA segment at the end (clip background + CTA text + emoji)
    if (ctaText && clips.length > 0) {
      const ctaClipPath = resolve(tempDir, `temp_cta_clip_${Date.now()}.mp4`);
      let ctaFinalPath = resolve(tempDir, `temp_cta_${Date.now()}.mp4`);

      // Use last clip as background, trim to CTA duration
      await cropToVertical(clips[clips.length - 1].path, ctaClipPath, { width, height });
      tempFiles.push(ctaClipPath);

      const ctaTrimmedPath = resolve(tempDir, `temp_cta_trimmed_${Date.now()}.mp4`);
      await trimClip(ctaClipPath, ctaTrimmedPath, 0, ctaDuration);
      tempFiles.push(ctaTrimmedPath);

      // Add CTA text centered (shifted right if emoji is present)
      const ctaTextX = ctaEmoji ? '(w-text_w)/2+55' : '(w-text_w)/2';
      await addTextOverlays(ctaTrimmedPath, ctaFinalPath, [{
        text: ctaText,
        x: ctaTextX,
        y: '(h-text_h)/2',
        fontSize: 56,
        fontColor: 'white',
        borderWidth: 3,
        borderColor: 'black',
        shadowX: 3,
        shadowY: 3,
      }]);
      tempFiles.push(ctaFinalPath);

      // Add emoji to the left of text if provided
      if (ctaEmoji) {
        const emojiPath = resolve(process.cwd(), 'assets', 'emojis', `${ctaEmoji}.png`);
        if (existsSync(emojiPath)) {
          const ctaEmojiPath = resolve(tempDir, `temp_cta_emoji_${Date.now()}.mp4`);
          // Scale emoji to 100px and position close to the left of text
          await runFFmpeg({
            inputs: [
              { path: ctaFinalPath },
              { path: emojiPath },
            ],
            filterComplex: '[1:v]scale=100:100[emoji];[0:v][emoji]overlay=120:(H/2-50)[out]',
            outputs: [{
              path: ctaEmojiPath,
              options: ['-map', '[out]', '-map', '0:a?', '-c:v', 'libx264', '-preset', 'fast', '-crf', '23', '-c:a', 'copy'],
            }],
          });
          tempFiles.push(ctaEmojiPath);
          ctaFinalPath = ctaEmojiPath;
        }
      }

      // Add as final segment
      processedClips.push(ctaFinalPath);
    }

    // Concatenate all clips
    const concatOutput = audioPath
      ? resolve(tempDir, `temp_concat_${Date.now()}.mp4`)
      : outputPath;

    await concatenateClips(processedClips, concatOutput, { transition: 'fade', transitionDuration: 0.3 });

    if (audioPath) {
      tempFiles.push(concatOutput);
    }

    // Add ambient audio if provided
    if (audioPath && existsSync(audioPath)) {
      // Get video duration
      const videoProbe = await probe(concatOutput);
      const videoDuration = videoProbe.format.duration;

      // Mix audio with video
      await runFFmpeg({
        inputs: [
          { path: concatOutput },
          { path: audioPath, options: ['-stream_loop', '-1'] }, // Loop audio
        ],
        outputs: [{
          path: outputPath,
          options: [
            '-map', '0:v',
            '-map', '1:a',
            '-c:v', 'copy',
            '-c:a', 'aac',
            '-b:a', '128k',
            '-af', `volume=${audioVolume},afade=t=in:d=1,afade=t=out:st=${videoDuration - 1}:d=1`,
            '-t', String(videoDuration),
            '-shortest',
          ],
        }],
      });

      logger.debug({ audioPath, audioVolume }, 'Ambient audio added to Short');
    }

    logger.info({ outputPath, clipCount: clips.length }, 'Short created successfully');

  } finally {
    // Cleanup temp files
    for (const tempFile of tempFiles) {
      try {
        if (existsSync(tempFile)) {
          unlinkSync(tempFile);
        }
      } catch {
        // Ignore cleanup errors
      }
    }
  }
}

/**
 * Apply Ken Burns effect (slow zoom/pan) to an image
 */
export async function applyKenBurnsEffect(
  imagePath: string,
  outputPath: string,
  options: {
    duration: number;
    width?: number;
    height?: number;
    zoomStart?: number;
    zoomEnd?: number;
    direction?: 'zoom_in' | 'zoom_out' | 'pan_left' | 'pan_right' | 'pan_up' | 'pan_down';
    fps?: number;
  }
): Promise<void> {
  const {
    duration,
    width = 1920,
    height = 1080,
    zoomStart = 1.0,
    zoomEnd = 1.08,
    direction = 'zoom_in',
    fps = 30,
  } = options;

  const frames = Math.round(duration * fps);

  // Build zoompan filter based on direction
  let zoomFilter: string;

  switch (direction) {
    case 'zoom_in':
      // Zoom in from center
      zoomFilter = `zoompan=z='${zoomStart}+(${zoomEnd}-${zoomStart})*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`;
      break;
    case 'zoom_out':
      // Zoom out from center
      zoomFilter = `zoompan=z='${zoomEnd}-(${zoomEnd}-${zoomStart})*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`;
      break;
    case 'pan_left':
      // Pan from right to left
      zoomFilter = `zoompan=z='${zoomStart}':x='(iw-iw/zoom)*(1-on/${frames})':y='(ih-ih/zoom)/2':d=${frames}:s=${width}x${height}:fps=${fps}`;
      break;
    case 'pan_right':
      // Pan from left to right
      zoomFilter = `zoompan=z='${zoomStart}':x='(iw-iw/zoom)*on/${frames}':y='(ih-ih/zoom)/2':d=${frames}:s=${width}x${height}:fps=${fps}`;
      break;
    case 'pan_up':
      // Pan from bottom to top
      zoomFilter = `zoompan=z='${zoomStart}':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)*(1-on/${frames})':d=${frames}:s=${width}x${height}:fps=${fps}`;
      break;
    case 'pan_down':
      // Pan from top to bottom
      zoomFilter = `zoompan=z='${zoomStart}':x='(iw-iw/zoom)/2':y='(ih-ih/zoom)*on/${frames}':d=${frames}:s=${width}x${height}:fps=${fps}`;
      break;
    default:
      zoomFilter = `zoompan=z='${zoomStart}+(${zoomEnd}-${zoomStart})*on/${frames}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames}:s=${width}x${height}:fps=${fps}`;
  }

  // Scale image up first for better quality zoom
  const filterComplex = `scale=8000:-1,${zoomFilter},format=yuv420p`;

  await runFFmpeg({
    inputs: [
      { path: imagePath, options: ['-loop', '1'] },
    ],
    outputs: [{
      path: outputPath,
      options: [
        '-vf', filterComplex,
        '-t', String(duration),
        '-c:v', 'libx264',
        '-preset', 'medium',
        '-crf', '23',
        '-pix_fmt', 'yuv420p',
      ],
    }],
  });

  logger.debug({ imagePath, outputPath, duration, direction }, 'Ken Burns effect applied');
}

/**
 * Mix audio with ducking (reduce music volume when voice is present)
 * Includes fade in/out for clean video endings
 */
export async function mixAudioWithDucking(
  voicePath: string,
  musicPath: string,
  outputPath: string,
  options: {
    musicVolume?: number;
    duckingDb?: number;
    voiceVolume?: number;
    fadeInSeconds?: number;
    fadeOutSeconds?: number;
  } = {}
): Promise<void> {
  const {
    musicVolume = 0.15,
    duckingDb = -14,
    voiceVolume = 1.0,
    fadeInSeconds = 3,
    fadeOutSeconds = 5,
  } = options;

  // Get voice duration for fade calculations
  const voiceProbe = await probe(voicePath);
  const totalDuration = voiceProbe.format.duration;
  const fadeOutStart = Math.max(0, totalDuration - fadeOutSeconds);

  // Use sidechaincompress to duck music under voice
  // When voice is present, music volume reduces by duckingDb
  // Apply fade in/out to the final mix for clean ending
  const filterComplex = [
    `[1:a]volume=${musicVolume}[music]`,
    `[0:a]volume=${voiceVolume}[voice]`,
    `[music][voice]sidechaincompress=threshold=0.02:ratio=8:attack=50:release=500:level_sc=1[ducked]`,
    `[voice][ducked]amix=inputs=2:duration=first:dropout_transition=2,afade=t=in:st=0:d=${fadeInSeconds},afade=t=out:st=${fadeOutStart}:d=${fadeOutSeconds}[out]`,
  ].join(';');

  await runFFmpeg({
    inputs: [
      { path: voicePath },
      { path: musicPath, options: ['-stream_loop', '-1'] },
    ],
    filterComplex,
    outputs: [{
      path: outputPath,
      options: ['-map', '[out]', '-c:a', 'aac', '-b:a', '192k'],
    }],
  });

  logger.debug({ voicePath, musicPath, outputPath, musicVolume, fadeOutSeconds }, 'Audio mixed with ducking and fades');
}

/**
 * Apply video fade in/out to black
 */
export async function applyVideoFades(
  inputPath: string,
  outputPath: string,
  options: {
    fadeInSeconds?: number;
    fadeOutSeconds?: number;
    fadeToBlack?: boolean;
  } = {}
): Promise<void> {
  const {
    fadeInSeconds = 0,
    fadeOutSeconds = 3,
    fadeToBlack = true,
  } = options;

  // Get video duration
  const probeResult = await probe(inputPath);
  const duration = probeResult.format.duration;
  const fadeOutStart = Math.max(0, duration - fadeOutSeconds);

  const filterParts: string[] = [];

  if (fadeInSeconds > 0) {
    filterParts.push(`fade=t=in:st=0:d=${fadeInSeconds}`);
  }

  if (fadeOutSeconds > 0 && fadeToBlack) {
    filterParts.push(`fade=t=out:st=${fadeOutStart}:d=${fadeOutSeconds}`);
  }

  if (filterParts.length === 0) {
    // No fades, just copy
    const { copyFileSync } = await import('fs');
    copyFileSync(inputPath, outputPath);
    return;
  }

  await runFFmpeg({
    inputs: [{ path: inputPath }],
    outputs: [{
      path: outputPath,
      options: [
        '-vf', filterParts.join(','),
        '-c:v', 'libx264',
        '-preset', 'fast',
        '-crf', '18',
        '-c:a', 'copy',
      ],
    }],
  });

  logger.debug({ inputPath, outputPath, fadeOutSeconds }, 'Video fades applied');
}

/**
 * Concatenate audio files with optional crossfade
 */
export async function concatenateAudio(
  inputPaths: string[],
  outputPath: string,
  options: {
    crossfadeMs?: number;
  } = {}
): Promise<void> {
  const { crossfadeMs = 0 } = options;

  if (inputPaths.length === 0) {
    throw new Error('No audio files to concatenate');
  }

  if (inputPaths.length === 1) {
    const { copyFileSync } = await import('fs');
    copyFileSync(inputPaths[0], outputPath);
    return;
  }

  // Create concat file list
  const concatListPath = outputPath + '.txt';
  const concatContent = inputPaths.map(p => `file '${p}'`).join('\n');
  writeFileSync(concatListPath, concatContent);

  try {
    if (crossfadeMs > 0) {
      // With crossfade - need complex filter
      // For simplicity, just concatenate without crossfade for audio
      await runFFmpeg({
        inputs: [{ path: concatListPath, options: ['-f', 'concat', '-safe', '0'] }],
        outputs: [{
          path: outputPath,
          options: ['-c:a', 'libmp3lame', '-q:a', '2'],
        }],
      });
    } else {
      // Simple concatenation
      await runFFmpeg({
        inputs: [{ path: concatListPath, options: ['-f', 'concat', '-safe', '0'] }],
        outputs: [{
          path: outputPath,
          options: ['-c', 'copy'],
        }],
      });
    }
  } finally {
    try {
      unlinkSync(concatListPath);
    } catch {
      // Ignore cleanup errors
    }
  }

  logger.debug({ inputCount: inputPaths.length, outputPath }, 'Audio concatenated');
}

/**
 * Add crossfade transition between two videos
 */
export async function addCrossfade(
  video1Path: string,
  video2Path: string,
  outputPath: string,
  options: {
    crossfadeDuration?: number;
    transition?: 'fade' | 'fadeblack' | 'fadewhite' | 'dissolve';
  } = {}
): Promise<void> {
  const { crossfadeDuration = 1, transition = 'fade' } = options;

  // Get duration of first video
  const probe1 = await probe(video1Path);
  const duration1 = probe1.format.duration;
  const offset = duration1 - crossfadeDuration;

  const filterComplex = `[0:v][1:v]xfade=transition=${transition}:duration=${crossfadeDuration}:offset=${offset}[v]`;

  await runFFmpeg({
    inputs: [
      { path: video1Path },
      { path: video2Path },
    ],
    filterComplex,
    outputs: [{
      path: outputPath,
      options: ['-map', '[v]', '-c:v', 'libx264', '-preset', 'fast', '-crf', '23'],
    }],
  });

  logger.debug({ video1Path, video2Path, outputPath, crossfadeDuration }, 'Crossfade added');
}

/**
 * Burn subtitles/captions into video
 */
export async function burnSubtitles(
  videoPath: string,
  subtitlesPath: string,
  outputPath: string,
  options: {
    fontSize?: number;
    fontColor?: string;
    outlineColor?: string;
    outlineWidth?: number;
    position?: 'bottom' | 'center' | 'top';
    marginV?: number;
  } = {}
): Promise<void> {
  const {
    fontSize = 24,
    fontColor = '&HFFFFFF', // White in ASS format
    outlineColor = '&H000000', // Black
    outlineWidth = 2,
    position = 'bottom',
    marginV = 50,
  } = options;

  // Position alignment (ASS format: 1=left, 2=center, 3=right, add 4 for middle, add 8 for top)
  let alignment = 2; // Bottom center
  if (position === 'center') alignment = 5; // Middle center
  if (position === 'top') alignment = 8; // Top center

  // Escape path for FFmpeg
  const escapedPath = subtitlesPath.replace(/\\/g, '/').replace(/:/g, '\\:');

  const subtitleFilter = `subtitles='${escapedPath}':force_style='FontSize=${fontSize},PrimaryColour=${fontColor},OutlineColour=${outlineColor},BorderStyle=1,Outline=${outlineWidth},Shadow=1,Alignment=${alignment},MarginV=${marginV}'`;

  await runFFmpeg({
    inputs: [{ path: videoPath }],
    outputs: [{
      path: outputPath,
      options: ['-vf', subtitleFilter, '-c:a', 'copy'],
    }],
  });

  logger.debug({ videoPath, subtitlesPath, outputPath }, 'Subtitles burned in');
}

