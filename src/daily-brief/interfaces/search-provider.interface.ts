import type { BriefSearchResult } from './daily-brief.interface';

export type SearchProviderName = 'tavily' | 'deepseek';

export interface SearchProviderOptions {
  signal?: AbortSignal;
  maxResults?: number;
}

export interface SearchProvider {
  readonly name: SearchProviderName;
  isConfigured(): boolean;
  search(
    query: string,
    options?: SearchProviderOptions,
  ): Promise<BriefSearchResult[]>;
}

export interface SearchOutcome {
  provider: SearchProviderName | null;
  results: BriefSearchResult[];
}
