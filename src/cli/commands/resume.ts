import { Command } from 'commander';
import { loadBlueprint } from '../../core/blueprint/loader.js';
import { getJob, updateJobStatus, getJobsByStatus } from '../../db/models/job.js';
import { logger } from '../../utils/logger.js';

export function registerResumeCommand(program: Command): void {
  program
    .command('resume')
    .description('Resume an interrupted job from its last checkpoint')
    .option('--job <id>', 'Specific job ID to resume')
    .option('--channel <slug>', 'Resume latest interrupted job for channel')
    .option('--list', 'List all resumable jobs')
    .action(async (options) => {
      if (options.list) {
        listResumableJobs();
        return;
      }

      let jobId: string | undefined;

      if (options.job) {
        jobId = options.job;
      } else if (options.channel) {
        const failed = getJobsByStatus('failed', options.channel);
        if (failed.length === 0) {
          console.log(`No resumable jobs found for channel "${options.channel}"`);
          return;
        }
        jobId = failed[0].id;
      } else {
        const failed = getJobsByStatus('failed');
        if (failed.length === 0) {
          console.log('No resumable jobs found.');
          return;
        }
        jobId = failed[0].id;
      }

      const job = getJob(jobId!);
      if (!job) {
        console.error(`Error: Job "${jobId}" not found`);
        process.exit(1);
      }

      if (job.status === 'completed') {
        console.log('Job is already completed.');
        return;
      }

      const result = loadBlueprint(job.channelSlug);
      if (!result.success) {
        console.error(`Error: ${result.error}`);
        process.exit(1);
      }

      console.log(`Resuming job: ${job.id}`);
      console.log(`Channel: ${job.channelSlug}`);
      console.log(`Format: ${job.format}`);
      console.log('');

      // In a real implementation, this would resume the pipeline
      console.log('Resume functionality requires full pipeline implementation.');
      console.log('Job marked for retry.');

      updateJobStatus(jobId!, 'pending');
    });
}

function listResumableJobs(): void {
  const failed = getJobsByStatus('failed');

  if (failed.length === 0) {
    console.log('No resumable jobs found.');
    return;
  }

  console.log('Resumable Jobs:\n');

  for (const job of failed.slice(0, 20)) {
    console.log(`${job.id.substring(0, 8)} | ${job.channelSlug} | ${job.status} | ${job.createdAt}`);
  }

  console.log(`\nTotal: ${failed.length} job(s)`);
  console.log('\nResume with: yt-factory resume --job <id>');
}
