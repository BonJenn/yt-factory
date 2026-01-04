import { loadConfig } from '../utils/config.js';
import { logger } from '../utils/logger.js';

// Interfaces
export * from './interfaces/index.js';

// Provider implementations
import { createOpenAIProvider } from './llm/openai.js';
import { createElevenLabsProvider } from './tts/elevenlabs.js';
import { createStubTTSProvider } from './tts/stub.js';
import { createPexelsProvider } from './visual/pexels.js';
import { createLocalStubVisualProvider } from './visual/local-stub.js';
import { createLocalGenProvider } from './visual/local-gen.js';
import { createMixedVisualProvider } from './visual/mixed.js';
import { createRoyaltyFreeMusicProvider } from './music/royalty-free.js';
import { createYouTubeUploadProvider } from './upload/youtube.js';
import { createYouTubeAnalyticsProvider } from './analytics/youtube-analytics.js';
import { createTavilyProvider } from './research/tavily.js';
import { createWhisperWordTimingProvider } from './word-timing/whisper.js';
import { createEvenSplitWordTimingProvider } from './word-timing/even-split.js';

import type { LLMProvider } from './interfaces/llm.js';
import type { TTSProvider } from './interfaces/tts.js';
import type { VisualProvider } from './interfaces/visual.js';
import type { MusicProvider } from './interfaces/music.js';
import type { UploadProvider } from './interfaces/upload.js';
import type { AnalyticsProvider } from './interfaces/analytics.js';
import type { ResearchProvider } from './interfaces/research.js';
import type { WordTimingProvider } from './interfaces/word-timing.js';

export interface Providers {
  llm: LLMProvider;
  tts: TTSProvider;
  visual: VisualProvider;
  music: MusicProvider;
  upload: UploadProvider;
  analytics: AnalyticsProvider;
  research: ResearchProvider;
  wordTiming?: WordTimingProvider;
}

// Export word timing provider factories
export { createWhisperWordTimingProvider, createEvenSplitWordTimingProvider };

// Export visual provider factories
export { createLocalGenProvider } from './visual/local-gen.js';
export { createMixedVisualProvider } from './visual/mixed.js';

let cachedProviders: Providers | null = null;

export function createProviders(): Providers {
  if (cachedProviders) {
    return cachedProviders;
  }

  const config = loadConfig();

  logger.debug('Initializing providers');

  // LLM Provider
  const llm = createOpenAIProvider({
    model: config.providers.llm.model,
    defaultTemperature: config.providers.llm.temperature,
    defaultMaxTokens: config.providers.llm.maxTokens,
  });

  // TTS Provider
  let tts: TTSProvider;
  if (config.providers.tts.type === 'stub') {
    tts = createStubTTSProvider();
  } else {
    tts = createElevenLabsProvider({
      defaultVoice: config.providers.tts.defaultVoice,
    });
  }

  // Visual Provider
  let visual: VisualProvider;
  const visualType = config.providers.visual.type;

  if (visualType === 'local_stub') {
    visual = createLocalStubVisualProvider({
      libraryPath: config.providers.visual.localStubPath || './assets/stock',
    });
  } else if (visualType === 'local_gen') {
    visual = createLocalGenProvider({
      maxDurationPerClip: (config.providers.visual as Record<string, unknown>).maxGenerationDuration as number || 5,
      timeoutSeconds: (config.providers.visual as Record<string, unknown>).generationTimeout as number || 1800,
    });
  } else if (visualType === 'mixed') {
    // Create mixed provider with local gen + stock fallback
    const visualConfig = config.providers.visual as Record<string, unknown>;
    const generator = createLocalGenProvider({
      maxDurationPerClip: visualConfig.maxGenerationDuration as number || 5,
      timeoutSeconds: visualConfig.generationTimeout as number || 1800,
    });
    const fallback = createPexelsProvider({
      maxResultsPerQuery: config.providers.visual.maxResultsPerQuery,
      preferredResolutions: config.providers.visual.preferredResolutions,
    });
    visual = createMixedVisualProvider({
      generator,
      fallback,
      preferGeneration: (visualConfig.preferGeneration as boolean) ?? true,
    });
  } else {
    // Default: Pexels stock footage
    visual = createPexelsProvider({
      maxResultsPerQuery: config.providers.visual.maxResultsPerQuery,
      preferredResolutions: config.providers.visual.preferredResolutions,
    });
  }

  // Music Provider
  const music = createRoyaltyFreeMusicProvider({
    libraryPath: config.providers.music.libraryPath,
    categories: config.providers.music.categories,
  });

  // Upload Provider
  const upload = createYouTubeUploadProvider({
    credentialsPath: config.providers.upload.credentialsPath,
    tokenPath: config.providers.upload.tokenPath,
  });

  // Analytics Provider
  const analytics = createYouTubeAnalyticsProvider({
    credentialsPath: config.providers.analytics.credentialsPath,
    tokenPath: config.providers.analytics.tokenPath,
  });

  // Research Provider
  const research = createTavilyProvider({
    maxResults: config.providers.research.maxResults,
    searchDepth: config.providers.research.searchDepth as 'advanced' | 'basic',
  });

  cachedProviders = {
    llm,
    tts,
    visual,
    music,
    upload,
    analytics,
    research,
  };

  logger.info('Providers initialized');

  return cachedProviders;
}

export function clearProviderCache(): void {
  cachedProviders = null;
}
