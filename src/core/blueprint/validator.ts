import { BlueprintSchema, Blueprint } from './schema.js';
import { ZodError } from 'zod';

export interface ValidationResult {
  valid: boolean;
  blueprint?: Blueprint;
  errors: ValidationError[];
  warnings: ValidationWarning[];
}

export interface ValidationError {
  path: string;
  message: string;
  code: string;
}

export interface ValidationWarning {
  path: string;
  message: string;
  suggestion?: string;
}

export function validateBlueprint(data: unknown): ValidationResult {
  const errors: ValidationError[] = [];
  const warnings: ValidationWarning[] = [];

  try {
    const blueprint = BlueprintSchema.parse(data);

    // Additional semantic validation
    const semanticResult = validateSemantics(blueprint);
    errors.push(...semanticResult.errors);
    warnings.push(...semanticResult.warnings);

    if (errors.length > 0) {
      return { valid: false, errors, warnings };
    }

    return { valid: true, blueprint, errors: [], warnings };
  } catch (error) {
    if (error instanceof ZodError) {
      for (const issue of error.issues) {
        errors.push({
          path: issue.path.join('.'),
          message: issue.message,
          code: issue.code,
        });
      }
    } else {
      errors.push({
        path: '',
        message: error instanceof Error ? error.message : 'Unknown validation error',
        code: 'UNKNOWN_ERROR',
      });
    }

    return { valid: false, errors, warnings };
  }
}

function validateSemantics(blueprint: Blueprint): { errors: ValidationError[]; warnings: ValidationWarning[] } {
  const errors: ValidationError[] = [];
  const warnings: ValidationWarning[] = [];

  // Validate format configuration
  if (blueprint.format.type === 'both' || blueprint.format.type === 'longform') {
    if (!blueprint.format.longform) {
      errors.push({
        path: 'format.longform',
        message: 'Longform configuration required when format type includes longform',
        code: 'MISSING_FORMAT_CONFIG',
      });
    } else {
      if (blueprint.format.longform.lengthBounds.minSeconds >= blueprint.format.longform.lengthBounds.maxSeconds) {
        errors.push({
          path: 'format.longform.lengthBounds',
          message: 'minSeconds must be less than maxSeconds',
          code: 'INVALID_BOUNDS',
        });
      }
    }
  }

  if (blueprint.format.type === 'both' || blueprint.format.type === 'shorts') {
    if (!blueprint.format.shorts) {
      errors.push({
        path: 'format.shorts',
        message: 'Shorts configuration required when format type includes shorts',
        code: 'MISSING_FORMAT_CONFIG',
      });
    } else {
      if (blueprint.format.shorts.lengthBounds.maxSeconds > 60) {
        warnings.push({
          path: 'format.shorts.lengthBounds.maxSeconds',
          message: 'YouTube Shorts should be 60 seconds or less',
          suggestion: 'Set maxSeconds to 58 or less for optimal Shorts performance',
        });
      }
    }
  }

  // Validate packaging rules match format
  if ((blueprint.format.type === 'both' || blueprint.format.type === 'longform') && !blueprint.packagingRules.longform) {
    errors.push({
      path: 'packagingRules.longform',
      message: 'Longform packaging rules required when longform is enabled',
      code: 'MISSING_PACKAGING_RULES',
    });
  }

  if ((blueprint.format.type === 'both' || blueprint.format.type === 'shorts') && !blueprint.packagingRules.shorts) {
    errors.push({
      path: 'packagingRules.shorts',
      message: 'Shorts packaging rules required when shorts is enabled',
      code: 'MISSING_PACKAGING_RULES',
    });
  }

  // Validate content mix percentages
  const { shortsPercent, longformPercent } = blueprint.growthMode.contentMix.targetMix;
  if (shortsPercent + longformPercent !== 100) {
    warnings.push({
      path: 'growthMode.contentMix.targetMix',
      message: `Target mix percentages sum to ${shortsPercent + longformPercent}, expected 100`,
      suggestion: 'Adjust shortsPercent and longformPercent to sum to 100',
    });
  }

  // Validate selected cadence preset exists
  const selectedPreset = blueprint.publishing.selectedPreset;
  const presetExists = blueprint.publishing.cadencePresets.some(p => p.name === selectedPreset);
  if (!presetExists && blueprint.publishing.cadencePresets.length > 0) {
    errors.push({
      path: 'publishing.selectedPreset',
      message: `Cadence preset "${selectedPreset}" not found in cadencePresets`,
      code: 'INVALID_PRESET',
    });
  }

  // Validate A/B testing config matches format
  if (blueprint.abTesting.enabled) {
    if ((blueprint.format.type === 'both' || blueprint.format.type === 'longform') && !blueprint.abTesting.longform) {
      warnings.push({
        path: 'abTesting.longform',
        message: 'A/B testing enabled but no longform config specified',
        suggestion: 'Add abTesting.longform configuration',
      });
    }
    if ((blueprint.format.type === 'both' || blueprint.format.type === 'shorts') && !blueprint.abTesting.shorts) {
      warnings.push({
        path: 'abTesting.shorts',
        message: 'A/B testing enabled but no shorts config specified',
        suggestion: 'Add abTesting.shorts configuration',
      });
    }
  }

  // Validate template library has templates if enabled
  if (blueprint.templateLibrary.enabled) {
    if (blueprint.templateLibrary.shortsTemplates.length === 0 &&
        (blueprint.format.type === 'both' || blueprint.format.type === 'shorts')) {
      warnings.push({
        path: 'templateLibrary.shortsTemplates',
        message: 'Template library enabled but no shorts templates defined',
        suggestion: 'Add shorts templates to templateLibrary.shortsTemplates',
      });
    }
    if (blueprint.templateLibrary.longformTemplates.length === 0 &&
        (blueprint.format.type === 'both' || blueprint.format.type === 'longform')) {
      warnings.push({
        path: 'templateLibrary.longformTemplates',
        message: 'Template library enabled but no longform templates defined',
        suggestion: 'Add longform templates to templateLibrary.longformTemplates',
      });
    }
  }

  // Validate starter topic families
  if (blueprint.starterTopicFamilies.enabled && blueprint.starterTopicFamilies.families.length === 0) {
    warnings.push({
      path: 'starterTopicFamilies.families',
      message: 'Starter topic families enabled but no families defined',
      suggestion: 'Add topic families to avoid generator loops',
    });
  }

  // Validate cooldowns are reasonable
  if (blueprint.originality.enabled) {
    if (blueprint.originality.cooldowns.themeReuseCooldownVideos < blueprint.originality.cooldowns.topicFamilyCooldownVideos) {
      warnings.push({
        path: 'originality.cooldowns',
        message: 'Theme cooldown is less than topic family cooldown',
        suggestion: 'Theme cooldown should typically be >= topic family cooldown',
      });
    }
  }

  // Validate shadow mode QA checks
  if (blueprint.shadowMode.enabled && blueprint.shadowMode.qaChecks.length === 0) {
    warnings.push({
      path: 'shadowMode.qaChecks',
      message: 'Shadow mode enabled but no QA checks defined',
      suggestion: 'Add QA checks like audio_loudness_within_range, captions_present, etc.',
    });
  }

  // Validate monetization safety
  if (blueprint.contentRules.safety.monetizationSafe) {
    if (!blueprint.contentRules.safety.avoidMedicalClaims) {
      warnings.push({
        path: 'contentRules.safety.avoidMedicalClaims',
        message: 'Monetization-safe mode recommends avoiding medical claims',
        suggestion: 'Set avoidMedicalClaims to true',
      });
    }
    if (!blueprint.contentRules.safety.requireCitationsForClaims) {
      warnings.push({
        path: 'contentRules.safety.requireCitationsForClaims',
        message: 'Monetization-safe mode recommends requiring citations',
        suggestion: 'Set requireCitationsForClaims to true',
      });
    }
  }

  return { errors, warnings };
}

export function formatValidationErrors(result: ValidationResult): string {
  const lines: string[] = [];

  if (result.errors.length > 0) {
    lines.push('Validation Errors:');
    for (const error of result.errors) {
      lines.push(`  ❌ ${error.path || 'root'}: ${error.message} [${error.code}]`);
    }
  }

  if (result.warnings.length > 0) {
    if (lines.length > 0) lines.push('');
    lines.push('Warnings:');
    for (const warning of result.warnings) {
      lines.push(`  ⚠️  ${warning.path}: ${warning.message}`);
      if (warning.suggestion) {
        lines.push(`      Suggestion: ${warning.suggestion}`);
      }
    }
  }

  return lines.join('\n');
}
