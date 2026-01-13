/**
 * Theme-Aware Audio Configuration
 *
 * Analyzes video concepts to determine the perfect audio mix:
 * - Music style matching the theme (fantasy, Japanese, classical, etc.)
 * - Ambient sounds that match the location (ocean, stream, birds, etc.)
 * - Volume levels for different moods
 */

import type { WeatherType } from '../../blueprint/schema-sleep.js';

export interface ThemeAudioConfig {
  /** Music configuration */
  music: {
    /** Whether to include music in this video */
    enabled: boolean;
    /** Music mood/style to search for */
    moods: string[];
    /** Volume level (0-1) */
    volume: number;
    /** Why this music style was chosen */
    reason: string;
  };
  /** Ambient sounds configuration */
  ambientSounds: Array<{
    /** Sound type */
    type: WeatherType | 'stream' | 'birds' | 'crickets' | 'waves_gentle' | 'forest';
    /** Volume level (0-1) */
    volume: number;
    /** Whether this is primary or secondary */
    isPrimary: boolean;
  }>;
  /** Overall mix settings */
  mix: {
    /** Master volume */
    masterVolume: number;
    /** Whether this is a quiet/minimal mix */
    isMinimal: boolean;
  };
  /** Title suffix for music indication */
  titleSuffix: string;
}

interface ConceptAnalysis {
  location: string;
  weather: string;
  concept: string;
}

/**
 * Fantasy/magical locations that should have ethereal or no music.
 */
const FANTASY_LOCATIONS = [
  'hogwarts', 'harry potter', 'wizard', 'magic',
  'hobbit', 'shire', 'middle earth', 'tolkien', 'lotr',
  'ghibli', 'miyazaki', 'totoro', 'spirited away',
  'castle', 'medieval', 'dragon', 'enchanted',
  'fairy', 'elven', 'elf', 'mystical',
];

/**
 * Japanese/Asian locations that should have zen/Japanese style music.
 */
const JAPANESE_LOCATIONS = [
  'japan', 'japanese', 'tokyo', 'kyoto', 'ryokan',
  'zen', 'temple', 'shrine', 'tatami',
  'korean', 'korea', 'seoul',
  'chinese', 'china', 'beijing',
  'asian', 'oriental', 'bamboo',
];

/**
 * Cozy/warm locations that should have gentle piano or acoustic music.
 */
const COZY_LOCATIONS = [
  'cabin', 'cottage', 'grandma', 'grandmother',
  'fireplace', 'fire', 'hearth',
  'bookshop', 'library', 'reading',
  'cafe', 'coffee', 'bakery',
  'christmas', 'holiday', 'winter',
  'therapist', 'comfort', 'safe',
];

/**
 * Urban/modern locations that should have lo-fi or ambient electronic.
 */
const URBAN_LOCATIONS = [
  'penthouse', 'apartment', 'loft', 'highrise',
  'nyc', 'new york', 'manhattan',
  'paris', 'parisian', 'venice', 'london',
  'city', 'urban', 'downtown', 'skyline',
];

/**
 * Nature locations that might not need music, just ambient sounds.
 */
const NATURE_LOCATIONS = [
  'forest', 'woods', 'wilderness',
  'beach', 'ocean', 'sea', 'coastal',
  'mountain', 'alpine', 'hiking',
  'lake', 'river', 'stream', 'creek',
  'garden', 'meadow', 'field',
  'tent', 'camping', 'hammock', 'rainforest',
  'safari', 'serengeti', 'desert', 'oasis',
];

/**
 * Space/sci-fi locations - ambient electronic or silence.
 */
const SPACE_LOCATIONS = [
  'space', 'station', 'lunar', 'moon', 'mars', 'orbit',
  'submarine', 'underwater', 'deep sea',
  'airship', 'steampunk', 'cloud city',
];

/**
 * Vehicle/transport locations - engine hum + weather.
 */
const VEHICLE_LOCATIONS = [
  'train', 'orient express', 'sleeper car', 'railway',
  'airplane', 'plane', 'first class', '40,000 feet',
  'cruise', 'ship', 'yacht', 'boat',
  'airstream', 'trailer', 'camper', 'rv',
];

/**
 * Historical/royal locations - classical or orchestral.
 */
const ROYAL_LOCATIONS = [
  'king', 'queen', 'royal', 'castle', 'palace', 'manor',
  'pharaoh', 'egyptian', 'emperor', 'tsar',
  'victorian', 'chateau', 'villa',
  'samurai', 'feudal',
];

/**
 * Tropical locations - waves + birds + gentle breeze.
 */
const TROPICAL_LOCATIONS = [
  'tropical', 'bali', 'maldives', 'hawaii', 'caribbean',
  'cabana', 'bungalow', 'overwater', 'island',
  'bamboo', 'tiki', 'palm',
];

/**
 * Locations with water features that need water sounds.
 */
const WATER_LOCATIONS = [
  'ocean', 'sea', 'beach', 'coastal', 'seaside', 'shore',
  'river', 'stream', 'creek', 'brook',
  'lake', 'pond', 'waterfall',
  'canal', 'houseboat', 'boat',
  'venice', 'amsterdam',
  'maldives', 'bungalow', 'overwater',
  'submarine', 'underwater',
];

/**
 * Locations that should have bird/nature sounds.
 */
const BIRD_LOCATIONS = [
  'garden', 'meadow', 'countryside',
  'morning', 'dawn', 'sunrise',
  'forest', 'woods', 'treehouse',
  'cottage', 'countryside',
  'tropical', 'rainforest', 'bali', 'safari',
];

/**
 * Analyze a concept and determine the optimal audio configuration.
 */
export function analyzeThemeForAudio(analysis: ConceptAnalysis): ThemeAudioConfig {
  const { location, weather, concept } = analysis;
  const locationLower = location.toLowerCase();
  const conceptLower = concept.toLowerCase();
  const weatherLower = weather.toLowerCase();

  // Combine all text for analysis
  const allText = `${locationLower} ${conceptLower} ${weatherLower}`;

  // Determine music configuration
  const musicConfig = determineMusicConfig(allText, locationLower);

  // Determine ambient sounds
  const ambientSounds = determineAmbientSounds(allText, locationLower, weatherLower);

  // Determine if this should be a minimal mix
  const isMinimal = musicConfig.moods.includes('none') ||
                    FANTASY_LOCATIONS.some(f => allText.includes(f)) ||
                    NATURE_LOCATIONS.some(n => allText.includes(n));

  // Build title suffix
  let titleSuffix = '';
  if (musicConfig.enabled) {
    if (musicConfig.moods.includes('piano')) {
      titleSuffix = 'with Piano';
    } else if (musicConfig.moods.includes('lofi')) {
      titleSuffix = 'with Lo-Fi';
    } else if (musicConfig.moods.includes('meditation')) {
      titleSuffix = 'with Ambient Music';
    } else {
      titleSuffix = 'with Music';
    }
  } else {
    titleSuffix = 'No Music';
  }

  return {
    music: musicConfig,
    ambientSounds,
    mix: {
      masterVolume: isMinimal ? 0.9 : 1.0,
      isMinimal,
    },
    titleSuffix,
  };
}

/**
 * Determine music configuration based on theme.
 */
function determineMusicConfig(allText: string, location: string): ThemeAudioConfig['music'] {
  // Fantasy locations - minimal or no music to preserve atmosphere
  if (FANTASY_LOCATIONS.some(f => allText.includes(f))) {
    // 40% chance of no music for fantasy to keep it mystical
    const useMusic = Math.random() > 0.4;
    if (!useMusic) {
      return {
        enabled: false,
        moods: ['none'],
        volume: 0,
        reason: 'Fantasy/magical location - pure ambient atmosphere',
      };
    }
    return {
      enabled: true,
      moods: ['fantasy', 'ethereal', 'mystical', 'meditation', 'ambient'],
      volume: 0.12, // Quiet but present
      reason: 'Fantasy location - mystical orchestral background',
    };
  }

  // Japanese locations - zen/meditation music
  if (JAPANESE_LOCATIONS.some(j => allText.includes(j))) {
    return {
      enabled: true,
      moods: ['meditation', 'zen', 'calm', 'ambient'],
      volume: 0.12,
      reason: 'Japanese/Asian location - zen meditation style',
    };
  }

  // Cozy locations - gentle piano
  if (COZY_LOCATIONS.some(c => allText.includes(c))) {
    return {
      enabled: true,
      moods: ['piano', 'calm', 'cozy', 'relaxing'],
      volume: 0.15,
      reason: 'Cozy location - gentle piano/acoustic',
    };
  }

  // Urban locations - lo-fi beats
  if (URBAN_LOCATIONS.some(u => allText.includes(u))) {
    return {
      enabled: true,
      moods: ['lofi', 'ambient', 'calm'],
      volume: 0.15,
      reason: 'Urban location - lo-fi ambient style',
    };
  }

  // Nature locations - often better without music
  if (NATURE_LOCATIONS.some(n => allText.includes(n))) {
    // 70% chance of no music for nature
    const useMusic = Math.random() > 0.7;
    if (!useMusic) {
      return {
        enabled: false,
        moods: ['none'],
        volume: 0,
        reason: 'Nature location - pure natural sounds',
      };
    }
    return {
      enabled: true,
      moods: ['ambient', 'meditation', 'calm'],
      volume: 0.10,
      reason: 'Nature location - very subtle ambient',
    };
  }

  // Space/sci-fi locations - ambient electronic or deep silence
  if (SPACE_LOCATIONS.some(s => allText.includes(s))) {
    // 50% chance of no music for space - eerie silence works well
    const useMusic = Math.random() > 0.5;
    if (!useMusic) {
      return {
        enabled: false,
        moods: ['none'],
        volume: 0,
        reason: 'Space/underwater location - contemplative silence',
      };
    }
    return {
      enabled: true,
      moods: ['ambient', 'meditation', 'calm'],
      volume: 0.10,
      reason: 'Space/sci-fi location - ambient electronic atmosphere',
    };
  }

  // Vehicle locations - subtle ambient works well with engine sounds
  if (VEHICLE_LOCATIONS.some(v => allText.includes(v))) {
    return {
      enabled: true,
      moods: ['lofi', 'ambient', 'calm', 'sleepy'],
      volume: 0.12,
      reason: 'Vehicle/transport - gentle ambient with travel vibes',
    };
  }

  // Royal/historical locations - classical or orchestral
  if (ROYAL_LOCATIONS.some(r => allText.includes(r))) {
    return {
      enabled: true,
      moods: ['fantasy', 'calm', 'meditation', 'ambient'],
      volume: 0.12,
      reason: 'Royal/historical location - elegant classical style',
    };
  }

  // Tropical locations - gentle island vibes
  if (TROPICAL_LOCATIONS.some(t => allText.includes(t))) {
    // 40% chance of no music - let the waves and birds do the work
    const useMusic = Math.random() > 0.4;
    if (!useMusic) {
      return {
        enabled: false,
        moods: ['none'],
        volume: 0,
        reason: 'Tropical location - pure nature sounds',
      };
    }
    return {
      enabled: true,
      moods: ['ambient', 'calm', 'meditation'],
      volume: 0.10,
      reason: 'Tropical location - gentle island ambient',
    };
  }

  // Default - ambient music
  return {
    enabled: true,
    moods: ['ambient', 'sleepy', 'calm', 'meditation'],
    volume: 0.15,
    reason: 'Default - standard ambient music',
  };
}

/**
 * Determine ambient sounds based on theme and weather.
 */
function determineAmbientSounds(
  allText: string,
  location: string,
  weather: string
): ThemeAudioConfig['ambientSounds'] {
  const sounds: ThemeAudioConfig['ambientSounds'] = [];

  // Primary sound from weather
  const primarySound = getWeatherSound(weather);
  if (primarySound) {
    sounds.push({
      type: primarySound.type,
      volume: primarySound.volume,
      isPrimary: true,
    });
  }

  // Add water sounds if location suggests it
  if (WATER_LOCATIONS.some(w => allText.includes(w))) {
    // Check what type of water
    if (allText.includes('ocean') || allText.includes('sea') || allText.includes('beach')) {
      // Only add if not already from weather
      if (!sounds.some(s => s.type === 'ocean_waves')) {
        sounds.push({
          type: 'ocean_waves',
          volume: 0.35,
          isPrimary: sounds.length === 0,
        });
      }
    } else if (allText.includes('stream') || allText.includes('creek') || allText.includes('brook') || allText.includes('river')) {
      sounds.push({
        type: 'stream',
        volume: 0.25,
        isPrimary: false,
      });
    } else if (allText.includes('canal') || allText.includes('venice') || allText.includes('amsterdam')) {
      sounds.push({
        type: 'waves_gentle',
        volume: 0.20,
        isPrimary: false,
      });
    }
  }

  // Add bird sounds for appropriate locations/times
  if (BIRD_LOCATIONS.some(b => allText.includes(b))) {
    // Birds during day, crickets at night
    if (allText.includes('night') || allText.includes('evening') || allText.includes('midnight')) {
      sounds.push({
        type: 'crickets',
        volume: 0.15,
        isPrimary: false,
      });
    } else if (!weather.includes('rain') && !weather.includes('thunder') && !weather.includes('storm')) {
      sounds.push({
        type: 'birds',
        volume: 0.15,
        isPrimary: false,
      });
    }
  }

  // Add fireplace crackle for cozy indoor locations
  if ((allText.includes('fireplace') || allText.includes('fire') || allText.includes('hearth')) &&
      !sounds.some(s => s.type === 'fireplace')) {
    sounds.push({
      type: 'fireplace',
      volume: 0.30,
      isPrimary: sounds.length === 0,
    });
  }

  // Add forest ambience for forest/woods locations
  if ((allText.includes('forest') || allText.includes('woods') || allText.includes('wilderness')) &&
      !sounds.some(s => s.type === 'forest')) {
    sounds.push({
      type: 'forest',
      volume: 0.20,
      isPrimary: false,
    });
  }

  // Add tropical sounds for island/beach locations
  if (TROPICAL_LOCATIONS.some(t => allText.includes(t))) {
    // Waves if not already present
    if (!sounds.some(s => s.type === 'ocean_waves' || s.type === 'waves_gentle')) {
      sounds.push({
        type: 'ocean_waves',
        volume: 0.30,
        isPrimary: sounds.length === 0,
      });
    }
    // Tropical birds
    if (!sounds.some(s => s.type === 'birds')) {
      sounds.push({
        type: 'birds',
        volume: 0.12,
        isPrimary: false,
      });
    }
  }

  // Add underwater/submarine ambience
  if (allText.includes('submarine') || allText.includes('underwater') || allText.includes('deep sea')) {
    // Muffled water sounds
    if (!sounds.some(s => s.type === 'ocean_waves')) {
      sounds.push({
        type: 'ocean_waves',
        volume: 0.20, // Quieter, more muffled
        isPrimary: sounds.length === 0,
      });
    }
  }

  // Add vehicle/transport sounds
  if (VEHICLE_LOCATIONS.some(v => allText.includes(v))) {
    // For trains - add wind if not already present (represents motion)
    if ((allText.includes('train') || allText.includes('orient express') || allText.includes('sleeper')) &&
        !sounds.some(s => s.type === 'wind')) {
      sounds.push({
        type: 'wind',
        volume: 0.15, // Subtle train motion
        isPrimary: false,
      });
    }
    // For boats/ships - add gentle waves
    if ((allText.includes('cruise') || allText.includes('yacht') || allText.includes('boat')) &&
        !sounds.some(s => s.type === 'ocean_waves' || s.type === 'waves_gentle')) {
      sounds.push({
        type: 'waves_gentle',
        volume: 0.25,
        isPrimary: sounds.length === 0,
      });
    }
  }

  // Ensure we have at least one sound
  if (sounds.length === 0) {
    sounds.push({
      type: 'rain',
      volume: 0.35,
      isPrimary: true,
    });
  }

  return sounds;
}

/**
 * Get the primary sound type from weather description.
 */
function getWeatherSound(weather: string): { type: WeatherType; volume: number } | null {
  const w = weather.toLowerCase();

  if (w.includes('thunder')) {
    return { type: 'thunderstorm', volume: 0.40 };
  }
  if (w.includes('heavy rain') || w.includes('storm')) {
    return { type: 'rain', volume: 0.45 };
  }
  if (w.includes('rain') || w.includes('drizzle')) {
    return { type: 'rain', volume: 0.40 };
  }
  if (w.includes('blizzard') || w.includes('heavy snow')) {
    return { type: 'snowstorm', volume: 0.35 };
  }
  if (w.includes('snow')) {
    return { type: 'light_snow', volume: 0.25 };
  }
  if (w.includes('wind') || w.includes('howling')) {
    return { type: 'wind', volume: 0.35 };
  }
  if (w.includes('fire') || w.includes('fireplace')) {
    return { type: 'fireplace', volume: 0.40 };
  }
  if (w.includes('ocean') || w.includes('wave')) {
    return { type: 'ocean_waves', volume: 0.35 };
  }

  return null;
}

/**
 * Get a human-readable description of the audio configuration.
 */
export function describeAudioConfig(config: ThemeAudioConfig): string {
  const parts: string[] = [];

  if (config.music.enabled) {
    parts.push(`Music: ${config.music.moods.join('/')} at ${Math.round(config.music.volume * 100)}% (${config.music.reason})`);
  } else {
    parts.push(`Music: None (${config.music.reason})`);
  }

  const primarySounds = config.ambientSounds.filter(s => s.isPrimary);
  const secondarySounds = config.ambientSounds.filter(s => !s.isPrimary);

  if (primarySounds.length > 0) {
    parts.push(`Primary sounds: ${primarySounds.map(s => `${s.type} at ${Math.round(s.volume * 100)}%`).join(', ')}`);
  }
  if (secondarySounds.length > 0) {
    parts.push(`Secondary sounds: ${secondarySounds.map(s => `${s.type} at ${Math.round(s.volume * 100)}%`).join(', ')}`);
  }

  return parts.join('\n');
}
