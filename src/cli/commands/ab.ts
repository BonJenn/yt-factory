import { Command } from 'commander';
import { loadBlueprint } from '../../core/blueprint/loader.js';
import { getActiveTests, getTestVariants, getTestDecision, getAllDecisions } from '../../db/models/ab.js';

export function registerABCommand(program: Command): void {
  const ab = program
    .command('ab')
    .description('A/B testing management');

  ab
    .command('status')
    .description('Show A/B test status')
    .requiredOption('--channel <slug>', 'Channel slug')
    .action((options: { channel: string }) => {
      const result = loadBlueprint(options.channel);

      if (!result.success) {
        console.error(`Error: ${result.error}`);
        process.exit(1);
      }

      const activeTests = getActiveTests(options.channel);

      console.log(`A/B Testing Status: ${options.channel}\n`);
      console.log('--- Active Tests ---\n');

      if (activeTests.length === 0) {
        console.log('No active A/B tests.');
      } else {
        for (const test of activeTests) {
          const variants = getTestVariants(test.id);
          const duration = Math.round(
            (Date.now() - new Date(test.createdAt).getTime()) / (1000 * 60 * 60)
          );

          console.log(`Test: ${test.id.substring(0, 8)}`);
          console.log(`  Video: ${test.videoId}`);
          console.log(`  Type: ${test.testType}`);
          console.log(`  Status: ${test.status}`);
          console.log(`  Duration: ${duration}h`);
          console.log(`  Variants: ${variants.length}`);
          console.log('');
        }
      }
    });

  ab
    .command('analyze')
    .description('Analyze a specific A/B test')
    .requiredOption('--test <id>', 'Test ID')
    .action((options: { test: string }) => {
      const variants = getTestVariants(options.test);

      if (variants.length === 0) {
        console.error(`No variants found for test "${options.test}"`);
        process.exit(1);
      }

      console.log(`A/B Test Analysis: ${options.test}\n`);

      for (const v of variants) {
        const ctr = v.impressions > 0 ? (v.clicks / v.impressions * 100).toFixed(2) : '0.00';
        console.log(`${v.variantId}: ${v.impressions} impressions, ${ctr}% CTR`);
      }

      const decision = getTestDecision(options.test);
      if (decision) {
        console.log(`\nWinner: ${decision.winnerVariantId || 'none'}`);
        console.log(`Confidence: ${(decision.confidence * 100).toFixed(0)}%`);
      }
    });

  ab
    .command('history')
    .description('Show A/B test history')
    .requiredOption('--channel <slug>', 'Channel slug')
    .option('--limit <n>', 'Number of results', '20')
    .action((options: { channel: string; limit: string }) => {
      const decisions = getAllDecisions(options.channel);
      const limit = parseInt(options.limit, 10) || 20;

      console.log(`A/B Test History: ${options.channel}\n`);

      if (decisions.length === 0) {
        console.log('No A/B test decisions recorded.');
        return;
      }

      for (const d of decisions.slice(0, limit)) {
        console.log(`${d.testId.substring(0, 8)}: ${d.winnerVariantId || 'none'} (${d.reason})`);
      }
    });
}
