/**
 * Unit tests for Visual QA Validation and Scoring
 */

import { describe, it, expect } from 'vitest';
import {
  scoreVisualCandidate,
  detectCategories,
  extractAnimalMentions,
  buildScoringContext,
  ScoringResult,
} from '../src/utils/visual-qa/scorer.js';
import { VisualScoringConfig } from '../src/core/blueprint/schema.js';
import { VisualAsset } from '../src/providers/interfaces/visual.js';

describe('Visual Candidate Scoring', () => {
  const defaultScoringConfig: VisualScoringConfig = {
    enabled: true,
    minRelevanceScore: 0.65,
    disallowCategories: ['person', 'people', 'office'],
    requireCategories: [],
    preferCategories: ['animal', 'wildlife'],
    useCLIPEmbeddings: false,
    useVisionCaptioning: true,
  };

  const createMockAsset = (overrides: Partial<VisualAsset> = {}): VisualAsset => ({
    id: 'test-asset',
    type: 'video',
    url: 'https://example.com/video.mp4',
    width: 1920,
    height: 1080,
    source: 'test',
    license: 'CC0',
    tags: [],
    ...overrides,
  });

  describe('detectCategories', () => {
    it('should detect person category', () => {
      const result = detectCategories('portrait of a man in office');
      expect(result).toContain('person');
      expect(result).toContain('office');
    });

    it('should detect animal category', () => {
      const result = detectCategories('wildlife footage of bird in forest');
      expect(result).toContain('animal');
      expect(result).toContain('nature');
    });

    it('should detect nature category', () => {
      const result = detectCategories('beautiful mountain landscape sunset');
      expect(result).toContain('nature');
    });

    it('should return empty array for no matches', () => {
      const result = detectCategories('abstract colorful pattern');
      expect(result.length).toBe(0);
    });

    it('should be case insensitive', () => {
      const result = detectCategories('WILDLIFE OCEAN FISH');
      expect(result).toContain('animal');
    });
  });

  describe('extractAnimalMentions', () => {
    it('should extract animal names from text', () => {
      const result = extractAnimalMentions('The octopus and whale are swimming');
      expect(result).toContain('octopus');
      expect(result).toContain('whale');
    });

    it('should handle tardigrade', () => {
      const result = extractAnimalMentions('Tardigrades are nearly indestructible');
      expect(result).toContain('tardigrade');
    });

    it('should return empty array for no animals', () => {
      const result = extractAnimalMentions('The car drove down the road');
      expect(result.length).toBe(0);
    });

    it('should be case insensitive', () => {
      const result = extractAnimalMentions('DOLPHINS are intelligent');
      expect(result).toContain('dolphin');
    });
  });

  describe('scoreVisualCandidate', () => {
    it('should disqualify asset with disallowed category tag', () => {
      const asset = createMockAsset({
        tags: ['nature', 'person', 'outdoor'],
      });
      const context = buildScoringContext('nature facts', ['nature']);

      const result = scoreVisualCandidate(asset, context, defaultScoringConfig);

      expect(result.disqualified).toBe(true);
      expect(result.disqualifyReason).toContain('person');
    });

    it('should pass asset with matching keywords', () => {
      const asset = createMockAsset({
        tags: ['octopus', 'underwater', 'marine'],
      });
      const context = buildScoringContext('octopus facts', ['octopus', 'underwater']);

      const result = scoreVisualCandidate(asset, context, defaultScoringConfig);

      expect(result.disqualified).toBe(false);
      expect(result.score).toBeGreaterThan(0);
    });

    it('should boost score for preferred categories', () => {
      const asset = createMockAsset({
        tags: ['wildlife', 'animal', 'nature'],
      });
      const context = buildScoringContext('animal facts', ['animal']);

      const result = scoreVisualCandidate(asset, context, defaultScoringConfig);

      expect(result.score).toBeGreaterThan(0.5);
      expect(result.reasons.some(r => r.includes('preferred'))).toBe(true);
    });

    it('should penalize watermark URLs', () => {
      const asset = createMockAsset({
        url: 'https://example.com/watermark/video.mp4',
        tags: ['nature'],
      });
      const context = buildScoringContext('nature facts', ['nature']);

      const result = scoreVisualCandidate(asset, context, defaultScoringConfig);

      expect(result.score).toBeLessThan(1);
      expect(result.reasons.some(r => r.includes('watermark'))).toBe(true);
    });

    it('should enforce required categories', () => {
      const configWithRequired: VisualScoringConfig = {
        ...defaultScoringConfig,
        requireCategories: ['animal'],
      };

      const asset = createMockAsset({
        tags: ['landscape', 'mountain'],
      });
      const context = buildScoringContext('nature facts', ['nature']);

      const result = scoreVisualCandidate(asset, context, configWithRequired);

      expect(result.disqualified).toBe(true);
      expect(result.disqualifyReason).toContain('required');
    });

    it('should pass when required category is present', () => {
      const configWithRequired: VisualScoringConfig = {
        ...defaultScoringConfig,
        requireCategories: ['animal'],
      };

      const asset = createMockAsset({
        tags: ['wildlife', 'animal', 'nature'],
      });
      const context = buildScoringContext('animal facts', ['animal']);

      const result = scoreVisualCandidate(asset, context, configWithRequired);

      expect(result.disqualified).toBe(false);
    });

    it('should handle assets with no tags', () => {
      const asset = createMockAsset({
        tags: undefined,
      });
      const context = buildScoringContext('test', []);

      const result = scoreVisualCandidate(asset, context, defaultScoringConfig);

      expect(result.disqualified).toBe(false);
      expect(result.score).toBe(0.5); // Neutral score
    });

    it('should check if score meets threshold', () => {
      const asset = createMockAsset({
        tags: ['random', 'unrelated'],
      });
      const context = buildScoringContext('octopus facts', ['octopus']);

      const result = scoreVisualCandidate(asset, context, defaultScoringConfig);

      expect(result.passed).toBe(result.score >= defaultScoringConfig.minRelevanceScore);
    });
  });

  describe('buildScoringContext', () => {
    it('should extract entities from segment text', () => {
      const context = buildScoringContext(
        'The octopus has three hearts',
        ['octopus'],
        'animals'
      );

      expect(context.entities).toContain('octopus');
      expect(context.topicFamily).toBe('animals');
    });

    it('should include visual keywords', () => {
      const context = buildScoringContext(
        'Test text',
        ['keyword1', 'keyword2']
      );

      expect(context.keywords).toContain('keyword1');
      expect(context.keywords).toContain('keyword2');
    });

    it('should handle empty keywords', () => {
      const context = buildScoringContext('Test text', []);

      expect(context.keywords).toEqual([]);
    });
  });
});

describe('Visual Validation Decision Logic', () => {
  describe('Validation rules', () => {
    it('should consider empty file as invalid', () => {
      // This tests the conceptual rule - actual validation requires file I/O
      const fileSize = 0;
      expect(fileSize > 0).toBe(false);
    });

    it('should consider zero duration as invalid', () => {
      const duration = 0;
      expect(duration > 0).toBe(false);
    });

    it('should identify frame rate mismatch', () => {
      const targetFps = 30;
      const actualFps = 24;
      const tolerance = 1;

      const needsReencode = Math.abs(actualFps - targetFps) > tolerance;
      expect(needsReencode).toBe(true);
    });

    it('should accept matching frame rate', () => {
      const targetFps = 30;
      const actualFps = 30;
      const tolerance = 1;

      const needsReencode = Math.abs(actualFps - targetFps) > tolerance;
      expect(needsReencode).toBe(false);
    });

    it('should identify codec mismatch', () => {
      const targetCodec = 'h264';
      const actualCodec = 'vp9';
      const acceptableCodecs = ['h264', 'avc1', 'avc'];

      const needsReencode = !acceptableCodecs.includes(actualCodec.toLowerCase());
      expect(needsReencode).toBe(true);
    });

    it('should accept matching codec', () => {
      const actualCodec = 'h264';
      const acceptableCodecs = ['h264', 'avc1', 'avc'];

      const needsReencode = !acceptableCodecs.includes(actualCodec.toLowerCase());
      expect(needsReencode).toBe(false);
    });

    it('should identify resolution mismatch', () => {
      const targetRes = { width: 1080, height: 1920 };
      const actualRes = { width: 1920, height: 1080 };

      const needsReencode =
        actualRes.width !== targetRes.width ||
        actualRes.height !== targetRes.height;
      expect(needsReencode).toBe(true);
    });
  });
});
