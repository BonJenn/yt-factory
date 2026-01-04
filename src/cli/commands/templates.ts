import { Command } from 'commander';
import { loadBlueprint, saveBlueprint } from '../../core/blueprint/loader.js';
import { getWeeklyTemplateUsage } from '../../db/models/history.js';
import { getAllPolicyWeights } from '../../db/models/learning.js';

export function registerTemplatesCommand(program: Command): void {
  const templates = program
    .command('templates')
    .description('Template library management');

  templates
    .command('list')
    .description('List all templates')
    .requiredOption('--channel <slug>', 'Channel slug')
    .option('--format <type>', 'Filter by format (short|long)')
    .action((options) => {
      const result = loadBlueprint(options.channel);

      if (!result.success) {
        console.error(`Error: ${result.error}`);
        process.exit(1);
      }

      const blueprint = result.blueprint!;
      const weeklyUsage = getWeeklyTemplateUsage(options.channel);
      const weights = getAllPolicyWeights(options.channel);
      const weightMap = new Map(weights.map((w: any) => [w.clusterId, w.weight]));

      console.log(`Templates: ${options.channel}\n`);

      if (!options.format || options.format === 'short') {
        console.log('--- Shorts Templates ---\n');
        const shortsTemplates = blueprint.templateLibrary.shortsTemplates || [];

        if (shortsTemplates.length === 0) {
          console.log('No shorts templates defined.\n');
        } else {
          for (const t of shortsTemplates) {
            const usage = weeklyUsage[t.id] || 0;
            const weight = weightMap.get(`template_${t.id}`) || 1.0;
            console.log(`${t.id}`);
            console.log(`  Weekly usage: ${usage}`);
            console.log(`  Weight: ${weight.toFixed(3)}`);
            console.log('');
          }
        }
      }

      if (!options.format || options.format === 'long') {
        console.log('--- Longform Templates ---\n');
        const longformTemplates = blueprint.templateLibrary.longformTemplates || [];

        if (longformTemplates.length === 0) {
          console.log('No longform templates defined.\n');
        } else {
          for (const t of longformTemplates) {
            const usage = weeklyUsage[t.id] || 0;
            const weight = weightMap.get(`template_${t.id}`) || 1.0;
            console.log(`${t.id}`);
            console.log(`  Weekly usage: ${usage}`);
            console.log(`  Weight: ${weight.toFixed(3)}`);
            console.log('');
          }
        }
      }
    });

  templates
    .command('usage')
    .description('Show template usage statistics')
    .requiredOption('--channel <slug>', 'Channel slug')
    .action((options) => {
      const result = loadBlueprint(options.channel);

      if (!result.success) {
        console.error(`Error: ${result.error}`);
        process.exit(1);
      }

      const weeklyUsage = getWeeklyTemplateUsage(options.channel);

      console.log(`Template Usage: ${options.channel}\n`);

      const entries = Object.entries(weeklyUsage);
      if (entries.length === 0) {
        console.log('No template usage recorded.');
        return;
      }

      for (const [templateId, count] of entries) {
        console.log(`${templateId}: ${count} uses`);
      }
    });

  templates
    .command('show')
    .description('Show template details')
    .requiredOption('--channel <slug>', 'Channel slug')
    .requiredOption('--id <templateId>', 'Template ID')
    .action((options) => {
      const result = loadBlueprint(options.channel);

      if (!result.success) {
        console.error(`Error: ${result.error}`);
        process.exit(1);
      }

      const blueprint = result.blueprint!;
      const shortsTemplates = blueprint.templateLibrary.shortsTemplates || [];
      const longformTemplates = blueprint.templateLibrary.longformTemplates || [];

      const shortTemplate = shortsTemplates.find((t: any) => t.id === options.id);
      const longTemplate = longformTemplates.find((t: any) => t.id === options.id);
      const template = shortTemplate || longTemplate;

      if (!template) {
        console.error(`Template "${options.id}" not found`);
        process.exit(1);
      }

      console.log(`Template: ${template.id}\n`);
      console.log(`Format: ${shortTemplate ? 'short' : 'long'}`);
      console.log(JSON.stringify(template, null, 2));
    });
}
