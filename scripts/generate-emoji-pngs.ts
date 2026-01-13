/**
 * Generate Apple-style emoji PNGs using Puppeteer.
 * This uses the system's Apple Color Emoji font on macOS.
 */

import puppeteer from 'puppeteer';
import { mkdirSync, existsSync } from 'fs';
import { resolve } from 'path';

const EMOJIS = {
  'sparkles': '✨',
  'speech-bubble': '💬',
  'star': '🌟',
  'crescent-moon': '🌙',
  'sleeping-face': '😴',
  'bed': '🛏️',
  'zzz': '💤',
  'coffee': '☕',
  'house': '🏠',
  'fire': '🔥',
  'snowflake': '❄️',
  'rain': '🌧️',
  'purple-heart': '💜',
  'point-down': '👇',
  'link': '🔗',
  'skull': '💀',
  'meditation': '🧘',
  'cozy': '🏡',
  'luxury': '💎',
  'fantasy': '🧙',
  'travel': '✈️',
  'peace': '🧘',
  'escape': '🌌',
  'thumbs-up': '👍',
  'eyes': '👀',
  'thinking': '🤔',
  'check': '✅',
  'x': '❌',
};

async function generateEmojiPngs() {
  const outputDir = resolve(process.cwd(), 'assets', 'emojis');

  if (!existsSync(outputDir)) {
    mkdirSync(outputDir, { recursive: true });
  }

  const browser = await puppeteer.launch({ headless: true });
  const page = await browser.newPage();

  // Set viewport for high-res emoji
  await page.setViewport({ width: 200, height: 200, deviceScaleFactor: 2 });

  for (const [name, emoji] of Object.entries(EMOJIS)) {
    const outputPath = resolve(outputDir, `${name}.png`);

    // Create HTML with the emoji using Apple's emoji font
    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <style>
            body {
              margin: 0;
              padding: 0;
              display: flex;
              align-items: center;
              justify-content: center;
              width: 200px;
              height: 200px;
              background: transparent;
            }
            .emoji {
              font-family: "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif;
              font-size: 160px;
              line-height: 1;
            }
          </style>
        </head>
        <body>
          <span class="emoji">${emoji}</span>
        </body>
      </html>
    `;

    await page.setContent(html);

    // Take screenshot with transparent background
    await page.screenshot({
      path: outputPath,
      omitBackground: true,
    });

    console.log(`Generated: ${name}.png (${emoji})`);
  }

  await browser.close();
  console.log(`\nAll emoji PNGs generated in: ${outputDir}`);
}

generateEmojiPngs().catch(console.error);
