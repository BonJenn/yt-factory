import { Command } from 'commander';
import { existsSync, mkdirSync, writeFileSync, copyFileSync } from 'fs';
import { resolve } from 'path';
import { getChannelsDir, getOutputDir } from '../../utils/config.js';
import { logger } from '../../utils/logger.js';

export function registerInitCommand(program: Command): void {
  program
    .command('init')
    .description('Initialize yt-factory project structure')
    .action(async () => {
      console.log('Initializing yt-factory project...\n');

      // Create directories
      const dirs = [
        getChannelsDir(),
        getOutputDir(),
        './data',
        './credentials',
        './assets/music',
        './assets/stock',
        './logs',
      ];

      for (const dir of dirs) {
        if (!existsSync(dir)) {
          mkdirSync(dir, { recursive: true });
          console.log(`  Created: ${dir}`);
        } else {
          console.log(`  Exists:  ${dir}`);
        }
      }

      // Create config files if they don't exist
      const configFiles = [
        { src: 'config.yaml.example', dest: 'config.yaml' },
        { src: '.env.example', dest: '.env' },
      ];

      for (const file of configFiles) {
        if (existsSync(file.src) && !existsSync(file.dest)) {
          copyFileSync(file.src, file.dest);
          console.log(`  Created: ${file.dest}`);
        }
      }

      // Create .gitignore if it doesn't exist
      const gitignorePath = '.gitignore';
      if (!existsSync(gitignorePath)) {
        const gitignoreContent = `# Environment
.env
*.env.local

# Credentials
credentials/
*.json
!package.json
!tsconfig.json

# Database
data/
*.db
*.db-journal
*.db-wal

# Output
out/

# Logs
logs/
*.log

# Node
node_modules/
dist/

# OS
.DS_Store
Thumbs.db

# IDE
.vscode/
.idea/
`;
        writeFileSync(gitignorePath, gitignoreContent);
        console.log('  Created: .gitignore');
      }

      console.log('\n✓ Project initialized successfully!\n');
      console.log('Next steps:');
      console.log('  1. Edit .env with your API keys');
      console.log('  2. Edit config.yaml to configure providers');
      console.log('  3. Run: yt-factory blueprint init --preset nature_facts');
      console.log('  4. Run: yt-factory run --channel <slug> --prompt "your topic"');
    });
}
