#!/usr/bin/env node
/**
 * YouTube OAuth Authentication Script
 *
 * Usage:
 *   node scripts/youtube-auth.js [token-name]
 *
 * Examples:
 *   node scripts/youtube-auth.js unsolved    # Creates youtube_token_unsolved.json
 *   node scripts/youtube-auth.js sleep       # Creates youtube_token_sleep.json
 *   node scripts/youtube-auth.js             # Creates youtube_token.json (default)
 */

import { google } from 'googleapis';
import { createServer } from 'http';
import { writeFileSync, mkdirSync, existsSync } from 'fs';
import { dirname } from 'path';
import open from 'open';

// Load environment variables
import dotenv from 'dotenv';
dotenv.config();

const tokenName = process.argv[2] || '';
const tokenFile = tokenName
  ? `./credentials/youtube_token_${tokenName}.json`
  : './credentials/youtube_token.json';

const clientId = process.env.YOUTUBE_CLIENT_ID;
const clientSecret = process.env.YOUTUBE_CLIENT_SECRET;
const redirectUri = 'http://localhost:3000/oauth2callback';

if (!clientId || !clientSecret) {
  console.error('Error: YOUTUBE_CLIENT_ID and YOUTUBE_CLIENT_SECRET must be set in .env');
  process.exit(1);
}

const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);

const authUrl = oauth2Client.generateAuthUrl({
  access_type: 'offline',
  scope: [
    'https://www.googleapis.com/auth/youtube.upload',
    'https://www.googleapis.com/auth/youtube',
    'https://www.googleapis.com/auth/youtube.readonly',
  ],
  prompt: 'consent',
});

console.log('\n=== YouTube OAuth Authentication ===\n');
console.log(`Token will be saved to: ${tokenFile}\n`);
console.log('Opening browser for authentication...\n');
console.log('IMPORTANT: Select the correct YouTube channel when prompted!\n');

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost:3000');

  if (url.pathname === '/oauth2callback') {
    const code = url.searchParams.get('code');

    if (code) {
      try {
        const { tokens } = await oauth2Client.getToken(code);

        const dir = dirname(tokenFile);
        if (!existsSync(dir)) {
          mkdirSync(dir, { recursive: true });
        }

        writeFileSync(tokenFile, JSON.stringify(tokens, null, 2));

        res.writeHead(200, { 'Content-Type': 'text/html' });
        res.end(`
          <html>
            <body style="font-family: system-ui; padding: 40px; text-align: center;">
              <h1>Authentication Successful!</h1>
              <p>Token saved to: <code>${tokenFile}</code></p>
              <p>You can close this window now.</p>
            </body>
          </html>
        `);

        console.log('\nSuccess! Token saved to: ' + tokenFile);
        console.log('\nYou can now close this terminal and run your uploads.');

        setTimeout(() => {
          server.close();
          process.exit(0);
        }, 1000);

      } catch (error) {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('Error: ' + error.message);
        console.error('Error exchanging code:', error.message);
        process.exit(1);
      }
    } else {
      res.writeHead(400, { 'Content-Type': 'text/plain' });
      res.end('No code received');
    }
  }
});

server.listen(3000, () => {
  console.log('Waiting for OAuth callback on http://localhost:3000...\n');
  open(authUrl);
});
