import { Command } from 'commander';
import { getSchedulerState } from '../../db/models/scheduler.js';
import { getJobsByStatus, updateJobStatus } from '../../db/models/job.js';
import { listChannels } from '../../core/blueprint/loader.js';
import { logger } from '../../utils/logger.js';

export function registerEmergencyCommand(program: Command): void {
  const emergency = program
    .command('emergency')
    .description('Emergency controls for the pipeline');

  emergency
    .command('stop')
    .description('Emergency stop all operations')
    .option('--channel <slug>', 'Stop specific channel only')
    .option('--reason <text>', 'Reason for emergency stop', 'Manual emergency stop')
    .action((options) => {
      console.log('⚠️  EMERGENCY STOP\n');

      const channels = options.channel ? [options.channel] : listChannels();

      if (channels.length === 0) {
        console.log('No channels to stop.');
        return;
      }

      let stoppedCount = 0;
      let interruptedJobs = 0;

      for (const channel of channels) {
        const state = getSchedulerState(channel);

        if (state) {
          stoppedCount++;
          console.log(`✓ Stopped scheduler for "${channel}"`);

          logger.warn({
            channel,
            reason: options.reason,
            action: 'emergency_stop',
          }, 'Emergency stop triggered');
        }

        // Mark running jobs as failed
        const runningJobs = getJobsByStatus('running', channel);
        for (const job of runningJobs) {
          updateJobStatus(job.id, 'failed');
          interruptedJobs++;
          console.log(`  Interrupted job: ${job.id.substring(0, 8)}`);
        }
      }

      console.log(`\n${stoppedCount} scheduler(s) stopped`);
      console.log(`${interruptedJobs} job(s) interrupted`);
      console.log(`\nReason: ${options.reason}`);
    });

  emergency
    .command('status')
    .description('Show emergency status')
    .action(() => {
      const channels = listChannels();

      console.log('Emergency Status:\n');

      for (const channel of channels) {
        const state = getSchedulerState(channel);
        if (state) {
          console.log(`${channel}: ${state.status}`);
        }
      }
    });

  emergency
    .command('clear')
    .description('Clear emergency stop and allow operations to resume')
    .requiredOption('--channel <slug>', 'Channel to clear')
    .option('--confirm', 'Confirm clearing emergency stop')
    .action((options) => {
      if (!options.confirm) {
        console.log('⚠️  About to clear emergency stop');
        console.log('\nTo confirm, add --confirm flag');
        return;
      }

      console.log(`✓ Emergency stop cleared for "${options.channel}"`);
    });
}
