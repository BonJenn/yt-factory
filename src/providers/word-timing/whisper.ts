/**
 * Whisper-based Word Timing Provider
 *
 * Uses OpenAI Whisper for forced alignment to get precise word-level timestamps.
 * Falls back to even split if Whisper is not available.
 */

import { spawn } from 'child_process';
import { existsSync, readFileSync, unlinkSync, writeFileSync } from 'fs';
import { resolve, dirname } from 'path';
import {
  WordTimingProvider,
  WordTimingProviderConfig,
  WordTimingResult,
  WordTimingOptions,
  WordTiming,
  normalizeWordTimings,
  generateEvenSplitTimings,
} from '../interfaces/word-timing.js';
import { logger } from '../../utils/logger.js';

export class WhisperWordTimingProvider implements WordTimingProvider {
  readonly name = 'whisper';
  private config: WordTimingProviderConfig;
  private whisperAvailable: boolean | null = null;

  constructor(config: WordTimingProviderConfig = {}) {
    this.config = {
      modelSize: config.modelSize || 'base',
      device: config.device || 'cpu',
      threads: config.threads || 4,
      ...config,
    };
  }

  async isAvailable(): Promise<boolean> {
    if (this.whisperAvailable !== null) {
      return this.whisperAvailable;
    }

    try {
      // Check Python whisper module (preferred - most reliable)
      const pythonCheck = await this.runCommand('python3', [
        '-c',
        'import whisper; print(whisper.__version__)',
      ]);

      if (pythonCheck.exitCode === 0 && pythonCheck.stdout.trim()) {
        this.whisperAvailable = true;
        const version = pythonCheck.stdout.trim();
        const device = await this.detectDevice();
        logger.info({ version, device }, 'Whisper available');
        return true;
      }

      // Try whisper CLI
      const cliCheck = await this.runCommand('which', ['whisper']);
      if (cliCheck.exitCode === 0) {
        this.whisperAvailable = true;
        logger.info('Whisper available via CLI');
        return true;
      }

      // Try whisper-cpp
      const cppCheck = await this.runCommand('which', ['whisper-cpp']);
      if (cppCheck.exitCode === 0) {
        this.whisperAvailable = true;
        logger.info('Whisper available via whisper-cpp');
        return true;
      }

      this.whisperAvailable = false;
      logger.warn(
        'Whisper not available. Install with: pip install openai-whisper ' +
        '(see docs/word-timing-setup.md for details)'
      );
      return false;
    } catch {
      this.whisperAvailable = false;
      return false;
    }
  }

  private async detectDevice(): Promise<'cpu' | 'cuda' | 'mps'> {
    try {
      const result = await this.runCommand('python3', [
        '-c',
        `import torch
if torch.cuda.is_available():
    print("cuda")
elif hasattr(torch.backends, 'mps') and torch.backends.mps.is_available():
    print("mps")
else:
    print("cpu")`,
      ]);

      const device = result.stdout.trim() as 'cpu' | 'cuda' | 'mps';
      if (['cuda', 'mps', 'cpu'].includes(device)) {
        return device;
      }
    } catch {
      // Fallback to CPU
    }
    return 'cpu';
  }

  async getWordTimings(
    audioPath: string,
    transcript: string,
    options: WordTimingOptions = {}
  ): Promise<WordTimingResult> {
    const available = await this.isAvailable();

    if (!available) {
      logger.warn('Whisper not available, falling back to even split');
      // Get audio duration for fallback
      const durationMs = await this.getAudioDuration(audioPath);
      return generateEvenSplitTimings(transcript, durationMs, options);
    }

    try {
      const result = await this.runWhisperAlignment(audioPath, transcript);

      if (result.words.length === 0) {
        logger.warn('Whisper returned no words, falling back to even split');
        const durationMs = await this.getAudioDuration(audioPath);
        return generateEvenSplitTimings(transcript, durationMs, options);
      }

      // Normalize the timings
      const normalized = normalizeWordTimings(result.words, options);

      return {
        words: normalized,
        totalDurationMs: result.totalDurationMs,
        provider: 'whisper',
      };
    } catch (error) {
      logger.error({ error }, 'Whisper alignment failed, falling back to even split');
      const durationMs = await this.getAudioDuration(audioPath);
      return generateEvenSplitTimings(transcript, durationMs, options);
    }
  }

  private async runWhisperAlignment(
    audioPath: string,
    transcript: string
  ): Promise<{ words: WordTiming[]; totalDurationMs: number }> {
    const tempDir = dirname(audioPath);
    const outputPath = resolve(tempDir, 'whisper_output.json');

    // Detect device for optimal performance
    const device = await this.detectDevice();

    // Create a Python script for Whisper alignment with word timestamps
    const scriptPath = resolve(tempDir, 'whisper_align.py');
    const pythonScript = `
import whisper
import json
import sys
import warnings
warnings.filterwarnings("ignore")

audio_path = sys.argv[1]
output_path = sys.argv[2]
model_size = sys.argv[3] if len(sys.argv) > 3 else "base"
device = sys.argv[4] if len(sys.argv) > 4 else "cpu"

# Auto-detect device if needed
if device == "auto":
    import torch
    if torch.cuda.is_available():
        device = "cuda"
    elif hasattr(torch.backends, 'mps') and torch.backends.mps.is_available():
        device = "mps"
    else:
        device = "cpu"

print(f"Using {model_size} model on {device}", file=sys.stderr)

# Load model on detected device
model = whisper.load_model(model_size, device=device)

# Transcribe with word timestamps
# Use fp16 on GPU for speed, fp32 on CPU for stability
use_fp16 = device != "cpu"
result = model.transcribe(audio_path, word_timestamps=True, language="en", fp16=use_fp16)

# Extract word timings
words = []
for segment in result.get("segments", []):
    for word_info in segment.get("words", []):
        words.append({
            "word": word_info["word"].strip(),
            "start": int(word_info["start"] * 1000),
            "end": int(word_info["end"] * 1000),
            "probability": word_info.get("probability", 1.0)
        })

output = {
    "words": words,
    "duration": int(result.get("duration", 0) * 1000) if result.get("duration") else 0,
    "device": device
}

with open(output_path, "w") as f:
    json.dump(output, f)

print("SUCCESS")
`;

    writeFileSync(scriptPath, pythonScript);

    try {
      const result = await this.runCommand('python3', [
        scriptPath,
        audioPath,
        outputPath,
        this.config.modelSize || 'base',
        device,
      ]);

      if (result.exitCode !== 0 || !result.stdout.includes('SUCCESS')) {
        throw new Error(`Whisper failed: ${result.stderr}`);
      }

      // Read the output
      const output = JSON.parse(readFileSync(outputPath, 'utf-8'));

      const words: WordTiming[] = output.words.map((w: {
        word: string;
        start: number;
        end: number;
        probability?: number;
      }) => ({
        word: w.word,
        startMs: w.start,
        endMs: w.end,
        confidence: w.probability || 1.0,
      }));

      return {
        words,
        totalDurationMs: output.duration,
      };
    } finally {
      // Cleanup temp files
      if (existsSync(scriptPath)) unlinkSync(scriptPath);
      if (existsSync(outputPath)) unlinkSync(outputPath);
    }
  }

  private async getAudioDuration(audioPath: string): Promise<number> {
    try {
      const result = await this.runCommand('ffprobe', [
        '-v', 'quiet',
        '-show_entries', 'format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        audioPath,
      ]);

      if (result.exitCode === 0 && result.stdout.trim()) {
        return parseFloat(result.stdout.trim()) * 1000;
      }
    } catch {
      // Fallback to default
    }
    return 30000; // Default 30 seconds
  }

  private runCommand(
    command: string,
    args: string[]
  ): Promise<{ exitCode: number; stdout: string; stderr: string }> {
    return new Promise((resolve) => {
      const proc = spawn(command, args, {
        stdio: ['pipe', 'pipe', 'pipe'],
      });

      let stdout = '';
      let stderr = '';

      proc.stdout?.on('data', (data) => {
        stdout += data.toString();
      });

      proc.stderr?.on('data', (data) => {
        stderr += data.toString();
      });

      proc.on('close', (code) => {
        resolve({
          exitCode: code || 0,
          stdout,
          stderr,
        });
      });

      proc.on('error', () => {
        resolve({
          exitCode: 1,
          stdout: '',
          stderr: 'Command not found',
        });
      });
    });
  }
}

export function createWhisperWordTimingProvider(
  config?: WordTimingProviderConfig
): WordTimingProvider {
  return new WhisperWordTimingProvider(config);
}
