import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  CustomTaskDeliveryResult,
  CustomTaskEvidenceBrief,
  CustomTaskPortfolioHistoryPoint,
  CustomTaskPortfolioSnapshot,
  CustomTaskPreviousSummaryRef,
  CustomTaskRunTrigger,
  CustomTaskRunUsage,
} from '../../custom-tasks/custom-tasks.types';
import { isMongoDuplicate } from '../mongo-error';
import {
  CustomTaskRun,
  CustomTaskRunDocument,
} from '../schemas/custom-task-run.schema';

export class CustomTaskRunConflictError extends Error {
  constructor() {
    super('该自定义任务正在执行中，请等待本次完成后再试');
    this.name = 'CustomTaskRunConflictError';
  }
}

export interface InsertCustomTaskRunInput {
  id: string;
  taskId: string;
  taskName: string;
  trigger: CustomTaskRunTrigger;
  sendDelivery: boolean;
  startedAt: Date;
}

export interface FinishCustomTaskRunInput {
  status: 'success' | 'failed';
  finishedAt: Date;
  durationMs: number;
  plannedQueries: string[];
  recentExcludedTitles: string[];
  evidenceCount: number;
  evidenceBriefs: CustomTaskEvidenceBrief[];
  reportTitle?: string;
  reportTopics?: string[];
  reportSummary?: string;
  previousSummaryUsed?: boolean;
  previousRunSummary?: CustomTaskPreviousSummaryRef;
  reportMarkdown?: string;
  portfolioSnapshot?: CustomTaskPortfolioSnapshot;
  deliveryResults: CustomTaskDeliveryResult[];
  usage: CustomTaskRunUsage;
  error?: string;
}

@Injectable()
export class CustomTaskRunRepository {
  constructor(
    @InjectModel(CustomTaskRun.name)
    private readonly model: Model<CustomTaskRunDocument>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  async reclaimStale(
    taskId: string,
    staleBefore: Date,
    finishedAt: Date,
  ): Promise<number> {
    const result = await this.model
      .updateMany(
        { taskId, status: 'running', startedAt: { $lt: staleBefore } },
        {
          $set: {
            status: 'failed',
            finishedAt,
            error: '任务执行超时或进程中断，已自动标记为失败',
          },
        },
      )
      .exec();
    return result.modifiedCount ?? 0;
  }

  async insertRunning(input: InsertCustomTaskRunInput): Promise<CustomTaskRun> {
    try {
      const doc = await this.model.create({
        _id: input.id,
        taskId: input.taskId,
        taskName: input.taskName,
        trigger: input.trigger,
        status: 'running',
        sendDelivery: input.sendDelivery,
        plannedQueries: [],
        recentExcludedTitles: [],
        evidenceCount: 0,
        evidenceBriefs: [],
        reportTopics: [],
        deliveryResults: [],
        usage: { searchCalls: 0, modelCalls: 0 },
        startedAt: input.startedAt,
      });
      return doc.toObject<CustomTaskRun>();
    } catch (error) {
      if (isMongoDuplicate(error)) {
        throw new CustomTaskRunConflictError();
      }
      throw error;
    }
  }

  async finish(
    runId: string,
    input: FinishCustomTaskRunInput,
  ): Promise<CustomTaskRun | null> {
    const setPatch: Record<string, unknown> = {
      status: input.status,
      finishedAt: input.finishedAt,
      durationMs: input.durationMs,
      plannedQueries: input.plannedQueries,
      recentExcludedTitles: input.recentExcludedTitles,
      evidenceCount: input.evidenceCount,
      evidenceBriefs: input.evidenceBriefs,
      reportTopics: input.reportTopics ?? [],
      deliveryResults: input.deliveryResults,
      usage: input.usage,
    };
    if (input.reportTitle !== undefined) {
      setPatch.reportTitle = input.reportTitle;
    }
    if (input.reportSummary !== undefined) {
      setPatch.reportSummary = input.reportSummary;
    }
    if (input.previousSummaryUsed !== undefined) {
      setPatch.previousSummaryUsed = input.previousSummaryUsed;
    }
    if (input.previousRunSummary !== undefined) {
      setPatch.previousRunSummary = input.previousRunSummary;
    }
    if (input.reportMarkdown !== undefined) {
      setPatch.reportMarkdown = input.reportMarkdown;
    }
    if (input.portfolioSnapshot !== undefined) {
      setPatch.portfolioSnapshot = input.portfolioSnapshot;
    }
    if (input.error !== undefined) {
      setPatch.error = input.error;
    }

    return this.model
      .findOneAndUpdate(
        { _id: runId, status: 'running' },
        {
          $set: setPatch,
          ...(input.error === undefined ? { $unset: { error: '' } } : {}),
        },
        { new: true },
      )
      .lean()
      .exec();
  }

  findById(taskId: string, runId: string): Promise<CustomTaskRun | null> {
    return this.model.findOne({ _id: runId, taskId }).lean().exec();
  }

  async listByTask(
    taskId: string,
    page: number,
    limit: number,
  ): Promise<{ items: CustomTaskRun[]; total: number }> {
    const skip = Math.max(0, (page - 1) * limit);
    const [items, total] = await Promise.all([
      this.model
        .find(
          { taskId },
          {
            reportMarkdown: 0,
            evidenceBriefs: 0,
            portfolioSnapshot: 0,
            previousRunSummary: 0,
          },
        )
        .sort({ startedAt: -1 })
        .skip(skip)
        .limit(limit)
        .lean()
        .exec(),
      this.model.countDocuments({ taskId }).exec(),
    ]);
    return { items, total };
  }

  async findRunningTaskIds(taskIds: readonly string[]): Promise<Set<string>> {
    if (taskIds.length === 0) return new Set();
    const docs = await this.model
      .find({ taskId: { $in: [...taskIds] }, status: 'running' }, { taskId: 1 })
      .lean()
      .exec();
    return new Set(docs.map((doc) => doc.taskId));
  }

  /**
   * 查询近 N 天内正式推送成功（仅 `cron` / `manual`，不含 `preview`）的报告标题与主题，
   * 供 AI 去重，避免连续几天推荐相同新闻。
   */
  async findRecentDeliveredTopics(
    taskId: string,
    since: Date,
    limit = 20,
  ): Promise<string[]> {
    const docs = await this.model
      .find(
        {
          taskId,
          status: 'success',
          trigger: { $in: ['cron', 'manual'] },
          startedAt: { $gte: since },
        },
        { reportTitle: 1, reportTopics: 1 },
      )
      .sort({ startedAt: -1 })
      .limit(20)
      .lean()
      .exec();

    const titles: string[] = [];
    const seen = new Set<string>();
    const add = (raw?: string) => {
      const cleaned = raw?.trim();
      if (!cleaned) return;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      titles.push(cleaned);
    };

    for (const doc of docs) {
      if (Array.isArray(doc.reportTopics)) {
        for (const topic of doc.reportTopics) {
          add(topic);
          if (titles.length >= limit) return titles;
        }
      }
      add(doc.reportTitle);
      if (titles.length >= limit) return titles;
    }

    return titles;
  }

  /**
   * 查询最近一次正式送达（`cron` / `manual`，排除 `preview` 与跳过推送的空轮）
   * 报告摘要，供下期实现连续追踪记忆。
   */
  async findLatestDeliveredSummary(
    taskId: string,
  ): Promise<CustomTaskPreviousSummaryRef | null> {
    const docs = await this.model
      .find(
        {
          taskId,
          status: 'success',
          trigger: { $in: ['cron', 'manual'] },
        },
        {
          _id: 1,
          startedAt: 1,
          reportTitle: 1,
          reportSummary: 1,
          reportMarkdown: 1,
          deliveryResults: 1,
        },
      )
      .sort({ startedAt: -1 })
      .limit(5)
      .lean()
      .exec();

    for (const doc of docs) {
      if (doc.deliveryResults?.some((res) => res.skipped)) {
        continue;
      }
      const explicitSummary = doc.reportSummary?.trim();
      const fallbackText = doc.reportMarkdown
        ? doc.reportMarkdown
            .replace(/^#+\s*/gm, '')
            .replace(/[*_`>|[\]]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 260)
        : '';
      const summary = explicitSummary || fallbackText;
      if (!summary) continue;

      return {
        runId: doc._id,
        date: doc.startedAt.toISOString().slice(0, 10),
        ...(doc.reportTitle ? { title: doc.reportTitle } : {}),
        summary,
      };
    }

    return null;
  }

  async deleteByTaskId(taskId: string): Promise<void> {
    await this.model.deleteMany({ taskId }).exec();
  }

  /**
   * 汇总自定义持仓任务的历史净值与盈亏曲线点。
   * 同一自然日（按 `timezone`）去重时优先保留正式推送记录（`cron` / `manual`），其次取当日最新。
   */
  async listPortfolioHistory(
    taskId: string,
    timezone = 'Asia/Shanghai',
    limit = 60,
  ): Promise<CustomTaskPortfolioHistoryPoint[]> {
    const safeLimit = Math.min(180, Math.max(1, Math.trunc(limit)));
    const docs = await this.model
      .find(
        {
          taskId,
          status: 'success',
          'portfolioSnapshot.fetchedAt': { $exists: true },
        },
        {
          _id: 1,
          trigger: 1,
          startedAt: 1,
          'portfolioSnapshot.fetchedAt': 1,
          'portfolioSnapshot.totalAssetValue': 1,
          'portfolioSnapshot.totalMarketValue': 1,
          'portfolioSnapshot.cashBalance': 1,
          'portfolioSnapshot.totalPnl': 1,
          'portfolioSnapshot.totalPnlPercent': 1,
          'portfolioSnapshot.totalDayPnl': 1,
          'portfolioSnapshot.totalDayPnlPercent': 1,
          'portfolioSnapshot.benchmarks': 1,
        },
      )
      .sort({ startedAt: -1 })
      .limit(safeLimit * 3)
      .lean()
      .exec();

    const formatYmd = (date: Date) => {
      try {
        const parts = new Intl.DateTimeFormat('en-CA', {
          timeZone: timezone,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).formatToParts(date);
        const get = (type: string) =>
          parts.find((p) => p.type === type)?.value ?? '';
        return `${get('year')}-${get('month')}-${get('day')}`;
      } catch {
        return date.toISOString().slice(0, 10);
      }
    };

    const byDate = new Map<string, CustomTaskPortfolioHistoryPoint>();
    for (const doc of docs) {
      const snap = doc.portfolioSnapshot;
      if (!snap?.fetchedAt) continue;
      const fetchedDate = new Date(snap.fetchedAt);
      const ymd = Number.isNaN(fetchedDate.getTime())
        ? formatYmd(doc.startedAt)
        : formatYmd(fetchedDate);

      const isDelivered = doc.trigger === 'cron' || doc.trigger === 'manual';
      const existing = byDate.get(ymd);
      if (existing) {
        const existingDelivered =
          existing.trigger === 'cron' || existing.trigger === 'manual';
        if (existingDelivered || !isDelivered) {
          continue;
        }
      }

      const hs300 = snap.benchmarks?.find((b) => b.symbol === 'SH000300');
      const shIndex = snap.benchmarks?.find((b) => b.symbol === 'SH000001');

      byDate.set(ymd, {
        date: ymd,
        runId: doc._id,
        trigger: doc.trigger,
        fetchedAt: snap.fetchedAt,
        ...(snap.totalAssetValue !== undefined
          ? { totalAssetValue: snap.totalAssetValue }
          : {}),
        ...(snap.totalMarketValue !== undefined
          ? { totalMarketValue: snap.totalMarketValue }
          : {}),
        ...(snap.cashBalance !== undefined
          ? { cashBalance: snap.cashBalance }
          : {}),
        ...(snap.totalPnl !== undefined ? { totalPnl: snap.totalPnl } : {}),
        ...(snap.totalPnlPercent !== undefined
          ? { totalPnlPercent: snap.totalPnlPercent }
          : {}),
        ...(snap.totalDayPnl !== undefined
          ? { totalDayPnl: snap.totalDayPnl }
          : {}),
        ...(snap.totalDayPnlPercent !== undefined
          ? { totalDayPnlPercent: snap.totalDayPnlPercent }
          : {}),
        ...(hs300?.changePercent !== undefined
          ? { hs300ChangePercent: hs300.changePercent }
          : {}),
        ...(shIndex?.changePercent !== undefined
          ? { shIndexChangePercent: shIndex.changePercent }
          : {}),
      });
    }

    return [...byDate.values()]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-safeLimit);
  }
}
