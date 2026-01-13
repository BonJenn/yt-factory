#!/usr/bin/env node

import { Command } from 'commander';
import dotenv from 'dotenv';
import { initializeDatabase } from './db/sqlite.js';

// Load environment variables
dotenv.config();

// Initialize database
initializeDatabase();

const program = new Command();

program
  .name('yt-factory')
  .description('Automated YouTube video generation, upload, and optimization pipeline')
  .version('1.0.0');

// Import commands
import './cli/commands/init.js';
import './cli/commands/blueprint.js';
import './cli/commands/estimate.js';
import './cli/commands/run.js';
import './cli/commands/resume.js';
import './cli/commands/schedule.js';
import './cli/commands/emergency.js';
import './cli/commands/analytics.js';
import './cli/commands/learning.js';
import './cli/commands/ab.js';
import './cli/commands/templates.js';
import './cli/commands/shorts.js';
import './cli/commands/narrative.js';

// Register commands
import { registerInitCommand } from './cli/commands/init.js';
import { registerBlueprintCommand } from './cli/commands/blueprint.js';
import { registerEstimateCommand } from './cli/commands/estimate.js';
import { registerRunCommand } from './cli/commands/run.js';
import { registerResumeCommand } from './cli/commands/resume.js';
import { registerScheduleCommand } from './cli/commands/schedule.js';
import { registerEmergencyCommand } from './cli/commands/emergency.js';
import { registerAnalyticsCommand } from './cli/commands/analytics.js';
import { registerLearningCommand } from './cli/commands/learning.js';
import { registerABCommand } from './cli/commands/ab.js';
import { registerTemplatesCommand } from './cli/commands/templates.js';
import { registerShortsCommand } from './cli/commands/shorts.js';
import { registerNarrativeCommand } from './cli/commands/narrative.js';

registerInitCommand(program);
registerBlueprintCommand(program);
registerEstimateCommand(program);
registerRunCommand(program);
registerResumeCommand(program);
registerScheduleCommand(program);
registerEmergencyCommand(program);
registerAnalyticsCommand(program);
registerLearningCommand(program);
registerABCommand(program);
registerTemplatesCommand(program);
registerShortsCommand(program);
registerNarrativeCommand(program);

program.parse();
