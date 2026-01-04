import { google, youtube_v3 } from 'googleapis';
import { OAuth2Client } from 'google-auth-library';
import { createReadStream, readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'fs';
import { resolve, dirname } from 'path';
import {
  UploadProvider,
  UploadProviderConfig,
  VideoMetadata,
  UploadProgress,
  UploadResult,
  VideoUpdate,
  VideoPrivacy,
} from '../interfaces/upload.js';
import { logger } from '../../utils/logger.js';
import { getEnv, getEnvOptional } from '../../utils/config.js';

export class YouTubeUploadProvider implements UploadProvider {
  readonly name = 'youtube';
  private oauth2Client: OAuth2Client;
  private youtube: youtube_v3.Youtube | null = null;
  private tokenPath: string;
  private authenticated = false;

  constructor(config?: Partial<UploadProviderConfig>) {
    const clientId = config?.clientId || getEnv('YOUTUBE_CLIENT_ID');
    const clientSecret = config?.clientSecret || getEnv('YOUTUBE_CLIENT_SECRET');
    const redirectUri = config?.redirectUri || getEnvOptional('YOUTUBE_REDIRECT_URI') || 'http://localhost:3000/oauth2callback';

    this.oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
    this.tokenPath = config?.tokenPath || './credentials/youtube_token.json';

    // Try to load existing token
    this.loadToken();
  }

  private loadToken(): void {
    try {
      if (existsSync(this.tokenPath)) {
        const token = JSON.parse(readFileSync(this.tokenPath, 'utf-8'));
        this.oauth2Client.setCredentials(token);
        this.youtube = google.youtube({ version: 'v3', auth: this.oauth2Client });
        this.authenticated = true;
        logger.debug('YouTube token loaded');
      }
    } catch (error) {
      logger.warn({ error }, 'Failed to load YouTube token');
    }
  }

  private saveToken(token: object): void {
    const dir = dirname(this.tokenPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true });
    }
    writeFileSync(this.tokenPath, JSON.stringify(token, null, 2));
    logger.debug('YouTube token saved');
  }

  async authenticate(): Promise<void> {
    if (this.authenticated) return;

    // Generate auth URL for manual OAuth flow
    const authUrl = this.oauth2Client.generateAuthUrl({
      access_type: 'offline',
      scope: [
        'https://www.googleapis.com/auth/youtube.upload',
        'https://www.googleapis.com/auth/youtube',
        'https://www.googleapis.com/auth/youtube.readonly',
      ],
    });

    logger.info({ authUrl }, 'Please visit this URL to authenticate');

    // In a real implementation, you would handle the callback
    // For now, we expect the token to be manually provided
    throw new Error(
      `Authentication required. Please visit: ${authUrl}\n` +
      `After authorizing, save the token to: ${this.tokenPath}`
    );
  }

  isAuthenticated(): boolean {
    return this.authenticated;
  }

  async upload(
    videoPath: string,
    metadata: VideoMetadata,
    onProgress?: (progress: UploadProgress) => void
  ): Promise<UploadResult> {
    if (!this.youtube) {
      throw new Error('YouTube client not authenticated');
    }

    const fileSize = statSync(videoPath).size;

    const requestBody: youtube_v3.Schema$Video = {
      snippet: {
        title: metadata.title,
        description: metadata.description,
        tags: metadata.tags,
        categoryId: metadata.categoryId || '22', // People & Blogs
        defaultLanguage: metadata.defaultLanguage || 'en',
      },
      status: {
        privacyStatus: metadata.privacyStatus,
        selfDeclaredMadeForKids: metadata.selfDeclaredMadeForKids ?? false,
        publishAt: metadata.publishAt?.toISOString(),
      },
    };

    const media = {
      body: createReadStream(videoPath),
    };

    logger.info({ title: metadata.title, fileSize }, 'Starting YouTube upload');

    try {
      const response = await this.youtube.videos.insert(
        {
          part: ['snippet', 'status'],
          requestBody,
          media,
        },
        {
          onUploadProgress: (evt) => {
            if (onProgress && evt.bytesRead) {
              onProgress({
                bytesUploaded: evt.bytesRead,
                totalBytes: fileSize,
                percentComplete: (evt.bytesRead / fileSize) * 100,
              });
            }
          },
        }
      );

      const video = response.data;
      const videoId = video.id!;

      // Set thumbnail if provided
      if (metadata.thumbnailPath && existsSync(metadata.thumbnailPath)) {
        await this.setThumbnail(videoId, metadata.thumbnailPath);
      }

      // Add to playlists if specified
      if (metadata.playlistIds) {
        for (const playlistId of metadata.playlistIds) {
          await this.addToPlaylist(videoId, playlistId);
        }
      }

      logger.info({ videoId, title: metadata.title }, 'YouTube upload complete');

      return {
        videoId,
        channelId: video.snippet?.channelId || '',
        title: video.snippet?.title || metadata.title,
        privacyStatus: video.status?.privacyStatus as VideoPrivacy,
        publishedAt: video.snippet?.publishedAt || undefined,
        thumbnailUrl: video.snippet?.thumbnails?.default?.url || undefined,
        embedUrl: `https://www.youtube.com/embed/${videoId}`,
        watchUrl: `https://www.youtube.com/watch?v=${videoId}`,
      };
    } catch (error) {
      logger.error({ error, title: metadata.title }, 'YouTube upload failed');
      throw error;
    }
  }

  async updateVideo(videoId: string, updates: VideoUpdate): Promise<void> {
    if (!this.youtube) {
      throw new Error('YouTube client not authenticated');
    }

    const requestBody: youtube_v3.Schema$Video = {
      id: videoId,
    };

    const parts: string[] = [];

    if (updates.title || updates.description || updates.tags) {
      parts.push('snippet');
      requestBody.snippet = {};
      if (updates.title) requestBody.snippet.title = updates.title;
      if (updates.description) requestBody.snippet.description = updates.description;
      if (updates.tags) requestBody.snippet.tags = updates.tags;
    }

    if (updates.privacyStatus) {
      parts.push('status');
      requestBody.status = {
        privacyStatus: updates.privacyStatus,
      };
    }

    if (parts.length > 0) {
      await this.youtube.videos.update({
        part: parts,
        requestBody,
      });
    }

    if (updates.thumbnailPath) {
      await this.setThumbnail(videoId, updates.thumbnailPath);
    }

    logger.debug({ videoId }, 'Video updated');
  }

  async setThumbnail(videoId: string, thumbnailPath: string): Promise<void> {
    if (!this.youtube) {
      throw new Error('YouTube client not authenticated');
    }

    await this.youtube.thumbnails.set({
      videoId,
      media: {
        body: createReadStream(thumbnailPath),
      },
    });

    logger.debug({ videoId }, 'Thumbnail set');
  }

  async getVideoStatus(videoId: string): Promise<{
    processingStatus: 'processing' | 'succeeded' | 'failed' | 'terminated';
    privacyStatus: VideoPrivacy;
    uploadStatus: string;
  }> {
    if (!this.youtube) {
      throw new Error('YouTube client not authenticated');
    }

    const response = await this.youtube.videos.list({
      part: ['status', 'processingDetails'],
      id: [videoId],
    });

    const video = response.data.items?.[0];
    if (!video) {
      throw new Error(`Video ${videoId} not found`);
    }

    return {
      processingStatus: (video.processingDetails?.processingStatus as 'processing' | 'succeeded' | 'failed' | 'terminated') || 'processing',
      privacyStatus: (video.status?.privacyStatus as VideoPrivacy) || 'private',
      uploadStatus: video.status?.uploadStatus || 'unknown',
    };
  }

  async deleteVideo(videoId: string): Promise<void> {
    if (!this.youtube) {
      throw new Error('YouTube client not authenticated');
    }

    await this.youtube.videos.delete({
      id: videoId,
    });

    logger.info({ videoId }, 'Video deleted');
  }

  private async addToPlaylist(videoId: string, playlistId: string): Promise<void> {
    if (!this.youtube) return;

    await this.youtube.playlistItems.insert({
      part: ['snippet'],
      requestBody: {
        snippet: {
          playlistId,
          resourceId: {
            kind: 'youtube#video',
            videoId,
          },
        },
      },
    });

    logger.debug({ videoId, playlistId }, 'Video added to playlist');
  }
}

export function createYouTubeUploadProvider(
  config?: Partial<UploadProviderConfig>
): UploadProvider {
  return new YouTubeUploadProvider(config);
}
