import OpenAI from 'openai';
import {
  LLMProvider,
  LLMProviderConfig,
  LLMMessage,
  LLMCompletionOptions,
  LLMCompletionResult,
} from '../interfaces/llm.js';
import { logger } from '../../utils/logger.js';
import { getEnv } from '../../utils/config.js';

export class OpenAIProvider implements LLMProvider {
  readonly name = 'openai';
  readonly model: string;
  private client: OpenAI;
  private defaultTemperature: number;
  private defaultMaxTokens: number;

  constructor(config?: Partial<LLMProviderConfig>) {
    const apiKey = config?.apiKey || getEnv('OPENAI_API_KEY');
    const baseUrl = config?.baseUrl || process.env.OPENAI_BASE_URL;

    this.client = new OpenAI({
      apiKey,
      baseURL: baseUrl,
      timeout: config?.timeout || 60000,
    });

    this.model = config?.model || process.env.OPENAI_MODEL || 'gpt-4o';
    this.defaultTemperature = config?.defaultTemperature ?? 0.7;
    this.defaultMaxTokens = config?.defaultMaxTokens ?? 4096;
  }

  async complete(
    messages: LLMMessage[],
    options?: LLMCompletionOptions
  ): Promise<LLMCompletionResult> {
    const startTime = Date.now();

    try {
      const response = await this.client.chat.completions.create({
        model: this.model,
        messages: messages.map(m => ({
          role: m.role,
          content: m.content,
        })),
        temperature: options?.temperature ?? this.defaultTemperature,
        max_tokens: options?.maxTokens ?? this.defaultMaxTokens,
        top_p: options?.topP,
        frequency_penalty: options?.frequencyPenalty,
        presence_penalty: options?.presencePenalty,
        stop: options?.stop,
      });

      const choice = response.choices[0];
      const content = choice.message.content || '';

      logger.debug(
        {
          model: this.model,
          promptTokens: response.usage?.prompt_tokens,
          completionTokens: response.usage?.completion_tokens,
          durationMs: Date.now() - startTime,
        },
        'LLM completion successful'
      );

      return {
        content,
        finishReason: this.mapFinishReason(choice.finish_reason),
        usage: {
          promptTokens: response.usage?.prompt_tokens || 0,
          completionTokens: response.usage?.completion_tokens || 0,
          totalTokens: response.usage?.total_tokens || 0,
        },
      };
    } catch (error) {
      logger.error({ error, model: this.model }, 'LLM completion failed');
      throw error;
    }
  }

  async completeJson<T>(
    messages: LLMMessage[],
    schema: object,
    options?: LLMCompletionOptions
  ): Promise<{ data: T; usage: LLMCompletionResult['usage'] }> {
    // Add JSON instruction to the last message or system message
    const jsonInstruction = `\n\nRespond with valid JSON matching this schema:\n${JSON.stringify(schema, null, 2)}\n\nOutput only the JSON, no markdown code blocks or additional text.`;

    const modifiedMessages = [...messages];
    const lastMessage = modifiedMessages[modifiedMessages.length - 1];
    modifiedMessages[modifiedMessages.length - 1] = {
      ...lastMessage,
      content: lastMessage.content + jsonInstruction,
    };

    const result = await this.complete(modifiedMessages, options);

    // Parse the JSON response
    let jsonContent = result.content.trim();

    // Remove markdown code blocks if present
    if (jsonContent.startsWith('```json')) {
      jsonContent = jsonContent.slice(7);
    } else if (jsonContent.startsWith('```')) {
      jsonContent = jsonContent.slice(3);
    }
    if (jsonContent.endsWith('```')) {
      jsonContent = jsonContent.slice(0, -3);
    }
    jsonContent = jsonContent.trim();

    try {
      const data = JSON.parse(jsonContent) as T;
      return { data, usage: result.usage };
    } catch (parseError) {
      logger.error({ content: result.content }, 'Failed to parse JSON response');
      throw new Error(`Failed to parse LLM JSON response: ${parseError}`);
    }
  }

  estimateTokens(text: string): number {
    // Rough estimation: ~4 characters per token for English
    // This is a simple heuristic; for accurate counts, use tiktoken
    return Math.ceil(text.length / 4);
  }

  private mapFinishReason(
    reason: string | null
  ): LLMCompletionResult['finishReason'] {
    switch (reason) {
      case 'stop':
        return 'stop';
      case 'length':
        return 'length';
      case 'content_filter':
        return 'content_filter';
      case 'tool_calls':
      case 'function_call':
        return 'tool_calls';
      default:
        return 'stop';
    }
  }
}

export function createOpenAIProvider(
  config?: Partial<LLMProviderConfig>
): LLMProvider {
  return new OpenAIProvider(config);
}
