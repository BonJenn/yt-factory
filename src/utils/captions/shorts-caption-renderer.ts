/**
 * Shorts Caption Renderer
 *
 * Generates ASS subtitles with proper safe areas for YouTube Shorts.
 * Supports one-word-at-a-time karaoke-style display with dynamic font sizing.
 */

import { writeFileSync } from 'fs';
import {
  SafeAreaConfig,
  CaptionFontConfig,
  CaptionAnimationConfig,
} from '../../core/blueprint/schema.js';
import { WordTiming } from '../../providers/interfaces/word-timing.js';

export interface CaptionRenderConfig {
  resolution: { width: number; height: number };
  safeArea: SafeAreaConfig;
  font: CaptionFontConfig;
  animation: CaptionAnimationConfig;
}

export interface CaptionSegment {
  segmentId: string;
  words: WordTiming[];
  text: string;
}

/**
 * Calculate safe area dimensions based on resolution and percentages
 */
export function calculateSafeArea(
  resolution: { width: number; height: number },
  safeArea: SafeAreaConfig
): {
  marginLeft: number;
  marginRight: number;
  marginTop: number;
  marginBottom: number;
  safeWidth: number;
  safeHeight: number;
  centerY: number;
} {
  const marginLeft = Math.round(resolution.width * (safeArea.leftPct / 100));
  const marginRight = Math.round(resolution.width * (safeArea.rightPct / 100));
  const marginTop = Math.round(resolution.height * (safeArea.topPct / 100));
  const marginBottom = Math.round(resolution.height * (safeArea.bottomPct / 100));

  const safeWidth = resolution.width - marginLeft - marginRight;
  const safeHeight = resolution.height - marginTop - marginBottom;
  const centerY = marginTop + safeHeight / 2;

  return {
    marginLeft,
    marginRight,
    marginTop,
    marginBottom,
    safeWidth,
    safeHeight,
    centerY,
  };
}

/**
 * Calculate optimal font size for a word to fit within safe area
 */
export function calculateFontSize(
  word: string,
  safeWidth: number,
  fontConfig: CaptionFontConfig
): number {
  const { minSize, maxSize, autoSize } = fontConfig;

  if (!autoSize) {
    return maxSize;
  }

  // Approximate character width as 0.6 * fontSize for bold fonts
  // This is a heuristic that works well for Montserrat ExtraBold
  const charWidthRatio = 0.55;

  // Calculate max font size that would fit the word
  const wordWidth = word.length * charWidthRatio;
  const maxFontForWord = Math.floor(safeWidth / wordWidth);

  // Clamp to configured range
  return Math.max(minSize, Math.min(maxSize, maxFontForWord));
}

/**
 * Format time in ASS format: H:MM:SS.CC (centiseconds)
 */
function formatASSTime(ms: number): string {
  const totalSeconds = ms / 1000;
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = Math.floor(totalSeconds % 60);
  const cs = Math.floor((totalSeconds % 1) * 100);

  return `${h}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}.${cs.toString().padStart(2, '0')}`;
}

/**
 * Generate ASS subtitle file for Shorts with one-word-at-a-time display
 */
export function generateASSCaptions(
  segments: CaptionSegment[],
  config: CaptionRenderConfig,
  outputPath: string
): void {
  const { resolution, safeArea, font, animation } = config;

  // Calculate safe area dimensions
  const safe = calculateSafeArea(resolution, safeArea);

  // ASS file header
  const header = `[Script Info]
Title: Shorts Captions
ScriptType: v4.00+
WrapStyle: 0
ScaledBorderAndShadow: yes
YCbCr Matrix: TV.709
PlayResX: ${resolution.width}
PlayResY: ${resolution.height}

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,${font.family},${font.maxSize},${font.color},${font.color},${font.outlineColor},&H00000000,-1,0,0,0,100,100,0,0,1,${font.outlineWidth},${font.shadowDepth},5,${safe.marginLeft},${safe.marginRight},0,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`;

  const dialogueLines: string[] = [];

  for (const segment of segments) {
    for (const wordTiming of segment.words) {
      const { word, startMs, endMs } = wordTiming;

      // Skip empty words
      if (!word.trim()) continue;

      // Calculate font size for this word
      const fontSize = calculateFontSize(word, safe.safeWidth, font);

      // Clean and uppercase the word for display
      const cleanWord = word.replace(/[.,!?;:'"]/g, '').toUpperCase();

      // Position override to center vertically in safe area
      // ASS uses bottom-left origin, so we need to calculate from bottom
      const verticalPos = Math.round(resolution.height - safe.centerY);

      // Build the text with override tags
      let text = `{\\fs${fontSize}\\pos(${Math.round(resolution.width / 2)},${Math.round(safe.centerY)})}`;

      // Add animation if enabled
      if (animation.enabled) {
        const scaleStart = animation.scaleIn;
        const fadeIn = animation.fadeInMs;
        const fadeOut = animation.fadeOutMs;
        const duration = endMs - startMs;

        // Scale animation: start bigger, animate to normal
        text = `{\\fs${fontSize}\\pos(${Math.round(resolution.width / 2)},${Math.round(safe.centerY)})`;

        if (scaleStart !== 100) {
          text += `\\t(0,${Math.min(fadeIn, duration / 2)},\\fscx100\\fscy100)\\fscx${scaleStart}\\fscy${scaleStart}`;
        }

        if (fadeIn > 0) {
          text += `\\fad(${fadeIn},${fadeOut})`;
        }

        text += '}';
      }

      text += cleanWord;

      // Create dialogue line
      const startTime = formatASSTime(startMs);
      const endTime = formatASSTime(endMs);

      dialogueLines.push(
        `Dialogue: 0,${startTime},${endTime},Default,,0,0,0,,${text}`
      );
    }
  }

  // Write the ASS file
  const content = header + dialogueLines.join('\n') + '\n';
  writeFileSync(outputPath, content);
}

/**
 * Generate VTT subtitle file as fallback/secondary output
 */
export function generateVTTCaptions(
  segments: CaptionSegment[],
  outputPath: string
): void {
  const lines: string[] = ['WEBVTT', ''];

  for (const segment of segments) {
    for (const wordTiming of segment.words) {
      const { word, startMs, endMs } = wordTiming;

      if (!word.trim()) continue;

      const cleanWord = word.replace(/[.,!?;:'"]/g, '').toUpperCase();

      const startTime = formatVTTTime(startMs);
      const endTime = formatVTTTime(endMs);

      lines.push(`${startTime} --> ${endTime}`);
      lines.push(cleanWord);
      lines.push('');
    }
  }

  writeFileSync(outputPath, lines.join('\n'));
}

function formatVTTTime(ms: number): string {
  const totalSeconds = ms / 1000;
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = Math.floor(totalSeconds % 60);
  const msec = Math.floor((totalSeconds % 1) * 1000);

  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}.${msec.toString().padStart(3, '0')}`;
}

/**
 * ShortsCaptionRenderer class for complete caption generation
 */
export class ShortsCaptionRenderer {
  private config: CaptionRenderConfig;

  constructor(config: CaptionRenderConfig) {
    this.config = config;
  }

  /**
   * Render captions to ASS format
   */
  renderASS(segments: CaptionSegment[], outputPath: string): void {
    generateASSCaptions(segments, this.config, outputPath);
  }

  /**
   * Render captions to VTT format
   */
  renderVTT(segments: CaptionSegment[], outputPath: string): void {
    generateVTTCaptions(segments, outputPath);
  }

  /**
   * Get safe area information
   */
  getSafeArea(): ReturnType<typeof calculateSafeArea> {
    return calculateSafeArea(this.config.resolution, this.config.safeArea);
  }

  /**
   * Calculate font size for a specific word
   */
  getFontSizeForWord(word: string): number {
    const safe = this.getSafeArea();
    return calculateFontSize(word, safe.safeWidth, this.config.font);
  }
}

export function createShortsCaptionRenderer(
  config: CaptionRenderConfig
): ShortsCaptionRenderer {
  return new ShortsCaptionRenderer(config);
}
