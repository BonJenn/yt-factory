import { Command } from 'commander';
import { loadBlueprint } from '../../core/blueprint/loader.js';
import {
  getAllPolicyWeights,
  getClusterScoreboard,
  resetPolicyWeights,
  resetClusterScoreboard,
} from '../../db/models/learning.js';

export function registerLearningCommand(program: Command): void {
  const learning = program
    .command('learning')
    .description('Adaptive learning system management');

  learning
    .command('status')
    .description('Show learning system status')
    .requiredOption('--channel <slug>', 'Channel slug')
    .action((options) => {
      const result = loadBlueprint(options.channel);

      if (!result.success) {
        console.error(`Error: ${result.error}`);
        process.exit(1);
      }

      console.log(`Learning Status: ${options.channel}\n`);

      const weights = getAllPolicyWeights(options.channel);

      console.log('--- Policy Weights ---\n');

      if (weights.length === 0) {
        console.log('No policy weights recorded yet.\n');
      } else {
        for (const w of weights.slice(0, 10)) {
          const bar = '█'.repeat(Math.round(w.weight * 5));
          console.log(`  ${w.clusterId}: ${w.weight.toFixed(3)} ${bar}`);
        }
        if (weights.length > 10) {
          console.log(`\n  ... and ${weights.length - 10} more`);
        }
      }

      const scoreboard = getClusterScoreboard(options.channel);

      console.log('\n--- Cluster Scoreboard ---\n');

      if (scoreboard.length === 0) {
        console.log('No cluster scores recorded yet.\n');
      } else {
        for (const s of scoreboard.slice(0, 10)) {
          console.log(`  ${s.clusterId}: score ${s.score.toFixed(3)}, ${s.totalVideos} videos`);
        }
      }
    });

  learning
    .command('weights')
    .description('Show detailed policy weights')
    .requiredOption('--channel <slug>', 'Channel slug')
    .action((options) => {
      const weights = getAllPolicyWeights(options.channel);

      if (weights.length === 0) {
        console.log('No policy weights recorded.');
        return;
      }

      console.log(`Policy Weights: ${options.channel}\n`);

      for (const w of weights) {
        console.log(`${w.clusterId}: ${w.weight.toFixed(4)}`);
      }
    });

  learning
    .command('reset')
    .description('Reset learning data')
    .requiredOption('--channel <slug>', 'Channel slug')
    .option('--all', 'Reset all learning data')
    .option('--confirm', 'Confirm reset')
    .action((options) => {
      if (!options.confirm) {
        console.log('⚠️  About to reset learning data');
        console.log('\nTo confirm, add --confirm flag');
        return;
      }

      resetPolicyWeights(options.channel);
      resetClusterScoreboard(options.channel);

      console.log('✓ Learning data has been reset.');
    });

  learning
    .command('export')
    .description('Export learning data as JSON')
    .requiredOption('--channel <slug>', 'Channel slug')
    .action((options) => {
      const weights = getAllPolicyWeights(options.channel);
      const scoreboard = getClusterScoreboard(options.channel);

      const data = {
        channel: options.channel,
        exportedAt: new Date().toISOString(),
        policyWeights: weights,
        clusterScoreboard: scoreboard,
      };

      console.log(JSON.stringify(data, null, 2));
    });
}
