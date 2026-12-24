import { Injectable, Optional } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { CacheData, CacheService } from '../../cache/cache.service';
import { DeepseekSearchClient } from '../../daily-brief/clients/deepseek-search.client';
import { TavilySearchClient } from '../../daily-brief/clients/tavily-search.client';
import type { BriefSearchResult } from '../../daily-brief/interfaces/daily-brief.interface';
import type {
  SearchProvider,
  SearchProviderName,
  SearchTimeRange,
} from '../../daily-brief/interfaces/search-provider.interface';
import type { WorkflowEvidenceItem } from '../workflow.types';
import {
  isUrlAllowedByPrefixes,
  normalizeCanonicalUrl,
} from './url-normalizer';

const SEARCH_CONNECTOR_VERSION = 1;
const SEARCH_CACHE_TTL_SECONDS = 1800;

export interface SearchAttemptRecord {
  query: string;
  provider: SearchProviderName;
  status:
    'ok' | 'empty' | 'cached' | 'unconfigured' | 'failed' | 'budget_exhausted';
  budgetScope?: 'run_limit' | 'daily_limit';
  resultCount: number;
  filteredCount: number;
  error?: string;
}

export interface WorkflowSearchInput {
  queries: string[];
  providers: SearchProviderName[];
  maxResultsPerQuery?: number;
  timeRange?: SearchTimeRange;
  bypassCache?: boolean;
  followUp?: {
    enabled: boolean;
    allowedPrefixes?: readonly string[];
    maxQueries?: number;
  };
  now: Date;
  signal?: AbortSignal;
  reserveSearchCall: (callIndex: number) => Promise<{
    allowed: boolean;
    scope?: 'run_limit' | 'daily_limit';
    release?: () => Promise<void>;
  }>;
}

export interface WorkflowSearchOutput {
  /** 逻辑输入是否可用（所有查询至少有一个备选供应商成功或命中缓存）。 */
  available: boolean;
  items: WorkflowEvidenceItem[];
  attempts: SearchAttemptRecord[];
  cacheHits: number;
  filteredInvalidCount: number;
  budgetTruncated: boolean;
}

function buildSearchCacheKey(
  provider: SearchProviderName,
  query: string,
  maxResults?: number,
  timeRange?: SearchTimeRange,
): string {
  const digest = createHash('sha256')
    .update(
      `${provider}:v${SEARCH_CONNECTOR_VERSION}:${maxResults ?? 'default'}:${timeRange ?? 'none'}:${query.trim()}`,
    )
    .digest('hex')
    .slice(0, 32);
  return `workflows:search:v${SEARCH_CONNECTOR_VERSION}:${provider}:${digest}`;
}

@Injectable()
export class WorkflowSearchConnector {
  private readonly providers: Record<SearchProviderName, SearchProvider>;

  constructor(
    tavilyClient: TavilySearchClient,
    deepseekClient: DeepseekSearchClient,
    @Optional() private readonly cacheService?: CacheService,
  ) {
    this.providers = {
      tavily: tavilyClient,
      deepseek: deepseekClient,
    };
  }

  async execute(input: WorkflowSearchInput): Promise<WorkflowSearchOutput> {
    const attempts: SearchAttemptRecord[] = [];
    const items: WorkflowEvidenceItem[] = [];
    const seenUrls = new Set<string>();
    let callIndex = 0;
    let cacheHits = 0;
    let filteredInvalidCount = 0;
    let budgetTruncated = false;
    let anyQueryFailedAllProviders = false;

    const runQuery = async (query: string): Promise<boolean> => {
      for (const providerName of input.providers) {
        const provider = this.providers[providerName];
        if (!provider || !provider.isConfigured()) {
          attempts.push({
            query,
            provider: providerName,
            status: 'unconfigured',
            resultCount: 0,
            filteredCount: 0,
          });
          continue;
        }

        const cacheKey = buildSearchCacheKey(
          providerName,
          query,
          input.maxResultsPerQuery,
          input.timeRange,
        );
        if (!input.bypassCache) {
          const cached = await this.readCache(cacheKey);
          if (cached !== null) {
            cacheHits += 1;
            const { added, filtered } = this.appendResults(
              cached,
              providerName,
              input.now,
              seenUrls,
              items,
            );
            filteredInvalidCount += filtered;
            attempts.push({
              query,
              provider: providerName,
              status: 'cached',
              resultCount: added,
              filteredCount: filtered,
            });
            return true;
          }
        }

        const reservation = await input.reserveSearchCall(callIndex);
        callIndex += 1;
        if (!reservation.allowed) {
          budgetTruncated = true;
          attempts.push({
            query,
            provider: providerName,
            status: 'budget_exhausted',
            ...(reservation.scope ? { budgetScope: reservation.scope } : {}),
            resultCount: 0,
            filteredCount: 0,
          });
          return false;
        }

        try {
          const rawResults = await provider.search(query, {
            signal: input.signal,
            maxResults: input.maxResultsPerQuery,
            ...(input.timeRange ? { timeRange: input.timeRange } : {}),
          });
          // 仅在确认上游成功返回合法结果数组后写缓存；故障绝不写成零命中缓存
          await this.writeCache(cacheKey, rawResults);

          const { added, filtered } = this.appendResults(
            rawResults,
            providerName,
            input.now,
            seenUrls,
            items,
          );
          filteredInvalidCount += filtered;
          attempts.push({
            query,
            provider: providerName,
            status: added > 0 ? 'ok' : 'empty',
            resultCount: added,
            filteredCount: filtered,
          });
          return true;
        } catch (err) {
          attempts.push({
            query,
            provider: providerName,
            status: 'failed',
            resultCount: 0,
            filteredCount: 0,
            error: err instanceof Error ? err.message : String(err),
          });
          continue;
        }
      }
      return false;
    };

    for (const query of input.queries) {
      const ok = await runQuery(query);
      if (!ok) {
        anyQueryFailedAllProviders = true;
      }
    }

    // 若配置 followUp 且首轮未命中任何允许的官网线索，按官网域名做一次定向补搜
    if (
      !anyQueryFailedAllProviders &&
      input.followUp?.enabled &&
      input.followUp.allowedPrefixes &&
      input.followUp.allowedPrefixes.length > 0
    ) {
      const hasOfficialHit = items.some((item) =>
        isUrlAllowedByPrefixes(
          item.canonicalUrl,
          input.followUp!.allowedPrefixes!,
        ),
      );
      if (!hasOfficialHit) {
        const hosts = [
          ...new Set(
            input.followUp.allowedPrefixes
              .map((prefix) => {
                try {
                  return new URL(prefix).hostname;
                } catch {
                  return null;
                }
              })
              .filter((h): h is string => Boolean(h)),
          ),
        ];
        const maxFollowUp = input.followUp.maxQueries ?? 1;
        const baseQuery = input.queries[0] ?? '';
        for (const host of hosts.slice(0, maxFollowUp)) {
          const followQuery = `site:${host} ${baseQuery}`.trim();
          await runQuery(followQuery);
        }
      }
    }

    return {
      available: !anyQueryFailedAllProviders && input.queries.length > 0,
      items,
      attempts,
      cacheHits,
      filteredInvalidCount,
      budgetTruncated,
    };
  }

  private appendResults(
    rawResults: BriefSearchResult[],
    providerName: SearchProviderName,
    now: Date,
    seenUrls: Set<string>,
    target: WorkflowEvidenceItem[],
  ): { added: number; filtered: number } {
    let added = 0;
    let filtered = 0;

    for (const row of rawResults) {
      const canonical = normalizeCanonicalUrl(row.url);
      if (!canonical || !row.title?.trim()) {
        filtered += 1;
        continue;
      }
      if (seenUrls.has(canonical)) continue;
      seenUrls.add(canonical);
      target.push({
        ref: `E${target.length + 1}`,
        source: `search:${providerName}`,
        sourceName: providerName,
        url: row.url,
        canonicalUrl: canonical,
        title: row.title.trim(),
        excerpt: row.content?.trim() || '',
        observedAt: now.toISOString(),
        publishedAt: null,
        publishedAtSource: 'none',
      });
      added += 1;
    }

    return { added, filtered };
  }

  private async readCache(key: string): Promise<BriefSearchResult[] | null> {
    if (!this.cacheService) return null;
    try {
      const cached =
        await this.cacheService.get<CacheData<BriefSearchResult[]>>(key);
      return Array.isArray(cached?.data) ? cached.data : null;
    } catch {
      return null;
    }
  }

  private async writeCache(
    key: string,
    results: BriefSearchResult[],
  ): Promise<void> {
    if (!this.cacheService) return;
    try {
      await this.cacheService.set(
        key,
        {
          data: results,
          updateTime: new Date().toISOString(),
        },
        SEARCH_CACHE_TTL_SECONDS,
      );
    } catch {
      // 缓存写失败不影响主流程
    }
  }
}
