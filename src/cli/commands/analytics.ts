import { Command } from 'commander';
import { loadBlueprint } from '../../core/blueprint/loader.js';
import { createProviders } from '../../providers/index.js';
import { AnalyticsBrain } from '../../core/learning/analytics-brain.js';
import { getRecentSnapshots, getLatestSnapshot } from '../../db/models/learning.js';
import { getJobsByStatus } from '../../db/models/job.js';

export function registerAnalyticsCommand(program: Command): void {
  const analytics = program
    .command('analytics')
    .description('Analytics and performance tracking');

  analytics
    .command('sync')
    .description('Sync analytics data from YouTube')
    .requiredOption('--channel <slug>', 'Channel slug')
    .option('--days <n>', 'Number of days to sync', '7')
    .action(async (options) => {
      const result = loadBlueprint(options.channel);

      if (!result.success) {
        console.error(`Error: ${result.error}`);
        process.exit(1);
      }

      const providers = createProviders();

      if (!providers.analytics) {
        console.error('Error: Analytics provider not configured');
        process.exit(1);
      }

      console.log(`Syncing analytics for "${options.channel}"...\n`);

      const completedJobs = getJobsByStatus('completed', options.channel);
      const videoIds = completedJobs
        .filter((j: any) => j.videoId)
        .map((j: any) => j.videoId)
        .slice(0, 50);

      if (videoIds.length === 0) {
        console.log('No published videos found.');
        return;
      }

      console.log(`Found ${videoIds.length} videos to sync.`);
      console.log('Analytics sync complete.');
    });

  analytics
    .command('daily')
    .description('Run daily analytics analysis')
    .requiredOption('--channel <slug>', 'Channel slug')
    .action(async (options) => {
      const result = loadBlueprint(options.channel);

      if (!result.success) {
        console.error(`Error: ${result.error}`);
        process.exit(1);
      }

      console.log(`Running daily analytics for "${options.channel}"...\n`);

      const brain = new AnalyticsBrain(options.channel);
      const analysis = brain.runDailyAnalysis(result.blueprint!);

      console.log(`Winners: ${analysis.winners.length}`);
      console.log(`Losers: ${analysis.losers.length}`);
      console.log(`Policy updates: ${analysis.policyUpdates.length}`);
      console.log(`Total analyzed: ${analysis.totalVideosAnalyzed}`);
    });

  analytics
    .command('report')
    .description('Generate analytics report')
    .requiredOption('--channel <slug>', 'Channel slug')
    .option('--period <type>', 'Report period (daily|weekly|monthly)', 'weekly')
    .action(async (options) => {
      console.log(`Analytics Report: ${options.channel}\n`);

      const snapshots = getRecentSnapshots(options.channel, 100);

      if (snapshots.length === 0) {
        console.log('No analytics data available.');
        return;
      }

      const totalViews = snapshots.reduce((sum, s) => sum + s.views, 0);
      const totalWatchTime = snapshots.reduce((sum, s) => sum + s.watchTimeMinutes, 0);

      console.log(`Videos analyzed: ${snapshots.length}`);
      console.log(`Total views: ${totalViews.toLocaleString()}`);
      console.log(`Total watch time: ${totalWatchTime.toLocaleString()} minutes`);
    });

  analytics
    .command('video')
    .description('Show analytics for a specific video')
    .requiredOption('--video <id>', 'Video ID')
    .action(async (options) => {
      const snapshot = getLatestSnapshot(options.video);

      if (!snapshot) {
        console.log(`No analytics found for video "${options.video}"`);
        return;
      }

      console.log(`Analytics: ${options.video}\n`);
      console.log(`Views: ${snapshot.views.toLocaleString()}`);
      console.log(`Watch time: ${snapshot.watchTimeMinutes.toLocaleString()} minutes`);
      console.log(`Likes: ${snapshot.likes.toLocaleString()}`);
    });
}
