import { readdirSync, copyFileSync, existsSync, mkdirSync, statSync } from 'fs';
import { resolve, extname, basename } from 'path';
import {
  VisualProvider,
  VisualAsset,
  VisualSearchOptions,
  VisualSearchResult,
  VisualDownloadResult,
} from '../interfaces/visual.js';
import { logger } from '../../utils/logger.js';
import { probe } from '../../utils/ffmpeg.js';

const VIDEO_EXTENSIONS = ['.mp4', '.mov', '.avi', '.webm', '.mkv'];
const IMAGE_EXTENSIONS = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];

export interface LocalStubConfig {
  libraryPath: string;
}

export class LocalStubVisualProvider implements VisualProvider {
  readonly name = 'local_stub';
  private libraryPath: string;
  private assetCache: Map<string, VisualAsset> = new Map();

  constructor(config: LocalStubConfig) {
    this.libraryPath = config.libraryPath;
  }

  async search(options: VisualSearchOptions): Promise<VisualSearchResult> {
    if (!existsSync(this.libraryPath)) {
      logger.warn({ path: this.libraryPath }, 'Local stub library path does not exist');
      return {
        assets: [],
        totalResults: 0,
        page: 1,
        perPage: options.perPage || 15,
        hasMore: false,
      };
    }

    const files = readdirSync(this.libraryPath);
    const assets: VisualAsset[] = [];

    for (const file of files) {
      const filePath = resolve(this.libraryPath, file);
      const ext = extname(file).toLowerCase();
      const stat = statSync(filePath);

      if (!stat.isFile()) continue;

      let type: 'video' | 'image' | null = null;

      if (VIDEO_EXTENSIONS.includes(ext)) {
        type = 'video';
      } else if (IMAGE_EXTENSIONS.includes(ext)) {
        type = 'image';
      }

      if (!type) continue;
      if (options.type && options.type !== 'all' && options.type !== type) continue;

      // Simple keyword matching
      const query = options.query.toLowerCase();
      const fileName = basename(file, ext).toLowerCase();
      if (!fileName.includes(query) && !query.split(' ').some((q) => fileName.includes(q))) {
        // Allow all files if no specific match (for testing)
        if (query.length > 0 && assets.length >= 5) continue;
      }

      let width = 1920;
      let height = 1080;
      let duration: number | undefined;

      if (type === 'video') {
        try {
          const probeResult = await probe(filePath);
          const videoStream = probeResult.streams.find((s) => s.codecType === 'video');
          if (videoStream) {
            width = videoStream.width || width;
            height = videoStream.height || height;
          }
          duration = probeResult.format.duration;
        } catch {
          // Use defaults
        }
      }

      const asset: VisualAsset = {
        id: `local_${type}_${basename(file, ext)}`,
        type,
        url: filePath,
        width,
        height,
        duration,
        source: 'Local Library',
        license: 'Local',
        attribution: 'Local asset',
      };

      this.assetCache.set(asset.id, asset);
      assets.push(asset);
    }

    const page = options.page || 1;
    const perPage = options.perPage || 15;
    const startIndex = (page - 1) * perPage;
    const paginatedAssets = assets.slice(startIndex, startIndex + perPage);

    return {
      assets: paginatedAssets,
      totalResults: assets.length,
      page,
      perPage,
      hasMore: startIndex + perPage < assets.length,
    };
  }

  async download(
    asset: VisualAsset,
    outputDir: string
  ): Promise<VisualDownloadResult> {
    if (!existsSync(outputDir)) {
      mkdirSync(outputDir, { recursive: true });
    }

    const ext = extname(asset.url);
    const localPath = resolve(outputDir, `${asset.id}${ext}`);

    copyFileSync(asset.url, localPath);

    logger.debug({ assetId: asset.id, localPath }, 'Local asset copied');

    return {
      localPath,
      asset,
      downloadedAt: new Date().toISOString(),
    };
  }

  async getAssetById(
    id: string,
    type: 'video' | 'image'
  ): Promise<VisualAsset | null> {
    return this.assetCache.get(id) || null;
  }
}

export function createLocalStubVisualProvider(
  config: LocalStubConfig
): VisualProvider {
  return new LocalStubVisualProvider(config);
}
