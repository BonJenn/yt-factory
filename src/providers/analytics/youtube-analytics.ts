import { google, youtubeAnalytics_v2, youtube_v3 } from 'googleapis';
import { OAuth2Client } from 'google-auth-library';
import { readFileSync, existsSync } from 'fs';
import {
  AnalyticsProvider,
  AnalyticsProviderConfig,
  VideoMetrics,
  ChannelMetrics,
  TimeRange,
  DailyMetrics,
} from '../interfaces/analytics.js';
import { logger } from '../../utils/logger.js';
import { getEnv, getEnvOptional } from '../../utils/config.js';

export class YouTubeAnalyticsProvider implements AnalyticsProvider {
  readonly name = 'youtube_analytics';
  private oauth2Client: OAuth2Client;
  private analytics: youtubeAnalytics_v2.Youtubeanalytics | null = null;
  private youtube: youtube_v3.Youtube | null = null;
  private tokenPath: string;
  private authenticated = false;
  private channelId: string | null = null;

  constructor(config?: Partial<AnalyticsProviderConfig>) {
    const clientId = config?.clientId || getEnv('YOUTUBE_CLIENT_ID');
    const clientSecret = config?.clientSecret || getEnv('YOUTUBE_CLIENT_SECRET');
    const redirectUri = config?.redirectUri || getEnvOptional('YOUTUBE_REDIRECT_URI') || 'http://localhost:3000/oauth2callback';

    this.oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
    this.tokenPath = config?.tokenPath || './credentials/youtube_token.json';

    this.loadToken();
  }

  private loadToken(): void {
    try {
      if (existsSync(this.tokenPath)) {
        const token = JSON.parse(readFileSync(this.tokenPath, 'utf-8'));
        this.oauth2Client.setCredentials(token);
        this.analytics = google.youtubeAnalytics({ version: 'v2', auth: this.oauth2Client });
        this.youtube = google.youtube({ version: 'v3', auth: this.oauth2Client });
        this.authenticated = true;
        logger.debug('YouTube Analytics token loaded');
      }
    } catch (error) {
      logger.warn({ error }, 'Failed to load YouTube Analytics token');
    }
  }

  async authenticate(): Promise<void> {
    if (this.authenticated) return;

    const authUrl = this.oauth2Client.generateAuthUrl({
      access_type: 'offline',
      scope: [
        'https://www.googleapis.com/auth/yt-analytics.readonly',
        'https://www.googleapis.com/auth/youtube.readonly',
      ],
    });

    throw new Error(
      `Authentication required. Please visit: ${authUrl}\n` +
      `After authorizing, save the token to: ${this.tokenPath}`
    );
  }

  isAuthenticated(): boolean {
    return this.authenticated;
  }

  private async getChannelId(): Promise<string> {
    if (this.channelId) return this.channelId;

    if (!this.youtube) {
      throw new Error('YouTube client not authenticated');
    }

    const response = await this.youtube.channels.list({
      part: ['id'],
      mine: true,
    });

    const channel = response.data.items?.[0];
    if (!channel?.id) {
      throw new Error('Could not find channel ID');
    }

    this.channelId = channel.id;
    return this.channelId;
  }

  async getVideoMetrics(videoId: string, timeRange: TimeRange): Promise<VideoMetrics> {
    if (!this.analytics) {
      throw new Error('Analytics client not authenticated');
    }

    const channelId = await this.getChannelId();

    const response = await this.analytics.reports.query({
      ids: `channel==${channelId}`,
      startDate: timeRange.startDate,
      endDate: timeRange.endDate,
      metrics: 'views,estimatedMinutesWatched,averageViewDuration,averageViewPercentage,annotationImpressions,annotationClickThroughRate,likes,dislikes,comments,shares,subscribersGained,subscribersLost',
      filters: `video==${videoId}`,
    });

    const row = response.data.rows?.[0] || [];
    const [
      views = 0,
      watchTimeMinutes = 0,
      averageViewDuration = 0,
      averageViewPercentage = 0,
      impressions = 0,
      ctr = 0,
      likes = 0,
      dislikes = 0,
      comments = 0,
      shares = 0,
      subscribersGained = 0,
      subscribersLost = 0,
    ] = row.map((v) => Number(v) || 0);

    // Get video title
    let title = videoId;
    try {
      const videoResponse = await this.youtube!.videos.list({
        part: ['snippet'],
        id: [videoId],
      });
      title = videoResponse.data.items?.[0]?.snippet?.title || videoId;
    } catch {
      // Use videoId as title if lookup fails
    }

    return {
      videoId,
      title,
      publishedAt: '',
      views,
      watchTimeMinutes,
      averageViewDuration,
      averageViewPercentage,
      impressions,
      impressionsCtr: ctr,
      likes,
      dislikes,
      comments,
      shares,
      subscribersGained,
      subscribersLost,
    };
  }

  async getVideoMetricsBatch(
    videoIds: string[],
    timeRange: TimeRange
  ): Promise<VideoMetrics[]> {
    const results: VideoMetrics[] = [];

    // YouTube Analytics API doesn't support batch queries well,
    // so we query individually (with rate limiting in production)
    for (const videoId of videoIds) {
      try {
        const metrics = await this.getVideoMetrics(videoId, timeRange);
        results.push(metrics);
      } catch (error) {
        logger.warn({ videoId, error }, 'Failed to get metrics for video');
      }
    }

    return results;
  }

  async getChannelMetrics(timeRange: TimeRange): Promise<ChannelMetrics> {
    if (!this.analytics) {
      throw new Error('Analytics client not authenticated');
    }

    const channelId = await this.getChannelId();

    const response = await this.analytics.reports.query({
      ids: `channel==${channelId}`,
      startDate: timeRange.startDate,
      endDate: timeRange.endDate,
      metrics: 'views,estimatedMinutesWatched,subscribersGained,subscribersLost',
    });

    const row = response.data.rows?.[0] || [];
    const [views = 0, watchTimeMinutes = 0, subsGained = 0, subsLost = 0] = row.map(
      (v) => Number(v) || 0
    );

    // Get total subscribers
    let totalSubscribers = 0;
    let totalVideos = 0;
    try {
      const channelResponse = await this.youtube!.channels.list({
        part: ['statistics'],
        id: [channelId],
      });
      const stats = channelResponse.data.items?.[0]?.statistics;
      totalSubscribers = parseInt(stats?.subscriberCount || '0', 10);
      totalVideos = parseInt(stats?.videoCount || '0', 10);
    } catch {
      // Continue with defaults
    }

    return {
      channelId,
      totalViews: views,
      totalWatchTimeMinutes: watchTimeMinutes,
      totalSubscribers,
      totalVideos,
      averageViewsPerVideo: totalVideos > 0 ? views / totalVideos : 0,
      averageWatchTimePerVideo: totalVideos > 0 ? watchTimeMinutes / totalVideos : 0,
    };
  }

  async getDailyMetrics(
    videoId: string,
    timeRange: TimeRange
  ): Promise<DailyMetrics[]> {
    if (!this.analytics) {
      throw new Error('Analytics client not authenticated');
    }

    const channelId = await this.getChannelId();

    const response = await this.analytics.reports.query({
      ids: `channel==${channelId}`,
      startDate: timeRange.startDate,
      endDate: timeRange.endDate,
      metrics: 'views,estimatedMinutesWatched,annotationImpressions,annotationClickThroughRate,subscribersGained,subscribersLost',
      dimensions: 'day',
      filters: `video==${videoId}`,
      sort: 'day',
    });

    const rows = response.data.rows || [];

    return rows.map((row) => ({
      date: String(row[0]),
      views: Number(row[1]) || 0,
      watchTimeMinutes: Number(row[2]) || 0,
      impressions: Number(row[3]) || 0,
      ctr: Number(row[4]) || 0,
      subscribersGained: Number(row[5]) || 0,
      subscribersLost: Number(row[6]) || 0,
    }));
  }

  async getTopVideos(
    timeRange: TimeRange,
    metric: 'views' | 'watchTime' | 'ctr',
    limit: number
  ): Promise<VideoMetrics[]> {
    if (!this.analytics) {
      throw new Error('Analytics client not authenticated');
    }

    const channelId = await this.getChannelId();

    const metricMap: Record<string, string> = {
      views: 'views',
      watchTime: 'estimatedMinutesWatched',
      ctr: 'annotationClickThroughRate',
    };

    const response = await this.analytics.reports.query({
      ids: `channel==${channelId}`,
      startDate: timeRange.startDate,
      endDate: timeRange.endDate,
      metrics: 'views,estimatedMinutesWatched,averageViewDuration,subscribersGained',
      dimensions: 'video',
      sort: `-${metricMap[metric]}`,
      maxResults: limit,
    });

    const rows = response.data.rows || [];
    const results: VideoMetrics[] = [];

    for (const row of rows) {
      const videoId = String(row[0]);
      results.push({
        videoId,
        title: videoId, // Would need additional API call for title
        publishedAt: '',
        views: Number(row[1]) || 0,
        watchTimeMinutes: Number(row[2]) || 0,
        averageViewDuration: Number(row[3]) || 0,
        averageViewPercentage: 0,
        impressions: 0,
        impressionsCtr: 0,
        likes: 0,
        dislikes: 0,
        comments: 0,
        shares: 0,
        subscribersGained: Number(row[4]) || 0,
        subscribersLost: 0,
      });
    }

    return results;
  }

  async getRecentVideos(
    limit: number
  ): Promise<{ videoId: string; title: string; publishedAt: string }[]> {
    if (!this.youtube) {
      throw new Error('YouTube client not authenticated');
    }

    const channelId = await this.getChannelId();

    // Get uploads playlist
    const channelResponse = await this.youtube.channels.list({
      part: ['contentDetails'],
      id: [channelId],
    });

    const uploadsPlaylistId =
      channelResponse.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;

    if (!uploadsPlaylistId) {
      return [];
    }

    const playlistResponse = await this.youtube.playlistItems.list({
      part: ['snippet'],
      playlistId: uploadsPlaylistId,
      maxResults: limit,
    });

    return (playlistResponse.data.items || []).map((item) => ({
      videoId: item.snippet?.resourceId?.videoId || '',
      title: item.snippet?.title || '',
      publishedAt: item.snippet?.publishedAt || '',
    }));
  }
}

export function createYouTubeAnalyticsProvider(
  config?: Partial<AnalyticsProviderConfig>
): AnalyticsProvider {
  return new YouTubeAnalyticsProvider(config);
}
