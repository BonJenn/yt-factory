/**
 * Concept Stage - Sleep/Ambient Content
 *
 * Generates daily POV scene concepts for sleep/ambient videos.
 * Can use LLM for creative concepts or pick from predefined templates.
 */

import { writeFileSync, mkdirSync } from 'fs';
import { resolve } from 'path';
import { JobContext } from '../job.js';
import type {
  SleepContent,
  WeatherType,
  SceneLocation,
} from '../../blueprint/schema-sleep.js';

export interface ConceptOutput {
  /** The full POV concept string */
  concept: string;
  /** Parsed scene details */
  scene: SceneLocation;
  /** Weather/atmosphere type */
  weather: WeatherType;
  /** Visual prompt for AI video generation */
  visualPrompt: string;
  /** Title variables for packaging */
  titleVariables: {
    concept: string;
    location: string;
    weather: string;
    duration: string;
  };
  /** Tags for the video */
  suggestedTags: string[];
}

/**
 * Map weather strings to WeatherType enum values.
 */
function mapWeatherToType(weatherStr: string): WeatherType {
  const lower = weatherStr.toLowerCase();

  if (lower.includes('thunder')) return 'thunderstorm';
  if (lower.includes('heavy rain') || lower.includes('storm')) return 'thunderstorm';
  if (lower.includes('rain')) return 'rain';
  if (lower.includes('snow') && lower.includes('heavy')) return 'snowstorm';
  if (lower.includes('snow')) return 'light_snow';
  if (lower.includes('blizzard')) return 'snowstorm';
  if (lower.includes('wind')) return 'wind';
  if (lower.includes('fire') || lower.includes('fireplace')) return 'fireplace';
  if (lower.includes('ocean') || lower.includes('wave')) return 'ocean_waves';
  if (lower.includes('city') || lower.includes('urban')) return 'city_ambience';
  if (lower.includes('night') || lower.includes('cricket')) return 'night_ambience';

  // Default to rain as it's universally calming
  return 'rain';
}

/**
 * Determine scene type from location string.
 */
function inferSceneType(location: string): 'cozy_indoor' | 'urban_highrise' | 'natural_outdoor' | 'vehicle' | 'fantasy' {
  const lower = location.toLowerCase();

  if (lower.includes('train') || lower.includes('plane') || lower.includes('car') || lower.includes('boat')) {
    return 'vehicle';
  }
  if (lower.includes('penthouse') || lower.includes('highrise') || lower.includes('apartment') || lower.includes('tokyo') || lower.includes('nyc')) {
    return 'urban_highrise';
  }
  if (lower.includes('forest') || lower.includes('beach') || lower.includes('mountain') || lower.includes('lake')) {
    return 'natural_outdoor';
  }
  if (lower.includes('castle') || lower.includes('spaceship') || lower.includes('underwater')) {
    return 'fantasy';
  }

  return 'cozy_indoor';
}

/**
 * Build a visual prompt optimized for AI video generation.
 */
function buildVisualPrompt(location: string, weather: string, sleepConfig: SleepContent): string {
  const styleKeywords = sleepConfig.visuals?.styleKeywords || [
    'cozy', 'warm lighting', 'atmospheric', 'cinematic', 'peaceful', 'night time'
  ];

  const parts: string[] = [];

  // Main scene description
  parts.push(`Interior POV of ${location}`);

  // Weather/atmosphere element - continuous steady state (no transitions)
  if (weather.includes('rain') || weather.includes('thunder')) {
    parts.push('continuous steady rain on window');
    parts.push('rain already falling throughout entire scene');
  } else if (weather.includes('snow')) {
    parts.push('continuous steady snow falling outside window');
    parts.push('frost on glass');
  } else if (weather.includes('fire')) {
    parts.push('warm fireplace glow');
    parts.push('steady flickering fire light');
  }

  // Style keywords
  parts.push(...styleKeywords);

  // Quality modifiers - steady frame is critical for looping
  parts.push('cinematic 4K', 'professional footage', 'steady still frame', 'no motion', 'fixed perspective', 'ambient atmosphere');

  // CRITICAL: Explicit instruction to not show cameras or equipment
  parts.push('first person perspective looking out window', 'no cameras visible', 'no photography equipment', 'no tripods', 'no filming equipment in frame', 'viewer is inside the room looking out');

  return parts.join(', ');
}

/**
 * Generate a concept using templates (no LLM needed).
 */
function generateFromTemplate(sleepConfig: SleepContent): {
  concept: string;
  location: string;
  weather: string;
} {
  const conceptConfig = sleepConfig.concept || {};
  const templates = conceptConfig.templates || [
    { template: "POV you're sleeping in a {location} during a {weather}", weight: 2 },
  ];
  const locations = conceptConfig.locations || [
    'luxury NYC penthouse',
    'cozy Swedish cabin',
    'Japanese ryokan',
  ];
  const weatherOptions = conceptConfig.weatherOptions || [
    'thunderstorm',
    'gentle rain',
    'heavy snowstorm',
  ];

  // Weighted random selection of template
  const totalWeight = templates.reduce((sum, t) => sum + (t.weight || 1), 0);
  let random = Math.random() * totalWeight;
  let selectedTemplate = templates[0].template;

  for (const t of templates) {
    random -= t.weight || 1;
    if (random <= 0) {
      selectedTemplate = t.template;
      break;
    }
  }

  // Random selection of location and weather
  const location = locations[Math.floor(Math.random() * locations.length)];
  const weather = weatherOptions[Math.floor(Math.random() * weatherOptions.length)];

  // Fill template
  const concept = selectedTemplate
    .replace('{location}', location)
    .replace('{weather}', weather);

  return { concept, location, weather };
}

/**
 * Generate a concept using LLM for more creative output.
 */
async function generateWithLLM(
  context: JobContext,
  sleepConfig: SleepContent
): Promise<{ concept: string; location: string; weather: string }> {
  const { providers, logger } = context;

  const systemPrompt = `You are a creative writer specializing in cozy, atmospheric POV scenarios for sleep/relaxation content.

Generate a unique, evocative POV scenario that would make a perfect ambient video for sleeping or relaxing.

Rules:
- Start with "POV you're..."
- Include a specific, interesting location (be creative but realistic)
- Include weather or atmosphere element (rain, snow, thunderstorm, fireplace, etc.)
- Keep it cozy, calming, and sleep-inducing
- Avoid anything stimulating, scary, or unsettling

Output JSON format:
{
  "concept": "POV you're sleeping in a... (full sentence, max 80 chars)",
  "location": "short location name only, 2-4 words (e.g. 'NYC penthouse', 'Swedish cabin', 'Tokyo apartment')",
  "weather": "weather type only (e.g. 'thunderstorm', 'gentle rain', 'heavy snow')"
}`;

  const userPrompt = `Generate a unique POV sleep scenario for today. Make it different from common ones - surprise me with an interesting, cozy location.`;

  try {
    const response = await providers.llm.complete([
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ], {
      temperature: 0.9,
      maxTokens: 200,
    });

    // Parse JSON from response
    const jsonMatch = response.content.match(/\{[\s\S]*\}/);
    if (jsonMatch) {
      const parsed = JSON.parse(jsonMatch[0]);
      return {
        concept: parsed.concept,
        location: parsed.location,
        weather: parsed.weather,
      };
    }
  } catch (error) {
    logger.warn({ error }, 'LLM concept generation failed, falling back to template');
  }

  // Fallback to template
  return generateFromTemplate(sleepConfig);
}

/**
 * Run the concept generation stage for sleep/ambient content.
 */
export async function runConceptStage(
  context: JobContext
): Promise<ConceptOutput> {
  const { blueprint, outputDir, logger } = context;

  const sleepConfig = blueprint.sleepContent;
  if (!sleepConfig) {
    throw new Error('Sleep content configuration is required for concept stage');
  }

  logger.info('Starting concept generation stage');

  // Create concept directory
  const conceptDir = resolve(outputDir, 'concept');
  mkdirSync(conceptDir, { recursive: true });

  // Generate concept
  let conceptData: { concept: string; location: string; weather: string };

  if (sleepConfig.concept?.useLLM) {
    conceptData = await generateWithLLM(context, sleepConfig);
  } else {
    conceptData = generateFromTemplate(sleepConfig);
  }

  const { concept, location, weather } = conceptData;

  // Map to structured types
  const weatherType = mapWeatherToType(weather);
  const sceneType = inferSceneType(location);

  const scene: SceneLocation = {
    type: sceneType,
    setting: location,
    viewDescription: `View during ${weather}`,
    interiorDetails: [],
  };

  // Build visual prompt
  const visualPrompt = buildVisualPrompt(location, weather, sleepConfig);

  // Calculate duration string (includes unit)
  const targetHours = sleepConfig.visuals?.targetDurationHours || 3;
  const durationStr = targetHours >= 1
    ? `${Math.round(targetHours)} hour${Math.round(targetHours) !== 1 ? 's' : ''}`
    : `${Math.round(targetHours * 60)} minute${Math.round(targetHours * 60) !== 1 ? 's' : ''}`;

  // Build title variables
  const titleVariables = {
    concept,
    location,
    weather,
    duration: durationStr,
  };

  // Generate suggested tags
  const baseTags = sleepConfig.packaging?.baseTags || [
    'sleep', 'relaxing', 'ambient', 'rain sounds', 'white noise', 'cozy'
  ];
  const suggestedTags = [
    ...baseTags,
    weatherType.replace('_', ' '),
    sceneType.replace('_', ' '),
  ];

  const output: ConceptOutput = {
    concept,
    scene,
    weather: weatherType,
    visualPrompt,
    titleVariables,
    suggestedTags,
  };

  // Save concept output
  writeFileSync(
    resolve(conceptDir, 'concept.json'),
    JSON.stringify(output, null, 2)
  );

  logger.info(
    { concept, weather: weatherType, sceneType },
    'Concept stage completed'
  );

  return output;
}
