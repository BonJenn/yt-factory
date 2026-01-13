/**
 * Image Search Provider
 *
 * Searches for and downloads images of people for thumbnail generation.
 * Supports multiple search backends:
 * - Google Custom Search API (requires GOOGLE_SEARCH_API_KEY and GOOGLE_SEARCH_CX)
 * - SerpAPI (requires SERPAPI_KEY)
 */

import { existsSync, mkdirSync, writeFileSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { createHash } from 'crypto';
import { logger } from '../../utils/logger.js';

export interface ImageSearchResult {
  url: string;
  title: string;
  thumbnail?: string;
  width?: number;
  height?: number;
}

export interface DownloadedImage {
  path: string;
  url: string;
  width?: number;
  height?: number;
}

// Cache directory for downloaded images
const IMAGE_CACHE_DIR = resolve(process.cwd(), '.cache', 'images');

/**
 * Extract person's name from a topic string
 */
export function extractPersonName(topic: string): string {
  // Common patterns in true crime topics
  const patterns = [
    /(?:the\s+)?disappearance\s+of\s+(.+)/i,
    /(?:the\s+)?vanishing\s+of\s+(.+)/i,
    /(?:the\s+)?murder\s+of\s+(.+)/i,
    /(?:the\s+)?death\s+of\s+(.+)/i,
    /(?:the\s+)?case\s+of\s+(.+)/i,
    /(?:the\s+)?mystery\s+of\s+(.+)/i,
    /^(.+?)\s+(?:murder|case|disappearance|mystery|death)s?$/i,
    /^(.+?)\s+(?:cold case|unsolved)/i,
    /who\s+(?:killed|murdered)\s+(.+)/i,
  ];

  for (const pattern of patterns) {
    const match = topic.match(pattern);
    if (match && match[1]) {
      // Clean up the extracted name
      let name = match[1].trim();
      // Remove trailing punctuation or common suffixes
      name = name.replace(/[?!.]$/, '').trim();
      // Remove "the" prefix if present
      name = name.replace(/^the\s+/i, '');
      return name;
    }
  }

  // If no pattern matches, return the topic as-is (might be just a name)
  return topic.trim();
}

/**
 * Search for images using Google Custom Search API
 */
async function searchGoogleImages(query: string): Promise<ImageSearchResult[]> {
  const apiKey = process.env.GOOGLE_SEARCH_API_KEY;
  const cx = process.env.GOOGLE_SEARCH_CX;

  if (!apiKey || !cx) {
    logger.debug('Google Custom Search not configured');
    return [];
  }

  try {
    const searchQuery = encodeURIComponent(`${query} photo portrait`);
    const url = `https://www.googleapis.com/customsearch/v1?key=${apiKey}&cx=${cx}&q=${searchQuery}&searchType=image&num=5&imgSize=large&safe=active`;

    const response = await fetch(url);
    if (!response.ok) {
      logger.warn({ status: response.status }, 'Google image search failed');
      return [];
    }

    const data = await response.json() as {
      items?: Array<{
        link: string;
        title: string;
        image?: {
          thumbnailLink?: string;
          width?: number;
          height?: number;
        };
      }>;
    };

    if (!data.items) {
      return [];
    }

    return data.items.map(item => ({
      url: item.link,
      title: item.title,
      thumbnail: item.image?.thumbnailLink,
      width: item.image?.width,
      height: item.image?.height,
    }));
  } catch (error) {
    logger.warn({ error, query }, 'Google image search error');
    return [];
  }
}

/**
 * Search for images using SerpAPI
 */
async function searchSerpAPI(query: string): Promise<ImageSearchResult[]> {
  const apiKey = process.env.SERPAPI_KEY;

  if (!apiKey) {
    logger.debug('SerpAPI not configured');
    return [];
  }

  try {
    const searchQuery = encodeURIComponent(`${query} photo`);
    const url = `https://serpapi.com/search.json?q=${searchQuery}&tbm=isch&api_key=${apiKey}&num=5&safe=active`;

    const response = await fetch(url);
    if (!response.ok) {
      logger.warn({ status: response.status }, 'SerpAPI image search failed');
      return [];
    }

    const data = await response.json() as {
      images_results?: Array<{
        original: string;
        title: string;
        thumbnail: string;
        original_width?: number;
        original_height?: number;
      }>;
    };

    if (!data.images_results) {
      return [];
    }

    return data.images_results.map(item => ({
      url: item.original,
      title: item.title,
      thumbnail: item.thumbnail,
      width: item.original_width,
      height: item.original_height,
    }));
  } catch (error) {
    logger.warn({ error, query }, 'SerpAPI image search error');
    return [];
  }
}

/**
 * Search for images using Bing Image Search API
 */
async function searchBingImages(query: string): Promise<ImageSearchResult[]> {
  const apiKey = process.env.BING_SEARCH_API_KEY;

  if (!apiKey) {
    logger.debug('Bing Image Search not configured');
    return [];
  }

  try {
    const searchQuery = encodeURIComponent(`${query} photo portrait`);
    const url = `https://api.bing.microsoft.com/v7.0/images/search?q=${searchQuery}&count=5&safeSearch=Strict`;

    const response = await fetch(url, {
      headers: {
        'Ocp-Apim-Subscription-Key': apiKey,
      },
    });

    if (!response.ok) {
      logger.warn({ status: response.status }, 'Bing image search failed');
      return [];
    }

    const data = await response.json() as {
      value?: Array<{
        contentUrl: string;
        name: string;
        thumbnailUrl: string;
        width?: number;
        height?: number;
      }>;
    };

    if (!data.value) {
      return [];
    }

    return data.value.map(item => ({
      url: item.contentUrl,
      title: item.name,
      thumbnail: item.thumbnailUrl,
      width: item.width,
      height: item.height,
    }));
  } catch (error) {
    logger.warn({ error, query }, 'Bing image search error');
    return [];
  }
}

/**
 * Download an image from URL and save to cache
 */
async function downloadImage(url: string, cacheKey: string): Promise<string | null> {
  // Ensure cache directory exists
  if (!existsSync(IMAGE_CACHE_DIR)) {
    mkdirSync(IMAGE_CACHE_DIR, { recursive: true });
  }

  // Generate cache filename
  const hash = createHash('md5').update(url).digest('hex');
  const extension = url.match(/\.(jpg|jpeg|png|webp|gif)/i)?.[1] || 'jpg';
  const cachePath = resolve(IMAGE_CACHE_DIR, `${cacheKey}_${hash}.${extension}`);

  // Check if already cached
  if (existsSync(cachePath)) {
    logger.debug({ cachePath }, 'Using cached image');
    return cachePath;
  }

  try {
    logger.info({ url }, 'Downloading image');

    const response = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36',
        'Accept': 'image/*',
      },
    });

    if (!response.ok) {
      logger.warn({ url, status: response.status }, 'Image download failed');
      return null;
    }

    const contentType = response.headers.get('content-type');
    if (!contentType?.startsWith('image/')) {
      logger.warn({ url, contentType }, 'Response is not an image');
      return null;
    }

    const buffer = Buffer.from(await response.arrayBuffer());

    // Validate it's actually an image (check magic bytes)
    if (!isValidImage(buffer)) {
      logger.warn({ url }, 'Downloaded file is not a valid image');
      return null;
    }

    writeFileSync(cachePath, buffer);
    logger.info({ cachePath, size: buffer.length }, 'Image downloaded and cached');

    return cachePath;
  } catch (error) {
    logger.warn({ error, url }, 'Image download error');
    return null;
  }
}

/**
 * Check if buffer contains valid image data
 */
function isValidImage(buffer: Buffer): boolean {
  if (buffer.length < 8) return false;

  // Check magic bytes for common image formats
  // JPEG
  if (buffer[0] === 0xFF && buffer[1] === 0xD8 && buffer[2] === 0xFF) {
    return true;
  }
  // PNG
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4E && buffer[3] === 0x47) {
    return true;
  }
  // GIF
  if (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) {
    return true;
  }
  // WebP
  if (buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46) {
    return true;
  }

  return false;
}

/**
 * Search for and download a photo of a person
 */
export async function searchAndDownloadSubjectPhoto(
  topic: string,
  options: {
    preferPortrait?: boolean;
    minWidth?: number;
  } = {}
): Promise<DownloadedImage | null> {
  const { preferPortrait = true, minWidth = 300 } = options;

  // Extract person's name from topic
  const personName = extractPersonName(topic);
  logger.info({ topic, personName }, 'Searching for subject photo');

  // Create cache key from person name
  const cacheKey = personName.toLowerCase().replace(/[^a-z0-9]/g, '_');

  // Check if we already have a cached image for this person
  if (existsSync(IMAGE_CACHE_DIR)) {
    const { readdirSync } = await import('fs');
    const cached = readdirSync(IMAGE_CACHE_DIR).find(f => f.startsWith(cacheKey + '_'));
    if (cached) {
      const cachePath = resolve(IMAGE_CACHE_DIR, cached);
      logger.info({ cachePath, personName }, 'Found cached subject photo');
      return { path: cachePath, url: 'cached' };
    }
  }

  // Try different search providers
  let results: ImageSearchResult[] = [];

  // Try Google first
  results = await searchGoogleImages(personName);

  // Fall back to SerpAPI
  if (results.length === 0) {
    results = await searchSerpAPI(personName);
  }

  // Fall back to Bing
  if (results.length === 0) {
    results = await searchBingImages(personName);
  }

  if (results.length === 0) {
    logger.warn({ personName }, 'No images found for subject');
    return null;
  }

  // Filter results by size if available
  const filteredResults = results.filter(r => {
    if (minWidth && r.width && r.width < minWidth) return false;
    return true;
  });

  const candidateResults = filteredResults.length > 0 ? filteredResults : results;

  // Try to download the best result
  for (const result of candidateResults) {
    const imagePath = await downloadImage(result.url, cacheKey);
    if (imagePath) {
      return {
        path: imagePath,
        url: result.url,
        width: result.width,
        height: result.height,
      };
    }
  }

  logger.warn({ personName, resultCount: results.length }, 'Failed to download any subject photos');
  return null;
}

/**
 * Check if image search is configured
 */
export function isImageSearchConfigured(): boolean {
  return !!(
    (process.env.GOOGLE_SEARCH_API_KEY && process.env.GOOGLE_SEARCH_CX) ||
    process.env.SERPAPI_KEY ||
    process.env.BING_SEARCH_API_KEY
  );
}
