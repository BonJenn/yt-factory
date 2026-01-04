/**
 * Unit tests for Word Timing Normalization
 */

import { describe, it, expect } from 'vitest';
import {
  normalizeWordTimings,
  generateEvenSplitTimings,
  WordTiming,
} from '../src/providers/interfaces/word-timing.js';

describe('Word Timing Normalization', () => {
  describe('normalizeWordTimings', () => {
    it('should clamp negative start times to 0', () => {
      const words: WordTiming[] = [
        { word: 'Hello', startMs: -100, endMs: 200 },
        { word: 'World', startMs: 200, endMs: 500 },
      ];

      const result = normalizeWordTimings(words, { syncOffsetMs: 0 });

      expect(result[0].startMs).toBe(0);
      expect(result[0].endMs).toBeGreaterThan(0);
    });

    it('should ensure monotonically increasing start times', () => {
      const words: WordTiming[] = [
        { word: 'First', startMs: 0, endMs: 200 },
        { word: 'Second', startMs: 100, endMs: 300 }, // Overlaps with first
        { word: 'Third', startMs: 300, endMs: 500 },
      ];

      const result = normalizeWordTimings(words, { syncOffsetMs: 0 });

      for (let i = 1; i < result.length; i++) {
        expect(result[i].startMs).toBeGreaterThanOrEqual(result[i - 1].endMs);
      }
    });

    it('should enforce minimum word duration', () => {
      const words: WordTiming[] = [
        { word: 'Quick', startMs: 0, endMs: 10 }, // Too short
        { word: 'Normal', startMs: 100, endMs: 300 },
      ];

      const result = normalizeWordTimings(words, { minWordDurationMs: 80 });

      const duration = result[0].endMs - result[0].startMs;
      expect(duration).toBeGreaterThanOrEqual(80);
    });

    it('should apply sync offset correctly', () => {
      const words: WordTiming[] = [
        { word: 'Test', startMs: 100, endMs: 300 },
      ];

      const result = normalizeWordTimings(words, { syncOffsetMs: -50 });

      expect(result[0].startMs).toBe(50); // 100 - 50
    });

    it('should merge short words when enabled', () => {
      const words: WordTiming[] = [
        { word: 'Hello', startMs: 0, endMs: 200 },
        { word: 'a', startMs: 200, endMs: 250 }, // Very short word
        { word: 'World', startMs: 250, endMs: 500 },
      ];

      const result = normalizeWordTimings(words, {
        mergeShortWords: true,
        shortWordThreshold: 2,
      });

      // 'a' should be merged with 'Hello'
      expect(result.length).toBeLessThan(words.length);
      expect(result[0].word).toContain('Hello');
      expect(result[0].word).toContain('a');
    });

    it('should not merge short words when disabled', () => {
      const words: WordTiming[] = [
        { word: 'Hello', startMs: 0, endMs: 200 },
        { word: 'a', startMs: 250, endMs: 350 }, // Gap prevents merging anyway
        { word: 'World', startMs: 350, endMs: 500 },
      ];

      const result = normalizeWordTimings(words, {
        mergeShortWords: false,
      });

      expect(result.length).toBe(words.length);
    });

    it('should handle empty input', () => {
      const result = normalizeWordTimings([]);
      expect(result).toEqual([]);
    });

    it('should preserve word confidence scores', () => {
      const words: WordTiming[] = [
        { word: 'Test', startMs: 0, endMs: 200, confidence: 0.95 },
      ];

      const result = normalizeWordTimings(words);

      expect(result[0].confidence).toBe(0.95);
    });
  });

  describe('generateEvenSplitTimings', () => {
    it('should split text evenly across duration', () => {
      const result = generateEvenSplitTimings('Hello World', 1000);

      expect(result.words.length).toBe(2);
      expect(result.words[0].word).toBe('Hello');
      expect(result.words[1].word).toBe('World');

      // Each word should take 500ms
      expect(result.words[0].endMs - result.words[0].startMs).toBe(500);
      expect(result.words[1].endMs - result.words[1].startMs).toBe(500);
    });

    it('should handle em-dashes as word separators', () => {
      const result = generateEvenSplitTimings('Hello—World', 1000);

      expect(result.words.length).toBe(2);
      expect(result.words[0].word).toBe('Hello');
      expect(result.words[1].word).toBe('World');
    });

    it('should apply sync offset', () => {
      const result = generateEvenSplitTimings('Hello World', 1000, {
        syncOffsetMs: -50,
      });

      // First word should start at 0 (clamped from -50)
      expect(result.words[0].startMs).toBe(0);
    });

    it('should report provider as even_split', () => {
      const result = generateEvenSplitTimings('Hello', 1000);
      expect(result.provider).toBe('even_split');
    });

    it('should handle single word', () => {
      const result = generateEvenSplitTimings('Hello', 1000);

      expect(result.words.length).toBe(1);
      expect(result.words[0].startMs).toBe(0);
      expect(result.words[0].endMs).toBe(1000);
    });

    it('should handle empty text', () => {
      const result = generateEvenSplitTimings('', 1000);
      expect(result.words.length).toBe(0);
    });

    it('should handle text with multiple spaces', () => {
      const result = generateEvenSplitTimings('Hello    World', 1000);

      expect(result.words.length).toBe(2);
      expect(result.words[0].word).toBe('Hello');
      expect(result.words[1].word).toBe('World');
    });

    it('should set confidence to 1.0 for all words', () => {
      const result = generateEvenSplitTimings('Hello World', 1000);

      for (const word of result.words) {
        expect(word.confidence).toBe(1.0);
      }
    });

    it('should report total duration correctly', () => {
      const result = generateEvenSplitTimings('Hello World', 5000);
      expect(result.totalDurationMs).toBe(5000);
    });
  });
});
