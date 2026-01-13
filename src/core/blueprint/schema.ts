import { z } from 'zod';
import { SleepContentSchema, type SleepContent } from './schema-sleep.js';

// ============================================
// Channel Type (Educational vs Sleep/Ambient vs Narrative)
// ============================================
export const ChannelTypeSchema = z.enum(['educational', 'sleep_ambient', 'narrative']);

// ============================================
// Channel Configuration
// ============================================
export const ChannelSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/, 'Slug must be lowercase alphanumeric with hyphens'),
  displayName: z.string().min(1).max(100),
  locale: z.string().default('en-US'),
  /** Channel type determines pipeline behavior */
  type: ChannelTypeSchema.default('educational'),
});

// ============================================
// Niche Configuration
// ============================================
export const NicheSchema = z.object({
  id: z.string(),
  description: z.string(),
  allowedTopics: z.array(z.string()),
  disallowedTopics: z.array(z.string()),
});

// ============================================
// Content Rules & Safety
// ============================================
export const SafetyConfigSchema = z.object({
  monetizationSafe: z.boolean().default(true),
  avoidMedicalClaims: z.boolean().default(true),
  avoidCopyrightMusic: z.boolean().default(true),
  requireCitationsForClaims: z.boolean().default(true),
  noHateHarassment: z.boolean().default(true),
  noAdult: z.boolean().default(true),
  noGraphicViolence: z.boolean().default(true),
  avoidMisleadingPackaging: z.boolean().default(true),
});

export const ContentRulesSchema = z.object({
  tone: z.array(z.string()),
  readingLevel: z.string().default('grade_8'),
  tabooWords: z.array(z.string()).default([]),
  safety: SafetyConfigSchema.default({}),
});

// ============================================
// Format Configuration
// ============================================
export const VoiceDefaultsSchema = z.object({
  voice: z.string().default('bright_female'),
  wpm: z.number().min(100).max(250).default(165),
});

export const NarrationSchema = z.object({
  required: z.boolean().default(true),
  voiceDefaults: VoiceDefaultsSchema.default({}),
});

export const MusicModeSchema = z.enum(['royalty_free', 'none', 'licensed']);

export const MusicConfigSchema = z.object({
  mode: MusicModeSchema.default('royalty_free'),
  vibe: z.array(z.string()).default([]),
  duckingDb: z.number().min(0).max(30).default(10),
});

export const VisualsStyleGuideSchema = z.object({
  keywords: z.array(z.string()).default([]),
  avoid: z.array(z.string()).default([]),
});

// Visual Scoring Configuration for semantic relevance
export const VisualScoringConfigSchema = z.object({
  enabled: z.boolean().default(true),
  minRelevanceScore: z.number().min(0).max(1).default(0.65),
  disallowCategories: z.array(z.string()).default(['person', 'people', 'office', 'handshake', 'business']),
  requireCategories: z.array(z.string()).default([]),
  preferCategories: z.array(z.string()).default([]),
  useCLIPEmbeddings: z.boolean().default(false),
  useVisionCaptioning: z.boolean().default(true),
});

// Visual QA Configuration
export const VisualQAConfigSchema = z.object({
  enabled: z.boolean().default(true),
  validateBeforeEdit: z.boolean().default(true),
  reencodeIfNeeded: z.boolean().default(true),
  targetFps: z.number().default(30),
  targetCodec: z.enum(['h264', 'h265']).default('h264'),
  maxRetries: z.number().default(3),
});

// Video Generation Configuration (for local AI generation)
export const VideoGenerationConfigSchema = z.object({
  model: z.string().default('wan2gp'), // Model to use
  maxDurationPerClip: z.number().default(5), // Max seconds per generated clip
  timeoutMinutes: z.number().default(30), // Timeout for generation
  promptTemplate: z.string().optional(), // Custom prompt template
  negativePrompt: z.string().optional(), // Things to avoid
});

export const VisualsConfigSchema = z.object({
  mode: z.enum(['stock', 'generated', 'mixed']).default('stock'),
  styleGuide: VisualsStyleGuideSchema.default({}),
  scoring: VisualScoringConfigSchema.default({}),
  qa: VisualQAConfigSchema.default({}),
  generation: VideoGenerationConfigSchema.optional(),
});

export const CaptionStyleSchema = z.enum(['bottom', 'big_centered', 'karaoke']);

// Safe Area Configuration for Shorts captions
export const SafeAreaConfigSchema = z.object({
  leftPct: z.number().min(0).max(50).default(10),
  rightPct: z.number().min(0).max(50).default(10),
  topPct: z.number().min(0).max(50).default(12),
  bottomPct: z.number().min(0).max(50).default(12),
});

// Word Timing Configuration
export const WordTimingConfigSchema = z.object({
  provider: z.enum(['tts_native', 'whisper', 'even_split']).default('whisper'),
  minWordDurationMs: z.number().default(80),
  mergeShortWords: z.boolean().default(true),
  shortWordThreshold: z.number().default(2), // Merge words <= 2 chars
  syncOffsetMs: z.number().default(-50), // Show word earlier for better sync
});

// Caption Font Configuration
export const CaptionFontConfigSchema = z.object({
  family: z.string().default('Montserrat ExtraBold'),
  minSize: z.number().default(48),
  maxSize: z.number().default(96),
  autoSize: z.boolean().default(true),
  color: z.string().default('&H00FFFF&'), // Yellow in BGR format
  outlineColor: z.string().default('&HFFFFFF&'), // White
  outlineWidth: z.number().default(5),
  shadowDepth: z.number().default(0),
});

// Caption Animation Configuration
export const CaptionAnimationConfigSchema = z.object({
  enabled: z.boolean().default(false),
  scaleIn: z.number().default(105), // Scale percentage on word start
  fadeInMs: z.number().default(50),
  fadeOutMs: z.number().default(50),
});

export const CaptionsConfigSchema = z.object({
  burnIn: z.boolean().default(false),
  outputVtt: z.boolean().default(true),
  outputAss: z.boolean().default(true),
  style: CaptionStyleSchema.optional(),
  safeArea: SafeAreaConfigSchema.default({}),
  wordTiming: WordTimingConfigSchema.default({}),
  font: CaptionFontConfigSchema.default({}),
  animation: CaptionAnimationConfigSchema.default({}),
});

export const LengthBoundsSchema = z.object({
  minSeconds: z.number().min(1),
  maxSeconds: z.number().max(43200), // 12 hours max
});

export const FormatConfigSchema = z.object({
  enabled: z.boolean().default(true),
  lengthBounds: LengthBoundsSchema,
  pacing: z.enum(['slow', 'medium', 'fast']).default('fast'),
  narration: NarrationSchema.default({}),
  music: MusicConfigSchema.default({}),
  visuals: VisualsConfigSchema.default({}),
  captions: CaptionsConfigSchema.default({}),
});

export const FormatTypeSchema = z.object({
  type: z.enum(['shorts', 'longform', 'both']).default('both'),
  longform: FormatConfigSchema.optional(),
  shorts: FormatConfigSchema.optional(),
});

// ============================================
// Packaging Rules
// ============================================
export const TitleConfigSchema = z.object({
  templates: z.array(z.string()),
  mustIncludeAny: z.array(z.string()).optional(),
  mustNotIncludeAny: z.array(z.string()).default([]),
  maxChars: z.number().default(100),
});

export const ThumbnailStyleSchema = z.object({
  composition: z.string().optional(),
  fontStyle: z.string().optional(),
  textMaxWords: z.number().default(5),
  brandColors: z.array(z.string()).default([]),
  avoid: z.array(z.string()).default([]),
});

export const ThumbnailConfigSchema = z.object({
  enabled: z.boolean().default(true),
  style: ThumbnailStyleSchema.default({}),
});

export const PackagingFormatSchema = z.object({
  title: TitleConfigSchema,
  thumbnail: ThumbnailConfigSchema.default({}),
});

export const PackagingRulesSchema = z.object({
  longform: PackagingFormatSchema.optional(),
  shorts: PackagingFormatSchema.optional(),
});

// ============================================
// A/B Testing
// ============================================
export const ABTestFormatConfigSchema = z.object({
  variants: z.number().min(1).max(10).default(3),
  durationDays: z.number().min(1).max(60).default(14),
  rotationHours: z.number().min(1).max(168).default(12),
  primaryMetric: z.enum([
    'views',
    'watch_time',
    'watch_time_per_impression',
    'ctr',
    'avg_view_duration',
    'subscribers_gained',
  ]).default('watch_time_per_impression'),
  minImpressionsPerVariant: z.number().default(1000),
  decisionMethod: z.enum(['bayesian', 'sequential', 'frequentist']).default('bayesian'),
});

export const ABTestingSchema = z.object({
  enabled: z.boolean().default(true),
  longform: ABTestFormatConfigSchema.optional(),
  shorts: ABTestFormatConfigSchema.optional(),
});

// ============================================
// Research Configuration
// ============================================
export const ResearchSourceSchema = z.object({
  type: z.enum(['websearch', 'youtube', 'academic']),
  provider: z.string().optional(),
});

export const ResearchConfigSchema = z.object({
  enabled: z.boolean().default(true),
  refreshCadenceDays: z.number().default(3),
  sources: z.array(ResearchSourceSchema).default([]),
  queryHints: z.array(z.string()).default([]),
});

// ============================================
// Growth Mode
// ============================================
export const GrowthPackagingSchema = z.object({
  generateCandidates: z.object({
    longformTitles: z.number().default(10),
    longformThumbnails: z.number().default(5),
    shortsHooks: z.number().default(15),
  }).default({}),
  preUploadScoring: z.object({
    enabled: z.boolean().default(true),
    scoringModel: z.enum(['heuristic', 'llm', 'heuristic_plus_llm']).default('heuristic_plus_llm'),
  }).default({}),
});

export const ContentMixRuleSchema = z.string();

export const ContentMixSchema = z.object({
  autoSwitchEnabled: z.boolean().default(true),
  targetMix: z.object({
    shortsPercent: z.number().min(0).max(100).default(50),
    longformPercent: z.number().min(0).max(100).default(50),
  }).default({}),
  rules: z.array(ContentMixRuleSchema).default([]),
});

export const GrowthModeSchema = z.object({
  mode: z.enum(['conservative', 'aggressive_but_safe']).default('aggressive_but_safe'),
  packaging: GrowthPackagingSchema.default({}),
  contentMix: ContentMixSchema.default({}),
});

// ============================================
// Publishing Configuration
// ============================================
export const CadencePresetSchema = z.object({
  name: z.string(),
  maxPublishesPerDay: z.number().min(1).max(50),
  minHoursBetweenPublishes: z.number().min(1).max(24),
  shortsMaxPerDay: z.number().default(3),
  longformMaxPerDay: z.number().default(2),
});

export const SafetyLimitsSchema = z.object({
  rampUpDays: z.number().default(14),
  maxUploadsPerRolling24h: z.number().default(5),
  maxFailuresBeforePause: z.number().default(3),
  pauseOnPolicySignals: z.boolean().default(true),
});

export const UploadStrategySchema = z.object({
  uploadAs: z.enum(['public', 'unlisted', 'unlisted_then_public']).default('unlisted_then_public'),
  unlistedWarmupMinutes: z.number().default(30),
});

export const PublishingConfigSchema = z.object({
  mode: z.enum(['manual', 'scheduled', 'instant']).default('scheduled'),
  cadencePresets: z.array(CadencePresetSchema).default([]),
  selectedPreset: z.string().default('starter'),
  jitterMinutes: z.number().default(30),
  safetyLimits: SafetyLimitsSchema.default({}),
  uploadStrategy: UploadStrategySchema.default({}),
});

// ============================================
// Adaptive Learning
// ============================================
export const LearningGoalsSchema = z.object({
  longformPrimary: z.string().default('watch_time_per_impression'),
  shortsPrimary: z.string().default('views'),
  secondary: z.array(z.string()).default([]),
});

export const ExplorationConfigSchema = z.object({
  enabled: z.boolean().default(true),
  epsilon: z.number().min(0).max(1).default(0.15),
  noveltyBudgetPerWeek: z.number().default(5),
});

export const ExploitationConfigSchema = z.object({
  enabled: z.boolean().default(true),
  winnerBoostFactor: z.number().default(2.0),
  loserDecayFactor: z.number().default(0.25),
});

export const LearningGuardrailsSchema = z.object({
  preventOverfitting: z.boolean().default(true),
  requireWinStreakDays: z.number().default(2),
  capSingleClusterPercent: z.number().default(50),
  keepDiversityMinClusters: z.number().default(4),
});

export const AdaptiveLearningSchema = z.object({
  enabled: z.boolean().default(true),
  reviewCadence: z.enum(['hourly', 'daily', 'weekly']).default('daily'),
  lookbackWindowsDays: z.array(z.number()).default([1, 7, 28]),
  minimumData: z.object({
    minImpressions: z.number().default(2000),
    minViews: z.number().default(500),
  }).default({}),
  goals: LearningGoalsSchema.default({}),
  exploration: ExplorationConfigSchema.default({}),
  exploitation: ExploitationConfigSchema.default({}),
  guardrails: LearningGuardrailsSchema.default({}),
});

// ============================================
// Template Library
// ============================================
export const ShortsTemplateSchema = z.object({
  id: z.string(),
  hookStyle: z.string(),
  structure: z.array(z.string()),
  ctaStyle: z.string(),
});

export const LongformTemplateSchema = z.object({
  id: z.string(),
  structure: z.array(z.string()),
  chaptering: z.boolean().default(true),
});

export const TemplateLibrarySchema = z.object({
  enabled: z.boolean().default(true),
  shortsTemplates: z.array(ShortsTemplateSchema).default([]),
  longformTemplates: z.array(LongformTemplateSchema).default([]),
});

// ============================================
// Originality System
// ============================================
export const CooldownsSchema = z.object({
  themeReuseCooldownVideos: z.number().default(30),
  topicFamilyCooldownVideos: z.number().default(10),
  templateCooldownVideos: z.number().default(5),
});

export const DiversityConstraintsSchema = z.object({
  maxSameTemplatePercentPerWeek: z.number().default(35),
  maxSameTopicFamilyPercentPerWeek: z.number().default(40),
});

export const SimilarityFiltersSchema = z.object({
  enabled: z.boolean().default(true),
  maxTitleSimilarity: z.number().min(0).max(1).default(0.80),
  maxHookSimilarity: z.number().min(0).max(1).default(0.75),
  maxScriptSimilarity: z.number().min(0).max(1).default(0.70),
});

export const OriginalityHistorySchema = z.object({
  keepLastNVideos: z.number().default(200),
});

export const OriginalitySchema = z.object({
  enabled: z.boolean().default(true),
  cooldowns: CooldownsSchema.default({}),
  diversityConstraints: DiversityConstraintsSchema.default({}),
  similarityFilters: SimilarityFiltersSchema.default({}),
  history: OriginalityHistorySchema.default({}),
});

// ============================================
// Fact Verification
// ============================================
export const FactVerificationRulesSchema = z.object({
  requireMinSourcesPerClaim: z.number().default(1),
  requireTwoSourcesForNonCommonClaims: z.boolean().default(true),
  preferredDomainsHint: z.array(z.string()).default([]),
});

export const FactVerificationSchema = z.object({
  enabled: z.boolean().default(true),
  rules: FactVerificationRulesSchema.default({}),
  blockIfUnverified: z.boolean().default(true),
});

// ============================================
// Rights Ledger
// ============================================
export const RightsLedgerConfigSchema = z.object({
  enabled: z.boolean().default(true),
  requireSourceForEveryAsset: z.boolean().default(true),
  storeLicenseNotes: z.boolean().default(true),
});

// ============================================
// Shadow Mode
// ============================================
export const QACheckSchema = z.string();

export const ShadowModeSchema = z.object({
  enabled: z.boolean().default(true),
  unlistedWarmupMinutes: z.number().default(30),
  qaChecks: z.array(QACheckSchema).default([]),
});

// ============================================
// Safety Controls
// ============================================
export const SafetyControlsSchema = z.object({
  emergencyStopEnabled: z.boolean().default(true),
  killSwitchCommand: z.boolean().default(true),
  autoPauseOnQuotaErrors: z.boolean().default(true),
  autoPauseOnAuthErrors: z.boolean().default(true),
});

// ============================================
// Starter Topic Families
// ============================================
export const TopicFamilySchema = z.object({
  id: z.string(),
  themes: z.array(z.string()),
  angles: z.array(z.string()),
});

export const StarterTopicFamiliesSchema = z.object({
  enabled: z.boolean().default(true),
  families: z.array(TopicFamilySchema).default([]),
});

// ============================================
// Guardrails
// ============================================
export const OutOfNicheBehaviorSchema = z.enum([
  'reject',
  'auto_reframe',
  'allow_with_warning',
]);

export const GuardrailsSchema = z.object({
  outOfNicheBehavior: OutOfNicheBehaviorSchema.default('reject'),
  requiredComplianceScore: z.number().min(0).max(1).default(0.85),
  enforceAtStages: z.array(z.enum(['prompt', 'plan', 'script', 'packaging'])).default(['prompt', 'plan', 'script', 'packaging']),
});

// ============================================
// Complete Blueprint Schema
// ============================================
export const BlueprintSchema = z.object({
  version: z.string().default('1.0'),
  channel: ChannelSchema,
  niche: NicheSchema,
  contentRules: ContentRulesSchema,
  format: FormatTypeSchema,
  packagingRules: PackagingRulesSchema,
  abTesting: ABTestingSchema.default({}),
  research: ResearchConfigSchema.default({}),
  growthMode: GrowthModeSchema.default({}),
  publishing: PublishingConfigSchema.default({}),
  adaptiveLearning: AdaptiveLearningSchema.default({}),
  templateLibrary: TemplateLibrarySchema.default({}),
  originality: OriginalitySchema.default({}),
  factVerification: FactVerificationSchema.default({}),
  rightsLedger: RightsLedgerConfigSchema.default({}),
  shadowMode: ShadowModeSchema.default({}),
  safetyControls: SafetyControlsSchema.default({}),
  starterTopicFamilies: StarterTopicFamiliesSchema.default({}),
  guardrails: GuardrailsSchema.default({}),
  /** Sleep/ambient content configuration (only used when channel.type = 'sleep_ambient') */
  sleepContent: SleepContentSchema.optional(),
});

export type Blueprint = z.infer<typeof BlueprintSchema>;
export type Channel = z.infer<typeof ChannelSchema>;
export type Niche = z.infer<typeof NicheSchema>;
export type ContentRules = z.infer<typeof ContentRulesSchema>;
export type FormatType = z.infer<typeof FormatTypeSchema>;
export type FormatConfig = z.infer<typeof FormatConfigSchema>;
export type PackagingRules = z.infer<typeof PackagingRulesSchema>;
export type ABTesting = z.infer<typeof ABTestingSchema>;
export type ResearchConfig = z.infer<typeof ResearchConfigSchema>;
export type GrowthMode = z.infer<typeof GrowthModeSchema>;
export type PublishingConfig = z.infer<typeof PublishingConfigSchema>;
export type AdaptiveLearning = z.infer<typeof AdaptiveLearningSchema>;
export type TemplateLibrary = z.infer<typeof TemplateLibrarySchema>;
export type ShortsTemplate = z.infer<typeof ShortsTemplateSchema>;
export type LongformTemplate = z.infer<typeof LongformTemplateSchema>;
export type Originality = z.infer<typeof OriginalitySchema>;
export type FactVerification = z.infer<typeof FactVerificationSchema>;
export type RightsLedgerConfig = z.infer<typeof RightsLedgerConfigSchema>;
export type ShadowMode = z.infer<typeof ShadowModeSchema>;
export type SafetyControls = z.infer<typeof SafetyControlsSchema>;
export type StarterTopicFamilies = z.infer<typeof StarterTopicFamiliesSchema>;
export type TopicFamily = z.infer<typeof TopicFamilySchema>;
export type Guardrails = z.infer<typeof GuardrailsSchema>;
export type SafeAreaConfig = z.infer<typeof SafeAreaConfigSchema>;
export type WordTimingConfig = z.infer<typeof WordTimingConfigSchema>;
export type CaptionFontConfig = z.infer<typeof CaptionFontConfigSchema>;
export type CaptionAnimationConfig = z.infer<typeof CaptionAnimationConfigSchema>;
export type CaptionsConfig = z.infer<typeof CaptionsConfigSchema>;
export type VisualScoringConfig = z.infer<typeof VisualScoringConfigSchema>;
export type VisualQAConfig = z.infer<typeof VisualQAConfigSchema>;
export type VideoGenerationConfig = z.infer<typeof VideoGenerationConfigSchema>;
export type VisualsConfig = z.infer<typeof VisualsConfigSchema>;
export type ChannelType = z.infer<typeof ChannelTypeSchema>;

// Re-export sleep content types
export { SleepContentSchema } from './schema-sleep.js';
export type { SleepContent } from './schema-sleep.js';
export type {
  SceneType,
  SceneLocation,
  WeatherType,
  AmbientSoundLayer,
  MusicLayer,
  SleepAudioConfig,
  SleepVisualConfig,
  ConceptTemplate,
  ConceptGenerationConfig,
  SleepTitleConfig,
  SleepPackagingConfig,
} from './schema-sleep.js';
