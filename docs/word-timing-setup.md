# Word Timing Setup Guide

Word-level timing enables precise caption synchronization in yt-factory. Each word appears on screen exactly when it's spoken.

## Quick Setup

```bash
# Run the setup script
./scripts/setup-whisper.sh

# Or install manually
pip install openai-whisper
```

## How It Works

1. **TTS generates audio** - ElevenLabs creates narration
2. **Whisper aligns words** - Forced alignment finds exact word boundaries
3. **Captions sync** - ASS subtitles show one word at a time, perfectly timed

## Configuration

In your blueprint YAML:

```yaml
format:
  shorts:
    captions:
      wordTiming:
        provider: whisper       # 'whisper' or 'even_split'
        minWordDurationMs: 80   # Prevent flicker
        mergeShortWords: true   # Combine 1-2 char words
        syncOffsetMs: -50       # Show word 50ms early
```

## Model Selection

| Model | Memory | Speed | Accuracy |
|-------|--------|-------|----------|
| tiny | ~1GB | Fast | Lower |
| base | ~1.5GB | Good | Good |
| small | ~2.5GB | Slower | Better |

For 8GB Mac, use `tiny` or `base`.

## GPU Acceleration

Whisper automatically detects:
- **CUDA** (NVIDIA GPUs)
- **MPS** (Apple Silicon Metal)
- **CPU** (fallback, slower)

## Troubleshooting

### Whisper not detected

```bash
# Check installation
python3 -c "import whisper; print(whisper.__version__)"

# Reinstall if needed
pip install --upgrade openai-whisper
```

### Out of memory

Use a smaller model:

```bash
python3 -c "import whisper; whisper.load_model('tiny')"
```

### Slow performance

- Close other apps to free memory
- Use `tiny` model for speed
- Apple Silicon uses Metal acceleration automatically

## Fallback Behavior

If Whisper is unavailable, yt-factory falls back to `even_split`:
- Words distributed evenly across audio duration
- Less accurate but always works
- No additional dependencies

## Manual Testing

Test word timing on an audio file:

```bash
python3 << 'EOF'
import whisper

model = whisper.load_model("base")
result = model.transcribe("path/to/audio.mp3", word_timestamps=True)

for segment in result["segments"]:
    for word in segment.get("words", []):
        print(f"{word['start']:.2f} - {word['end']:.2f}: {word['word']}")
EOF
```
