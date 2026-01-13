# Narrative Content Pipeline (Crime/Mystery Stories)

## Overview

A new channel type for generating narrated story content with AI images, voice-over, and dramatic music. Perfect for true crime, mystery stories, horror tales, etc.

## Pipeline Comparison

```
SLEEP/AMBIENT PIPELINE (current)
================================
concept → visuals → loop → audio → edit → packaging → upload
   │         │        │       │
   │    1 AI clip   10hrs   ambient
   │                        sounds
   └── "POV cozy cabin rain"


NARRATIVE PIPELINE (new)
========================
research → script → tts → images → compose → music → captions → packaging → upload
    │         │       │       │        │        │         │
    │     3000     audio   15-20    video    dramatic   burn-in
    │     words    file    images   timeline  score     subs
    │
    └── "The Mysterious Disappearance of Flight 412"
```

## New Pipeline Stages

### 1. Research Stage
```typescript
// src/core/pipeline/stages/research.ts
interface ResearchInput {
  topic: string;           // "unsolved disappearances"
  specificCase?: string;   // "Maura Murray case"
  style: 'true_crime' | 'mystery' | 'horror_fiction' | 'historical';
}

interface ResearchOutput {
  title: string;
  outline: string[];       // Story beats
  facts: string[];         // Key facts/events
  sources: string[];       // For description/credits
  characters: string[];    // People involved
  timeline: string[];      // Chronological events
}

// Uses web search + LLM to gather and structure information
// For fiction: LLM generates original plot
```

### 2. Script Stage
```typescript
// src/core/pipeline/stages/script.ts
interface ScriptInput {
  research: ResearchOutput;
  targetDurationMinutes: number;  // 10-15 min
  tone: 'suspenseful' | 'documentary' | 'dramatic' | 'eerie';
  narratorStyle: 'serious' | 'conversational' | 'dramatic';
}

interface ScriptOutput {
  title: string;
  fullScript: string;           // Complete narration text
  segments: ScriptSegment[];    // Broken into timed chunks
  wordCount: number;
  estimatedDuration: number;    // Based on WPM
}

interface ScriptSegment {
  id: number;
  text: string;
  imagePrompt: string;          // What visual to show
  duration: number;             // Estimated seconds
  mood: string;                 // For music/pacing
}

// LLM generates engaging narrative script
// ~150 words per minute = 1500 words for 10 min video
```

### 3. TTS Stage
```typescript
// src/core/pipeline/stages/tts.ts
interface TTSInput {
  script: ScriptOutput;
  voiceProvider: 'elevenlabs' | 'openai';
  voiceId: string;
  speed: number;              // 0.8 - 1.2
}

interface TTSOutput {
  audioPath: string;          // Full narration audio
  duration: number;
  segmentTimings: Array<{
    segmentId: number;
    startTime: number;
    endTime: number;
  }>;
  wordTimings?: WordTiming[]; // For precise captions
}

// Generate voice narration
// ElevenLabs for quality, OpenAI TTS for cost
```

### 4. Images Stage
```typescript
// src/core/pipeline/stages/narrative-images.ts
interface ImagesInput {
  script: ScriptOutput;
  style: ImageStyle;
  provider: 'dalle' | 'midjourney' | 'flux';
}

interface ImageStyle {
  aesthetic: 'realistic' | 'cinematic' | 'noir' | 'vintage' | 'illustration';
  colorPalette: 'dark' | 'muted' | 'dramatic' | 'desaturated';
  consistency: string[];      // Style keywords to repeat
}

interface ImagesOutput {
  images: Array<{
    segmentId: number;
    path: string;
    prompt: string;
  }>;
  totalCost: number;
}

// Generate 15-25 images based on script segments
// Maintain visual consistency across images
```

### 5. Compose Stage
```typescript
// src/core/pipeline/stages/compose.ts
interface ComposeInput {
  tts: TTSOutput;
  images: ImagesOutput;
  script: ScriptOutput;
  effects: {
    kenBurns: boolean;        // Slow zoom/pan
    transitions: 'crossfade' | 'fade_black' | 'cut';
    transitionDuration: number;
  };
}

interface ComposeOutput {
  videoPath: string;          // Video with narration, no music yet
  duration: number;
}

// FFmpeg composition:
// - Each image displayed for segment duration
// - Ken Burns effect (slow zoom 1.0 → 1.1 over duration)
// - Crossfade transitions between images
// - Narration audio synced
```

### 6. Music Stage
```typescript
// src/core/pipeline/stages/narrative-music.ts
interface MusicInput {
  compose: ComposeOutput;
  script: ScriptOutput;
  mood: 'tense' | 'sad' | 'mysterious' | 'dramatic' | 'dark';
}

interface MusicOutput {
  videoPath: string;          // Video with music added
  musicTracks: string[];      // Tracks used
}

// Add background music:
// - Duck under narration (reduce volume when speaking)
// - Match mood to script segments
// - Fade in/out at start/end
```

### 7. Captions Stage
```typescript
// src/core/pipeline/stages/captions.ts
interface CaptionsInput {
  video: MusicOutput;
  tts: TTSOutput;            // Has word timings
  style: CaptionStyle;
}

interface CaptionStyle {
  position: 'bottom' | 'center';
  fontSize: number;
  fontColor: string;
  backgroundColor: string;
  maxWordsPerLine: number;
}

interface CaptionsOutput {
  videoPath: string;          // Final video with burned-in captions
  vttPath: string;            // Also output VTT for YouTube
}
```

## Blueprint Schema Addition

```typescript
// src/core/blueprint/schema-narrative.ts
const NarrativeContentSchema = z.object({
  enabled: z.boolean(),

  // Content settings
  style: z.enum(['true_crime', 'mystery', 'horror_fiction', 'historical']),
  targetDurationMinutes: z.number().min(5).max(30).default(12),

  // Voice settings
  tts: z.object({
    provider: z.enum(['elevenlabs', 'openai']).default('elevenlabs'),
    voiceId: z.string(),
    speed: z.number().min(0.8).max(1.2).default(1.0),
  }),

  // Visual settings
  images: z.object({
    provider: z.enum(['dalle', 'flux']).default('dalle'),
    count: z.number().min(10).max(30).default(18),
    style: z.object({
      aesthetic: z.enum(['realistic', 'cinematic', 'noir', 'vintage']),
      colorPalette: z.enum(['dark', 'muted', 'dramatic']),
    }),
  }),

  // Composition
  effects: z.object({
    kenBurns: z.boolean().default(true),
    kenBurnsIntensity: z.number().min(1.0).max(1.2).default(1.08),
    transitions: z.enum(['crossfade', 'fade_black']).default('crossfade'),
    transitionDuration: z.number().default(1.0),
  }),

  // Audio
  music: z.object({
    mood: z.array(z.string()).default(['dark', 'tense', 'mysterious']),
    volume: z.number().default(0.15),
    duckingDb: z.number().default(-12),  // Reduce by 12dB under voice
  }),

  // Captions
  captions: z.object({
    burnIn: z.boolean().default(true),
    style: z.enum(['standard', 'cinematic', 'minimal']).default('cinematic'),
  }),

  // Topics pool for random selection
  topics: z.array(z.object({
    category: z.string(),
    items: z.array(z.string()),
    weight: z.number().default(1),
  })),
});
```

## Sample Blueprint

```yaml
# channels/dark-mysteries/blueprint.yaml
version: '1.0'
channel:
  slug: dark-mysteries
  displayName: Dark Mysteries
  locale: en-US
  type: narrative_crime

niche:
  id: true_crime
  description: True crime stories, unsolved mysteries, and dark historical events
  allowedTopics:
    - unsolved disappearances
    - cold cases
    - mysterious deaths
    - historical mysteries
    - unexplained events
  disallowedTopics:
    - living victims (without consent)
    - ongoing investigations
    - graphic violence details
    - child victims (detailed)

contentRules:
  tone:
    - serious
    - respectful
    - suspenseful
  safety:
    monetizationSafe: true
    avoidGraphicDetails: true
    respectVictims: true

narrativeContent:
  enabled: true
  style: true_crime
  targetDurationMinutes: 12

  tts:
    provider: elevenlabs
    voiceId: "pNInz6obpgDQGcFmaJgB"  # "Adam" - deep, serious
    speed: 0.95

  images:
    provider: dalle
    count: 18
    style:
      aesthetic: cinematic
      colorPalette: dark

  effects:
    kenBurns: true
    kenBurnsIntensity: 1.08
    transitions: crossfade
    transitionDuration: 1.5

  music:
    mood: [dark, tense, mysterious, cinematic]
    volume: 0.12
    duckingDb: -14

  captions:
    burnIn: true
    style: cinematic

  topics:
    - category: disappearances
      weight: 3
      items:
        - The Vanishing of Maura Murray
        - DB Cooper - The Perfect Escape
        - The Springfield Three
        - Malaysia Airlines Flight 370
        - The Beaumont Children

    - category: unsolved_murders
      weight: 3
      items:
        - The Black Dahlia
        - The Zodiac Killer
        - JonBenét Ramsey
        - The Delphi Murders

    - category: mysterious_deaths
      weight: 2
      items:
        - Elisa Lam - The Cecil Hotel
        - The Dyatlov Pass Incident
        - The Somerton Man
        - The Lead Masks of Vintem Hill

    - category: historical_mysteries
      weight: 2
      items:
        - The Lost Colony of Roanoke
        - The Mary Celeste
        - The Princes in the Tower
        - Amelia Earhart

packaging:
  title:
    templates:
      - "The Disturbing Case of {topic}"
      - "{topic} | What Really Happened?"
      - "The Unsolved Mystery of {topic}"
      - "{topic} - The Story No One Tells"
  thumbnail:
    style:
      composition: dark, moody key image
      textOverlay: true
      maxWords: 4
  baseTags:
    - true crime
    - mystery
    - unsolved
    - documentary
    - crime documentary
    - cold case

publishing:
  selectedPreset: daily
  cadencePresets:
    - name: daily
      maxPublishesPerDay: 1
      minHoursBetweenPublishes: 20
```

## FFmpeg Commands

### Ken Burns Effect
```bash
# Slow zoom from 1.0x to 1.08x over 8 seconds
ffmpeg -loop 1 -i image.jpg -vf "
  scale=8000:-1,
  zoompan=z='min(zoom+0.001,1.08)':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=240:s=1920x1080:fps=30
" -t 8 -c:v libx264 -pix_fmt yuv420p segment.mp4
```

### Crossfade Transitions
```bash
# Crossfade between two segments (1 second overlap)
ffmpeg -i seg1.mp4 -i seg2.mp4 -filter_complex "
  [0:v][1:v]xfade=transition=fade:duration=1:offset=7[v]
" -map "[v]" output.mp4
```

### Audio Ducking
```bash
# Duck music under voice using sidechaincompress
ffmpeg -i narration.wav -i music.mp3 -filter_complex "
  [1:a]asplit=2[music1][music2];
  [0:a][music2]sidechaincompress=threshold=0.02:ratio=6:attack=200:release=1000[ducked];
  [ducked]volume=0.15[musicfinal];
  [0:a][musicfinal]amix=inputs=2:duration=first[out]
" -map "[out]" mixed.wav
```

### Burn-in Captions
```bash
# Cinematic style captions
ffmpeg -i video.mp4 -vf "
  subtitles=captions.srt:force_style='
    FontName=Arial,
    FontSize=24,
    PrimaryColour=&HFFFFFF,
    OutlineColour=&H000000,
    BorderStyle=3,
    Outline=2,
    Shadow=1,
    MarginV=60
  '
" -c:a copy output.mp4
```

## Cost Estimate Per Video

```
12-minute narrative video:
─────────────────────────────────────
Research (web + LLM)         $0.05
Script generation (LLM)      $0.10
TTS - ElevenLabs (2000 chars) $0.30
     OR OpenAI TTS           $0.10
Images - DALL-E (18 × $0.04) $0.72
Music (royalty-free)         $0.00
Compute (5 min processing)   $0.03
─────────────────────────────────────
Total (ElevenLabs):          ~$1.20
Total (OpenAI TTS):          ~$1.00
```

## Implementation Order

### Phase 1: Core Stages (1 week)
- [ ] Script stage (LLM narrative generation)
- [ ] TTS stage (ElevenLabs + OpenAI providers)
- [ ] Basic image generation

### Phase 2: Composition (1 week)
- [ ] Ken Burns effect utility
- [ ] Image-to-video composition
- [ ] Crossfade transitions
- [ ] Audio sync

### Phase 3: Polish (1 week)
- [ ] Music integration with ducking
- [ ] Caption generation and burn-in
- [ ] Thumbnail generation

### Phase 4: Integration (3 days)
- [ ] New channel type in schema
- [ ] Pipeline routing based on channel type
- [ ] Sample blueprint
- [ ] Testing end-to-end

**Total: ~3.5 weeks**

## File Structure

```
src/
├── core/
│   ├── blueprint/
│   │   ├── schema.ts              # Add narrative type
│   │   └── schema-narrative.ts    # New schema
│   └── pipeline/
│       ├── job.ts                 # Route to correct pipeline
│       └── stages/
│           ├── research.ts        # NEW
│           ├── script.ts          # NEW
│           ├── tts.ts             # NEW
│           ├── narrative-images.ts # NEW
│           ├── compose.ts         # NEW
│           ├── narrative-music.ts # NEW
│           └── captions.ts        # NEW
├── providers/
│   ├── tts/
│   │   ├── elevenlabs.ts          # NEW
│   │   └── openai-tts.ts          # NEW
│   └── interfaces/
│       └── tts.ts                 # NEW
└── utils/
    └── ffmpeg.ts                  # Add Ken Burns, ducking utilities
```

## Voice Options

### ElevenLabs Voices (Recommended)
- **Adam** - Deep, authoritative (true crime)
- **Antoni** - Warm, storytelling
- **Josh** - Young, engaging
- **Rachel** - Female, serious

### OpenAI TTS Voices (Budget)
- **onyx** - Deep male
- **nova** - Female
- **echo** - Male, neutral

## Example Output

**Title:** "The Disturbing Disappearance of Maura Murray | What Really Happened?"

**Script excerpt:**
> "On the evening of February 9th, 2004, a young nursing student named Maura Murray made a series of strange decisions that would lead to one of America's most baffling missing persons cases. What happened in those final hours? And why, after two decades, does this case still haunt investigators?"

**Visual sequence:**
1. Dark highway at night (establishing)
2. Old photograph of Maura
3. Map of New Hampshire
4. The crash site
5. Police search parties
6. Missing person poster
... etc

**Duration:** 11:47
**Images:** 18
**Music:** Dark ambient, piano undertones
