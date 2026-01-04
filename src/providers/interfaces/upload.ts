export type VideoPrivacy = 'public' | 'private' | 'unlisted';

export interface VideoMetadata {
  title: string;
  description: string;
  tags: string[];
  categoryId: string;
  defaultLanguage?: string;
  privacyStatus: VideoPrivacy;
  madeForKids?: boolean;
  selfDeclaredMadeForKids?: boolean;
  publishAt?: Date; // For scheduled publishing
  thumbnailPath?: string;
  playlistIds?: string[];
}

export interface UploadProgress {
  bytesUploaded: number;
  totalBytes: number;
  percentComplete: number;
  estimatedSecondsRemaining?: number;
}

export interface UploadResult {
  videoId: string;
  channelId: string;
  title: string;
  privacyStatus: VideoPrivacy;
  publishedAt?: string;
  thumbnailUrl?: string;
  embedUrl: string;
  watchUrl: string;
}

export interface VideoUpdate {
  title?: string;
  description?: string;
  tags?: string[];
  privacyStatus?: VideoPrivacy;
  thumbnailPath?: string;
}

export interface UploadProvider {
  readonly name: string;

  upload(
    videoPath: string,
    metadata: VideoMetadata,
    onProgress?: (progress: UploadProgress) => void
  ): Promise<UploadResult>;

  updateVideo(videoId: string, updates: VideoUpdate): Promise<void>;

  setThumbnail(videoId: string, thumbnailPath: string): Promise<void>;

  getVideoStatus(videoId: string): Promise<{
    processingStatus: 'processing' | 'succeeded' | 'failed' | 'terminated';
    privacyStatus: VideoPrivacy;
    uploadStatus: string;
  }>;

  deleteVideo(videoId: string): Promise<void>;

  authenticate(): Promise<void>;

  isAuthenticated(): boolean;
}

export interface UploadProviderConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  credentialsPath: string;
  tokenPath: string;
}
