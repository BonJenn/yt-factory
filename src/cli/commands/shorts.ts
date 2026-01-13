/**
 * Shorts Command
 *
 * Generate and manage YouTube Shorts from the clip catalog.
 */

import { Command } from 'commander';
import { resolve } from 'path';
import { existsSync } from 'fs';
import { logger } from '../../utils/logger.js';
import { loadBlueprint } from '../../core/blueprint/loader.js';
import {
  generateShorts,
  getPendingShorts,
  getShortsStats,
  markShortPublished,
} from '../../core/pipeline/stages/shorts-generator.js';
import { createYouTubeUploadProvider } from '../../providers/upload/youtube.js';
import {
  getClipCount,
  getClipCountsByCategory,
} from '../../db/models/clips.js';
import { SHORTS_TEMPLATES } from '../../core/pipeline/stages/shorts-templates.js';

export function registerShortsCommand(program: Command): void {
  const shorts = program
    .command('shorts')
    .description('Generate and manage YouTube Shorts');

  // Generate subcommand
  shorts
    .command('generate')
    .description('Generate Shorts from the clip catalog')
    .option('-c, --channel <slug>', 'Channel slug', 'cozy-sleep')
    .option('-n, --count <number>', 'Number of Shorts to generate', '1')
    .option('-t, --template <id>', 'Specific template ID to use')
    .option('-o, --output <dir>', 'Output directory for Shorts')
    .action(async (options) => {
      try {
        const channelSlug = options.channel;
        const count = parseInt(options.count, 10) || 1;
        const templateId = options.template;

        // Load blueprint to get channel directory
        const channelDir = resolve(process.cwd(), 'channels', channelSlug);
        if (!existsSync(channelDir)) {
          console.error(`Channel directory not found: ${channelDir}`);
          process.exit(1);
        }

        const blueprint = await loadBlueprint(channelDir);

        // Determine output directory
        const outputDir = options.output
          ? resolve(options.output)
          : resolve(channelDir, 'shorts');

        console.log(`\n📹 Generating ${count} Short(s) for channel: ${channelSlug}\n`);

        // Check clip catalog
        const clipCount = getClipCount(channelSlug);
        const clipsByCategory = getClipCountsByCategory(channelSlug);

        console.log(`📂 Clip catalog: ${clipCount} clips available`);
        if (Object.keys(clipsByCategory).length > 0) {
          console.log('   Categories:');
          for (const [cat, num] of Object.entries(clipsByCategory)) {
            console.log(`   - ${cat}: ${num} clips`);
          }
        }
        console.log('');

        if (clipCount < 3) {
          console.log('⚠️  Not enough clips in catalog. Generate more long-form videos first.');
          console.log('   Minimum 3 clips required for most Shorts templates.\n');
          process.exit(0);
        }

        // Generate Shorts
        const generated = await generateShorts({
          channelSlug,
          outputDir,
          count,
          templateId,
          minClipsRequired: 1,
        });

        console.log(`\n✅ Generated ${generated.length} Short(s):\n`);

        for (const short of generated) {
          console.log(`   ${short.id}. ${short.title}`);
          console.log(`      Template: ${short.templateName}`);
          console.log(`      Duration: ${short.durationSeconds}s`);
          console.log(`      File: ${short.filePath}\n`);
        }

      } catch (error) {
        logger.error({ error }, 'Failed to generate Shorts');
        console.error('Error:', error instanceof Error ? error.message : String(error));
        process.exit(1);
      }
    });

  // Stats subcommand
  shorts
    .command('stats')
    .description('Show Shorts statistics')
    .option('-c, --channel <slug>', 'Channel slug', 'cozy-sleep')
    .action(async (options) => {
      try {
        const channelSlug = options.channel;

        console.log(`\n📊 Shorts Statistics for: ${channelSlug}\n`);

        // Clip catalog stats
        const clipCount = getClipCount(channelSlug);
        const clipsByCategory = getClipCountsByCategory(channelSlug);

        console.log('📂 Clip Catalog:');
        console.log(`   Total clips: ${clipCount}`);
        if (Object.keys(clipsByCategory).length > 0) {
          for (const [cat, num] of Object.entries(clipsByCategory)) {
            console.log(`   - ${cat}: ${num}`);
          }
        }
        console.log('');

        // Shorts stats
        const stats = getShortsStats(channelSlug);

        console.log('🎬 Shorts:');
        console.log(`   Total: ${stats.total}`);
        console.log(`   Pending: ${stats.pending}`);
        console.log(`   Published: ${stats.published}`);

        if (Object.keys(stats.byTemplate).length > 0) {
          console.log('\n   By Template:');
          for (const [templateId, num] of Object.entries(stats.byTemplate)) {
            const template = SHORTS_TEMPLATES.find(t => t.id === templateId);
            const name = template?.name || templateId;
            console.log(`   - ${name}: ${num}`);
          }
        }
        console.log('');

      } catch (error) {
        logger.error({ error }, 'Failed to get stats');
        console.error('Error:', error instanceof Error ? error.message : String(error));
        process.exit(1);
      }
    });

  // List pending subcommand
  shorts
    .command('pending')
    .description('List pending Shorts ready for upload')
    .option('-c, --channel <slug>', 'Channel slug', 'cozy-sleep')
    .option('-n, --limit <number>', 'Maximum number to show', '10')
    .action(async (options) => {
      try {
        const channelSlug = options.channel;
        const limit = parseInt(options.limit, 10) || 10;

        console.log(`\n📋 Pending Shorts for: ${channelSlug}\n`);

        const pending = getPendingShorts(channelSlug, limit);

        if (pending.length === 0) {
          console.log('   No pending Shorts. Generate some first!\n');
          console.log('   Run: node dist/index.js shorts generate -c ' + channelSlug + '\n');
          process.exit(0);
        }

        for (const short of pending) {
          console.log(`   ${short.id}. ${short.title}`);
          console.log(`      Template: ${short.templateId}`);
          console.log(`      Duration: ${short.durationSeconds}s`);
          console.log(`      Created: ${short.createdAt}`);
          console.log(`      File: ${short.filePath}\n`);
        }

        console.log(`   Total pending: ${pending.length}\n`);

      } catch (error) {
        logger.error({ error }, 'Failed to list pending Shorts');
        console.error('Error:', error instanceof Error ? error.message : String(error));
        process.exit(1);
      }
    });

  // Templates subcommand
  shorts
    .command('templates')
    .description('List available Shorts templates')
    .action(async () => {
      console.log('\n🎨 Available Shorts Templates:\n');

      for (const template of SHORTS_TEMPLATES) {
        console.log(`   ${template.id}`);
        console.log(`      Name: ${template.name}`);
        console.log(`      Description: ${template.description}`);
        console.log(`      Clips: ${template.clipCount} x ${template.clipDuration}s`);
        console.log(`      Total Duration: ${template.totalDuration}s`);
        console.log(`      Hook: "${template.hookText}"`);
        if (template.preferredCategories) {
          console.log(`      Categories: ${template.preferredCategories.join(', ')}`);
        }
        console.log(`      Weight: ${template.weight}\n`);
      }

      console.log(`   Total templates: ${SHORTS_TEMPLATES.length}\n`);
    });

  // Upload subcommand
  shorts
    .command('upload')
    .description('Upload pending Shorts to YouTube')
    .option('-c, --channel <slug>', 'Channel slug', 'cozy-sleep')
    .option('-n, --limit <number>', 'Maximum number to upload', '10')
    .action(async (options) => {
      try {
        const channelSlug = options.channel;
        const limit = parseInt(options.limit, 10) || 10;

        console.log(`\n📤 Uploading pending Shorts for: ${channelSlug}\n`);

        // Get pending shorts
        const pending = getPendingShorts(channelSlug, limit);

        if (pending.length === 0) {
          console.log('   No pending Shorts to upload.\n');
          process.exit(0);
        }

        console.log(`   Found ${pending.length} pending Short(s)\n`);

        // Create uploader
        const uploader = createYouTubeUploadProvider();

        if (!uploader.isAuthenticated()) {
          console.error('❌ YouTube not authenticated. Please authenticate first.\n');
          process.exit(1);
        }

        let uploaded = 0;
        let failed = 0;

        for (const short of pending) {
          try {
            // Check if file exists
            if (!existsSync(short.filePath)) {
              console.log(`   ⚠️ File not found: ${short.filePath}`);
              failed++;
              continue;
            }

            // Clean up title (remove newlines, add #Shorts tag)
            const title = short.title.replace(/\n/g, ' ').trim() + ' #Shorts';

            // Build description
            const description = `${short.title.replace(/\n/g, ' ')}\n\n` +
              `🌙 Full length sleep videos on our channel!\n\n` +
              `#Shorts #sleep #cozy #ambient #relaxing`;

            console.log(`   📤 Uploading: ${title}`);

            const result = await uploader.upload(short.filePath, {
              title,
              description,
              tags: ['Shorts', 'sleep', 'cozy', 'ambient', 'relaxing', 'rain', 'asmr'],
              privacyStatus: 'public',
              categoryId: '22',
            });

            // Mark as published
            markShortPublished(short.id, result.videoId);

            console.log(`   ✅ Uploaded: ${result.watchUrl}\n`);
            uploaded++;

            // Small delay between uploads
            await new Promise(r => setTimeout(r, 3000));
          } catch (error) {
            console.log(`   ❌ Failed: ${error instanceof Error ? error.message : String(error)}\n`);
            failed++;
          }
        }

        console.log(`\n📊 Results: ${uploaded} uploaded, ${failed} failed\n`);

      } catch (error) {
        logger.error({ error }, 'Failed to upload Shorts');
        console.error('Error:', error instanceof Error ? error.message : String(error));
        process.exit(1);
      }
    });
}
