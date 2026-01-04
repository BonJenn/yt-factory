export interface VisualAsset {
  id: string;
  type: 'video' | 'image';
  url: string;
  previewUrl?: string;
  width: number;
  height: number;
  duration?: number; // For videos
  source: string;
  license: string;
  licenseUrl?: string;
  attribution?: string;
  photographer?: string;
  tags?: string[];
}

export interface VisualSearchOptions {
  query: string;
  type?: 'video' | 'image' | 'all';
  orientation?: 'landscape' | 'portrait' | 'square';
  minWidth?: number;
  minHeight?: number;
  minDuration?: number; // For videos
  maxDuration?: number; // For videos
  perPage?: number;
  page?: number;
  safeSearch?: boolean;
}

export interface VisualSearchResult {
  assets: VisualAsset[];
  totalResults: number;
  page: number;
  perPage: number;
  hasMore: boolean;
}

export interface VisualDownloadResult {
  localPath: string;
  asset: VisualAsset;
  downloadedAt: string;
}

export interface VisualProvider {
  readonly name: string;

  search(options: VisualSearchOptions): Promise<VisualSearchResult>;

  download(asset: VisualAsset, outputDir: string): Promise<VisualDownloadResult>;

  getAssetById(id: string, type: 'video' | 'image'): Promise<VisualAsset | null>;
}

export interface VisualProviderConfig {
  apiKey: string;
  preferredResolutions?: {
    longform?: string;
    shorts?: string;
  };
  maxResultsPerQuery?: number;
  timeout?: number;
}
