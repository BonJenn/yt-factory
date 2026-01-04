import { Command } from 'commander';
import { loadBlueprint } from '../../core/blueprint/loader.js';
import { classifyContent } from '../../core/compliance/niche-classifier.js';
import { createProviders } from '../../providers/index.js';
import { runJob, estimateJob } from '../../core/pipeline/job.js';
import { logger } from '../../utils/logger.js';

export function registerRunCommand(program: Command): void {
  program
    .command('run')
    .description('Run the video generation pipeline')
    .requiredOption('--channel <slug>', 'Channel slug')
    .requiredOption('--prompt <text>', 'Topic/prompt for the video')
    .option('--format <type>', 'Format type (short|long)')
    .option('--template <id>', 'Template ID to use')
    .option('--shadow', 'Run in shadow mode (unlisted)')
    .option('--skip-compliance', 'Skip compliance checks')
    .option('--dry-run', 'Estimate costs without running')
    .action(async (options) => {
      try {
        const result = loadBlueprint(options.channel);

        if (!result.success) {
          console.error(`Error: ${result.error}`);
          process.exit(1);
        }

        const blueprint = result.blueprint!;

        let format: 'short' | 'long' = options.format === 'long' ? 'long' : 'short';
        if (!options.format) {
          format = blueprint.format.type === 'shorts' ? 'short' : 'long';
        }

        console.log(`\nyt-factory run\n`);
        console.log(`Channel: ${options.channel}`);
        console.log(`Format: ${format}`);
        console.log(`Prompt: ${options.prompt}`);
        console.log('');

        // Compliance checks
        if (!options.skipCompliance) {
          console.log('--- Compliance Checks ---\n');
          const providers = createProviders();

          const classification = await classifyContent(
            options.prompt,
            blueprint,
            providers
          );

          if (!classification.inNiche) {
            console.error('❌ Prompt is OUT OF NICHE');
            console.error(`Compliance score: ${(classification.complianceScore * 100).toFixed(0)}%`);
            process.exit(1);
          }

          console.log('✓ Prompt is IN NICHE');
          console.log(`Compliance score: ${(classification.complianceScore * 100).toFixed(0)}%\n`);
        }

        if (options.dryRun) {
          console.log('--- Cost Estimate ---\n');
          const estimate = await estimateJob({
            channelSlug: options.channel,
            prompt: options.prompt,
            forceFormat: format,
          });
          console.log(`Format: ${estimate.format}`);
          console.log(`Estimated costs:`);
          for (const [provider, cost] of Object.entries(estimate.estimatedCost)) {
            console.log(`  ${provider}: $${cost.toFixed(4)}`);
          }
          console.log(`\n${estimate.breakdown}`);
          console.log('\nDry run complete. No job created.');
          return;
        }

        console.log('--- Starting Pipeline ---\n');

        const job = await runJob({
          channelSlug: options.channel,
          prompt: options.prompt,
          forceFormat: format,
        });

        console.log('\n--- Job Completed ---\n');
        console.log(`Job ID: ${job.id}`);
        console.log(`Status: ${job.status}`);
        console.log(`Output: ${job.outputDir}`);

        if (job.videoId) {
          console.log(`\nVideo uploaded: https://youtube.com/watch?v=${job.videoId}`);
        }
      } catch (error) {
        console.error('\n❌ Pipeline failed:', error instanceof Error ? error.message : error);
        logger.error({ error }, 'Pipeline execution failed');
        process.exit(1);
      }
    });
}
