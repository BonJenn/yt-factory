import { readFileSync, existsSync, writeFileSync, mkdirSync } from 'fs';
import yaml from 'js-yaml';
import { resolve, dirname } from 'path';
import { Blueprint } from './schema.js';
import { validateBlueprint, ValidationResult, formatValidationErrors } from './validator.js';
import { getChannelsDir } from '../../utils/config.js';
import { logger } from '../../utils/logger.js';

export interface LoadResult {
  success: boolean;
  blueprint?: Blueprint;
  path?: string;
  validation?: ValidationResult;
  error?: string;
}

export function getBlueprintPath(channelSlug: string): string {
  const channelsDir = getChannelsDir();
  return resolve(channelsDir, channelSlug, 'blueprint.yaml');
}

export function loadBlueprint(channelSlug: string): LoadResult {
  const blueprintPath = getBlueprintPath(channelSlug);

  if (!existsSync(blueprintPath)) {
    return {
      success: false,
      error: `Blueprint not found at ${blueprintPath}`,
    };
  }

  try {
    const content = readFileSync(blueprintPath, 'utf-8');
    const data = yaml.load(content);
    const validation = validateBlueprint(data);

    if (!validation.valid) {
      return {
        success: false,
        path: blueprintPath,
        validation,
        error: formatValidationErrors(validation),
      };
    }

    logger.debug({ channelSlug, path: blueprintPath }, 'Blueprint loaded successfully');

    return {
      success: true,
      blueprint: validation.blueprint,
      path: blueprintPath,
      validation,
    };
  } catch (error) {
    return {
      success: false,
      path: blueprintPath,
      error: `Failed to parse blueprint: ${error instanceof Error ? error.message : 'Unknown error'}`,
    };
  }
}

export function saveBlueprint(channelSlug: string, blueprint: Blueprint): void {
  const blueprintPath = getBlueprintPath(channelSlug);
  const dir = dirname(blueprintPath);

  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }

  const content = yaml.dump(blueprint, {
    indent: 2,
    lineWidth: 120,
    noRefs: true,
    sortKeys: false,
  });

  writeFileSync(blueprintPath, content, 'utf-8');
  logger.info({ channelSlug, path: blueprintPath }, 'Blueprint saved');
}

export function listChannels(): string[] {
  const channelsDir = getChannelsDir();

  if (!existsSync(channelsDir)) {
    return [];
  }

  const { readdirSync, statSync } = require('fs');
  const entries = readdirSync(channelsDir);
  const channels: string[] = [];

  for (const entry of entries) {
    const entryPath = resolve(channelsDir, entry);
    if (statSync(entryPath).isDirectory()) {
      const blueprintPath = resolve(entryPath, 'blueprint.yaml');
      if (existsSync(blueprintPath)) {
        channels.push(entry);
      }
    }
  }

  return channels;
}

export function blueprintExists(channelSlug: string): boolean {
  return existsSync(getBlueprintPath(channelSlug));
}

export function getChannelDir(channelSlug: string): string {
  const channelsDir = getChannelsDir();
  return resolve(channelsDir, channelSlug);
}

export function ensureChannelDir(channelSlug: string): string {
  const channelDir = getChannelDir(channelSlug);
  if (!existsSync(channelDir)) {
    mkdirSync(channelDir, { recursive: true });
  }
  return channelDir;
}

export function getLearningDir(channelSlug: string): string {
  return resolve(getChannelDir(channelSlug), 'learning');
}

export function ensureLearningDir(channelSlug: string): string {
  const learningDir = getLearningDir(channelSlug);
  if (!existsSync(learningDir)) {
    mkdirSync(learningDir, { recursive: true });
  }
  return learningDir;
}

/**
 * Detect channel type without full blueprint validation.
 * Useful for determining which pipeline to use.
 */
export function detectChannelType(channelSlug: string): 'educational' | 'sleep_ambient' | 'narrative' | null {
  const blueprintPath = getBlueprintPath(channelSlug);

  if (!existsSync(blueprintPath)) {
    return null;
  }

  try {
    const content = readFileSync(blueprintPath, 'utf-8');
    const data = yaml.load(content) as Record<string, unknown>;

    // Check channel.type first
    const channel = data.channel as Record<string, unknown> | undefined;
    if (channel?.type) {
      const type = channel.type as string;
      if (type === 'narrative' || type === 'sleep_ambient' || type === 'educational') {
        return type;
      }
    }

    // Fallback: check for narrative section
    if (data.narrative && typeof data.narrative === 'object') {
      const narrative = data.narrative as Record<string, unknown>;
      if (narrative.enabled === true) {
        return 'narrative';
      }
    }

    // Fallback: check for sleepContent section
    if (data.sleepContent && typeof data.sleepContent === 'object') {
      return 'sleep_ambient';
    }

    return 'educational';
  } catch {
    return null;
  }
}
