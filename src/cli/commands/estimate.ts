import { Command } from 'commander';
import { loadBlueprint } from '../../core/blueprint/loader.js';

export function registerEstimateCommand(program: Command): void {
  program
    .command('estimate')
    .description('Estimate costs before running a job')
    .requiredOption('--channel <slug>', 'Channel slug')
    .option('--format <type>', 'Format type (short|long)', 'short')
    .option('--count <n>', 'Number of videos to estimate', '1')
    .action(async (options) => {
      const result = loadBlueprint(options.channel);

      if (!result.success) {
        console.error(`Error: ${result.error}`);
        process.exit(1);
      }

      const count = parseInt(options.count, 10) || 1;
      const format = options.format === 'long' ? 'long' : 'short';

      console.log(`Cost Estimate for ${options.channel}\n`);
      console.log(`Format: ${format}`);
      console.log(`Count: ${count}`);
      console.log('');

      // Rough estimates based on typical usage
      const perVideoEstimate = {
        llm: format === 'short' ? 0.02 : 0.10,
        tts: format === 'short' ? 0.05 : 0.25,
        visuals: 0.00, // Pexels is free
        music: 0.00,
        total: 0,
      };
      perVideoEstimate.total = perVideoEstimate.llm + perVideoEstimate.tts;

      console.log('--- Per Video Estimate ---\n');
      console.log(`  LLM:     $${perVideoEstimate.llm.toFixed(4)}`);
      console.log(`  TTS:     $${perVideoEstimate.tts.toFixed(4)}`);
      console.log(`  Visuals: $${perVideoEstimate.visuals.toFixed(4)}`);
      console.log(`  ─────────────────`);
      console.log(`  TOTAL:   $${perVideoEstimate.total.toFixed(4)}`);

      if (count > 1) {
        console.log(`\n--- Total for ${count} Videos ---\n`);
        console.log(`  TOTAL:   $${(perVideoEstimate.total * count).toFixed(4)}`);
      }

      console.log('\n--- Budget ---\n');
      console.log(`Daily budget: $25.00 (default)`);
      console.log(`Monthly projection: $${(perVideoEstimate.total * count * 30).toFixed(2)}`);
    });
}
