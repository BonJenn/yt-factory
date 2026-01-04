import { createWriteStream, existsSync, mkdirSync } from 'fs';
import { resolve, basename } from 'path';
import { pipeline } from 'stream/promises';
import { Readable } from 'stream';
import {
  VisualProvider,
  VisualProviderConfig,
  VisualAsset,
  VisualSearchOptions,
  VisualSearchResult,
  VisualDownloadResult,
} from '../interfaces/visual.js';
import { logger } from '../../utils/logger.js';
import { getEnv } from '../../utils/config.js';

interface PexelsVideo {
  id: number;
  width: number;
  height: number;
  duration: number;
  url: string;
  image: string;
  video_files: Array<{
    id: number;
    quality: string;
    file_type: string;
    width: number;
    height: number;
    link: string;
  }>;
  user: {
    name: string;
    url: string;
  };
}

interface PexelsPhoto {
  id: number;
  width: number;
  height: number;
  url: string;
  photographer: string;
  photographer_url: string;
  src: {
    original: string;
    large2x: string;
    large: string;
    medium: string;
    small: string;
  };
}

export class PexelsProvider implements VisualProvider {
  readonly name = 'pexels';
  private apiKey: string;
  private baseUrl = 'https://api.pexels.com';

  constructor(config?: Partial<VisualProviderConfig>) {
    this.apiKey = config?.apiKey || getEnv('PEXELS_API_KEY');
  }

  async search(options: VisualSearchOptions): Promise<VisualSearchResult> {
    const assets: VisualAsset[] = [];
    let totalResults = 0;

    const searchType = options.type || 'all';
    const perPage = options.perPage || 15;
    const page = options.page || 1;

    // Search videos
    if (searchType === 'all' || searchType === 'video') {
      const videoResult = await this.searchVideos(options.query, {
        orientation: options.orientation,
        perPage,
        page,
        minWidth: options.minWidth,
        minDuration: options.minDuration,
        maxDuration: options.maxDuration,
      });
      assets.push(...videoResult.assets);
      totalResults += videoResult.total;
    }

    // Search photos
    if (searchType === 'all' || searchType === 'image') {
      const photoResult = await this.searchPhotos(options.query, {
        orientation: options.orientation,
        perPage,
        page,
      });
      assets.push(...photoResult.assets);
      totalResults += photoResult.total;
    }

    return {
      assets,
      totalResults,
      page,
      perPage,
      hasMore: assets.length === perPage,
    };
  }

  private async searchVideos(
    query: string,
    options: {
      orientation?: string;
      perPage?: number;
      page?: number;
      minWidth?: number;
      minDuration?: number;
      maxDuration?: number;
    }
  ): Promise<{ assets: VisualAsset[]; total: number }> {
    const params = new URLSearchParams({
      query,
      per_page: String(options.perPage || 15),
      page: String(options.page || 1),
    });

    if (options.orientation) {
      params.set('orientation', options.orientation);
    }

    const url = `${this.baseUrl}/videos/search?${params}`;

    try {
      const response = await fetch(url, {
        headers: {
          Authorization: this.apiKey,
        },
      });

      if (!response.ok) {
        throw new Error(`Pexels API error: ${response.status}`);
      }

      const data = await response.json() as {
        videos: PexelsVideo[];
        total_results: number;
      };

      const assets: VisualAsset[] = data.videos
        .filter((video) => {
          if (options.minDuration && video.duration < options.minDuration) return false;
          if (options.maxDuration && video.duration > options.maxDuration) return false;
          return true;
        })
        .map((video) => {
          // Get the best quality video file
          const bestFile = video.video_files
            .filter((f) => f.file_type === 'video/mp4')
            .sort((a, b) => b.width - a.width)[0];

          return {
            id: `pexels_video_${video.id}`,
            type: 'video' as const,
            url: bestFile?.link || video.video_files[0]?.link || '',
            previewUrl: video.image,
            width: bestFile?.width || video.width,
            height: bestFile?.height || video.height,
            duration: video.duration,
            source: 'Pexels',
            license: 'Pexels License',
            licenseUrl: 'https://www.pexels.com/license/',
            photographer: video.user.name,
            attribution: `Video by ${video.user.name} from Pexels`,
          };
        });

      return { assets, total: data.total_results };
    } catch (error) {
      logger.error({ error, query }, 'Pexels video search failed');
      throw error;
    }
  }

  private async searchPhotos(
    query: string,
    options: {
      orientation?: string;
      perPage?: number;
      page?: number;
    }
  ): Promise<{ assets: VisualAsset[]; total: number }> {
    const params = new URLSearchParams({
      query,
      per_page: String(options.perPage || 15),
      page: String(options.page || 1),
    });

    if (options.orientation) {
      params.set('orientation', options.orientation);
    }

    const url = `${this.baseUrl}/v1/search?${params}`;

    try {
      const response = await fetch(url, {
        headers: {
          Authorization: this.apiKey,
        },
      });

      if (!response.ok) {
        throw new Error(`Pexels API error: ${response.status}`);
      }

      const data = await response.json() as {
        photos: PexelsPhoto[];
        total_results: number;
      };

      const assets: VisualAsset[] = data.photos.map((photo) => ({
        id: `pexels_photo_${photo.id}`,
        type: 'image' as const,
        url: photo.src.original,
        previewUrl: photo.src.medium,
        width: photo.width,
        height: photo.height,
        source: 'Pexels',
        license: 'Pexels License',
        licenseUrl: 'https://www.pexels.com/license/',
        photographer: photo.photographer,
        attribution: `Photo by ${photo.photographer} from Pexels`,
      }));

      return { assets, total: data.total_results };
    } catch (error) {
      logger.error({ error, query }, 'Pexels photo search failed');
      throw error;
    }
  }

  async download(
    asset: VisualAsset,
    outputDir: string
  ): Promise<VisualDownloadResult> {
    if (!existsSync(outputDir)) {
      mkdirSync(outputDir, { recursive: true });
    }

    const extension = asset.type === 'video' ? 'mp4' : 'jpg';
    const filename = `${asset.id}.${extension}`;
    const localPath = resolve(outputDir, filename);

    try {
      const response = await fetch(asset.url);

      if (!response.ok) {
        throw new Error(`Failed to download asset: ${response.status}`);
      }

      const fileStream = createWriteStream(localPath);
      const body = response.body;

      if (!body) {
        throw new Error('No response body');
      }

      await pipeline(Readable.fromWeb(body as never), fileStream);

      logger.debug({ assetId: asset.id, localPath }, 'Asset downloaded');

      return {
        localPath,
        asset,
        downloadedAt: new Date().toISOString(),
      };
    } catch (error) {
      logger.error({ error, assetId: asset.id }, 'Asset download failed');
      throw error;
    }
  }

  async getAssetById(
    id: string,
    type: 'video' | 'image'
  ): Promise<VisualAsset | null> {
    const numericId = id.replace(/^pexels_(video|photo)_/, '');

    try {
      if (type === 'video') {
        const response = await fetch(`${this.baseUrl}/videos/videos/${numericId}`, {
          headers: {
            Authorization: this.apiKey,
          },
        });

        if (!response.ok) return null;

        const video = await response.json() as PexelsVideo;
        const bestFile = video.video_files
          .filter((f) => f.file_type === 'video/mp4')
          .sort((a, b) => b.width - a.width)[0];

        return {
          id: `pexels_video_${video.id}`,
          type: 'video',
          url: bestFile?.link || video.video_files[0]?.link || '',
          previewUrl: video.image,
          width: bestFile?.width || video.width,
          height: bestFile?.height || video.height,
          duration: video.duration,
          source: 'Pexels',
          license: 'Pexels License',
          licenseUrl: 'https://www.pexels.com/license/',
          photographer: video.user.name,
          attribution: `Video by ${video.user.name} from Pexels`,
        };
      } else {
        const response = await fetch(`${this.baseUrl}/v1/photos/${numericId}`, {
          headers: {
            Authorization: this.apiKey,
          },
        });

        if (!response.ok) return null;

        const photo = await response.json() as PexelsPhoto;

        return {
          id: `pexels_photo_${photo.id}`,
          type: 'image',
          url: photo.src.original,
          previewUrl: photo.src.medium,
          width: photo.width,
          height: photo.height,
          source: 'Pexels',
          license: 'Pexels License',
          licenseUrl: 'https://www.pexels.com/license/',
          photographer: photo.photographer,
          attribution: `Photo by ${photo.photographer} from Pexels`,
        };
      }
    } catch (error) {
      logger.error({ error, id, type }, 'Failed to get asset by ID');
      return null;
    }
  }
}

export function createPexelsProvider(
  config?: Partial<VisualProviderConfig>
): VisualProvider {
  return new PexelsProvider(config);
}
