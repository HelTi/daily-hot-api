import { Injectable, Logger } from '@nestjs/common';
import { DeepseekSearchClient } from '../daily-brief/clients/deepseek-search.client';
import { TavilySearchClient } from '../daily-brief/clients/tavily-search.client';
import type { SearchProvider } from '../daily-brief/interfaces/search-provider.interface';
import type {
  MonitorSearchProvider,
  MonitorWebCitation,
} from './monitors.types';

const CACHE_TTL_MS = 15 * 60_000;
const CACHE_MAX_ENTRIES = 200;

export interface MonitorSearchOutcome {
  ok: boolean;
  provider: MonitorSearchProvider | null;
  citations: MonitorWebCitation[];
  error?: string;
}

interface CacheEntry {
  expiresAt: number;
  outcome: MonitorSearchOutcome;
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

@Injectable()
export class MonitorsSearchService {
  private readonly logger = new Logger(MonitorsSearchService.name);
  private readonly providers: Record<MonitorSearchProvider, SearchProvider>;
  private readonly cache = new Map<string, CacheEntry>();

  constructor(tavily: TavilySearchClient, deepseek: DeepseekSearchClient) {
    this.providers = { tavily, deepseek };
  }

  getConfiguredMap(): Record<MonitorSearchProvider, boolean> {
    return {
      tavily: this.providers.tavily.isConfigured(),
      deepseek: this.providers.deepseek.isConfigured(),
    };
  }

  async search(
    query: string,
    providerOrder: readonly MonitorSearchProvider[],
    maxResults = 5,
  ): Promise<MonitorSearchOutcome> {
    const normalizedQuery = query.trim().slice(0, 300);
    if (!normalizedQuery) {
      return {
        ok: false,
        provider: null,
        citations: [],
        error: '空搜索词',
      };
    }

    const cacheKey = `${providerOrder.join(',')}|${maxResults}|${normalizedQuery.toLowerCase()}`;
    const now = Date.now();
    const cached = this.cache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
      return cached.outcome;
    }

    const errors: string[] = [];
    let attempted = 0;

    for (const name of providerOrder) {
      const provider = this.providers[name];
      if (!provider || !provider.isConfigured()) continue;
      attempted += 1;
      try {
        const results = await provider.search(normalizedQuery);
        const citations: MonitorWebCitation[] = results
          .filter((r) => typeof r.url === 'string' && isSafeHttpUrl(r.url))
          .slice(0, maxResults)
          .map((r) => ({
            title: (r.title || r.url).trim().slice(0, 160),
            url: r.url.trim(),
            snippet: (r.content || '').trim().slice(0, 400),
            provider: name,
          }));
        if (citations.length > 0) {
          const outcome: MonitorSearchOutcome = {
            ok: true,
            provider: name,
            citations,
          };
          this.writeCache(cacheKey, outcome, now);
          return outcome;
        }
      } catch (error) {
        const msg = error instanceof Error ? error.message : String(error);
        errors.push(`${name}: ${msg}`);
        this.logger.warn(`智能监控联网搜索失败 (${name}): ${msg}`);
      }
    }

    if (attempted === 0) {
      return {
        ok: false,
        provider: null,
        citations: [],
        error: '未配置可用的搜索密钥（Tavily / DeepSeek Search）',
      };
    }

    return {
      ok: false,
      provider: null,
      citations: [],
      error: errors.join('; ') || '未检索到相关背景资料',
    };
  }

  private writeCache(
    key: string,
    outcome: MonitorSearchOutcome,
    now: number,
  ): void {
    if (this.cache.size >= CACHE_MAX_ENTRIES) {
      for (const [k, entry] of this.cache) {
        if (entry.expiresAt <= now) this.cache.delete(k);
      }
      while (this.cache.size >= CACHE_MAX_ENTRIES) {
        const oldest = this.cache.keys().next().value;
        if (oldest === undefined) break;
        this.cache.delete(oldest);
      }
    }
    this.cache.set(key, {
      expiresAt: now + CACHE_TTL_MS,
      outcome,
    });
  }
}
