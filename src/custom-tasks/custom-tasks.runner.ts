import { Injectable, Logger, Optional } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { CacheData, CacheService } from '../cache/cache.service';
import { DeepseekSearchClient } from '../daily-brief/clients/deepseek-search.client';
import { TavilySearchClient } from '../daily-brief/clients/tavily-search.client';
import type { BriefSearchResult } from '../daily-brief/interfaces/daily-brief.interface';
import type {
  SearchProvider,
  SearchProviderName,
} from '../daily-brief/interfaces/search-provider.interface';
import { mapWithConcurrency } from '../daily-brief/utils/concurrency';
import { CustomTaskRunRepository } from '../database/repositories/custom-task-run.repository';
import { CustomTaskRepository } from '../database/repositories/custom-task.repository';
import { HotItemRepository } from '../database/repositories/hot-item.repository';
import type { CustomTaskRun } from '../database/schemas/custom-task-run.schema';
import type { CustomTask } from '../database/schemas/custom-task.schema';
import { HotListsService } from '../host-lists/hot-lists.service';
import { NotificationsService } from '../notifications/notifications.service';
import { TaskRunsService } from '../task-runs/task-runs.service';
import {
  CustomTaskHotCandidate,
  CustomTasksAiClient,
  CustomTaskSearchCandidate,
} from './custom-tasks.ai.client';
import { renderCustomReportEmailHtml } from './custom-tasks.markdown';
import type {
  CustomTaskDeliveryResult,
  CustomTaskEvidenceBrief,
  CustomTaskPortfolioAnnouncement,
  CustomTaskPortfolioSnapshot,
  CustomTaskPreviousSummaryRef,
} from './custom-tasks.types';
import { AShareAnnouncementService } from './quotes/a-share-announcement.service';
import {
  A_SHARE_BENCHMARK_SYMBOLS,
  parseAShareSymbol,
  type NormalizedAShareSymbol,
} from './quotes/a-share-symbol';
import { AShareQuoteService } from './quotes/a-share-quote.service';
import {
  buildPortfolioSnapshot,
  extractBenchmarkQuotes,
  extractRecentTradeSymbolsForDate,
  formatPortfolioVolumeAndDisciplineContext,
  isTradingDayFromQuotes,
} from './quotes/portfolio-calculator';

const RUN_DEADLINE_MS = 180_000;
const HOT_FETCH_CONCURRENCY = 3;
const SEARCH_CONCURRENCY = 3;
const SEARCH_CACHE_TTL_SECONDS = 1800;
const SEARCH_RESULTS_PER_QUERY = 5;
const MAX_EVIDENCE_BRIEFS = 80;

@Injectable()
export class CustomTasksRunnerService {
  private readonly logger = new Logger(CustomTasksRunnerService.name);
  private readonly searchProviders: Record<SearchProviderName, SearchProvider>;

  constructor(
    private readonly hotListsService: HotListsService,
    private readonly hotItemRepository: HotItemRepository,
    tavilyClient: TavilySearchClient,
    deepseekClient: DeepseekSearchClient,
    private readonly aiClient: CustomTasksAiClient,
    private readonly customTaskRepo: CustomTaskRepository,
    private readonly customTaskRunRepo: CustomTaskRunRepository,
    private readonly notifications: NotificationsService,
    private readonly taskRuns: TaskRunsService,
    @Optional() private readonly cacheService?: CacheService,
    @Optional() private readonly quoteService?: AShareQuoteService,
    @Optional()
    private readonly announcementService?: AShareAnnouncementService,
  ) {
    this.searchProviders = {
      tavily: tavilyClient,
      deepseek: deepseekClient,
    };
  }

  async executeRun(
    task: CustomTask,
    run: CustomTaskRun,
    options: { sendDelivery: boolean },
  ): Promise<void> {
    const startedAt = run.startedAt;
    const deadlineController = new AbortController();
    const timer = setTimeout(
      () => deadlineController.abort(new Error('自定义任务执行超时（180 秒）')),
      RUN_DEADLINE_MS,
    );
    timer.unref?.();

    let plannedQueries: string[] = [];
    let recentExcludedTitles: string[] = [];
    let evidenceBriefs: CustomTaskEvidenceBrief[] = [];
    let reportTitle: string | undefined;
    let reportTopics: string[] = [];
    let reportSummary: string | undefined;
    let reportMarkdown: string | undefined;
    let portfolioSnapshot: CustomTaskPortfolioSnapshot | undefined;
    let previousRunSummary: CustomTaskPreviousSummaryRef | undefined;
    let deliveryResults: CustomTaskDeliveryResult[] = [];
    let searchCalls = 0;
    let modelCalls = 0;
    let promptTokens = 0;
    let completionTokens = 0;
    let usedModel: string | undefined;

    try {
      const now = new Date();
      const timezone = task.schedule.timezone || 'Asia/Shanghai';
      const dateTokens = buildDateTokens(now, timezone);

      if (task.ai.avoidRecentDuplicates) {
        const since = new Date(
          now.getTime() - task.ai.recentHistoryDays * 24 * 60 * 60_000,
        );
        recentExcludedTitles =
          await this.customTaskRunRepo.findRecentDeliveredTopics(
            task._id,
            since,
            20,
          );
      }

      if (task.ai.includePreviousSummary) {
        previousRunSummary =
          (await this.customTaskRunRepo.findLatestDeliveredSummary(task._id)) ??
          undefined;
      }

      deadlineController.signal.throwIfAborted();

      const hotItems = task.inputs.hotSources.enabled
        ? await this.collectHotItems(task, now)
        : [];

      let portfolioSymbolsSummary: string | undefined;
      let portfolioExtraContext: string | undefined;
      let portfolioAnnouncements: CustomTaskPortfolioAnnouncement[] = [];
      if (
        task.inputs.portfolio?.enabled &&
        task.inputs.portfolio.holdings.length > 0
      ) {
        const normalizedHoldings = task.inputs.portfolio.holdings
          .map((item) => parseAShareSymbol(item.code, item.exchange))
          .filter((sym): sym is NormalizedAShareSymbol => Boolean(sym));
        const holdingSymbolSet = new Set(
          normalizedHoldings.map((sym) => sym.symbol),
        );
        const extraTradeSymbols = extractRecentTradeSymbolsForDate(
          task.inputs.portfolio.recentTrades,
          dateTokens.today,
          holdingSymbolSet,
        );
        const quoteOutcome = this.quoteService
          ? await this.quoteService.fetchQuotes([
              ...normalizedHoldings,
              ...extraTradeSymbols,
              ...A_SHARE_BENCHMARK_SYMBOLS,
            ])
          : { quotes: new Map(), providersUsed: [], missingSymbols: [] };

        if (
          run.trigger === 'cron' &&
          task.inputs.portfolio.skipNonTradingDays &&
          !isTradingDayFromQuotes(
            quoteOutcome.quotes,
            dateTokens.today,
            now,
            timezone,
          )
        ) {
          reportTitle = `${task.name}（非交易日已跳过）`;
          reportMarkdown =
            '检测到今日为 A 股非交易日，已按策略跳过本次盘后复盘与推送。';
          deliveryResults = options.sendDelivery
            ? task.delivery.channels.map((channelId) => ({
                channelId,
                ok: true,
                skipped: true,
              }))
            : [];
          await this.completeRun({
            task,
            run,
            status: 'success',
            sendDelivery: options.sendDelivery,
            startedAt,
            plannedQueries: [],
            recentExcludedTitles,
            evidenceBriefs: [],
            reportTitle,
            reportTopics: [],
            reportMarkdown,
            deliveryResults,
            usage: {
              searchCalls: 0,
              modelCalls: 0,
              promptTokens: 0,
              completionTokens: 0,
            },
          });
          return;
        }

        const benchmarks = extractBenchmarkQuotes(quoteOutcome.quotes);
        portfolioAnnouncements = this.announcementService
          ? await this.announcementService.fetchRecentAnnouncements(
              normalizedHoldings,
              dateTokens.today,
            )
          : [];

        portfolioSnapshot = buildPortfolioSnapshot(
          task.inputs.portfolio,
          quoteOutcome.quotes,
          quoteOutcome.providersUsed,
          now,
          timezone,
          { benchmarks, announcements: portfolioAnnouncements },
        );
        portfolioSymbolsSummary = portfolioSnapshot.holdings
          .map((row) => {
            if (row.quoteStatus === 'ok' && row.price !== undefined) {
              const pct =
                row.changePercent !== undefined
                  ? `，今日涨跌 ${row.changePercent >= 0 ? '+' : ''}${row.changePercent.toFixed(2)}%`
                  : '';
              const weight =
                row.actualWeightPercent !== undefined
                  ? `，仓位 ${row.actualWeightPercent.toFixed(1)}%`
                  : '';
              return `- ${row.name} (${row.symbol})：最新价 ${row.price}${pct}${weight}`;
            }
            return `- ${row.name} (${row.symbol})：行情暂缺`;
          })
          .join('\n');
        const extraText = formatPortfolioVolumeAndDisciplineContext(
          portfolioSnapshot,
          task.inputs.portfolio.recentTrades,
        );
        if (extraText) portfolioExtraContext = extraText;
      }

      deadlineController.signal.throwIfAborted();

      let searchResults: CustomTaskSearchCandidate[] = [];
      if (task.inputs.webSearch.enabled) {
        const rawHints = (task.inputs.webSearch.queries ?? []).map((q) =>
          replaceDateTokens(q, dateTokens),
        );

        if (task.inputs.webSearch.mode === 'ai_planned') {
          const planned = await this.aiClient.planSearchQueries({
            taskName: task.name,
            prompt: task.ai.prompt,
            privateContext: task.inputs.privateContext,
            ...(portfolioSymbolsSummary ? { portfolioSymbolsSummary } : {}),
            ...(portfolioExtraContext ? { portfolioExtraContext } : {}),
            ...(previousRunSummary
              ? { previousSummary: previousRunSummary }
              : {}),
            hintQueries: rawHints,
            recentExcludedTitles,
            maxQueries: task.inputs.webSearch.maxQueries,
            today: dateTokens.today,
            modelOverride: task.ai.model,
            signal: deadlineController.signal,
          });
          plannedQueries = planned.queries;
          modelCalls += planned.modelCalls;
          promptTokens += planned.promptTokens;
          completionTokens += planned.completionTokens;
        } else {
          plannedQueries = rawHints.slice(0, task.inputs.webSearch.maxQueries);
        }

        if (plannedQueries.length > 0) {
          const searchOutcome = await this.collectSearchResults(
            plannedQueries,
            task.inputs.webSearch.providers,
            task.inputs.webSearch.timeRange,
            deadlineController.signal,
          );
          searchResults = searchOutcome.results;
          searchCalls += searchOutcome.searchCalls;
        }
      }

      evidenceBriefs = buildEvidenceBriefs(
        hotItems,
        searchResults,
        portfolioAnnouncements,
      );

      const hasAnyMaterial =
        Boolean(task.inputs.privateContext.trim()) ||
        Boolean(portfolioSnapshot) ||
        hotItems.length > 0 ||
        searchResults.length > 0;

      if (!hasAnyMaterial && task.delivery.onEmpty === 'skip') {
        reportTitle = `${task.name}（无新增内容）`;
        reportMarkdown = '本次未抓取到符合条件的参考内容，已按策略跳过推送。';
        deliveryResults = options.sendDelivery
          ? task.delivery.channels.map((channelId) => ({
              channelId,
              ok: true,
              skipped: true,
            }))
          : [];
        await this.completeRun({
          task,
          run,
          status: 'success',
          sendDelivery: options.sendDelivery,
          startedAt,
          plannedQueries,
          recentExcludedTitles,
          evidenceBriefs,
          reportTitle,
          reportTopics: [],
          ...(previousRunSummary
            ? { previousSummaryUsed: true, previousRunSummary }
            : {}),
          reportMarkdown,
          deliveryResults,
          usage: {
            searchCalls,
            modelCalls,
            promptTokens,
            completionTokens,
            usedModel,
          },
        });
        return;
      }

      deadlineController.signal.throwIfAborted();

      const generated = await this.aiClient.generateReport({
        taskName: task.name,
        prompt: task.ai.prompt,
        privateContext: task.inputs.privateContext,
        ...(portfolioSnapshot
          ? { portfolioMarkdown: portfolioSnapshot.markdownTable }
          : {}),
        ...(portfolioExtraContext ? { portfolioExtraContext } : {}),
        ...(previousRunSummary ? { previousSummary: previousRunSummary } : {}),
        hotItems,
        searchResults,
        recentExcludedTitles,
        recentHistoryDays: task.ai.recentHistoryDays,
        today: dateTokens.today,
        timezone,
        modelOverride: task.ai.model,
        signal: deadlineController.signal,
      });

      reportTitle = generated.title;
      reportTopics = generated.topics;
      reportSummary = generated.summary;
      const trimmedGeneratedMarkdown = generated.markdown.trim();
      reportMarkdown = portfolioSnapshot
        ? trimmedGeneratedMarkdown.startsWith('## 今日持仓行情与盈亏概览')
          ? trimmedGeneratedMarkdown
          : `## 今日持仓行情与盈亏概览\n\n${portfolioSnapshot.markdownTable}\n\n${trimmedGeneratedMarkdown}`
        : generated.markdown;
      usedModel = generated.usedModel;
      modelCalls += generated.modelCalls;
      promptTokens += generated.promptTokens;
      completionTokens += generated.completionTokens;

      let deliveryError: string | undefined;
      if (options.sendDelivery && task.delivery.channels.length > 0) {
        const subject = replaceSubjectTokens(task.delivery.emailSubject, {
          ...dateTokens,
          title: reportTitle,
          taskName: task.name,
        });
        const html = renderCustomReportEmailHtml({
          taskName: task.name,
          reportTitle,
          dateLabel: dateTokens.today,
          markdown: reportMarkdown,
          evidenceCount: evidenceBriefs.length,
        });

        deliveryResults = await this.notifications.sendCustomReportToChannels({
          channels: task.delivery.channels,
          subject,
          text: reportMarkdown,
          html,
          emailTo: task.delivery.emailTo || undefined,
          metadata: {
            taskId: task._id,
            taskName: task.name,
            runId: run._id,
            reportTitle,
          },
        });
        const failedChannels = deliveryResults.filter((r) => !r.ok);
        if (failedChannels.length > 0) {
          deliveryError = failedChannels
            .map((r) => `${r.channelId}: ${r.error ?? '推送失败'}`)
            .join('；');
        }
      }

      await this.completeRun({
        task,
        run,
        status: deliveryError ? 'failed' : 'success',
        sendDelivery: options.sendDelivery,
        startedAt,
        plannedQueries,
        recentExcludedTitles,
        evidenceBriefs,
        reportTitle,
        reportTopics,
        ...(reportSummary ? { reportSummary } : {}),
        ...(previousRunSummary
          ? { previousSummaryUsed: true, previousRunSummary }
          : {}),
        reportMarkdown,
        ...(portfolioSnapshot ? { portfolioSnapshot } : {}),
        deliveryResults,
        usage: {
          searchCalls,
          modelCalls,
          promptTokens,
          completionTokens,
          usedModel,
        },
        ...(deliveryError ? { error: deliveryError } : {}),
      });
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : String(error);
      this.logger.error(
        `自定义任务执行失败（${task.name}/${run._id}）：${errorMessage}`,
      );
      await this.completeRun({
        task,
        run,
        status: 'failed',
        sendDelivery: options.sendDelivery,
        startedAt,
        plannedQueries,
        recentExcludedTitles,
        evidenceBriefs,
        ...(reportTitle !== undefined ? { reportTitle } : {}),
        reportTopics,
        ...(reportSummary !== undefined ? { reportSummary } : {}),
        ...(previousRunSummary
          ? { previousSummaryUsed: true, previousRunSummary }
          : {}),
        ...(reportMarkdown !== undefined ? { reportMarkdown } : {}),
        ...(portfolioSnapshot ? { portfolioSnapshot } : {}),
        deliveryResults,
        usage: {
          searchCalls,
          modelCalls,
          promptTokens,
          completionTokens,
          usedModel,
        },
        error: errorMessage,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  private async collectHotItems(
    task: CustomTask,
    now: Date,
  ): Promise<CustomTaskHotCandidate[]> {
    const { sources, topPerSource, mode, lookbackHours } =
      task.inputs.hotSources;
    const startMs = now.getTime() - lookbackHours * 60 * 60_000;
    const endMs = now.getTime();

    const buckets = await mapWithConcurrency(
      sources,
      HOT_FETCH_CONCURRENCY,
      async (source): Promise<CustomTaskHotCandidate[]> => {
        const sourceTitle = this.hotListsService.getSourceTitle(source);
        try {
          if (mode === 'history') {
            const items = await this.hotItemRepository.getDataByTimeRange(
              source,
              startMs,
              endMs,
              topPerSource,
            );
            return items.map((item) => ({
              source,
              sourceTitle,
              title: item.title,
              ...(item.desc ? { desc: item.desc } : {}),
              ...(item.url ? { url: item.url } : {}),
            }));
          }

          const list = await this.hotListsService.getHotList(
            source,
            { limit: topPerSource },
            false,
          );
          return list.data.slice(0, topPerSource).map((item) => ({
            source,
            sourceTitle: list.title || sourceTitle,
            title: item.title,
            ...(item.desc ? { desc: item.desc } : {}),
            ...(item.url ? { url: item.url } : {}),
          }));
        } catch (error) {
          this.logger.warn(
            `自定义任务读取热榜 ${source} 失败：${
              error instanceof Error ? error.message : String(error)
            }`,
          );
          return [];
        }
      },
    );

    const seen = new Set<string>();
    const merged: CustomTaskHotCandidate[] = [];
    for (const items of buckets) {
      for (const item of items) {
        const key = `${item.source}:${item.title.trim().toLowerCase()}`;
        if (seen.has(key)) continue;
        seen.add(key);
        merged.push(item);
      }
    }
    return merged;
  }

  private async collectSearchResults(
    queries: string[],
    providers: SearchProviderName[],
    timeRange: 'day' | 'week' | 'month' | 'none',
    signal: AbortSignal,
  ): Promise<{ results: CustomTaskSearchCandidate[]; searchCalls: number }> {
    let searchCalls = 0;

    const buckets = await mapWithConcurrency(
      queries,
      SEARCH_CONCURRENCY,
      async (query): Promise<CustomTaskSearchCandidate[]> => {
        for (const providerName of providers) {
          const provider = this.searchProviders[providerName];
          if (!provider || !provider.isConfigured()) continue;

          const effectiveTimeRange =
            timeRange === 'none' ? undefined : timeRange;
          const cacheKey = buildSearchCacheKey(
            providerName,
            query,
            SEARCH_RESULTS_PER_QUERY,
            timeRange,
          );
          const cached = await this.readSearchCache(cacheKey);
          if (cached !== null) {
            return cached.map((item) =>
              toSearchCandidate(query, providerName, item),
            );
          }

          try {
            searchCalls += 1;
            const raw = await provider.search(query, {
              signal,
              maxResults: SEARCH_RESULTS_PER_QUERY,
              ...(effectiveTimeRange ? { timeRange: effectiveTimeRange } : {}),
            });
            await this.writeSearchCache(cacheKey, raw);
            return raw.map((item) =>
              toSearchCandidate(query, providerName, item),
            );
          } catch (error) {
            this.logger.warn(
              `自定义任务搜索失败（${providerName} / ${query}）：${
                error instanceof Error ? error.message : String(error)
              }`,
            );
          }
        }
        return [];
      },
    );

    const seenUrls = new Set<string>();
    const results: CustomTaskSearchCandidate[] = [];
    for (const bucket of buckets) {
      for (const item of bucket) {
        const dedupKey = item.url?.trim() || `${item.query}:${item.title}`;
        if (seenUrls.has(dedupKey)) continue;
        seenUrls.add(dedupKey);
        results.push(item);
      }
    }
    return { results, searchCalls };
  }

  private async readSearchCache(
    key: string,
  ): Promise<BriefSearchResult[] | null> {
    if (!this.cacheService) return null;
    try {
      const cached =
        await this.cacheService.get<CacheData<BriefSearchResult[]>>(key);
      return cached && Array.isArray(cached.data) ? cached.data : null;
    } catch {
      return null;
    }
  }

  private async writeSearchCache(
    key: string,
    data: BriefSearchResult[],
  ): Promise<void> {
    if (!this.cacheService) return;
    try {
      await this.cacheService.set(
        key,
        { data, updateTime: new Date().toISOString() },
        SEARCH_CACHE_TTL_SECONDS,
      );
    } catch {
      // 缓存写失败不影响主流程
    }
  }

  private async completeRun(input: {
    task: CustomTask;
    run: CustomTaskRun;
    status: 'success' | 'failed';
    sendDelivery: boolean;
    startedAt: Date;
    plannedQueries: string[];
    recentExcludedTitles: string[];
    evidenceBriefs: CustomTaskEvidenceBrief[];
    reportTitle?: string;
    reportTopics: string[];
    reportSummary?: string;
    previousSummaryUsed?: boolean;
    previousRunSummary?: CustomTaskPreviousSummaryRef;
    reportMarkdown?: string;
    portfolioSnapshot?: CustomTaskPortfolioSnapshot;
    deliveryResults: CustomTaskDeliveryResult[];
    usage: {
      searchCalls: number;
      modelCalls: number;
      promptTokens: number;
      completionTokens: number;
      usedModel?: string;
    };
    error?: string;
  }): Promise<void> {
    const finishedAt = new Date();
    const durationMs = Math.max(
      0,
      finishedAt.getTime() - input.startedAt.getTime(),
    );

    try {
      await this.customTaskRunRepo.finish(input.run._id, {
        status: input.status,
        finishedAt,
        durationMs,
        plannedQueries: input.plannedQueries,
        recentExcludedTitles: input.recentExcludedTitles,
        evidenceCount: input.evidenceBriefs.length,
        evidenceBriefs: input.evidenceBriefs,
        ...(input.reportTitle !== undefined
          ? { reportTitle: input.reportTitle }
          : {}),
        reportTopics: input.reportTopics,
        ...(input.reportSummary !== undefined
          ? { reportSummary: input.reportSummary }
          : {}),
        ...(input.previousSummaryUsed !== undefined
          ? { previousSummaryUsed: input.previousSummaryUsed }
          : {}),
        ...(input.previousRunSummary !== undefined
          ? { previousRunSummary: input.previousRunSummary }
          : {}),
        ...(input.reportMarkdown !== undefined
          ? { reportMarkdown: input.reportMarkdown }
          : {}),
        ...(input.portfolioSnapshot !== undefined
          ? { portfolioSnapshot: input.portfolioSnapshot }
          : {}),
        deliveryResults: input.deliveryResults,
        usage: {
          ...input.usage,
          durationMs,
        },
        ...(input.error !== undefined ? { error: input.error } : {}),
      });
    } catch (error) {
      this.logger.error(
        `保存自定义任务运行结果失败（${input.run._id}）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    if (input.run.trigger !== 'preview') {
      try {
        await this.customTaskRepo.updateLastRun(input.task._id, {
          lastRunAt: finishedAt,
          lastRunStatus: input.status,
          lastRunId: input.run._id,
          ...(input.reportTitle !== undefined
            ? { lastReportTitle: input.reportTitle }
            : {}),
        });
      } catch (error) {
        this.logger.warn(
          `更新自定义任务最近执行状态失败（${input.task._id}）：${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }

      try {
        await this.taskRuns.recordCustomTaskTerminalAudit({
          id: input.run._id,
          taskKey: `custom-task/${input.task._id}`,
          trigger: input.run.trigger,
          status: input.status,
          startedAt: input.startedAt,
          finishedAt,
          durationMs,
          actor: input.run.trigger === 'cron' ? 'scheduler' : 'admin',
          attemptSeq: 1,
          summary: {
            customTaskId: input.task._id,
            customTaskName: input.task.name,
            ...(input.reportTitle ? { reportTitle: input.reportTitle } : {}),
            evidenceCount: input.evidenceBriefs.length,
            searchCalls: input.usage.searchCalls,
            modelCalls: input.usage.modelCalls,
          },
          ...(input.error !== undefined ? { error: input.error } : {}),
        });
      } catch (error) {
        this.logger.warn(
          `写入自定义任务审计记录失败（${input.run._id}）：${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      }
    }
  }
}

function buildSearchCacheKey(
  provider: SearchProviderName,
  query: string,
  maxResults: number,
  timeRange: string,
): string {
  const digest = createHash('sha256')
    .update(`${provider}:${maxResults}:${timeRange}:${query.trim()}`)
    .digest('hex')
    .slice(0, 32);
  return `custom-tasks:search:v1:${provider}:${digest}`;
}

function toSearchCandidate(
  query: string,
  provider: SearchProviderName,
  item: BriefSearchResult,
): CustomTaskSearchCandidate {
  return {
    query,
    provider,
    title: item.title,
    ...(item.url ? { url: item.url } : {}),
    snippet: item.content || '',
  };
}

function buildEvidenceBriefs(
  hotItems: CustomTaskHotCandidate[],
  searchResults: CustomTaskSearchCandidate[],
  announcements: CustomTaskPortfolioAnnouncement[] = [],
): CustomTaskEvidenceBrief[] {
  const briefs: CustomTaskEvidenceBrief[] = [];
  for (const ann of announcements) {
    briefs.push({
      title: `${ann.stockName}：${ann.title}`,
      ...(ann.url ? { url: ann.url } : {}),
      source: '东财公告',
      excerpt: `${ann.publishedAt}${ann.category ? ` · ${ann.category}` : ''}`,
    });
    if (briefs.length >= MAX_EVIDENCE_BRIEFS) return briefs;
  }
  for (const item of searchResults) {
    briefs.push({
      title: item.title,
      ...(item.url ? { url: item.url } : {}),
      source: `搜索 (${item.provider})`,
      ...(item.snippet ? { excerpt: item.snippet.slice(0, 220) } : {}),
    });
    if (briefs.length >= MAX_EVIDENCE_BRIEFS) return briefs;
  }
  for (const item of hotItems) {
    briefs.push({
      title: item.title,
      ...(item.url ? { url: item.url } : {}),
      source: item.sourceTitle || item.source,
      ...(item.desc ? { excerpt: item.desc.slice(0, 180) } : {}),
    });
    if (briefs.length >= MAX_EVIDENCE_BRIEFS) return briefs;
  }
  return briefs;
}

function buildDateTokens(
  now: Date,
  timezone: string,
): { today: string; yesterday: string; year: string; month: string } {
  const formatYmd = (date: Date) => {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const get = (type: string) =>
      parts.find((p) => p.type === type)?.value ?? '';
    return {
      year: get('year'),
      month: `${get('year')}-${get('month')}`,
      ymd: `${get('year')}-${get('month')}-${get('day')}`,
    };
  };
  const current = formatYmd(now);
  const prev = formatYmd(new Date(now.getTime() - 24 * 60 * 60_000));
  return {
    today: current.ymd,
    yesterday: prev.ymd,
    year: current.year,
    month: current.month,
  };
}

function replaceDateTokens(
  template: string,
  tokens: { today: string; yesterday: string; year: string; month: string },
): string {
  return template
    .replaceAll('{{today}}', tokens.today)
    .replaceAll('{{yesterday}}', tokens.yesterday)
    .replaceAll('{{year}}', tokens.year)
    .replaceAll('{{month}}', tokens.month);
}

function replaceSubjectTokens(
  template: string,
  tokens: {
    today: string;
    yesterday: string;
    year: string;
    month: string;
    title: string;
    taskName: string;
  },
): string {
  return replaceDateTokens(template, tokens)
    .replaceAll('{{title}}', tokens.title)
    .replaceAll('{{taskName}}', tokens.taskName)
    .replace(/[\r\n]+/g, ' ')
    .trim();
}
