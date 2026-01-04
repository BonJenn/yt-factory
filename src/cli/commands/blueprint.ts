import { Command } from 'commander';
import { generateNatureFactsBlueprint } from '../../core/blueprint/presets/nature-facts.js';
import { saveBlueprint, loadBlueprint, blueprintExists, listChannels } from '../../core/blueprint/loader.js';
import { validateBlueprint, formatValidationErrors } from '../../core/blueprint/validator.js';
import { classifyContent } from '../../core/compliance/niche-classifier.js';
import { createProviders } from '../../providers/index.js';

export function registerBlueprintCommand(program: Command): void {
  const blueprint = program
    .command('blueprint')
    .description('Manage channel blueprints');

  blueprint
    .command('init')
    .description('Initialize a new channel blueprint')
    .option('--preset <preset>', 'Use a preset blueprint (nature_facts)')
    .option('--slug <slug>', 'Channel slug (default: derived from preset)')
    .option('--ui', 'Launch interactive UI wizard (not implemented yet)')
    .action(async (options) => {
      if (options.ui) {
        console.log('UI wizard not yet implemented. Using CLI mode.\n');
      }

      if (!options.preset) {
        console.error('Error: --preset is required');
        console.log('Available presets: nature_facts');
        process.exit(1);
      }

      if (options.preset !== 'nature_facts') {
        console.error(`Error: Unknown preset "${options.preset}"`);
        console.log('Available presets: nature_facts');
        process.exit(1);
      }

      const slug = options.slug || 'nature-facts-daily';

      if (blueprintExists(slug)) {
        console.error(`Error: Blueprint for "${slug}" already exists`);
        process.exit(1);
      }

      console.log(`Creating blueprint for channel: ${slug}\n`);

      const bp = generateNatureFactsBlueprint(slug);

      // Validate
      const validation = validateBlueprint(bp);
      if (!validation.valid) {
        console.error('Blueprint validation failed:');
        console.error(formatValidationErrors(validation));
        process.exit(1);
      }

      if (validation.warnings.length > 0) {
        console.log('Warnings:');
        console.log(formatValidationErrors(validation));
        console.log('');
      }

      // Save
      saveBlueprint(slug, bp);

      console.log('✓ Blueprint created successfully!\n');
      console.log(`Location: ./channels/${slug}/blueprint.yaml`);
      console.log('\nNext steps:');
      console.log(`  yt-factory run --channel ${slug} --prompt "your topic"`);
    });

  blueprint
    .command('validate')
    .description('Validate a blueprint and optionally check a prompt against it')
    .requiredOption('--channel <slug>', 'Channel slug')
    .option('--prompt <text>', 'Prompt to validate against the blueprint')
    .action(async (options) => {
      const result = loadBlueprint(options.channel);

      if (!result.success) {
        console.error(`Error: ${result.error}`);
        process.exit(1);
      }

      console.log(`Blueprint: ${options.channel}`);
      console.log(`Niche: ${result.blueprint!.niche.id}`);
      console.log('');

      if (result.validation) {
        if (result.validation.errors.length > 0) {
          console.log('❌ Validation failed:');
          console.log(formatValidationErrors(result.validation));
        } else {
          console.log('✓ Blueprint is valid');
        }

        if (result.validation.warnings.length > 0) {
          console.log('\nWarnings:');
          for (const warning of result.validation.warnings) {
            console.log(`  ⚠️  ${warning.path}: ${warning.message}`);
          }
        }
      }

      // Validate prompt if provided
      if (options.prompt && result.blueprint) {
        console.log('\n--- Prompt Classification ---\n');

        const providers = createProviders();
        const classification = await classifyContent(
          options.prompt,
          result.blueprint,
          providers
        );

        if (classification.inNiche) {
          console.log('✓ Prompt is IN NICHE');
        } else {
          console.log('❌ Prompt is OUT OF NICHE');
        }

        console.log(`Compliance score: ${(classification.complianceScore * 100).toFixed(0)}%`);

        if (classification.matchedTopics.length > 0) {
          console.log(`Matched topics: ${classification.matchedTopics.join(', ')}`);
        }

        if (classification.violatedTopics.length > 0) {
          console.log(`Violated topics: ${classification.violatedTopics.join(', ')}`);
        }

        console.log(`Reasons: ${classification.reasons.join('; ')}`);
      }
    });

  blueprint
    .command('list')
    .description('List all channel blueprints')
    .action(() => {
      const channels = listChannels();

      if (channels.length === 0) {
        console.log('No blueprints found.');
        console.log('Create one with: yt-factory blueprint init --preset nature_facts');
        return;
      }

      console.log('Channel Blueprints:\n');

      for (const channel of channels) {
        const result = loadBlueprint(channel);
        const status = result.success ? '✓' : '❌';
        const niche = result.blueprint?.niche.id || 'unknown';
        console.log(`  ${status} ${channel} (${niche})`);
      }
    });
}
