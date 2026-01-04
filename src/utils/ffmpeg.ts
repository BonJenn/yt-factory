import { spawn, ChildProcess } from 'child_process';
import { loadConfig } from './config.js';
import { logger } from './logger.js';
import { existsSync, mkdirSync } from 'fs';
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

export async function generateThumbnail(
  videoPath: string,
  outputPath: string,
  timeSeconds: number = 0
): Promise<void> {
  await runFFmpeg({
    inputs: [{ path: videoPath, options: ['-ss', timeSeconds.toString()] }],
    outputs: [{
      path: outputPath,
      options: ['-vframes', '1', '-q:v', '2'],
    }],
  });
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
