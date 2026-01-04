export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  publishedDate?: string;
  domain: string;
  score?: number;
}

export interface ResearchQuery {
  query: string;
  searchDepth?: 'basic' | 'advanced';
  maxResults?: number;
  includeDomains?: string[];
  excludeDomains?: string[];
  timeRange?: 'day' | 'week' | 'month' | 'year';
}

export interface ResearchResult {
  query: string;
  results: SearchResult[];
  totalResults: number;
  searchTime: number;
}

export interface FactSource {
  claim: string;
  sources: {
    url: string;
    title: string;
    snippet: string;
    domain: string;
    credibilityScore?: number;
  }[];
  verified: boolean;
  confidence: number;
}

export interface ResearchProvider {
  readonly name: string;

  search(query: ResearchQuery): Promise<ResearchResult>;

  searchBatch(queries: ResearchQuery[]): Promise<ResearchResult[]>;

  verifyClaim(
    claim: string,
    preferredDomains?: string[]
  ): Promise<FactSource>;

  extractFacts(url: string): Promise<{
    title: string;
    facts: string[];
    summary: string;
  }>;
}

export interface ResearchProviderConfig {
  apiKey: string;
  maxResults?: number;
  searchDepth?: 'basic' | 'advanced';
  timeout?: number;
}
