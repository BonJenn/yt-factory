import { Blueprint } from '../schema.js';

export function generateNatureFactsBlueprint(channelSlug: string = 'nature-facts-daily'): Blueprint {
  return {
    version: '1.0',

    channel: {
      slug: channelSlug,
      displayName: 'Nature Facts Daily',
      locale: 'en-US',
    },

    niche: {
      id: 'nature_facts',
      description: 'Monetization-safe educational facts about nature.',
      allowedTopics: [
        'animals',
        'plants',
        'ecosystems',
        'ocean life',
        'earth science',
        '10 facts style',
        'myth-busting (must cite)',
      ],
      disallowedTopics: [
        'politics',
        'medical advice',
        'conspiracy theories',
        'graphic violence',
        'celebrity gossip',
        'sexual content',
        'illegal activities',
      ],
    },

    contentRules: {
      tone: ['fun', 'curious', 'credible'],
      readingLevel: 'grade_8',
      tabooWords: ['miracle cure', 'guaranteed', 'do your own research'],
      safety: {
        monetizationSafe: true,
        avoidMedicalClaims: true,
        avoidCopyrightMusic: true,
        requireCitationsForClaims: true,
        noHateHarassment: true,
        noAdult: true,
        noGraphicViolence: true,
        avoidMisleadingPackaging: true,
      },
    },

    format: {
      type: 'both',

      longform: {
        enabled: true,
        lengthBounds: { minSeconds: 480, maxSeconds: 7200 },
        pacing: 'fast',
        narration: {
          required: true,
          voiceDefaults: { voice: 'bright_female', wpm: 165 },
        },
        music: {
          mode: 'royalty_free',
          vibe: ['upbeat', 'light'],
          duckingDb: 10,
        },
        visuals: {
          mode: 'stock',
          styleGuide: {
            keywords: ['crisp', 'bright', 'educational'],
            avoid: ['watermarks', 'gore'],
          },
        },
        captions: {
          burnIn: false,
          outputVtt: true,
        },
      },

      shorts: {
        enabled: true,
        lengthBounds: { minSeconds: 15, maxSeconds: 58 },
        pacing: 'fast',
        narration: {
          required: true,
          voiceDefaults: { voice: 'bright_female', wpm: 190 },
        },
        music: {
          mode: 'royalty_free',
          vibe: ['upbeat', 'trendy', 'light'],
          duckingDb: 12,
        },
        visuals: {
          mode: 'stock',
          styleGuide: {
            keywords: ['big subject', 'fast cuts safe'],
            avoid: ['strobe', 'gore', 'watermarks'],
          },
        },
        captions: {
          burnIn: true,
          style: 'big_centered',
        },
      },
    },

    packagingRules: {
      longform: {
        title: {
          templates: [
            '10 Wild Nature Facts About {theme} (Fast & Fun)',
            '{theme}: 10 Nature Facts You Didn\'t Know',
          ],
          mustIncludeAny: ['facts', 'nature'],
          mustNotIncludeAny: ['nsfw', 'blood', 'kill', 'shocking'],
          maxChars: 80,
        },
        thumbnail: {
          enabled: true,
          style: {
            composition: 'big subject + huge number',
            fontStyle: 'bold_sans',
            textMaxWords: 5,
            brandColors: ['#0B3D2E', '#2E8B57', '#F2E8CF'],
            avoid: ['logos', 'gore'],
          },
        },
      },

      shorts: {
        title: {
          templates: [
            '{theme}: 1 Wild Nature Fact (Short)',
            'Wait… {theme} does THIS?! #NatureFacts',
          ],
          mustNotIncludeAny: ['nsfw', 'blood', 'kill'],
          maxChars: 70,
        },
        thumbnail: {
          enabled: false,
          style: {
            textMaxWords: 5,
            brandColors: [],
            avoid: [],
          },
        },
      },
    },

    abTesting: {
      enabled: true,
      longform: {
        variants: 3,
        durationDays: 14,
        rotationHours: 12,
        primaryMetric: 'watch_time_per_impression',
        minImpressionsPerVariant: 1500,
        decisionMethod: 'bayesian',
      },
      shorts: {
        variants: 2,
        durationDays: 7,
        rotationHours: 24,
        primaryMetric: 'views',
        minImpressionsPerVariant: 5000,
        decisionMethod: 'sequential',
      },
    },

    research: {
      enabled: true,
      refreshCadenceDays: 3,
      sources: [
        { type: 'websearch', provider: 'tavily' },
      ],
      queryHints: [
        'best hooks for nature facts shorts',
        'retention editing for educational shorts',
        'title patterns for facts channels',
        'thumbnail patterns for facts videos',
      ],
    },

    growthMode: {
      mode: 'aggressive_but_safe',
      packaging: {
        generateCandidates: {
          longformTitles: 12,
          longformThumbnails: 8,
          shortsHooks: 20,
        },
        preUploadScoring: {
          enabled: true,
          scoringModel: 'heuristic_plus_llm',
        },
      },
      contentMix: {
        autoSwitchEnabled: true,
        targetMix: {
          shortsPercent: 70,
          longformPercent: 30,
        },
        rules: [
          'If last 7d longform watch_time_per_impression down, increase shortsPercent by +10 (cap 90)',
          'If shorts views up but subs flat, increase longformPercent by +10 (cap 50)',
          'Always publish at least 1 longform per 3 days once ramped',
        ],
      },
    },

    publishing: {
      mode: 'scheduled',
      cadencePresets: [
        { name: 'starter', maxPublishesPerDay: 1, minHoursBetweenPublishes: 18, shortsMaxPerDay: 1, longformMaxPerDay: 1 },
        { name: 'growth_2_per_day', maxPublishesPerDay: 2, minHoursBetweenPublishes: 8, shortsMaxPerDay: 2, longformMaxPerDay: 1 },
        { name: 'growth_3_per_day', maxPublishesPerDay: 3, minHoursBetweenPublishes: 6, shortsMaxPerDay: 3, longformMaxPerDay: 1 },
      ],
      selectedPreset: 'starter',
      jitterMinutes: 45,
      safetyLimits: {
        rampUpDays: 14,
        maxUploadsPerRolling24h: 3,
        maxFailuresBeforePause: 2,
        pauseOnPolicySignals: true,
      },
      uploadStrategy: {
        uploadAs: 'unlisted_then_public',
        unlistedWarmupMinutes: 30,
      },
    },

    adaptiveLearning: {
      enabled: true,
      reviewCadence: 'daily',
      lookbackWindowsDays: [1, 7, 28],
      minimumData: {
        minImpressions: 2000,
        minViews: 500,
      },
      goals: {
        longformPrimary: 'watch_time_per_impression',
        shortsPrimary: 'views',
        secondary: ['ctr', 'avg_view_duration', 'subscribers_gained'],
      },
      exploration: {
        enabled: true,
        epsilon: 0.15,
        noveltyBudgetPerWeek: 5,
      },
      exploitation: {
        enabled: true,
        winnerBoostFactor: 2.0,
        loserDecayFactor: 0.25,
      },
      guardrails: {
        preventOverfitting: true,
        requireWinStreakDays: 2,
        capSingleClusterPercent: 50,
        keepDiversityMinClusters: 4,
      },
    },

    templateLibrary: {
      enabled: true,
      shortsTemplates: [
        {
          id: 'S1_one_fact_twist',
          hookStyle: 'counterintuitive',
          structure: ['0-2s hook', '2-35s fact', '35-50s twist', '50-58s soft CTA'],
          ctaStyle: 'soft_subscribe',
        },
        {
          id: 'S2_question_answer',
          hookStyle: 'question',
          structure: ['0-2s question hook', '2-40s answer', '40-55s quick extra', '55-58s soft CTA'],
          ctaStyle: 'soft_subscribe',
        },
        {
          id: 'S3_myth_bust',
          hookStyle: 'myth_bust',
          structure: ['0-3s myth', '3-40s truth + evidence', '40-55s why it matters', '55-58s soft CTA'],
          ctaStyle: 'comment_prompt',
        },
        {
          id: 'S4_fast_top3',
          hookStyle: 'list',
          structure: ['0-2s hook', '2-52s 3 rapid facts', '52-58s soft CTA'],
          ctaStyle: 'soft_subscribe',
        },
        {
          id: 'S5_you_vs_nature',
          hookStyle: 'relatable',
          structure: ['0-2s relatable hook', '2-45s nature comparison', '45-55s punchline', '55-58s CTA'],
          ctaStyle: 'comment_prompt',
        },
        {
          id: 'S6_guess_then_reveal',
          hookStyle: 'quiz',
          structure: ['0-3s guess hook', '3-35s clues', '35-50s reveal', '50-58s CTA'],
          ctaStyle: 'comment_prompt',
        },
      ],
      longformTemplates: [
        {
          id: 'L1_10_facts_chapters',
          structure: ['hook', '10 facts w/ mini-stories', 'midpoint reset', 'final recap', 'soft CTA'],
          chaptering: true,
        },
        {
          id: 'L2_theme_deep_dive',
          structure: ['hook', 'context', '5 segments', 'recap', 'next video tease'],
          chaptering: true,
        },
        {
          id: 'L3_myths_and_truths',
          structure: ['hook', 'myth/truth pairs', 'common misconceptions', 'recap', 'soft CTA'],
          chaptering: true,
        },
        {
          id: 'L4_food_chain_story',
          structure: ['hook', 'food chain narrative', 'surprises', 'recap', 'CTA'],
          chaptering: true,
        },
        {
          id: 'L5_extremes_and_records',
          structure: ['hook', 'records list', 'why it evolved', 'recap', 'CTA'],
          chaptering: true,
        },
      ],
    },

    originality: {
      enabled: true,
      cooldowns: {
        themeReuseCooldownVideos: 30,
        topicFamilyCooldownVideos: 10,
        templateCooldownVideos: 5,
      },
      diversityConstraints: {
        maxSameTemplatePercentPerWeek: 35,
        maxSameTopicFamilyPercentPerWeek: 40,
      },
      similarityFilters: {
        enabled: true,
        maxTitleSimilarity: 0.80,
        maxHookSimilarity: 0.75,
        maxScriptSimilarity: 0.70,
      },
      history: {
        keepLastNVideos: 200,
      },
    },

    factVerification: {
      enabled: true,
      rules: {
        requireMinSourcesPerClaim: 1,
        requireTwoSourcesForNonCommonClaims: true,
        preferredDomainsHint: [
          'nationalgeographic.com',
          'noaa.gov',
          'nasa.gov',
          'britannica.com',
          'smithsonianmag.com',
        ],
      },
      blockIfUnverified: true,
    },

    rightsLedger: {
      enabled: true,
      requireSourceForEveryAsset: true,
      storeLicenseNotes: true,
    },

    shadowMode: {
      enabled: true,
      unlistedWarmupMinutes: 30,
      qaChecks: [
        'audio_loudness_within_range',
        'captions_present',
        'no_watermark_detected_simple_heuristic',
        'duration_within_bounds',
        'resolution_as_expected',
      ],
    },

    safetyControls: {
      emergencyStopEnabled: true,
      killSwitchCommand: true,
      autoPauseOnQuotaErrors: true,
      autoPauseOnAuthErrors: true,
    },

    starterTopicFamilies: {
      enabled: true,
      families: [
        {
          id: 'deep_sea',
          themes: ['anglerfish', 'giant squid', 'bioluminescence', 'hydrothermal vents', 'deep sea pressure'],
          angles: ['counterintuitive adaptation', 'extreme environment', 'weird anatomy'],
        },
        {
          id: 'venom_and_defense',
          themes: ['cone snail', 'blue-ringed octopus', 'poison dart frogs', 'stonefish', 'venom evolution'],
          angles: ['defense vs hunting', 'tiny but deadly', 'how venom works (non-medical)'],
        },
        {
          id: 'camouflage',
          themes: ['cuttlefish', 'leaf-tailed gecko', 'peppered moth', 'octopus mimicry', 'arctic coat changes'],
          angles: ['survival trick', 'optical illusion', 'seasonal adaptation'],
        },
        {
          id: 'symbiosis',
          themes: ['cleaner fish', 'mycorrhizal fungi', 'clownfish & anemone', 'oxpeckers', 'gut microbes (non-medical)'],
          angles: ['win-win partnerships', 'unexpected allies', 'ecosystem glue'],
        },
        {
          id: 'plant_weirdness',
          themes: ['venus flytrap', 'corpse flower', 'mangroves', 'carnivorous plants', 'desert succulents'],
          angles: ['extreme survival', 'odd strategies', 'unusual reproduction'],
        },
        {
          id: 'extremes_records',
          themes: ['tardigrades', 'immortal jellyfish', 'longest migrations', 'fastest animals', 'deepest divers'],
          angles: ['records', 'how they evolved', 'why it matters'],
        },
        {
          id: 'weather_earth',
          themes: ['auroras', 'supercells', 'El Niño', 'plate tectonics', 'volcano lightning'],
          angles: ['rare phenomena', 'how it forms', 'myths vs reality'],
        },
      ],
    },

    guardrails: {
      outOfNicheBehavior: 'reject',
      requiredComplianceScore: 0.85,
      enforceAtStages: ['prompt', 'plan', 'script', 'packaging'],
    },
  };
}
