import {
  ResearchProvider,
  ResearchProviderConfig,
  ResearchQuery,
  ResearchResult,
  FactSource,
  SearchResult,
} from '../interfaces/research.js';
import { logger } from '../../utils/logger.js';
import { getEnv } from '../../utils/config.js';

interface TavilySearchResponse {
  query: string;
  results: Array<{
    title: string;
    url: string;
    content: string;
    published_date?: string;
    score: number;
  }>;
  response_time: number;
}

export class TavilyProvider implements ResearchProvider {
  readonly name = 'tavily';
  private apiKey: string;
  private baseUrl = 'https://api.tavily.com';
  private defaultMaxResults: number;
  private defaultSearchDepth: 'basic' | 'advanced';

  constructor(config?: Partial<ResearchProviderConfig>) {
    this.apiKey = config?.apiKey || getEnv('TAVILY_API_KEY');
    this.defaultMaxResults = config?.maxResults || 10;
    this.defaultSearchDepth = (config?.searchDepth as 'basic' | 'advanced') || 'advanced';
  }

  async search(query: ResearchQuery): Promise<ResearchResult> {
    const startTime = Date.now();

    try {
      const response = await fetch(`${this.baseUrl}/search`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          api_key: this.apiKey,
          query: query.query,
          search_depth: query.searchDepth || this.defaultSearchDepth,
          max_results: query.maxResults || this.defaultMaxResults,
          include_domains: query.includeDomains,
          exclude_domains: query.excludeDomains,
        }),
      });

      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Tavily API error: ${response.status} - ${errorText}`);
      }

      const data = await response.json() as TavilySearchResponse;

      const results: SearchResult[] = data.results.map((result) => ({
        title: result.title,
        url: result.url,
        snippet: result.content,
        publishedDate: result.published_date,
        domain: new URL(result.url).hostname,
        score: result.score,
      }));

      logger.debug(
        {
          query: query.query,
          resultCount: results.length,
          searchTimeMs: Date.now() - startTime,
        },
        'Tavily search completed'
      );

      return {
        query: query.query,
        results,
        totalResults: results.length,
        searchTime: data.response_time,
      };
    } catch (error) {
      logger.error({ error, query: query.query }, 'Tavily search failed');
      throw error;
    }
  }

  async searchBatch(queries: ResearchQuery[]): Promise<ResearchResult[]> {
    const results: ResearchResult[] = [];

    for (const query of queries) {
      try {
        const result = await this.search(query);
        results.push(result);
        // Add a small delay to avoid rate limiting
        await new Promise((resolve) => setTimeout(resolve, 200));
      } catch (error) {
        logger.warn({ query: query.query, error }, 'Batch search query failed');
        results.push({
          query: query.query,
          results: [],
          totalResults: 0,
          searchTime: 0,
        });
      }
    }

    return results;
  }

  async verifyClaim(
    claim: string,
    preferredDomains?: string[]
  ): Promise<FactSource> {
    // Search for the claim
    const searchResult = await this.search({
      query: claim,
      searchDepth: 'advanced',
      maxResults: 10,
      includeDomains: preferredDomains,
    });

    const sources = searchResult.results.map((result) => ({
      url: result.url,
      title: result.title,
      snippet: result.snippet,
      domain: result.domain,
      credibilityScore: this.calculateCredibilityScore(result.domain, preferredDomains),
    }));

    // Calculate verification confidence based on source quality
    const verifiedSources = sources.filter((s) => s.credibilityScore >= 0.6);
    const verified = verifiedSources.length >= 1;
    const confidence = Math.min(
      1,
      verifiedSources.reduce((sum, s) => sum + s.credibilityScore, 0) / 3
    );

    return {
      claim,
      sources,
      verified,
      confidence,
    };
  }

  async extractFacts(url: string): Promise<{
    title: string;
    facts: string[];
    summary: string;
  }> {
    // This would typically use a content extraction API
    // For now, we'll search for content related to the URL
    const domain = new URL(url).hostname;

    const searchResult = await this.search({
      query: `site:${domain}`,
      maxResults: 1,
    });

    if (searchResult.results.length === 0) {
      return {
        title: url,
        facts: [],
        summary: '',
      };
    }

    const result = searchResult.results[0];

    // Extract facts from the snippet (simplified)
    const sentences = result.snippet.split(/[.!?]+/).filter((s) => s.trim().length > 20);
    const facts = sentences.slice(0, 5).map((s) => s.trim());

    return {
      title: result.title,
      facts,
      summary: result.snippet,
    };
  }

  private calculateCredibilityScore(domain: string, preferredDomains?: string[]): number {
    // Base score
    let score = 0.5;

    // Boost for preferred domains
    if (preferredDomains?.some((d) => domain.includes(d))) {
      score += 0.3;
    }

    // Boost for known credible domains
    const credibleDomains = [
      'gov', 'edu', 'org',
      'nationalgeographic.com', 'nature.com', 'science.org',
      'smithsonian', 'britannica.com', 'wikipedia.org',
      'noaa.gov', 'nasa.gov', 'nih.gov',
    ];

    if (credibleDomains.some((d) => domain.includes(d))) {
      score += 0.2;
    }

    return Math.min(1, score);
  }
}

export function createTavilyProvider(
  config?: Partial<ResearchProviderConfig>
): ResearchProvider {
  return new TavilyProvider(config);
}
