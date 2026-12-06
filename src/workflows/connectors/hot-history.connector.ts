import { Injectable, Optional } from '@nestjs/common';
import { HotItemRepository } from '../../database/repositories/hot-item.repository';
import { HotListsService } from '../../host-lists/hot-lists.service';
import type { FetchResult } from '../../scheduler/tasks/fetch-hot-data.task';
import { FetchHotDataTask } from '../../scheduler/tasks/fetch-hot-data.task';
import type { WorkflowEvidenceItem } from '../workflow.types';
import { normalizeCanonicalUrl } from './url-normalizer';

export interface HotSourceRunStatus {
  source: string;
  status: 'ok' | 'empty' | 'disabled' | 'failed';
  itemCount: number;
  droppedInvalidTimeCount?: number;
  error?: string;
}

export interface HotHistoryOutput {
  available: boolean;
  partialSourceFailure: boolean;
  items: WorkflowEvidenceItem[];
  sourceStatuses: HotSourceRunStatus[];
  observedThrough: Date | null;
}

@Injectable()
export class HotHistoryConnector {
  constructor(
    private readonly fetchHotDataTask: FetchHotDataTask,
    private readonly hotItemRepository: HotItemRepository,
    @Optional() private readonly hotListsService?: HotListsService,
  ) {}

  private resolveSourceTitle(source: string): string {
    return this.hotListsService?.getSourceTitle(source) ?? source;
  }

  /**
   * `hot.list` 节点：复用 FetchHotDataTask（尊重来源启停配置与历史写入规则），
   * 同次运行内通过 `memo` 合并重复来源抓取；`sampling='live'` 时记录 `observedThrough`。
   *
   * `sampling='window'` 表示按本次运行的窗口口径消费当次刷新结果：抓取发生在
   * `asOf` 之后（定时槽位或手动受理时刻 vs 实际执行时刻），此时条目的观测时间
   * 必须归一为窗口截止 `windowAsOf`，否则会被 `(windowStart, asOf]` 全部过滤，
   * 让热榜类栏目稳定产出“正常空刊”。`live` 仍保留真实观测时间并记录
   * `observedThrough`，由执行器放宽窗口右界。
   */
  async readHotLists(input: {
    sources: string[];
    topPerSource: number;
    sampling: 'window' | 'live';
    now: Date;
    /** 运行窗口截止时刻（asOf）；window 采样时作为条目的观测时间。 */
    windowAsOf?: Date;
    memo?: Map<string, Promise<FetchResult>>;
  }): Promise<HotHistoryOutput> {
    const memo = input.memo ?? new Map<string, Promise<FetchResult>>();
    const observedAt = (
      input.sampling === 'live' ? input.now : (input.windowAsOf ?? input.now)
    ).toISOString();
    const items: WorkflowEvidenceItem[] = [];
    const sourceStatuses: HotSourceRunStatus[] = [];
    let succeededSources = 0;
    let failedOrDisabledSources = 0;

    for (const source of input.sources) {
      let pending = memo.get(source);
      if (!pending) {
        pending = this.fetchHotDataTask.execute(source);
        memo.set(source, pending);
      }

      const result = await pending;
      if (!result.success) {
        const isDisabled =
          typeof result.error === 'string' &&
          /disabled|禁用/i.test(result.error);
        failedOrDisabledSources += 1;
        sourceStatuses.push({
          source,
          status: isDisabled ? 'disabled' : 'failed',
          itemCount: 0,
          error: result.error,
        });
        continue;
      }

      succeededSources += 1;
      const sliced = (result.items ?? []).slice(0, input.topPerSource);
      let added = 0;
      for (const row of sliced) {
        const canonical = normalizeCanonicalUrl(row.url);
        if (!canonical || !row.title?.trim()) continue;
        const ts =
          typeof row.timestamp === 'number' && Number.isFinite(row.timestamp)
            ? new Date(row.timestamp).toISOString()
            : null;
        items.push({
          ref: `H${items.length + 1}`,
          source,
          sourceName: this.resolveSourceTitle(source),
          url: row.url,
          canonicalUrl: canonical,
          title: row.title.trim(),
          excerpt: row.desc?.trim() || '',
          observedAt,
          publishedAt: ts,
          publishedAtSource: ts ? 'hot-source' : 'none',
        });
        added += 1;
      }

      sourceStatuses.push({
        source,
        status: added > 0 ? 'ok' : 'empty',
        itemCount: added,
      });
    }

    return {
      available: succeededSources > 0,
      partialSourceFailure: failedOrDisabledSources > 0,
      items,
      sourceStatuses,
      observedThrough: input.sampling === 'live' ? input.now : null,
    };
  }

  /**
   * `history.read` 节点：
   * - `timeField='createdAt'` 走 `getFirstSeenByTimeRange`（严格首次发现窗口 `(windowStart, asOf]`）；
   * - `timeField='timestamp'` 走既有 `getDataByTimeRange`（按原始时间戳查询）。
   */
  async readHistory(input: {
    sources: string[];
    topPerSource: number;
    timeField: 'createdAt' | 'timestamp';
    windowStart: Date;
    asOf: Date;
  }): Promise<HotHistoryOutput> {
    const items: WorkflowEvidenceItem[] = [];
    const sourceStatuses: HotSourceRunStatus[] = [];
    let succeededSources = 0;
    let failedSources = 0;

    for (const source of input.sources) {
      try {
        const docs =
          input.timeField === 'createdAt'
            ? await this.hotItemRepository.getFirstSeenByTimeRange(
                source,
                input.windowStart,
                input.asOf,
                input.topPerSource,
              )
            : await this.hotItemRepository.getDataByTimeRange(
                source,
                input.windowStart.getTime(),
                input.asOf.getTime(),
                input.topPerSource,
              );

        succeededSources += 1;
        let added = 0;
        let droppedInvalidTimeCount = 0;

        for (const doc of docs) {
          const canonical = normalizeCanonicalUrl(doc.url);
          if (!canonical || !doc.title?.trim()) continue;

          if (input.timeField === 'createdAt' && !doc.createdAt) {
            droppedInvalidTimeCount += 1;
            continue;
          }

          const observedDate = doc.createdAt
            ? new Date(doc.createdAt)
            : new Date(doc.timestamp);
          const publishedIso =
            typeof doc.timestamp === 'number' && Number.isFinite(doc.timestamp)
              ? new Date(doc.timestamp).toISOString()
              : null;

          items.push({
            ref: `HIST${items.length + 1}`,
            source,
            sourceName: this.resolveSourceTitle(source),
            url: doc.url,
            canonicalUrl: canonical,
            title: doc.title.trim(),
            excerpt: doc.desc?.trim() || '',
            observedAt: observedDate.toISOString(),
            publishedAt: publishedIso,
            publishedAtSource: publishedIso ? 'history-timestamp' : 'none',
          });
          added += 1;
        }

        sourceStatuses.push({
          source,
          status: added > 0 ? 'ok' : 'empty',
          itemCount: added,
          ...(droppedInvalidTimeCount > 0 ? { droppedInvalidTimeCount } : {}),
        });
      } catch (err) {
        failedSources += 1;
        sourceStatuses.push({
          source,
          status: 'failed',
          itemCount: 0,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }

    return {
      available: succeededSources > 0,
      partialSourceFailure: failedSources > 0,
      items,
      sourceStatuses,
      observedThrough: null,
    };
  }
}
