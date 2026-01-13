import { YouTubeUploadProvider } from '../providers/upload/youtube.js';
import { resolve } from 'path';
import { readFileSync } from 'fs';

const jobId = process.argv[2];
if (!jobId) {
  console.error('Usage: npm run upload-one <jobId>');
  process.exit(1);
}

const baseDir = resolve(process.cwd(), 'out', jobId);
const finalPath = resolve(baseDir, '5h', `${jobId}_5h_final.mp4`);
const conceptPath = resolve(baseDir, 'concept/concept.json');

const concept = JSON.parse(readFileSync(conceptPath, 'utf-8'));

const uploader = new YouTubeUploadProvider({
  tokenPath: './credentials/youtube_token.json',
});

const title = `${concept.concept} | 5 Hours | Sleep Sounds`;
const description = `${concept.concept}

Perfect for:
- Falling asleep
- Deep relaxation
- Study sessions
- Reading
- Meditation
- Work focus
- Anxiety relief

5 hours of uninterrupted ambient atmosphere.

Best experienced with headphones for immersive sound.

New cozy ambient videos every day!

#sleep #relaxing #ambient #cozy #rainsounds`;

console.log(`Uploading: ${title}`);
console.log(`File: ${finalPath}`);

const result = await uploader.upload(finalPath, {
  title: title.slice(0, 100),
  description,
  tags: concept.suggestedTags,
  privacyStatus: 'public',
  categoryId: '10',
});

console.log(`\nUploaded: https://youtube.com/watch?v=${result.videoId}`);
