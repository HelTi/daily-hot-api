import { Injectable } from '@nestjs/common';
import { HotItemRepository } from '../database/repositories/hot-item.repository';
import { XPostAccountRepository } from '../database/repositories/x-post-account.repository';
import { XPostRepository } from '../database/repositories/x-post.repository';
import { HotListsService } from '../host-lists/hot-lists.service';
import { MonitorsAiClient } from './monitors.ai.client';
import { MonitorsConfigService } from './monitors.config';
import { renderMonitorEmail, type MonitorEmailEntry } from './monitors.email';
import { MonitorsSearchService } from './monitors.search.service';
import type {
  AdminMonitorDryRunItem,
  AdminMonitorDryRunResponse,
  MonitorItemSnapshot,
  MonitorRuleConfig,
  MonitorWebSearchResult,
} from './monitors.types';
import {
  buildHotItemKey,
  matchesPrefilter,
  meetsConfidenceThreshold,
} from './monitors.validation';

const DRY_RUN_MAX_SEARCH_ITEMS = 3;

@Injectable()
export class MonitorsDryRunService {
  constructor(
    private readonly config: MonitorsConfigService,
    private readonly hotItemRepo: HotItemRepository,
    private readonly xPostAccountRepo: XPostAccountRepository,
    private readonly xPostRepo: XPostRepository,
    private readonly hotListsService: HotListsService,
    private readonly aiClient: MonitorsAiClient,
    private readonly searchService: MonitorsSearchService,
  ) {}

  async run(input: {
    rule: MonitorRuleConfig;
    sampleLimit?: number;
    includeWebSearch?: boolean;
  }): Promise<AdminMonitorDryRunResponse> {
    const sampleLimit = Math.min(30, Math.max(1, input.sampleLimit ?? 20));
    const includeWebSearch = Boolean(input.includeWebSearch);
    const now = new Date();
    const warnings: string[] = [];

    const samples = await this.loadSamples(input.rule, sampleLimit);
    if (samples.length === 0) {
      warnings.push('数据库中暂未找到匹配该来源范围的历史帖子或热榜条目。');
    }

    const dryItems: AdminMonitorDryRunItem[] = [];
    const passedIndexes: number[] = [];
    let staleSampleCount = 0;

    // 历史试跑放宽时效上限，确保较早抓取的真实样本也能测试 AI 条件。
    const dryRunRule = {
      ...input.rule,
      filter: {
        ...input.rule.filter,
        maxAgeMinutes: 365 * 24 * 60,
      },
    };

    for (const item of samples) {
      const strictPrefilter = matchesPrefilter(input.rule, item, now);
      if (
        !strictPrefilter.passed &&
        strictPrefilter.reason?.startsWith('超过时效上限')
      ) {
        staleSampleCount += 1;
      }
      const prefilter = matchesPrefilter(dryRunRule, item, now);
      if (prefilter.passed) {
        passedIndexes.push(dryItems.length);
        dryItems.push({ item, prefilterPassed: true });
      } else {
        dryItems.push({
          item,
          prefilterPassed: false,
          prefilterSkipReason: prefilter.reason,
        });
      }
    }

    if (staleSampleCount > 0) {
      warnings.push(
        `有 ${staleSampleCount} 条样本超过规则设定的最大时效（${input.rule.filter.maxAgeMinutes} 分钟）；试跑已放宽时效以便验证 AI 条件，实际运行时这些旧内容会被跳过。`,
      );
    }

    let usedModel: string | null = null;
    const matchedEntries: MonitorEmailEntry[] = [];

    if (passedIndexes.length > 0) {
      if (!this.config.isAiConfigured()) {
        warnings.push(
          '未配置 OPENAI_API_KEY，本次仅执行了粗筛，未调用 AI 判定。',
        );
      } else {
        for (let offset = 0; offset < passedIndexes.length; offset += 10) {
          const chunkIndexes = passedIndexes.slice(offset, offset + 10);
          const chunkItems = chunkIndexes.map((idx) => dryItems[idx].item);
          const evalRes = await this.aiClient.evaluateBatch({
            rule: input.rule,
            items: chunkItems,
          });
          usedModel = evalRes.usedModel;
          for (let j = 0; j < chunkIndexes.length; j += 1) {
            const target = dryItems[chunkIndexes[j]];
            const evaluation = evalRes.evaluations[j];
            target.evaluation = evaluation;
          }
        }
      }
    }

    let searchCount = 0;
    for (const entry of dryItems) {
      if (
        !entry.evaluation ||
        !entry.evaluation.matched ||
        !meetsConfidenceThreshold(
          entry.evaluation.confidence,
          input.rule.ai.minConfidence,
        )
      ) {
        continue;
      }

      let webSearch: MonitorWebSearchResult = {
        status:
          includeWebSearch && input.rule.ai.webSearch.enabled
            ? 'skipped'
            : 'disabled',
        query: entry.evaluation.searchQuery,
        provider: null,
        contextBullets: [],
        impactNote: '',
        citations: [],
      };

      if (
        includeWebSearch &&
        input.rule.ai.webSearch.enabled &&
        searchCount < DRY_RUN_MAX_SEARCH_ITEMS
      ) {
        searchCount += 1;
        const query =
          entry.evaluation.searchQuery ||
          `${entry.item.sourceLabel} ${entry.item.title}`.slice(0, 100);
        const searchOutcome = await this.searchService.search(
          query,
          input.rule.ai.webSearch.providers,
          input.rule.ai.webSearch.maxResults,
        );
        if (searchOutcome.ok && searchOutcome.citations.length > 0) {
          try {
            const enriched = await this.aiClient.enrichHitWithContext({
              rule: input.rule,
              item: entry.item,
              evaluation: entry.evaluation,
              searchResults: searchOutcome.citations,
            });
            entry.evaluation = {
              ...entry.evaluation,
              headline: enriched.headline,
              summaryZh: enriched.summaryZh,
            };
            webSearch = {
              status: 'ok',
              query,
              provider: searchOutcome.provider,
              contextBullets: enriched.contextBullets,
              impactNote: enriched.impactNote,
              citations: enriched.citations,
            };
          } catch (error) {
            webSearch = {
              status: 'ok',
              query,
              provider: searchOutcome.provider,
              contextBullets: searchOutcome.citations
                .slice(0, 3)
                .map((c) => `${c.title}：${c.snippet.slice(0, 120)}`),
              impactNote: '',
              citations: searchOutcome.citations.slice(0, 3),
              error: error instanceof Error ? error.message : String(error),
            };
          }
        } else {
          webSearch = {
            status: 'degraded',
            query,
            provider: searchOutcome.provider,
            contextBullets: [],
            impactNote: '',
            citations: [],
            error: searchOutcome.error ?? '未检索到背景资料',
          };
        }
      }

      entry.webSearch = webSearch;
      matchedEntries.push({
        item: entry.item,
        evaluation: entry.evaluation,
        webSearch,
      });
    }

    if (
      includeWebSearch &&
      input.rule.ai.webSearch.enabled &&
      matchedEntries.length > DRY_RUN_MAX_SEARCH_ITEMS
    ) {
      warnings.push(
        `试跑阶段最多对前 ${DRY_RUN_MAX_SEARCH_ITEMS} 条命中执行联网补充，其余命中跳过搜索以节省耗时与额度。`,
      );
    }

    let emailPreviewSubject: string | null = null;
    let emailPreviewHtml: string | null = null;
    if (matchedEntries.length > 0) {
      const overviewSummary =
        matchedEntries.length >= 2 && this.config.isAiConfigured()
          ? await this.aiClient.summarizeBatchOverview({
              ruleName: input.rule.name,
              hits: matchedEntries,
            })
          : '';
      const rendered = renderMonitorEmail({
        ruleName: input.rule.name,
        kind: matchedEntries.length > 1 ? 'batch' : 'immediate',
        entries: matchedEntries,
        overviewSummary,
      });
      emailPreviewSubject = rendered.subject;
      emailPreviewHtml = rendered.html;
    }

    return {
      testedAt: now.toISOString(),
      sampleCount: samples.length,
      prefilterPassedCount: passedIndexes.length,
      matchedCount: matchedEntries.length,
      usedModel,
      items: dryItems,
      emailPreviewSubject,
      emailPreviewHtml,
      warnings,
    };
  }

  private async loadSamples(
    rule: MonitorRuleConfig,
    totalLimit: number,
  ): Promise<MonitorItemSnapshot[]> {
    const bothEnabled =
      rule.sources.xPosts.enabled && rule.sources.hotItems.enabled;
    const xLimit = rule.sources.xPosts.enabled
      ? bothEnabled
        ? Math.ceil(totalLimit / 2)
        : totalLimit
      : 0;
    const hotLimit = rule.sources.hotItems.enabled
      ? bothEnabled
        ? Math.floor(totalLimit / 2)
        : totalLimit
      : 0;

    const results: MonitorItemSnapshot[] = [];

    if (xLimit > 0) {
      const xSnapshots = await this.loadXPostSamples(rule, xLimit);
      results.push(...xSnapshots);
    }
    if (hotLimit > 0) {
      const hotSnapshots = await this.loadHotItemSamples(rule, hotLimit);
      results.push(...hotSnapshots);
    }

    results.sort(
      (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt),
    );
    return results.slice(0, totalLimit);
  }

  private async loadXPostSamples(
    rule: MonitorRuleConfig,
    limit: number,
  ): Promise<MonitorItemSnapshot[]> {
    const accountIds =
      rule.sources.xPosts.scope === 'selected'
        ? rule.sources.xPosts.accountIds
        : [];
    const accountsRes = await this.xPostAccountRepo.list(1, 100, {
      scope: 'monitored',
    });
    const accountMap = new Map(accountsRes.items.map((acc) => [acc._id, acc]));

    const posts =
      accountIds.length === 1
        ? await this.xPostRepo.list(accountIds[0], limit, null)
        : await this.xPostRepo.list(null, Math.min(100, limit * 3), null);

    const filtered =
      rule.sources.xPosts.scope === 'selected'
        ? posts.filter((p) => accountIds.includes(p.xUserId))
        : posts;

    return filtered.slice(0, limit).map((post) => {
      const acc = accountMap.get(post.xUserId);
      const username = acc?.username ?? post.xUserId;
      const displayName = acc?.displayName ?? username;
      const sourceLabel = `${displayName} (@${username})`;
      return {
        sourceType: 'x_post',
        itemId: post._id,
        sourceKey: username,
        sourceLabel,
        xAccountId: post.xUserId,
        xPostType: post.type,
        title: (post.text || `${sourceLabel} 的帖子`).slice(0, 100),
        text: post.text ?? '',
        url: post.url,
        publishedAt:
          post.publishedAt instanceof Date
            ? post.publishedAt.toISOString()
            : new Date(post.publishedAt).toISOString(),
        quote: post.quote
          ? {
              authorUsername: post.quote.author?.username ?? 'unknown',
              authorDisplayName: post.quote.author?.displayName ?? '未知作者',
              text: post.quote.text ?? '',
              url: post.quote.url,
            }
          : null,
      };
    });
  }

  private async loadHotItemSamples(
    rule: MonitorRuleConfig,
    limit: number,
  ): Promise<MonitorItemSnapshot[]> {
    const sources = rule.sources.hotItems.sources;
    if (sources.length === 0) return [];
    const sourceMetaMap = new Map(
      this.hotListsService
        .getAllSourcesWithMetadata()
        .map((m) => [m.name, m.title]),
    );
    const perSource = Math.max(1, Math.ceil(limit / sources.length));
    const batches = await Promise.all(
      sources.map(async (source) => {
        const res = await this.hotItemRepo.searchHistory({
          source,
          page: 1,
          limit: perSource,
          sortBy: 'timestamp',
          sortOrder: 'desc',
        });
        return res.data.map<MonitorItemSnapshot>((item) => ({
          sourceType: 'hot_item',
          itemId: buildHotItemKey(source, item.url),
          sourceKey: source,
          sourceLabel: sourceMetaMap.get(source) ?? source,
          title: item.title,
          text: [item.title, item.desc].filter(Boolean).join('\n').trim(),
          url: item.url,
          publishedAt: new Date(
            item.timestamp || item.createdAt?.getTime() || Date.now(),
          ).toISOString(),
          quote: null,
        }));
      }),
    );

    return batches
      .flat()
      .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
      .slice(0, limit);
  }
}
