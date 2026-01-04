import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import { JobContext, PipelineState } from '../job.js';
import { runFFmpeg, probe, addKenBurnsEffect } from '../../../utils/ffmpeg.js';
import {
  createShortsCaptionRenderer,
  ShortsCaptionRenderer,
  CaptionSegment,
  CaptionRenderConfig,
} from '../../../utils/captions/shorts-caption-renderer.js';
import {
  WordTimingProvider,
  WordTimingResult,
  WordTiming,
  generateEvenSplitTimings,
  normalizeWordTimings,
} from '../../../providers/interfaces/word-timing.js';
import { createWhisperWordTimingProvider } from '../../../providers/word-timing/whisper.js';
import { createEvenSplitWordTimingProvider } from '../../../providers/word-timing/even-split.js';
import {
  SafeAreaConfig,
  CaptionFontConfig,
  CaptionAnimationConfig,
  WordTimingConfig,
  CaptionsConfig,
} from '../../blueprint/schema.js';

export interface EditOutput {
  videoPath: string;
  captionsPath?: string;
  captionsAssPath?: string;
  durationSeconds: number;
  resolution: { width: number; height: number };
}

// Default configs
const DEFAULT_SAFE_AREA: SafeAreaConfig = {
  leftPct: 10,
  rightPct: 10,
  topPct: 12,
  bottomPct: 12,
};

const DEFAULT_FONT_CONFIG: CaptionFontConfig = {
  family: 'Montserrat ExtraBold',
  minSize: 48,
  maxSize: 96,
  autoSize: true,
  color: '&H00FFFF&',
  outlineColor: '&HFFFFFF&',
  outlineWidth: 5,
  shadowDepth: 0,
};

const DEFAULT_ANIMATION_CONFIG: CaptionAnimationConfig = {
  enabled: false,
  scaleIn: 105,
  fadeInMs: 50,
  fadeOutMs: 50,
};

const DEFAULT_WORD_TIMING_CONFIG: WordTimingConfig = {
  provider: 'whisper',
  minWordDurationMs: 80,
  mergeShortWords: true,
  shortWordThreshold: 2,
  syncOffsetMs: -50,
};

export async function runEditStage(
  context: JobContext,
  state: PipelineState
): Promise<EditOutput> {
  const { blueprint, providers, outputDir, logger, job } = context;

  logger.info('Starting edit stage');

  const formatConfig = job.format === 'short'
    ? blueprint.format.shorts
    : blueprint.format.longform;

  // Determine resolution
  const resolution = job.format === 'short'
    ? { width: 1080, height: 1920 }
    : { width: 1920, height: 1080 };

  // Prepare intermediate files
  const tempDir = resolve(outputDir, 'temp');
  mkdirSync(tempDir, { recursive: true });

  // Step 1: Process visual segments into clips
  const clipPaths: string[] = [];

  for (let i = 0; i < state.visuals!.segments.length; i++) {
    const visualSeg = state.visuals!.segments[i];
    const ttsSeg = state.tts!.segments.find((t) => t.segmentId === visualSeg.segmentId);

    if (!ttsSeg) continue;

    const clipPath = resolve(tempDir, `clip_${i}.mp4`);

    if (visualSeg.assets.length === 0) {
      // Generate placeholder clip with TTS audio
      await generatePlaceholderClip(clipPath, ttsSeg.durationSeconds, resolution, ttsSeg.audioPath);
    } else {
      // Process assets into a single clip with audio
      await processSegmentClip(
        visualSeg.assets,
        ttsSeg.audioPath,
        clipPath,
        ttsSeg.durationSeconds,
        resolution
      );
    }

    clipPaths.push(clipPath);
  }

  // Step 2: Concatenate all clips
  const rawVideoPath = resolve(tempDir, 'raw_video.mp4');
  await concatenateClips(clipPaths, rawVideoPath);

  // Step 3: Add background music
  const musicConfig = formatConfig?.music;
  let withMusicPath = rawVideoPath;

  if (musicConfig?.mode === 'royalty_free') {
    const track = await providers.music.getRandomTrack({
      mood: musicConfig.vibe,
    });

    if (track) {
      withMusicPath = resolve(tempDir, 'with_music.mp4');
      await providers.music.mixWithVideo({
        track,
        videoPath: rawVideoPath,
        outputPath: withMusicPath,
        volume: 0.2,
        duckingDb: musicConfig.duckingDb || 10,
        fadeInMs: 1000,
        fadeOutMs: 2000,
        loopToFit: true,
      });
    }
  }

  // Step 4: Generate captions with word-level timing
  const captionsConfig = formatConfig?.captions;
  let finalVideoPath = withMusicPath;
  let captionsPath: string | undefined;
  let captionsAssPath: string | undefined;

  if (captionsConfig) {
    // Get word-level timings for each segment
    const captionSegments = await generateCaptionSegments(
      state.tts!.segments,
      state.script!.segments,
      captionsConfig.wordTiming || DEFAULT_WORD_TIMING_CONFIG,
      logger
    );

    // Create caption renderer with safe area config
    const renderConfig: CaptionRenderConfig = {
      resolution,
      safeArea: captionsConfig.safeArea || DEFAULT_SAFE_AREA,
      font: captionsConfig.font || DEFAULT_FONT_CONFIG,
      animation: captionsConfig.animation || DEFAULT_ANIMATION_CONFIG,
    };

    const renderer = createShortsCaptionRenderer(renderConfig);

    // Generate ASS captions (primary for Shorts)
    if (captionsConfig.outputAss !== false) {
      captionsAssPath = resolve(outputDir, 'captions.ass');
      renderer.renderASS(captionSegments, captionsAssPath);
      logger.debug('Generated ASS captions');
    }

    // Generate VTT captions (for accessibility/YouTube)
    if (captionsConfig.outputVtt !== false) {
      captionsPath = resolve(outputDir, 'captions.vtt');
      renderer.renderVTT(captionSegments, captionsPath);
      logger.debug('Generated VTT captions');
    }

    // Burn in captions if required
    if (captionsConfig.burnIn) {
      finalVideoPath = resolve(tempDir, 'with_captions.mp4');

      // Use ASS for burn-in (better styling support)
      const burnInPath = captionsAssPath || captionsPath;
      if (burnInPath) {
        await burnInCaptionsASS(
          withMusicPath,
          burnInPath,
          finalVideoPath,
          job.format === 'short',
          renderConfig
        );
      }
    }
  }

  // Step 5: Final output
  const outputVideoPath = resolve(outputDir, 'final.mp4');

  // Copy or encode to final location
  await runFFmpeg({
    inputs: [{ path: finalVideoPath }],
    outputs: [{
      path: outputVideoPath,
      options: [
        '-c:v', 'libx264',
        '-preset', 'medium',
        '-crf', '23',
        '-c:a', 'aac',
        '-b:a', '192k',
        '-pix_fmt', 'yuv420p',
        '-movflags', '+faststart',
      ],
    }],
  });

  // Get final duration
  const probeResult = await probe(outputVideoPath);

  const output: EditOutput = {
    videoPath: outputVideoPath,
    captionsPath,
    captionsAssPath,
    durationSeconds: probeResult.format.duration,
    resolution,
  };

  // Track encoding cost (rough estimate based on duration)
  context.costTracker.record('encoding', probeResult.format.duration * 0.001, 'seconds', probeResult.format.duration);

  logger.info(
    { duration: probeResult.format.duration, resolution },
    'Edit stage completed'
  );

  return output;
}

/**
 * Generate caption segments with word-level timing
 */
async function generateCaptionSegments(
  ttsSegments: Array<{ segmentId: string; durationSeconds: number; text: string; audioPath: string }>,
  scriptSegments: Array<{ id: string; text: string }>,
  wordTimingConfig: WordTimingConfig,
  logger: { debug: (msg: string | object, ...args: unknown[]) => void; warn: (msg: string | object, ...args: unknown[]) => void }
): Promise<CaptionSegment[]> {
  const captionSegments: CaptionSegment[] = [];

  // Initialize word timing provider based on config
  let wordTimingProvider: WordTimingProvider;

  switch (wordTimingConfig.provider) {
    case 'whisper':
      wordTimingProvider = createWhisperWordTimingProvider();
      break;
    case 'even_split':
    default:
      wordTimingProvider = createEvenSplitWordTimingProvider();
  }

  // Check if provider is available
  const available = await wordTimingProvider.isAvailable();
  if (!available && wordTimingConfig.provider !== 'even_split') {
    logger.warn(`Word timing provider '${wordTimingConfig.provider}' not available, falling back to even_split`);
    wordTimingProvider = createEvenSplitWordTimingProvider();
  }

  let cumulativeTimeMs = 0;

  for (const ttsSeg of ttsSegments) {
    const scriptSeg = scriptSegments.find((s) => s.id === ttsSeg.segmentId);
    const text = scriptSeg?.text || ttsSeg.text;

    try {
      // Get word-level timings
      const timingResult = await wordTimingProvider.getWordTimings(
        ttsSeg.audioPath,
        text,
        {
          minWordDurationMs: wordTimingConfig.minWordDurationMs,
          mergeShortWords: wordTimingConfig.mergeShortWords,
          shortWordThreshold: wordTimingConfig.shortWordThreshold,
          syncOffsetMs: wordTimingConfig.syncOffsetMs,
        }
      );

      // Offset all timings by cumulative time
      const offsetWords: WordTiming[] = timingResult.words.map((w) => ({
        ...w,
        startMs: w.startMs + cumulativeTimeMs,
        endMs: w.endMs + cumulativeTimeMs,
      }));

      captionSegments.push({
        segmentId: ttsSeg.segmentId,
        words: offsetWords,
        text,
      });

      logger.debug({
        segmentId: ttsSeg.segmentId,
        wordCount: offsetWords.length,
        provider: timingResult.provider,
      });
    } catch (error) {
      // Fallback to even split
      logger.warn({ segmentId: ttsSeg.segmentId, error }, 'Word timing failed, using even split');

      const fallbackResult = generateEvenSplitTimings(
        text,
        ttsSeg.durationSeconds * 1000,
        {
          syncOffsetMs: wordTimingConfig.syncOffsetMs,
        }
      );

      const offsetWords: WordTiming[] = fallbackResult.words.map((w) => ({
        ...w,
        startMs: w.startMs + cumulativeTimeMs,
        endMs: w.endMs + cumulativeTimeMs,
      }));

      captionSegments.push({
        segmentId: ttsSeg.segmentId,
        words: offsetWords,
        text,
      });
    }

    cumulativeTimeMs += ttsSeg.durationSeconds * 1000;
  }

  return captionSegments;
}

async function generatePlaceholderClip(
  outputPath: string,
  durationSeconds: number,
  resolution: { width: number; height: number },
  audioPath?: string
): Promise<void> {
  // Generate a simple colored placeholder with audio if provided
  const inputs: Array<{ path: string; options?: string[] }> = [{
    path: `color=c=0x1a1a2e:s=${resolution.width}x${resolution.height}:d=${durationSeconds}`,
    options: ['-f', 'lavfi'],
  }];

  const outputOptions: string[] = [
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-t', String(durationSeconds),
  ];

  if (audioPath) {
    // Add the audio input
    inputs.push({ path: audioPath });
    outputOptions.push('-c:a', 'aac');
  } else {
    // Add silent audio for concatenation compatibility
    inputs.push({
      path: `anullsrc=channel_layout=stereo:sample_rate=48000`,
      options: ['-f', 'lavfi'],
    });
    outputOptions.push('-c:a', 'aac', '-shortest');
  }

  await runFFmpeg({
    inputs,
    outputs: [{
      path: outputPath,
      options: outputOptions,
    }],
  });
}

async function processSegmentClip(
  assets: Array<{ localPath: string; type: string; startTime: number; endTime: number }>,
  audioPath: string,
  outputPath: string,
  targetDuration: number,
  resolution: { width: number; height: number }
): Promise<void> {
  const tempClips: string[] = [];
  const tempDir = resolve(outputPath, '..', 'seg_temp');
  mkdirSync(tempDir, { recursive: true });

  // Process each asset
  for (let i = 0; i < assets.length; i++) {
    const asset = assets[i];
    const clipDuration = asset.endTime - asset.startTime;
    const tempClipPath = resolve(tempDir, `asset_${i}.mp4`);

    if (asset.type === 'image') {
      // Apply Ken Burns effect to images
      await addKenBurnsEffect(
        asset.localPath,
        tempClipPath,
        clipDuration,
        { width: resolution.width, height: resolution.height }
      );
    } else {
      // Trim and scale video
      await runFFmpeg({
        inputs: [{ path: asset.localPath }],
        outputs: [{
          path: tempClipPath,
          options: [
            '-vf', `scale=${resolution.width}:${resolution.height}:force_original_aspect_ratio=decrease,pad=${resolution.width}:${resolution.height}:(ow-iw)/2:(oh-ih)/2`,
            '-t', String(clipDuration),
            '-an', // Remove audio
          ],
        }],
      });
    }

    tempClips.push(tempClipPath);
  }

  // Concatenate visual clips
  if (tempClips.length > 0) {
    const visualConcatPath = resolve(tempDir, 'visual_concat.mp4');
    await concatenateClips(tempClips, visualConcatPath);

    // Get video and audio durations
    const videoInfo = await probe(visualConcatPath);
    const videoDuration = videoInfo.format.duration || 0;

    const audioInfo = await probe(audioPath);
    const audioDuration = audioInfo.format.duration || targetDuration;

    // Always ensure video matches or exceeds audio duration
    let finalVisualPath = visualConcatPath;
    if (videoDuration < audioDuration - 0.1) {  // 0.1s tolerance
      const loopedPath = resolve(tempDir, 'visual_looped.mp4');

      // Calculate how many loops needed (add 1 extra to be safe)
      const loopCount = Math.ceil(audioDuration / Math.max(videoDuration, 0.5)) + 1;

      await runFFmpeg({
        inputs: [{
          path: visualConcatPath,
          options: ['-stream_loop', String(loopCount)]
        }],
        outputs: [{
          path: loopedPath,
          options: [
            '-t', String(audioDuration + 0.5),  // Slightly longer than audio
            '-c:v', 'libx264',
            '-preset', 'fast',
            '-crf', '23',
            '-pix_fmt', 'yuv420p',
            '-an',
          ],
        }],
      });
      finalVisualPath = loopedPath;
    }

    // Combine with audio - use audio duration as the master
    await runFFmpeg({
      inputs: [
        { path: finalVisualPath },
        { path: audioPath },
      ],
      outputs: [{
        path: outputPath,
        options: [
          '-t', String(audioDuration),  // Exact audio duration
          '-c:v', 'libx264',
          '-preset', 'fast',
          '-crf', '23',
          '-c:a', 'aac',
          '-pix_fmt', 'yuv420p',
        ],
      }],
    });
  }
}

async function concatenateClips(clipPaths: string[], outputPath: string): Promise<void> {
  if (clipPaths.length === 0) return;

  const tempDir = dirname(outputPath);

  // First, normalize all clips to 30fps to prevent frame rate mismatch issues
  const normalizedPaths: string[] = [];

  for (let i = 0; i < clipPaths.length; i++) {
    const normalizedPath = resolve(tempDir, `norm_${i}.mp4`);

    await runFFmpeg({
      inputs: [{ path: clipPaths[i] }],
      outputs: [{
        path: normalizedPath,
        options: [
          '-r', '30',
          '-c:v', 'libx264',
          '-preset', 'fast',
          '-crf', '23',
          '-c:a', 'aac',
          '-pix_fmt', 'yuv420p',
        ],
      }],
    });

    normalizedPaths.push(normalizedPath);
  }

  if (normalizedPaths.length === 1) {
    await runFFmpeg({
      inputs: [{ path: normalizedPaths[0] }],
      outputs: [{ path: outputPath, options: ['-c', 'copy'] }],
    });
    return;
  }

  // Create concat file with normalized clips
  const concatListPath = outputPath.replace('.mp4', '_list.txt');
  const listContent = normalizedPaths.map((p) => `file '${p}'`).join('\n');
  writeFileSync(concatListPath, listContent);

  // Now concat with copy since all clips have same format
  await runFFmpeg({
    inputs: [{ path: concatListPath, options: ['-f', 'concat', '-safe', '0'] }],
    outputs: [{
      path: outputPath,
      options: ['-c', 'copy'],
    }],
  });
}

/**
 * Burn in ASS captions using FFmpeg subtitles filter
 */
async function burnInCaptionsASS(
  videoPath: string,
  captionsPath: string,
  outputPath: string,
  isShorts: boolean,
  config: CaptionRenderConfig
): Promise<void> {
  // Escape path for FFmpeg (handle colons and backslashes)
  const escapedPath = captionsPath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "'\\''");

  // For ASS files, we can use them directly
  // For VTT, we use the force_style to override
  const isASS = captionsPath.endsWith('.ass');

  let filterString: string;

  if (isASS) {
    // Use ASS file directly (already has styling)
    filterString = `ass='${escapedPath}'`;
  } else {
    // VTT with force_style override
    const { font, safeArea } = config;
    const marginL = Math.round(config.resolution.width * (safeArea.leftPct / 100));
    const marginR = Math.round(config.resolution.width * (safeArea.rightPct / 100));

    const forceStyle = [
      `FontSize=${font.maxSize}`,
      `Fontname=${font.family}`,
      'Bold=-1',
      `PrimaryColour=${font.color}`,
      `SecondaryColour=${font.color}`,
      `OutlineColour=${font.outlineColor}`,
      '&H00000000',
      `Outline=${font.outlineWidth}`,
      `Shadow=${font.shadowDepth}`,
      'Alignment=5', // Middle center
      `MarginL=${marginL}`,
      `MarginR=${marginR}`,
      'MarginV=0',
    ].join(',');

    filterString = `subtitles='${escapedPath}':force_style='${forceStyle}'`;
  }

  await runFFmpeg({
    inputs: [{ path: videoPath }],
    outputs: [{
      path: outputPath,
      options: [
        '-vf', filterString,
        '-c:a', 'copy',
      ],
    }],
  });
}
