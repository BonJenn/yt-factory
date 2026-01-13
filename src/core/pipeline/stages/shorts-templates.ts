/**
 * Shorts Templates
 *
 * Defines templates for generating YouTube Shorts from the clip catalog.
 * Each template has a specific format and engagement style.
 */

export interface ShortsTemplate {
  id: string;
  name: string;
  description: string;
  /** Number of clips needed */
  clipCount: 1 | 2 | 3 | 4;
  /** Duration of each clip segment in seconds */
  clipDuration: number;
  /** Total duration of the Short */
  totalDuration: number;
  /** Hook text shown at the start */
  hookText: string;
  /** Emoji to show with hook text (filename without .png) */
  hookEmoji?: string;
  /** Whether to show numbered overlays on clips */
  showNumbers: boolean;
  /** Whether to show location text on each clip */
  showLocationText: boolean;
  /** Text overlay for each clip (if not using location) */
  clipOverlays?: string[];
  /** Call to action text at the end */
  ctaText?: string;
  /** Emoji to show with CTA text (filename without .png) */
  ctaEmoji?: string;
  /** Category filter for clips (optional) */
  preferredCategories?: string[];
  /** Weight for random selection (higher = more likely) */
  weight: number;
}

/**
 * Engagement-focused Shorts templates.
 */
export const SHORTS_TEMPLATES: ShortsTemplate[] = [
  // === CHOOSE YOUR formats (high engagement) ===
  {
    id: 'choose_dream_bedroom',
    name: 'Choose Your Dream Bedroom',
    description: 'Show 3 bedrooms with numbers, ask viewers to choose',
    clipCount: 3,
    clipDuration: 5,
    totalDuration: 18,
    hookText: 'CHOOSE YOUR\nDREAM BEDROOM',
    hookEmoji: 'sparkles',
    showNumbers: true,
    showLocationText: true,
    ctaText: 'COMMENT YOUR CHOICE',
    ctaEmoji: 'speech-bubble',
    weight: 10,
  },
  {
    id: 'where_sleeping_hardest',
    name: 'Where Are You Sleeping The Hardest',
    description: 'POV you\'re sleep deprived, pick where to crash',
    clipCount: 3,
    clipDuration: 5,
    totalDuration: 18,
    hookText: "POV: YOU'RE EXHAUSTED\nWHERE ARE YOU CRASHING?",
    hookEmoji: 'sleeping-face',
    showNumbers: true,
    showLocationText: true,
    ctaText: 'FULL 10HR VIDEO IN BIO',
    ctaEmoji: 'link',
    weight: 10,
  },
  {
    id: 'sleep_deprived_144hrs',
    name: 'Sleep Deprived 144 Hours',
    description: 'Exaggerated sleep deprivation, pick your spot',
    clipCount: 3,
    clipDuration: 5,
    totalDuration: 18,
    hookText: "YOU HAVEN'T SLEPT\nIN 144 HOURS\nPICK ONE",
    hookEmoji: 'skull',
    showNumbers: true,
    showLocationText: true,
    ctaText: 'DROP YOUR NUMBER',
    ctaEmoji: 'point-down',
    weight: 8,
  },
  {
    id: 'anxiety_took_day_off',
    name: 'Anxiety Took The Day Off',
    description: 'Emotional hook about relaxation',
    clipCount: 3,
    clipDuration: 5,
    totalDuration: 18,
    hookText: 'POV:\nYOUR ANXIETY\nTOOK THE DAY OFF',
    hookEmoji: 'meditation',
    showNumbers: true,
    showLocationText: true,
    ctaText: 'YOU DESERVE THIS',
    ctaEmoji: 'purple-heart',
    weight: 8,
  },

  // === WOULD YOU formats (yes/no engagement) ===
  {
    id: 'would_you_nap_here',
    name: 'Would You Nap Here',
    description: 'Single location, ask yes/no',
    clipCount: 1,
    clipDuration: 12,
    totalDuration: 15,
    hookText: 'Would You\nNap Here?',
    showNumbers: false,
    showLocationText: true,
    ctaText: 'Yes or No?',
    weight: 6,
  },
  {
    id: 'could_you_sleep_here',
    name: 'Could You Sleep Here',
    description: 'Show an unusual or fantasy location',
    clipCount: 1,
    clipDuration: 12,
    totalDuration: 15,
    hookText: 'Could You\nFall Asleep Here?',
    showNumbers: false,
    showLocationText: true,
    preferredCategories: ['fantasy', 'scifi', 'nature'],
    ctaText: 'Be Honest...',
    weight: 5,
  },

  // === CATEGORY SPECIFIC ===
  {
    id: 'luxury_edition',
    name: 'Luxury Edition',
    description: 'Show 3 luxury locations',
    clipCount: 3,
    clipDuration: 5,
    totalDuration: 18,
    hookText: 'LUXURY EDITION\nPick One',
    showNumbers: true,
    showLocationText: true,
    preferredCategories: ['luxury'],
    ctaText: 'Which Suits You?',
    weight: 4,
  },
  {
    id: 'cozy_edition',
    name: 'Cozy Edition',
    description: 'Show 3 cozy/cabin locations',
    clipCount: 3,
    clipDuration: 5,
    totalDuration: 18,
    hookText: 'COZY CABIN EDITION\nPick One',
    showNumbers: true,
    showLocationText: true,
    preferredCategories: ['cozy'],
    ctaText: 'Get Cozy!',
    weight: 4,
  },
  {
    id: 'fantasy_edition',
    name: 'Fantasy Edition',
    description: 'Show 3 fantasy locations',
    clipCount: 3,
    clipDuration: 5,
    totalDuration: 18,
    hookText: 'FANTASY EDITION\nWhich One?',
    showNumbers: true,
    showLocationText: true,
    preferredCategories: ['fantasy'],
    ctaText: 'Magic Awaits',
    weight: 4,
  },
  {
    id: 'travel_edition',
    name: 'Travel Edition',
    description: 'Show 3 vehicle/travel locations',
    clipCount: 3,
    clipDuration: 5,
    totalDuration: 18,
    hookText: 'TRAVELING?\nWhere Are You Sleeping?',
    showNumbers: true,
    showLocationText: true,
    preferredCategories: ['vehicle'],
    ctaText: 'Adventure Awaits',
    weight: 3,
  },

  // === EMOTIONAL/RELATABLE ===
  {
    id: 'you_deserve_rest',
    name: 'You Deserve Rest',
    description: 'Gentle, supportive tone',
    clipCount: 3,
    clipDuration: 5,
    totalDuration: 18,
    hookText: 'You Worked Hard Today\nPick Your Rest Spot',
    showNumbers: true,
    showLocationText: true,
    ctaText: 'Sweet Dreams...',
    weight: 5,
  },
  {
    id: 'escape_reality',
    name: 'Escape Reality',
    description: 'Fantasy escape vibes',
    clipCount: 3,
    clipDuration: 5,
    totalDuration: 18,
    hookText: 'Escape Reality\nJust For A Moment',
    showNumbers: true,
    showLocationText: true,
    preferredCategories: ['fantasy', 'nature', 'tropical'],
    ctaText: 'Find Your Peace',
    weight: 4,
  },

  // === COMPARISON formats ===
  {
    id: 'rain_vs_snow',
    name: 'Rain vs Snow',
    description: 'Compare rain and snow atmospheres',
    clipCount: 2,
    clipDuration: 7,
    totalDuration: 17,
    hookText: 'RAIN or SNOW?',
    showNumbers: false,
    showLocationText: false,
    clipOverlays: ['RAIN', 'SNOW'],
    ctaText: 'Team Rain or Team Snow?',
    weight: 5,
  },
  {
    id: 'city_vs_nature',
    name: 'City vs Nature',
    description: 'Urban vs wilderness comparison',
    clipCount: 2,
    clipDuration: 7,
    totalDuration: 17,
    hookText: 'CITY or NATURE?',
    showNumbers: false,
    showLocationText: false,
    clipOverlays: ['CITY', 'NATURE'],
    ctaText: 'Which Helps You Sleep?',
    weight: 4,
  },

  // === QUICK VIBES ===
  {
    id: 'quick_escape',
    name: 'Quick Escape',
    description: 'Fast montage of 4 locations',
    clipCount: 4,
    clipDuration: 3,
    totalDuration: 15,
    hookText: 'Quick Sleep Escape',
    showNumbers: true,
    showLocationText: false,
    ctaText: 'Which One?',
    weight: 3,
  },
];

/**
 * Select a random template based on weights.
 */
export function selectRandomTemplate(
  availableClipCounts?: Record<string, number>
): ShortsTemplate {
  // Filter templates based on available clips if provided
  let eligibleTemplates = SHORTS_TEMPLATES;

  if (availableClipCounts) {
    eligibleTemplates = SHORTS_TEMPLATES.filter(template => {
      if (template.preferredCategories && template.preferredCategories.length > 0) {
        // Need enough clips in the preferred categories
        const available = template.preferredCategories.reduce(
          (sum, cat) => sum + (availableClipCounts[cat] || 0),
          0
        );
        return available >= template.clipCount;
      }
      // For general templates, need enough total clips
      const totalClips = Object.values(availableClipCounts).reduce((a, b) => a + b, 0);
      return totalClips >= template.clipCount;
    });
  }

  if (eligibleTemplates.length === 0) {
    // Fallback to single-clip templates
    eligibleTemplates = SHORTS_TEMPLATES.filter(t => t.clipCount === 1);
  }

  if (eligibleTemplates.length === 0) {
    throw new Error('No eligible templates available');
  }

  // Weighted random selection
  const totalWeight = eligibleTemplates.reduce((sum, t) => sum + t.weight, 0);
  let random = Math.random() * totalWeight;

  for (const template of eligibleTemplates) {
    random -= template.weight;
    if (random <= 0) {
      return template;
    }
  }

  return eligibleTemplates[0];
}

/**
 * Get template by ID.
 */
export function getTemplateById(id: string): ShortsTemplate | undefined {
  return SHORTS_TEMPLATES.find(t => t.id === id);
}

/**
 * Get all templates that match a clip count.
 */
export function getTemplatesByClipCount(count: number): ShortsTemplate[] {
  return SHORTS_TEMPLATES.filter(t => t.clipCount === count);
}
