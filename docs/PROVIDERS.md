# Provider Configuration Guide

This document explains how to switch between different providers for visuals, word timing alignment, and other services in yt-factory.

## Table of Contents

1. [Word Timing Providers](#word-timing-providers)
2. [Visual Providers](#visual-providers)
3. [Visual Scoring Configuration](#visual-scoring-configuration)
4. [Visual QA Configuration](#visual-qa-configuration)
5. [Caption Configuration](#caption-configuration)

---

## Word Timing Providers

Word timing providers generate precise word-level timestamps for caption synchronization.

### Available Providers

| Provider | Description | Requirements |
|----------|-------------|--------------|
| `whisper` | Uses OpenAI Whisper for forced alignment | Python 3.8+, `pip install openai-whisper` |
| `even_split` | Evenly distributes words across duration | None (always available) |
| `tts_native` | Uses TTS provider's native timestamps | TTS provider must support it |

### Configuration

In your blueprint YAML:

```yaml
format:
  shorts:
    captions:
      wordTiming:
        provider: whisper  # or 'even_split' or 'tts_native'
        minWordDurationMs: 80
        mergeShortWords: true
        shortWordThreshold: 2
        syncOffsetMs: -50  # Show words 50ms earlier
```

### Switching Providers

#### Using Whisper (Recommended for accuracy)

1. Install Whisper:
   ```bash
   pip install openai-whisper
   ```

2. Set in blueprint:
   ```yaml
   wordTiming:
     provider: whisper
   ```

3. The system will automatically fall back to `even_split` if Whisper is unavailable.

#### Using Even Split (No dependencies)

Set in blueprint:
```yaml
wordTiming:
  provider: even_split
```

This distributes words evenly across the audio duration. Less accurate but always works.

---

## Visual Providers

Visual providers source stock footage and images for your videos.

### Available Providers

| Provider | Description | API Key Required |
|----------|-------------|------------------|
| `pexels` | Pexels stock video/photo API | Yes (`PEXELS_API_KEY`) |
| `local_stub` | Uses local files for development | No |

### Configuration

In `config.yaml`:

```yaml
providers:
  visual:
    type: pexels  # or 'local_stub'
    maxResultsPerQuery: 15
    preferredResolutions:
      longform: '1920x1080'
      shorts: '1080x1920'
```

### Adding New Visual Providers

1. Create a new file in `src/providers/visual/`:

```typescript
import { VisualProvider, VisualSearchOptions, VisualSearchResult } from '../interfaces/visual.js';

export class MyVisualProvider implements VisualProvider {
  readonly name = 'my_provider';

  async search(options: VisualSearchOptions): Promise<VisualSearchResult> {
    // Implement search logic
  }

  async download(asset: VisualAsset, outputDir: string): Promise<VisualDownloadResult> {
    // Implement download logic
  }

  async getAssetById(id: string, type: 'video' | 'image'): Promise<VisualAsset | null> {
    // Implement asset lookup
  }
}
```

2. Register in `src/providers/index.ts`:

```typescript
import { createMyVisualProvider } from './visual/my-provider.js';

// In createProviders():
if (config.providers.visual.type === 'my_provider') {
  visual = createMyVisualProvider(config);
}
```

---

## Visual Scoring Configuration

The visual scoring system filters and ranks candidates for semantic relevance.

### Configuration

In your blueprint:

```yaml
format:
  shorts:
    visuals:
      scoring:
        enabled: true
        minRelevanceScore: 0.65  # 0-1, higher = stricter
        disallowCategories:
          - person
          - people
          - office
          - handshake
          - business
        requireCategories: []  # Optional: require specific categories
        preferCategories:
          - animal
          - wildlife
          - nature
        useCLIPEmbeddings: false  # Future: enable CLIP-based scoring
        useVisionCaptioning: true
```

### Category Detection

The scorer detects these category patterns:

- **person**: person, people, man, woman, child, face, portrait, selfie
- **office**: office, workplace, desk, meeting, business, corporate
- **animal**: animal, wildlife, creature, bird, fish, mammal, marine
- **nature**: nature, landscape, forest, ocean, mountain, sunset
- **technology**: technology, computer, phone, robot, digital

### Disabling Scoring

To disable scoring (accept all assets):

```yaml
visuals:
  scoring:
    enabled: false
```

---

## Visual QA Configuration

The QA system validates assets before they enter the edit pipeline.

### Configuration

```yaml
format:
  shorts:
    visuals:
      qa:
        enabled: true
        validateBeforeEdit: true
        reencodeIfNeeded: true
        targetFps: 30
        targetCodec: h264  # or 'h265'
        maxRetries: 3
```

### What Gets Validated

1. **File existence** - Asset file must exist
2. **Non-empty** - File size > 0 bytes
3. **Video stream** - Must have a valid video stream
4. **Duration** - Must have positive duration
5. **Codec compatibility** - Re-encodes if needed
6. **Frame rate** - Normalizes to target FPS

### Disabling QA

```yaml
visuals:
  qa:
    enabled: false
```

---

## Caption Configuration

### Safe Area Configuration

Ensures captions stay within the "safe zone" of the screen:

```yaml
captions:
  safeArea:
    leftPct: 10   # 10% margin from left
    rightPct: 10  # 10% margin from right
    topPct: 12    # 12% margin from top
    bottomPct: 12 # 12% margin from bottom
```

For a 1080x1920 Shorts video, this creates:
- Left/Right margins: 108px each
- Top/Bottom margins: ~230px each
- Safe width: 864px
- Safe height: 1460px

### Font Configuration

```yaml
captions:
  font:
    family: 'Montserrat ExtraBold'
    minSize: 48
    maxSize: 96
    autoSize: true  # Automatically size to fit safe area
    color: '&H00FFFF&'  # Yellow (BGR format)
    outlineColor: '&HFFFFFF&'  # White
    outlineWidth: 5
    shadowDepth: 0
```

### Animation Configuration

```yaml
captions:
  animation:
    enabled: false
    scaleIn: 105  # Start at 105% scale
    fadeInMs: 50
    fadeOutMs: 50
```

### Output Formats

```yaml
captions:
  burnIn: true     # Burn captions into video
  outputVtt: true  # Generate VTT file
  outputAss: true  # Generate ASS file (recommended for Shorts)
```

---

## Environment Variables

| Variable | Description | Required |
|----------|-------------|----------|
| `PEXELS_API_KEY` | Pexels API key for stock visuals | For Pexels provider |
| `ELEVENLABS_API_KEY` | ElevenLabs API key for TTS | For ElevenLabs TTS |
| `ELEVENLABS_VOICE_ID` | Default voice ID | Optional |
| `OPENAI_API_KEY` | OpenAI API key for LLM | Yes |
| `TAVILY_API_KEY` | Tavily API key for research | Yes |
| `YOUTUBE_CLIENT_ID` | YouTube OAuth client ID | For uploads |
| `YOUTUBE_CLIENT_SECRET` | YouTube OAuth client secret | For uploads |

---

## Troubleshooting

### Whisper Not Available

If you see "Whisper not available, falling back to even_split":

1. Install Whisper:
   ```bash
   pip install openai-whisper
   ```

2. Or use even_split explicitly:
   ```yaml
   wordTiming:
     provider: even_split
   ```

### Visuals Showing Wrong Content

1. Check `disallowCategories` includes unwanted content types
2. Increase `minRelevanceScore` (e.g., 0.75)
3. Add specific terms to `disallowCategories`:
   ```yaml
   disallowCategories:
     - person
     - people
     - office
     - business
     - handshake
     - meeting
     - presentation
   ```

### Captions Cut Off

1. Increase safe area margins:
   ```yaml
   safeArea:
     leftPct: 15
     rightPct: 15
   ```

2. Enable autoSize and set smaller maxSize:
   ```yaml
   font:
     autoSize: true
     maxSize: 72
   ```

### Video Duration Mismatch

The QA system should normalize clips to the same frame rate. If issues persist:

1. Ensure QA is enabled:
   ```yaml
   qa:
     enabled: true
     reencodeIfNeeded: true
   ```

2. Check that all clips are being normalized to 30fps:
   ```yaml
   qa:
     targetFps: 30
   ```
