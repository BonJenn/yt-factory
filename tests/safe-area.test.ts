/**
 * Unit tests for Safe Area Layout System
 */

import { describe, it, expect } from 'vitest';
import {
  calculateSafeArea,
  calculateFontSize,
} from '../src/utils/captions/shorts-caption-renderer.js';
import { SafeAreaConfig, CaptionFontConfig } from '../src/core/blueprint/schema.js';

describe('Safe Area Calculations', () => {
  const defaultSafeArea: SafeAreaConfig = {
    leftPct: 10,
    rightPct: 10,
    topPct: 12,
    bottomPct: 12,
  };

  describe('calculateSafeArea', () => {
    it('should calculate correct margins for Shorts resolution', () => {
      const resolution = { width: 1080, height: 1920 };
      const result = calculateSafeArea(resolution, defaultSafeArea);

      expect(result.marginLeft).toBe(108); // 10% of 1080
      expect(result.marginRight).toBe(108);
      expect(result.marginTop).toBe(230); // 12% of 1920
      expect(result.marginBottom).toBe(230);
    });

    it('should calculate correct safe width', () => {
      const resolution = { width: 1080, height: 1920 };
      const result = calculateSafeArea(resolution, defaultSafeArea);

      // Safe width = 1080 - 108 - 108 = 864
      expect(result.safeWidth).toBe(864);
    });

    it('should calculate correct safe height', () => {
      const resolution = { width: 1080, height: 1920 };
      const result = calculateSafeArea(resolution, defaultSafeArea);

      // Safe height = 1920 - 230 - 230 = 1460
      expect(result.safeHeight).toBe(1460);
    });

    it('should calculate correct center Y position', () => {
      const resolution = { width: 1080, height: 1920 };
      const result = calculateSafeArea(resolution, defaultSafeArea);

      // Center Y = marginTop + safeHeight / 2 = 230 + 730 = 960
      expect(result.centerY).toBe(960);
    });

    it('should handle landscape resolution', () => {
      const resolution = { width: 1920, height: 1080 };
      const result = calculateSafeArea(resolution, defaultSafeArea);

      expect(result.marginLeft).toBe(192); // 10% of 1920
      expect(result.marginTop).toBe(130); // 12% of 1080 (rounded)
      expect(result.safeWidth).toBe(1536); // 1920 - 192 - 192
    });

    it('should handle asymmetric safe areas', () => {
      const asymmetricSafeArea: SafeAreaConfig = {
        leftPct: 5,
        rightPct: 15,
        topPct: 8,
        bottomPct: 20,
      };
      const resolution = { width: 1080, height: 1920 };
      const result = calculateSafeArea(resolution, asymmetricSafeArea);

      expect(result.marginLeft).toBe(54); // 5% of 1080
      expect(result.marginRight).toBe(162); // 15% of 1080
      expect(result.marginTop).toBe(154); // 8% of 1920 (rounded)
      expect(result.marginBottom).toBe(384); // 20% of 1920
    });

    it('should never produce negative safe dimensions', () => {
      const extremeSafeArea: SafeAreaConfig = {
        leftPct: 40,
        rightPct: 40,
        topPct: 40,
        bottomPct: 40,
      };
      const resolution = { width: 1080, height: 1920 };
      const result = calculateSafeArea(resolution, extremeSafeArea);

      expect(result.safeWidth).toBeGreaterThan(0);
      expect(result.safeHeight).toBeGreaterThan(0);
    });
  });

  describe('calculateFontSize', () => {
    const defaultFontConfig: CaptionFontConfig = {
      family: 'Montserrat ExtraBold',
      minSize: 48,
      maxSize: 96,
      autoSize: true,
      color: '&H00FFFF&',
      outlineColor: '&HFFFFFF&',
      outlineWidth: 5,
      shadowDepth: 0,
    };

    it('should return maxSize for short words', () => {
      const safeWidth = 864;
      const fontSize = calculateFontSize('HI', safeWidth, defaultFontConfig);

      expect(fontSize).toBe(96); // Should be capped at maxSize
    });

    it('should return smaller size for long words', () => {
      const safeWidth = 400; // Narrower safe area to force smaller font
      const fontSize = calculateFontSize('EXTRAORDINARY', safeWidth, defaultFontConfig);

      // Long word should get smaller font
      expect(fontSize).toBeLessThan(96);
      expect(fontSize).toBeGreaterThanOrEqual(48);
    });

    it('should return minSize for very long words', () => {
      const safeWidth = 400; // Narrow safe area
      const fontSize = calculateFontSize('SUPERCALIFRAGILISTICEXPIALIDOCIOUS', safeWidth, defaultFontConfig);

      expect(fontSize).toBe(48); // Should be clamped to minSize
    });

    it('should return maxSize when autoSize is disabled', () => {
      const noAutoSizeConfig: CaptionFontConfig = {
        ...defaultFontConfig,
        autoSize: false,
      };
      const fontSize = calculateFontSize('EXTRAORDINARY', 864, noAutoSizeConfig);

      expect(fontSize).toBe(96); // Always maxSize when autoSize is off
    });

    it('should handle single character words', () => {
      const safeWidth = 864;
      const fontSize = calculateFontSize('I', safeWidth, defaultFontConfig);

      expect(fontSize).toBe(96); // Single char should fit at max size
    });

    it('should ensure font never exceeds safe area width', () => {
      const safeWidth = 500;
      const word = 'TARDIGRADE';
      const fontSize = calculateFontSize(word, safeWidth, defaultFontConfig);

      // Approximate check: fontSize * word.length * charWidthRatio <= safeWidth
      const charWidthRatio = 0.55;
      const estimatedWidth = fontSize * word.length * charWidthRatio;

      expect(estimatedWidth).toBeLessThanOrEqual(safeWidth * 1.1); // Allow 10% tolerance
    });
  });
});
