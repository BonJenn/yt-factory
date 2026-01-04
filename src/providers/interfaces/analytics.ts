export interface VideoMetrics {
  videoId: string;
  title: string;
  publishedAt: string;
  views: number;
  watchTimeMinutes: number;
  averageViewDuration: number;
  averageViewPercentage: number;
  impressions: number;
  impressionsCtr: number;
  likes: number;
  dislikes: number;
  comments: number;
  shares: number;
  subscribersGained: number;
  subscribersLost: number;
  estimatedRevenue?: number;
}

export interface ChannelMetrics {
  channelId: string;
  totalViews: number;
  totalWatchTimeMinutes: number;
  totalSubscribers: number;
  totalVideos: number;
  averageViewsPerVideo: number;
  averageWatchTimePerVideo: number;
}

export interface TimeRange {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
}

export interface AnalyticsQuery {
  videoIds?: string[];
  timeRange: TimeRange;
  metrics?: string[];
  dimensions?: string[];
  sort?: string;
  maxResults?: number;
}

export interface DailyMetrics {
  date: string;
  views: number;
  watchTimeMinutes: number;
  impressions: number;
  ctr: number;
  subscribersGained: number;
  subscribersLost: number;
}

export interface AnalyticsProvider {
  readonly name: string;

  getVideoMetrics(videoId: string, timeRange: TimeRange): Promise<VideoMetrics>;

  getVideoMetricsBatch(
    videoIds: string[],
    timeRange: TimeRange
  ): Promise<VideoMetrics[]>;

  getChannelMetrics(timeRange: TimeRange): Promise<ChannelMetrics>;

  getDailyMetrics(
    videoId: string,
    timeRange: TimeRange
  ): Promise<DailyMetrics[]>;

  getTopVideos(
    timeRange: TimeRange,
    metric: 'views' | 'watchTime' | 'ctr',
    limit: number
  ): Promise<VideoMetrics[]>;

  getRecentVideos(limit: number): Promise<{ videoId: string; title: string; publishedAt: string }[]>;

  authenticate(): Promise<void>;

  isAuthenticated(): boolean;
}

export interface AnalyticsProviderConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  credentialsPath: string;
  tokenPath: string;
}
