import { Command } from 'commander';
import { loadBlueprint, listChannels, detectChannelType, blueprintExists } from '../../core/blueprint/loader.js';
import { SchedulerDaemon } from '../../core/scheduler/daemon.js';
import { calculateDailyContentPlan } from '../../core/scheduler/content-planner.js';
import { getSchedulerState } from '../../db/models/scheduler.js';

let daemon: SchedulerDaemon | null = null;

export function registerScheduleCommand(program: Command): void {
  const schedule = program
    .command('schedule')
    .description('Manage the content scheduler');

  schedule
    .command('start')
    .description('Start the scheduler daemon')
    .option('--channel <slug>', 'Run scheduler for specific channel only')
    .action(async (options) => {
      const channels = options.channel ? [options.channel] : listChannels();

      if (channels.length === 0) {
        console.error('No channels found. Create a blueprint first.');
        process.exit(1);
      }

      for (const channel of channels) {
        // Check if blueprint exists
        if (!blueprintExists(channel)) {
          console.error(`Blueprint not found for "${channel}"`);
          process.exit(1);
        }

        // Narrative channels have their own blueprint format, skip full validation
        const channelType = detectChannelType(channel);
        if (channelType === 'narrative') {
          console.log(`Channel "${channel}" is a narrative channel`);
          continue;
        }

        // Validate non-narrative blueprints
        const result = loadBlueprint(channel);
        if (!result.success) {
          console.error(`Error loading blueprint for "${channel}": ${result.error}`);
          process.exit(1);
        }
      }

      console.log('Starting scheduler daemon...\n');
      console.log(`Channels: ${channels.join(', ')}`);
      console.log('');

      daemon = new SchedulerDaemon({
        channelSlug: channels[0],
        checkIntervalMs: 30 * 60 * 1000, // Check every 30 minutes
        maxConcurrentJobs: 1,
      });

      process.on('SIGINT', async () => {
        console.log('\nShutting down scheduler...');
        if (daemon) {
          await daemon.stop();
        }
        process.exit(0);
      });

      try {
        await daemon.start();
      } catch (error) {
        console.error('Scheduler error:', error);
        process.exit(1);
      }
    });

  schedule
    .command('status')
    .description('Show scheduler status')
    .option('--channel <slug>', 'Show status for specific channel')
    .action((options) => {
      const channels = options.channel ? [options.channel] : listChannels();

      console.log('Scheduler Status\n');

      for (const channel of channels) {
        const state = getSchedulerState(channel);
        if (state) {
          console.log(`${channel}: ${state.status}`);
        } else {
          console.log(`${channel}: not initialized`);
        }
      }
    });

  schedule
    .command('pause')
    .description('Pause the scheduler')
    .requiredOption('--channel <slug>', 'Channel to pause')
    .option('--reason <text>', 'Reason for pausing')
    .action(async (options) => {
      console.log(`Pausing scheduler for "${options.channel}"...`);
      if (daemon) {
        await daemon.pause(options.reason || 'Manual pause');
      }
      console.log('✓ Scheduler paused');
    });

  schedule
    .command('resume')
    .description('Resume the scheduler')
    .requiredOption('--channel <slug>', 'Channel to resume')
    .action(async (options) => {
      console.log(`Resuming scheduler for "${options.channel}"...`);
      if (daemon) {
        await daemon.resume();
      }
      console.log('✓ Scheduler resumed');
    });

  schedule
    .command('plan')
    .description('Preview the daily content plan')
    .requiredOption('--channel <slug>', 'Channel to plan for')
    .action((options) => {
      const result = loadBlueprint(options.channel);

      if (!result.success) {
        console.error(`Error: ${result.error}`);
        process.exit(1);
      }

      const plan = calculateDailyContentPlan(options.channel, result.blueprint!);

      console.log(`Daily Content Plan for "${options.channel}"\n`);

      if (plan.length === 0) {
        console.log('No content planned.');
        return;
      }

      for (let i = 0; i < plan.length; i++) {
        const item = plan[i];
        console.log(`${i + 1}. [${item.format.toUpperCase()}] ${item.theme}`);
        console.log(`   Template: ${item.templateId}`);
        console.log('');
      }
    });
}
