import { Command } from 'commander';
import { logger } from '../../utils/logger.js';
import {
  runNarrativeJob,
  resumeNarrativeJob,
  estimateNarrativeJobCost,
} from '../../core/pipeline/narrative-job.js';

export function registerNarrativeCommand(program: Command): void {
  const narrative = program
    .command('narrative')
    .description('Run the narrative content pipeline (true crime, mysteries, etc.)');

  // Run a new narrative job
  narrative
    .command('run')
    .description('Generate a narrative video')
    .requiredOption('--channel <slug>', 'Channel slug (e.g., dark-mysteries)')
    .option('--topic <text>', 'Specific topic (or will pick from topics pool)')
    .option('--duration <minutes>', 'Target duration in minutes', '12')
    .option('--dry-run', 'Estimate costs without running')
    .action(async (options) => {
      try {
        console.log('\nyt-factory narrative run\n');
        console.log(`Channel: ${options.channel}`);
        console.log(`Topic: ${options.topic || '(random from pool)'}`);
        console.log(`Duration: ${options.duration} minutes`);
        console.log('');

        if (options.dryRun) {
          console.log('--- Cost Estimate ---\n');

          // Load config for estimation
          const { existsSync, readFileSync } = await import('fs');
          const { resolve } = await import('path');
          const yaml = (await import('js-yaml')).default;

          const blueprintPath = resolve(process.cwd(), 'channels', options.channel, 'blueprint.yaml');
          if (!existsSync(blueprintPath)) {
            console.error(`Blueprint not found: ${blueprintPath}`);
            process.exit(1);
          }

          const content = readFileSync(blueprintPath, 'utf-8');
          const blueprint = yaml.load(content) as Record<string, unknown>;
          const narrativeConfig = blueprint.narrative as any;

          if (!narrativeConfig) {
            console.error('Blueprint does not have narrative configuration');
            process.exit(1);
          }

          // Override duration
          narrativeConfig.targetDurationMinutes = parseInt(options.duration, 10);

          const estimate = estimateNarrativeJobCost(narrativeConfig);

          console.log('Estimated costs:');
          console.log(`  Script (LLM):    $${estimate.script.toFixed(2)}`);
          console.log(`  TTS:             $${estimate.tts.toFixed(2)}`);
          console.log(`  Images:          $${estimate.images.toFixed(2)}`);
          console.log(`  Captions:        $${estimate.captions.toFixed(2)}`);
          console.log(`  ─────────────────────`);
          console.log(`  Total:           $${estimate.total.toFixed(2)}`);
          console.log('\nDry run complete. No job created.');
          return;
        }

        console.log('--- Starting Narrative Pipeline ---\n');

        const job = await runNarrativeJob({
          channelSlug: options.channel,
          topic: options.topic,
          targetDurationMinutes: parseInt(options.duration, 10),
        });

        console.log('\n--- Job Completed ---\n');
        console.log(`Job ID: ${job.id}`);
        console.log(`Status: ${job.status}`);
        console.log(`Output: ${job.outputDir}`);

        if (job.videoId) {
          console.log(`\nVideo uploaded: https://youtube.com/watch?v=${job.videoId}`);
        }

      } catch (error) {
        console.error('\n❌ Narrative pipeline failed:', error instanceof Error ? error.message : error);
        logger.error({ error }, 'Narrative pipeline execution failed');
        process.exit(1);
      }
    });

  // Resume a narrative job
  narrative
    .command('resume')
    .description('Resume a failed or interrupted narrative job')
    .requiredOption('--job <id>', 'Job ID to resume')
    .action(async (options) => {
      try {
        console.log('\nyt-factory narrative resume\n');
        console.log(`Job ID: ${options.job}`);
        console.log('');

        console.log('--- Resuming Narrative Pipeline ---\n');

        const job = await resumeNarrativeJob(options.job);

        console.log('\n--- Job Completed ---\n');
        console.log(`Job ID: ${job.id}`);
        console.log(`Status: ${job.status}`);
        console.log(`Output: ${job.outputDir}`);

      } catch (error) {
        console.error('\n❌ Resume failed:', error instanceof Error ? error.message : error);
        logger.error({ error }, 'Narrative job resume failed');
        process.exit(1);
      }
    });

  // List available topics
  narrative
    .command('topics')
    .description('List available topics for a narrative channel')
    .requiredOption('--channel <slug>', 'Channel slug')
    .action(async (options) => {
      try {
        const { existsSync, readFileSync } = await import('fs');
        const { resolve } = await import('path');
        const yaml = (await import('js-yaml')).default;

        const blueprintPath = resolve(process.cwd(), 'channels', options.channel, 'blueprint.yaml');
        if (!existsSync(blueprintPath)) {
          console.error(`Blueprint not found: ${blueprintPath}`);
          process.exit(1);
        }

        const content = readFileSync(blueprintPath, 'utf-8');
        const blueprint = yaml.load(content) as Record<string, unknown>;
        const narrativeConfig = blueprint.narrative as any;

        if (!narrativeConfig?.topics) {
          console.log('No topics configured for this channel');
          return;
        }

        console.log('\nAvailable Topics:\n');

        for (const category of narrativeConfig.topics) {
          console.log(`${category.category || 'General'} (weight: ${category.weight || 1}):`);
          for (const topic of category.items || []) {
            console.log(`  - ${topic}`);
          }
          console.log('');
        }

      } catch (error) {
        console.error('Error:', error instanceof Error ? error.message : error);
        process.exit(1);
      }
    });

  // Preview script generation
  narrative
    .command('preview-script')
    .description('Preview script generation for a topic without running full pipeline')
    .requiredOption('--channel <slug>', 'Channel slug')
    .requiredOption('--topic <text>', 'Topic to generate script for')
    .option('--duration <minutes>', 'Target duration in minutes', '12')
    .action(async (options) => {
      try {
        console.log('\nyt-factory narrative preview-script\n');
        console.log(`Topic: ${options.topic}`);
        console.log(`Duration: ${options.duration} minutes`);
        console.log('');

        // Load config
        const { existsSync, readFileSync } = await import('fs');
        const { resolve } = await import('path');
        const yaml = (await import('js-yaml')).default;

        const blueprintPath = resolve(process.cwd(), 'channels', options.channel, 'blueprint.yaml');
        if (!existsSync(blueprintPath)) {
          console.error(`Blueprint not found: ${blueprintPath}`);
          process.exit(1);
        }

        const content = readFileSync(blueprintPath, 'utf-8');
        const blueprint = yaml.load(content) as Record<string, unknown>;
        const narrativeConfig = blueprint.narrative as any;

        if (!narrativeConfig) {
          console.error('Blueprint does not have narrative configuration');
          process.exit(1);
        }

        console.log('Generating script preview...\n');

        // Import script generation
        const { runNarrativeScriptStage } = await import('../../core/pipeline/stages/narrative-script.js');
        const { getEnv } = await import('../../utils/config.js');

        // Create simple LLM provider using OpenAI
        const apiKey = getEnv('OPENAI_API_KEY');
        const llmProvider = {
          name: 'openai',
          model: 'gpt-4o',

          async complete(messages: Array<{ role: string; content: string }>, llmOptions: { temperature?: number; maxTokens?: number } = {}) {
            const response = await fetch('https://api.openai.com/v1/chat/completions', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${apiKey}`,
              },
              body: JSON.stringify({
                model: 'gpt-4o',
                max_tokens: llmOptions.maxTokens || 4000,
                temperature: llmOptions.temperature || 0.8,
                messages: messages.map(m => ({
                  role: m.role,
                  content: m.content,
                })),
              }),
            });

            if (!response.ok) {
              const errorText = await response.text();
              throw new Error(`OpenAI API error: ${response.status} - ${errorText}`);
            }

            const data = await response.json() as {
              choices: Array<{ message: { content: string }; finish_reason: string }>;
              usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
            };

            return {
              content: data.choices[0]?.message?.content || '',
              finishReason: 'stop' as const,
              usage: {
                promptTokens: data.usage?.prompt_tokens || 0,
                completionTokens: data.usage?.completion_tokens || 0,
                totalTokens: data.usage?.total_tokens || 0,
              },
            };
          },

          async completeJson<T>(messages: Array<{ role: string; content: string }>, _schema: object, llmOptions = {}) {
            const result = await this.complete(messages, llmOptions);
            const data = JSON.parse(result.content) as T;
            return { data, usage: result.usage };
          },

          estimateTokens(text: string): number {
            return Math.ceil(text.length / 4);
          },
        };

        // Create temp output dir
        const { mkdtempSync } = await import('fs');
        const { tmpdir } = await import('os');
        const tempDir = mkdtempSync(resolve(tmpdir(), 'narrative-preview-'));

        const script = await runNarrativeScriptStage(
          {
            jobId: 'preview',
            topic: options.topic,
            style: narrativeConfig.style || 'true_crime',
            targetDurationMinutes: parseInt(options.duration, 10),
            scriptConfig: narrativeConfig.script || {},
            outputDir: tempDir,
          },
          llmProvider
        );

        console.log('--- Script Preview ---\n');
        console.log(`Title: ${script.title}`);
        console.log(`Word Count: ${script.wordCount}`);
        console.log(`Estimated Duration: ${Math.round(script.estimatedDuration / 60)} minutes`);
        console.log(`Segments: ${script.segments.length}`);
        console.log(`Tags: ${script.tags.join(', ')}`);
        console.log('\n--- Description ---\n');
        console.log(script.description);
        console.log('\n--- First 500 chars of script ---\n');
        console.log(script.fullScript.substring(0, 500) + '...');
        console.log('\n--- Segments ---\n');

        for (const segment of script.segments.slice(0, 3)) {
          console.log(`Segment ${segment.id} (${segment.mood}):`);
          console.log(`  Text: ${segment.text.substring(0, 100)}...`);
          console.log(`  Image: ${segment.imagePrompt.substring(0, 80)}...`);
          console.log('');
        }

        if (script.segments.length > 3) {
          console.log(`... and ${script.segments.length - 3} more segments`);
        }

        // Cleanup
        const { rmSync } = await import('fs');
        rmSync(tempDir, { recursive: true, force: true });

      } catch (error) {
        console.error('\n❌ Script preview failed:', error instanceof Error ? error.message : error);
        logger.error({ error }, 'Script preview failed');
        process.exit(1);
      }
    });
}
