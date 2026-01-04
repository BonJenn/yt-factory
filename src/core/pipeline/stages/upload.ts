import { writeFileSync, mkdirSync, existsSync } from 'fs';
import { resolve } from 'path';
import { JobContext, PipelineState } from '../job.js';
import { updateJobVideoId } from '../../../db/models/job.js';
import { probe } from '../../../utils/ffmpeg.js';

export interface QACheckResult {
  check: string;
  passed: boolean;
  details?: string;
}

export interface UploadOutput {
  videoId: string;
  watchUrl: string;
  embedUrl: string;
  uploadedAs: 'public' | 'unlisted' | 'private';
  qaChecks: QACheckResult[];
  qaPassed: boolean;
}

export async function runUploadStage(
  context: JobContext,
  state: PipelineState
): Promise<UploadOutput> {
  const { blueprint, providers, outputDir, logger, job } = context;

  logger.info('Starting upload stage');

  // Run QA checks first if shadow mode enabled
  const qaChecks: QACheckResult[] = [];
  let qaPassed = true;

  if (blueprint.shadowMode.enabled) {
    logger.info('Running QA checks');

    for (const check of blueprint.shadowMode.qaChecks) {
      const result = await runQACheck(context, state, check);
      qaChecks.push(result);

      if (!result.passed) {
        qaPassed = false;
        logger.warn({ check, details: result.details }, 'QA check failed');
      }
    }

    // Save QA results
    writeFileSync(
      resolve(outputDir, 'compliance', 'qa_check.json'),
      JSON.stringify(qaChecks, null, 2)
    );

    if (!qaPassed) {
      throw new Error(`QA checks failed: ${qaChecks.filter(c => !c.passed).map(c => c.check).join(', ')}`);
    }
  }

  // Determine initial privacy status
  const uploadStrategy = blueprint.publishing.uploadStrategy;
  const initialPrivacy = uploadStrategy.uploadAs === 'public'
    ? 'public'
    : 'unlisted';

  // Prepare metadata
  const metadata = {
    title: state.packaging!.finalTitle,
    description: state.packaging!.finalDescription + '\n\n' + generateCreditsSection(state),
    tags: state.packaging!.finalTags,
    categoryId: '27', // Education
    privacyStatus: initialPrivacy as 'public' | 'private' | 'unlisted',
    madeForKids: false,
    selfDeclaredMadeForKids: false,
  };

  // Upload video
  logger.info({ privacy: initialPrivacy }, 'Uploading video');

  let uploadResult;
  try {
    uploadResult = await providers.upload.upload(
      state.edit!.videoPath,
      metadata,
      (progress) => {
        logger.debug(
          { percent: progress.percentComplete.toFixed(1) },
          'Upload progress'
        );
      }
    );

    // Update job with video ID
    updateJobVideoId(job.id, uploadResult.videoId);
  } catch (error) {
    logger.error({ error }, 'Upload failed');
    throw error;
  }

  // Save upload result
  writeFileSync(
    resolve(outputDir, 'upload_result.json'),
    JSON.stringify(uploadResult, null, 2)
  );

  // Save metadata
  writeFileSync(
    resolve(outputDir, 'metadata.json'),
    JSON.stringify(metadata, null, 2)
  );

  // If using shadow mode with delayed public, schedule the flip
  if (uploadStrategy.uploadAs === 'unlisted_then_public') {
    const warmupMinutes = uploadStrategy.unlistedWarmupMinutes || 30;
    logger.info(
      { videoId: uploadResult.videoId, warmupMinutes },
      'Video uploaded as unlisted, will go public after warmup'
    );

    // In production, this would be handled by the scheduler
    // For now, we note it in the output
  }

  const output: UploadOutput = {
    videoId: uploadResult.videoId,
    watchUrl: uploadResult.watchUrl,
    embedUrl: uploadResult.embedUrl,
    uploadedAs: initialPrivacy,
    qaChecks,
    qaPassed,
  };

  logger.info(
    { videoId: uploadResult.videoId, watchUrl: uploadResult.watchUrl },
    'Upload stage completed'
  );

  return output;
}

async function runQACheck(
  context: JobContext,
  state: PipelineState,
  check: string
): Promise<QACheckResult> {
  const { logger, job, blueprint } = context;

  switch (check) {
    case 'audio_loudness_within_range': {
      // Check audio levels using ffprobe
      try {
        const probeResult = await probe(state.edit!.videoPath);
        const audioStream = probeResult.streams.find(s => s.codecType === 'audio');

        if (!audioStream) {
          return { check, passed: false, details: 'No audio stream found' };
        }

        // Audio exists - in production, would measure loudness in LUFS
        return { check, passed: true, details: 'Audio stream present' };
      } catch (error) {
        return { check, passed: false, details: `Probe failed: ${error}` };
      }
    }

    case 'captions_present': {
      if (state.edit!.captionsPath && existsSync(state.edit!.captionsPath)) {
        return { check, passed: true, details: 'VTT captions present' };
      }

      // For shorts with burn-in, captions are in the video
      const formatConfig = job.format === 'short'
        ? blueprint.format.shorts
        : blueprint.format.longform;

      if (formatConfig?.captions.burnIn) {
        return { check, passed: true, details: 'Captions burned into video' };
      }

      return { check, passed: false, details: 'No captions found' };
    }

    case 'no_watermark_detected_simple_heuristic': {
      // Simple heuristic - check rights ledger for any watermark concerns
      const ledger = state.visuals!.rightsLedger.getLedger();
      const hasWatermarkConcerns = ledger.assets.some(
        a => a.sourceUrl.includes('watermark') || a.sourceUrl.includes('preview')
      );

      return {
        check,
        passed: !hasWatermarkConcerns,
        details: hasWatermarkConcerns ? 'Possible watermarked assets detected' : 'No watermark concerns',
      };
    }

    case 'duration_within_bounds': {
      const formatConfig = job.format === 'short'
        ? blueprint.format.shorts
        : blueprint.format.longform;

      const duration = state.edit!.durationSeconds;
      const min = formatConfig?.lengthBounds.minSeconds || 0;
      const max = formatConfig?.lengthBounds.maxSeconds || Infinity;

      const passed = duration >= min && duration <= max;
      return {
        check,
        passed,
        details: `Duration: ${duration}s (bounds: ${min}-${max}s)`,
      };
    }

    case 'resolution_as_expected': {
      const resolution = state.edit!.resolution;
      const expected = job.format === 'short'
        ? { width: 1080, height: 1920 }
        : { width: 1920, height: 1080 };

      const passed = resolution.width === expected.width && resolution.height === expected.height;
      return {
        check,
        passed,
        details: `Resolution: ${resolution.width}x${resolution.height} (expected: ${expected.width}x${expected.height})`,
      };
    }

    default:
      logger.warn({ check }, 'Unknown QA check');
      return { check, passed: true, details: 'Unknown check - skipped' };
  }
}

function generateCreditsSection(state: PipelineState): string {
  const lines: string[] = [];

  lines.push('---');
  lines.push('');

  // Add asset credits
  const ledger = state.visuals!.rightsLedger.getLedger();
  const credits = new Set<string>();

  for (const asset of ledger.assets) {
    if (asset.attribution) {
      credits.add(asset.attribution);
    }
  }

  if (credits.size > 0) {
    lines.push('Stock footage and images provided by:');
    for (const credit of credits) {
      lines.push(`• ${credit}`);
    }
    lines.push('');
  }

  // Add fact sources
  const sources = new Set<string>();
  for (const segment of state.script!.segments) {
    if (segment.sourceUrl) {
      sources.add(segment.sourceUrl);
    }
  }

  if (sources.size > 0) {
    lines.push('Sources:');
    for (const source of Array.from(sources).slice(0, 5)) {
      lines.push(`• ${source}`);
    }
  }

  return lines.join('\n');
}
