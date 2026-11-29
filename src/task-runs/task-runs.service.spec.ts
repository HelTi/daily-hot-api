import {
  TaskRunRecord,
  TaskRunConflictError,
} from '../database/repositories/task-run.repository';
import { TaskRunsService } from './task-runs.service';

describe('TaskRunsService', () => {
  const now = new Date('2026-11-29T10:00:00.000Z');

  const repository = {
    reclaimStale: jest.fn(),
    insertRunning: jest.fn(),
    finish: jest.fn(),
    list: jest.fn(),
    findLatestByTaskKeys: jest.fn(),
    findRunning: jest.fn(),
  };
  const service = new TaskRunsService(repository as never);

  const buildRun = (overrides: Partial<TaskRunRecord> = {}): TaskRunRecord => ({
    id: 'run-1',
    taskKey: 'hot-data-fetch',
    trigger: 'cron',
    status: 'running',
    startedAt: new Date('2026-11-29T09:59:00.000Z'),
    ...overrides,
  });

  beforeEach(() => {
    // startRun 的 staleBefore / durationMs 依赖真实时钟，用假时间固定下来。
    jest.useFakeTimers();
    jest.setSystemTime(now);
    for (const mock of Object.values(repository)) mock.mockReset();
    repository.reclaimStale.mockResolvedValue(0);
    repository.insertRunning.mockResolvedValue(buildRun());
    repository.finish.mockResolvedValue(buildRun({ status: 'success' }));
    repository.list.mockResolvedValue({ items: [], total: 0 });
    repository.findLatestByTaskKeys.mockResolvedValue(new Map());
    repository.findRunning.mockResolvedValue(null);
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('startRun', () => {
    it('reclaims stale records before inserting a new running record', async () => {
      const created = buildRun();
      repository.insertRunning.mockResolvedValue(created);

      const run = await service.startRun({
        taskKey: 'hot-data-fetch',
        trigger: 'cron',
        actor: 'scheduler',
      });

      expect(run).toBe(created);
      // 热榜抓取的 staleAfterMinutes=15：10:00 - 15 分钟
      expect(repository.reclaimStale).toHaveBeenCalledWith(
        'hot-data-fetch',
        new Date('2026-11-29T09:45:00.000Z'),
        now,
      );
      expect(repository.insertRunning).toHaveBeenCalledWith({
        id: expect.stringMatching(
          /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
        ),
        taskKey: 'hot-data-fetch',
        trigger: 'cron',
        actor: 'scheduler',
        startedAt: now,
      });
      // 必须先回收再抢占：否则超时记录会一直占着唯一索引
      expect(repository.reclaimStale.mock.invocationCallOrder[0]).toBeLessThan(
        repository.insertRunning.mock.invocationCallOrder[0],
      );
    });

    it('uses the per-task stale window and keeps the manual trigger fields', async () => {
      await service.startRun({
        taskKey: 'daily-brief',
        trigger: 'manual',
        actor: 'admin',
      });

      // 每日简报 staleAfterMinutes=30：10:00 - 30 分钟
      expect(repository.reclaimStale).toHaveBeenCalledWith(
        'daily-brief',
        new Date('2026-11-29T09:30:00.000Z'),
        now,
      );
      expect(repository.insertRunning).toHaveBeenCalledWith(
        expect.objectContaining({
          taskKey: 'daily-brief',
          trigger: 'manual',
          actor: 'admin',
        }),
      );
    });

    it('logs reclaimed stale records and still starts the run', async () => {
      repository.reclaimStale.mockResolvedValue(2);
      const warn = jest
        .spyOn((service as any).logger, 'warn')
        .mockImplementation(() => undefined);

      const run = await service.startRun({
        taskKey: 'news-brief',
        trigger: 'cron',
        actor: 'scheduler',
      });

      expect(run).not.toBeNull();
      expect(warn).toHaveBeenCalledWith(
        '回收 2 条超时的 新闻简报 执行记录（进程中断或超时）',
      );
      warn.mockRestore();
    });

    it('returns null when another run already holds the lock', async () => {
      repository.insertRunning.mockRejectedValue(new TaskRunConflictError());

      await expect(
        service.startRun({
          taskKey: 'hot-data-fetch',
          trigger: 'manual',
          actor: 'admin',
        }),
      ).resolves.toBeNull();
      expect(repository.reclaimStale).toHaveBeenCalledTimes(1);
    });

    it('rethrows unexpected storage errors instead of treating them as a conflict', async () => {
      repository.insertRunning.mockRejectedValue(new Error('mongo down'));

      await expect(
        service.startRun({
          taskKey: 'hot-data-fetch',
          trigger: 'cron',
          actor: 'scheduler',
        }),
      ).rejects.toThrow('mongo down');
    });
  });

  describe('finishRun', () => {
    it('computes durationMs from the record start time and writes the outcome', async () => {
      const run = buildRun({
        startedAt: new Date('2026-11-29T09:55:30.000Z'),
      });

      await service.finishRun(run, {
        status: 'success',
        summary: { briefDate: '2026-11-29' },
      });

      expect(repository.finish).toHaveBeenCalledWith('run-1', {
        status: 'success',
        finishedAt: now,
        durationMs: 270_000,
        summary: { briefDate: '2026-11-29' },
      });
    });

    it('omits absent summary/error and clamps a negative duration to zero', async () => {
      const run = buildRun({
        startedAt: new Date('2026-11-29T10:00:01.000Z'),
      });

      await service.finishRun(run, { status: 'failed', error: 'boom' });

      expect(repository.finish).toHaveBeenCalledWith('run-1', {
        status: 'failed',
        finishedAt: now,
        durationMs: 0,
        error: 'boom',
      });
      const [, payload] = repository.finish.mock.calls[0] as [
        string,
        Record<string, unknown>,
      ];
      expect(payload).not.toHaveProperty('summary');
    });

    it('warns when the record is no longer running', async () => {
      repository.finish.mockResolvedValue(null);
      const warn = jest
        .spyOn((service as any).logger, 'warn')
        .mockImplementation(() => undefined);

      await expect(
        service.finishRun(buildRun(), { status: 'success' }),
      ).resolves.toBeUndefined();

      expect(warn).toHaveBeenCalledWith(
        '执行记录 run-1（hot-data-fetch）已不在 running 状态，跳过收尾写入',
      );
      warn.mockRestore();
    });

    it('logs but never throws when the result write fails', async () => {
      repository.finish.mockRejectedValue(new Error('mongo down'));
      const error = jest
        .spyOn((service as any).logger, 'error')
        .mockImplementation(() => undefined);

      await expect(
        service.finishRun(buildRun(), { status: 'failed', error: 'boom' }),
      ).resolves.toBeUndefined();

      expect(error).toHaveBeenCalledWith(
        '写入任务执行结果失败（hot-data-fetch/run-1）: mongo down',
      );
      error.mockRestore();
    });
  });

  it('delegates list and latest-record queries to the repository', async () => {
    const run = buildRun();
    repository.list.mockResolvedValue({ items: [run], total: 1 });
    repository.findLatestByTaskKeys.mockResolvedValue(
      new Map([['hot-data-fetch', run]]),
    );
    repository.findRunning.mockResolvedValue(run);

    await expect(
      service.listRuns({ page: 2, limit: 10, status: 'running' }),
    ).resolves.toEqual({ items: [run], total: 1 });
    expect(repository.list).toHaveBeenCalledWith({
      page: 2,
      limit: 10,
      status: 'running',
    });

    await expect(
      service.findLatestByTaskKeys(['hot-data-fetch']),
    ).resolves.toBeInstanceOf(Map);
    expect(repository.findLatestByTaskKeys).toHaveBeenCalledWith([
      'hot-data-fetch',
    ]);

    await expect(service.findRunning('hot-data-fetch')).resolves.toBe(run);
    expect(repository.findRunning).toHaveBeenCalledWith('hot-data-fetch');
  });
});
