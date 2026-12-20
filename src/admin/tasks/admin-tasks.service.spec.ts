import { Logger } from '@nestjs/common';
import { TaskRunRecord } from '../../database/repositories/task-run.repository';
import type { AdminTaskKey } from '../contracts';
import { AdminTasksService } from './admin-tasks.service';

describe('AdminTasksService', () => {
  const taskRuns = {
    reclaimStaleRuns: jest.fn(),
    findLatestByTaskKeys: jest.fn(),
    listRuns: jest.fn(),
    startRun: jest.fn(),
    finishRun: jest.fn(),
  };
  const schedulerService = {
    runManualFetch: jest.fn(),
    summarizeFetch: jest.fn(),
  };
  const taskSchedules = { getStatus: jest.fn(), serverTimezone: 'UTC' };
  const dailyBriefService = { generateBrief: jest.fn() };
  const newsBriefService = { generate: jest.fn() };
  const notifications = {
    getChannelStatuses: jest.fn().mockReturnValue({
      email: true,
      feishu: true,
      dingtalk: false,
      telegram: false,
      webhook: false,
    }),
  };

  const service = new AdminTasksService(
    taskRuns as never,
    schedulerService as never,
    dailyBriefService as never,
    newsBriefService as never,
    { enabled: false } as never,
    taskSchedules as never,
    undefined,
    notifications as never,
  );

  const buildRun = (overrides: Partial<TaskRunRecord> = {}): TaskRunRecord => ({
    id: 'run-1',
    taskKey: 'hot-data-fetch',
    trigger: 'manual',
    status: 'running',
    startedAt: new Date('2026-11-29T01:00:00.000Z'),
    actor: 'admin',
    ...overrides,
  });

  beforeEach(() => {
    for (const mock of [
      ...Object.values(taskRuns),
      ...Object.values(schedulerService),
      taskSchedules.getStatus,
      ...Object.values(dailyBriefService),
      ...Object.values(newsBriefService),
    ]) {
      mock.mockReset();
    }

    taskRuns.reclaimStaleRuns.mockResolvedValue(0);
    taskRuns.findLatestByTaskKeys.mockResolvedValue(new Map());
    taskRuns.listRuns.mockResolvedValue({ items: [], total: 0 });
    taskRuns.startRun.mockResolvedValue(buildRun());
    taskRuns.finishRun.mockResolvedValue(undefined);

    taskSchedules.getStatus.mockImplementation(
      (key: Exclude<AdminTaskKey, 'x-posts-sync' | 'workflow-dispatch'>) => {
        const metadata = {
          'hot-data-fetch': { cronExpression: '0 */12 * * *', timezone: null },
          'daily-brief': {
            cronExpression: '0 12 * * *',
            timezone: 'Asia/Shanghai',
          },
          'news-brief': { cronExpression: '30 8 * * *', timezone: null },
        };
        const enabled = key !== 'news-brief';
        return {
          ...metadata[key],
          enabled,
          active: enabled,
          revision: 0,
          nextRunAt: enabled ? '2026-11-30T04:00:00.000Z' : null,
        };
      },
    );
    schedulerService.runManualFetch.mockResolvedValue({
      sources: [],
      results: [],
    });
    schedulerService.summarizeFetch.mockReturnValue({
      sourceCount: 0,
      succeeded: 0,
      failed: 0,
      failedSources: [],
    });
    dailyBriefService.generateBrief.mockResolvedValue({
      briefDate: '2026-11-30',
      period: 'daily',
      status: 'success',
      model: 'test-model',
    });
    newsBriefService.generate.mockResolvedValue({
      briefDate: '2026-11-30',
      period: 'daily',
      results: [{ category: 'tech', status: 'success' }],
    });
  });

  describe('getTasks', () => {
    it('summarises the three registered tasks with live scheduler state and last runs', async () => {
      const hotRun = buildRun({
        id: 'run-hot',
        taskKey: 'hot-data-fetch',
        trigger: 'cron',
        status: 'success',
        startedAt: new Date('2026-11-29T01:00:00.000Z'),
        finishedAt: new Date('2026-11-29T01:02:00.000Z'),
        durationMs: 120_000,
        actor: 'scheduler',
      });
      const dailyRun = buildRun({
        id: 'run-daily',
        taskKey: 'daily-brief',
        trigger: 'manual',
        status: 'running',
      });
      taskRuns.findLatestByTaskKeys.mockResolvedValue(
        new Map([
          ['hot-data-fetch', hotRun],
          ['daily-brief', dailyRun],
        ]),
      );

      const response = await service.getTasks();

      expect(response.serverTimezone).toBe('UTC');
      expect(response.notificationChannels).toEqual({
        email: true,
        feishu: true,
        dingtalk: false,
        telegram: false,
        webhook: false,
      });
      expect(taskRuns.findLatestByTaskKeys).toHaveBeenCalledWith([
        'hot-data-fetch',
        'daily-brief',
        'news-brief',
      ]);
      expect(response.tasks.map((task) => task.key)).toEqual([
        'hot-data-fetch',
        'daily-brief',
        'news-brief',
      ]);

      const [hot, daily, news] = response.tasks;
      expect(hot).toMatchObject({
        label: '热榜抓取',
        enabled: true,
        scheduleEnabled: true,
        scheduleRevision: 0,
        running: false,
        cronExpression: '0 */12 * * *',
        schedulePlan: { frequency: 'hours', interval: 12, minute: 0 },
        // 热榜调度器使用进程时区，没有独立 timezone 配置
        timezone: null,
        notifications: {
          onSuccess: false,
          onFailure: true,
          channels: [],
          includeManual: false,
        },
      });
      expect(hot.lastRun).toMatchObject({
        id: 'run-hot',
        taskKey: 'hot-data-fetch',
        taskLabel: '热榜抓取',
        trigger: 'cron',
        status: 'success',
        startedAt: '2026-11-29T01:00:00.000Z',
        finishedAt: '2026-11-29T01:02:00.000Z',
        durationMs: 120_000,
        actor: 'scheduler',
      });

      expect(daily).toMatchObject({
        enabled: true,
        running: true,
        cronExpression: '0 12 * * *',
        timezone: 'Asia/Shanghai',
      });
      expect(daily.lastRun).toMatchObject({
        id: 'run-daily',
        trigger: 'manual',
        status: 'running',
      });

      expect(news).toMatchObject({
        enabled: false,
        running: false,
        cronExpression: '30 8 * * *',
        timezone: null,
        // 停用的任务不会自动执行，也就没有「下一次」。
        nextRunAt: null,
        lastRun: null,
      });
      // 启用的任务给出下一次自动执行时间（由 cron 表达式 + 时区算出）。
      expect(typeof hot.nextRunAt).toBe('string');
      expect(new Date(hot.nextRunAt as string).toISOString()).toBe(
        hot.nextRunAt,
      );
      expect(typeof daily.nextRunAt).toBe('string');
    });

    it('returns 503 when the run history store is unavailable', async () => {
      taskRuns.findLatestByTaskKeys.mockRejectedValue(new Error('mongo down'));
      const error = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      await expect(service.getTasks()).rejects.toMatchObject({
        response: { code: 'unavailable' },
      });
      error.mockRestore();
    });
  });

  describe('listRuns', () => {
    it('passes filters and paging through and maps records for the admin UI', async () => {
      const run = buildRun({ id: 'run-9', status: 'success' });
      taskRuns.listRuns.mockResolvedValue({ items: [run], total: 5 });

      const response = await service.listRuns({
        page: 2,
        limit: 10,
        taskKey: 'daily-brief',
        status: 'success',
      });

      expect(taskRuns.listRuns).toHaveBeenCalledWith({
        page: 2,
        limit: 10,
        taskKey: 'daily-brief',
        status: 'success',
      });
      expect(response).toMatchObject({ total: 5, page: 2, limit: 10 });
      expect(response.items[0]).toMatchObject({
        id: 'run-9',
        taskKey: 'hot-data-fetch',
        taskLabel: '热榜抓取',
        trigger: 'manual',
        status: 'success',
        startedAt: '2026-11-29T01:00:00.000Z',
      });
    });

    it('defaults to the first page of 20', async () => {
      await service.listRuns({});

      expect(taskRuns.listRuns).toHaveBeenCalledWith({ page: 1, limit: 20 });
    });

    it('passes the trigger filter through (auto vs manual)', async () => {
      await service.listRuns({ page: 1, limit: 20, trigger: 'cron' });

      expect(taskRuns.listRuns).toHaveBeenCalledWith({
        page: 1,
        limit: 20,
        trigger: 'cron',
      });
    });
  });

  describe('trigger', () => {
    it('rejects an unknown task key with 404 before acquiring a lock', async () => {
      await expect(
        service.trigger('unknown-task', 'admin'),
      ).rejects.toMatchObject({ response: { code: 'not_found' } });
      expect(taskRuns.startRun).not.toHaveBeenCalled();
    });

    it('returns 409 semantics when the task is already running', async () => {
      taskRuns.startRun.mockResolvedValue(null);

      await expect(
        service.trigger('hot-data-fetch', 'admin'),
      ).rejects.toMatchObject({ response: { code: 'task_running' } });
    });

    it('returns the 202 payload and runs the task in the background', async () => {
      const run = buildRun();
      taskRuns.startRun.mockResolvedValue(run);

      const response = await service.trigger('hot-data-fetch', 'admin');

      expect(taskRuns.startRun).toHaveBeenCalledWith({
        taskKey: 'hot-data-fetch',
        trigger: 'manual',
        actor: 'admin',
      });
      expect(response).toEqual({
        runId: 'run-1',
        taskKey: 'hot-data-fetch',
        status: 'running',
      });

      // 触发接口不等待执行：结果稍后写进执行记录
      await new Promise((resolve) => setImmediate(resolve));
      expect(taskRuns.finishRun).toHaveBeenCalledWith(run, {
        status: 'success',
        summary: expect.any(Object),
      });
    });

    it('maps a failing lock acquisition to 503', async () => {
      taskRuns.startRun.mockRejectedValue(new Error('mongo down'));
      const error = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      await expect(
        service.trigger('hot-data-fetch', 'admin'),
      ).rejects.toMatchObject({ response: { code: 'unavailable' } });
      error.mockRestore();
    });
  });

  describe('executeRun', () => {
    it('records a failed hot fetch when every source fails', async () => {
      const run = buildRun({ id: 'run-hot' });
      const results = [
        { sourceName: 'cls', success: false, error: 'timeout' },
        { sourceName: 'weibo', success: false },
      ];
      const summary = {
        sourceCount: 2,
        succeeded: 0,
        failed: 2,
        failedSources: [{ source: 'cls', error: 'timeout' }],
      };
      schedulerService.runManualFetch.mockResolvedValue({
        sources: ['cls', 'weibo'],
        results,
      });
      schedulerService.summarizeFetch.mockReturnValue(summary);

      await service.executeRun(run, 'hot-data-fetch');

      expect(schedulerService.summarizeFetch).toHaveBeenCalledWith(
        ['cls', 'weibo'],
        results,
      );
      expect(taskRuns.finishRun).toHaveBeenCalledWith(run, {
        status: 'failed',
        summary,
        error: '所有来源抓取失败',
      });
    });

    it('records a successful hot fetch when at least one source succeeds', async () => {
      const run = buildRun({ id: 'run-hot' });
      const summary = {
        sourceCount: 2,
        succeeded: 1,
        failed: 1,
        failedSources: [],
      };
      schedulerService.runManualFetch.mockResolvedValue({
        sources: ['cls', 'weibo'],
        results: [
          { sourceName: 'cls', success: true },
          { sourceName: 'weibo', success: false },
        ],
      });
      schedulerService.summarizeFetch.mockReturnValue(summary);

      await service.executeRun(run, 'hot-data-fetch');

      expect(taskRuns.finishRun).toHaveBeenCalledWith(run, {
        status: 'success',
        summary,
      });
    });

    it('records a successful daily brief with its public summary fields', async () => {
      const run = buildRun({ id: 'run-daily', taskKey: 'daily-brief' });
      dailyBriefService.generateBrief.mockResolvedValue({
        briefDate: '2026-11-30',
        period: 'daily',
        status: 'success',
        model: 'test-model',
        // 简报正文不进执行摘要
        markdown: '# 简报',
      });

      await service.executeRun(run, 'daily-brief');

      expect(taskRuns.finishRun).toHaveBeenCalledWith(run, {
        status: 'success',
        summary: {
          briefDate: '2026-11-30',
          period: 'daily',
          status: 'success',
          model: 'test-model',
        },
      });
    });

    it('records a partially successful news brief as success with per-category details', async () => {
      const run = buildRun({ id: 'run-news', taskKey: 'news-brief' });
      newsBriefService.generate.mockResolvedValue({
        briefDate: '2026-11-30',
        period: 'daily',
        results: [
          { category: 'tech', status: 'success' },
          { category: 'finance', status: 'failed', error: 'AI exploded' },
        ],
      });

      await service.executeRun(run, 'news-brief');

      expect(taskRuns.finishRun).toHaveBeenCalledWith(run, {
        status: 'success',
        summary: {
          briefDate: '2026-11-30',
          period: 'daily',
          succeeded: 1,
          failed: 1,
          categories: [
            { category: 'tech', status: 'success' },
            { category: 'finance', status: 'failed', error: 'AI exploded' },
          ],
        },
      });
    });

    it('records a failed news brief when every category fails', async () => {
      const run = buildRun({ id: 'run-news', taskKey: 'news-brief' });
      newsBriefService.generate.mockResolvedValue({
        briefDate: '2026-11-30',
        period: 'daily',
        results: [{ category: 'tech', status: 'failed', error: 'boom' }],
      });

      await service.executeRun(run, 'news-brief');

      expect(taskRuns.finishRun).toHaveBeenCalledWith(run, {
        status: 'failed',
        summary: expect.objectContaining({ succeeded: 0, failed: 1 }),
        error: '所有板块生成失败',
      });
    });

    it('records the failure when dispatch throws', async () => {
      const run = buildRun({ id: 'run-broken' });
      schedulerService.runManualFetch.mockRejectedValue(
        new Error('upstream down'),
      );
      const error = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);

      await expect(
        service.executeRun(run, 'hot-data-fetch'),
      ).resolves.toBeUndefined();

      expect(taskRuns.finishRun).toHaveBeenCalledWith(run, {
        status: 'failed',
        error: 'upstream down',
      });
      expect(error).toHaveBeenCalledWith(
        '手动触发 hot-data-fetch 失败：upstream down',
      );
      error.mockRestore();
    });
  });
});
