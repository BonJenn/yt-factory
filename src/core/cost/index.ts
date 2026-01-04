import { Blueprint } from '../blueprint/schema.js';
import { Providers } from '../../providers/index.js';
import { loadConfig } from '../../utils/config.js';
import { recordCost, CostCategory } from '../../db/models/cost.js';

export interface CostEstimate {
  format: 'short' | 'long';
  estimatedCost: Record<string, number>;
  breakdown: string;
}

export class CostEstimator {
  private blueprint: Blueprint;
  private providers: Providers;
  private config = loadConfig();

  constructor(blueprint: Blueprint, providers: Providers) {
    this.blueprint = blueprint;
    this.providers = providers;
  }

  async estimate(options: {
    format: 'short' | 'long';
    prompt?: string;
    length?: string;
  }): Promise<CostEstimate> {
    const costs: Record<string, number> = {
      llm: 0,
      tts: 0,
      visual: 0,
      music: 0,
      research: 0,
      encoding: 0,
    };

    const formatConfig = options.format === 'short'
      ? this.blueprint.format.shorts
      : this.blueprint.format.longform;

    // Estimate duration
    const targetDuration = formatConfig
      ? (formatConfig.lengthBounds.minSeconds + formatConfig.lengthBounds.maxSeconds) / 2
      : options.format === 'short' ? 45 : 600;

    // LLM costs (research, planning, script, packaging)
    const estimatedLLMCalls = 8; // Research, plan, script gen, title gen, etc.
    const avgInputTokens = 2000;
    const avgOutputTokens = 1000;
    costs.llm = estimatedLLMCalls * (
      (avgInputTokens / 1000) * this.config.costs.llm.inputTokensPer1k +
      (avgOutputTokens / 1000) * this.config.costs.llm.outputTokensPer1k
    );

    // TTS costs
    const wordsPerMinute = formatConfig?.narration.voiceDefaults.wpm || 165;
    const estimatedWords = Math.ceil((targetDuration / 60) * wordsPerMinute);
    const estimatedChars = estimatedWords * 5; // Average word length
    costs.tts = estimatedChars * this.config.costs.tts.perCharacter;

    // Visual costs (stock footage)
    const estimatedSegments = options.format === 'short' ? 5 : 15;
    costs.visual = estimatedSegments * (
      this.config.costs.visual.perRequest +
      this.config.costs.visual.perDownload
    );

    // Research costs
    const estimatedQueries = 5;
    costs.research = estimatedQueries * this.config.costs.research.perQuery;

    // Encoding costs (rough compute estimate)
    costs.encoding = targetDuration * 0.001;

    // Generate breakdown string
    const breakdown = this.formatBreakdown(costs, targetDuration);

    return {
      format: options.format,
      estimatedCost: costs,
      breakdown,
    };
  }

  private formatBreakdown(costs: Record<string, number>, duration: number): string {
    const lines: string[] = [];
    const total = Object.values(costs).reduce((a, b) => a + b, 0);

    lines.push('='.repeat(40));
    lines.push('COST ESTIMATE');
    lines.push('='.repeat(40));
    lines.push('');
    lines.push(`Estimated Duration: ${duration}s`);
    lines.push('');
    lines.push('Breakdown:');

    for (const [category, cost] of Object.entries(costs)) {
      if (cost > 0) {
        lines.push(`  ${category.padEnd(12)}: $${cost.toFixed(4)}`);
      }
    }

    lines.push('');
    lines.push('-'.repeat(40));
    lines.push(`  TOTAL       : $${total.toFixed(4)}`);
    lines.push('='.repeat(40));

    return lines.join('\n');
  }
}

export class CostTracker {
  private jobId: string;

  constructor(jobId: string) {
    this.jobId = jobId;
  }

  record(
    category: CostCategory,
    amount: number,
    units?: string,
    quantity?: number
  ): void {
    recordCost(this.jobId, 'actual', category, amount, units, quantity);
  }

  recordLLM(inputTokens: number, outputTokens: number): void {
    const config = loadConfig();
    const cost = (
      (inputTokens / 1000) * config.costs.llm.inputTokensPer1k +
      (outputTokens / 1000) * config.costs.llm.outputTokensPer1k
    );
    this.record('llm', cost, 'tokens', inputTokens + outputTokens);
  }

  recordTTS(characterCount: number): void {
    const config = loadConfig();
    const cost = characterCount * config.costs.tts.perCharacter;
    this.record('tts', cost, 'characters', characterCount);
  }

  recordVisual(requestCount: number, downloadCount: number): void {
    const config = loadConfig();
    const cost = (
      requestCount * config.costs.visual.perRequest +
      downloadCount * config.costs.visual.perDownload
    );
    this.record('visual', cost, 'requests+downloads', requestCount + downloadCount);
  }

  recordResearch(queryCount: number): void {
    const config = loadConfig();
    const cost = queryCount * config.costs.research.perQuery;
    this.record('research', cost, 'queries', queryCount);
  }

  recordEncoding(durationSeconds: number): void {
    // Rough estimate: $0.001 per second of video
    const cost = durationSeconds * 0.001;
    this.record('encoding', cost, 'seconds', durationSeconds);
  }
}
