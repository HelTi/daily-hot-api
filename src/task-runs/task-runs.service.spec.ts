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
    findPreviousTerminal: jest.fn(),
    upsertTerminalAudit: jest.fn(),
  };
  const notifications = {
    notifyTaskFailure: jest.fn(),
  };
  const service = new TaskRunsService(
    repository as never,
    notifications as never,
  );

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
    repository.findPreviousTerminal.mockResolvedValue(null);
    repository.upsertTerminalAudit.mockResolvedValue(true);
    notifications.notifyTaskFailure.mockReset();
    notifications.notifyTaskFailure.mockResolvedValue(undefined);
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
      expect(notifications.notifyTaskFailure).toHaveBeenCalledWith(
        expect.objectContaining({
          taskKey: 'hot-data-fetch',
          taskLabel: '热榜抓取',
          runId: 'run-1',
          trigger: 'cron',
          error: 'boom',
        }),
      );
    });

    it('notifies on failed cron runs with resolved taskLabel and skips manual/success/stale runs', async () => {
      const cronRun = buildRun({
        id: 'cron-fail-1',
        taskKey: 'daily-brief',
        trigger: 'cron',
        startedAt: new Date('2026-11-29T09:58:00.000Z'),
      });
      await service.finishRun(cronRun, {
        status: 'failed',
        error: 'OpenAI timeout',
        summary: { briefDate: '2026-11-29' },
      });
      expect(notifications.notifyTaskFailure).toHaveBeenCalledTimes(1);
      expect(notifications.notifyTaskFailure).toHaveBeenCalledWith({
        taskKey: 'daily-brief',
        taskLabel: '每日简报',
        runId: 'cron-fail-1',
        trigger: 'cron',
        startedAt: cronRun.startedAt,
        finishedAt: now,
        durationMs: 120_000,
        error: 'OpenAI timeout',
        summary: { briefDate: '2026-11-29' },
      });

      notifications.notifyTaskFailure.mockClear();

      // 手动触发失败不发邮件
      await service.finishRun(buildRun({ trigger: 'manual' }), {
        status: 'failed',
        error: 'manual error',
      });
      // 成功任务不发邮件
      await service.finishRun(buildRun({ trigger: 'cron' }), {
        status: 'success',
      });
      // 记录已不在 running 状态（repository.finish 返回 null）不发重复邮件
      repository.finish.mockResolvedValueOnce(null);
      const warn = jest
        .spyOn((service as any).logger, 'warn')
        .mockImplementation(() => undefined);
      await service.finishRun(buildRun({ trigger: 'cron' }), {
        status: 'failed',
        error: 'stale',
      });
      warn.mockRestore();

      expect(notifications.notifyTaskFailure).not.toHaveBeenCalled();
    });

    it('respects per-task notification policy for success, failure, channels, and manual runs', async () => {
      const customNotifications = {
        notifyTaskFailure: jest.fn().mockResolvedValue(undefined),
        notifyTaskSuccess: jest.fn().mockResolvedValue(undefined),
      };
      const taskSchedules = {
        getNotificationSettings: jest.fn(),
      };
      const policyService = new TaskRunsService(
        repository as never,
        customNotifications as never,
        taskSchedules as never,
      );

      // 开启成功推送 + 指定渠道
      taskSchedules.getNotificationSettings.mockReturnValue({
        onSuccess: true,
        onFailure: true,
        channels: ['feishu'],
        includeManual: false,
      });
      await policyService.finishRun(
        buildRun({ id: 'cron-ok-1', trigger: 'cron' }),
        { status: 'success', summary: { succeeded: 10 } },
      );
      expect(customNotifications.notifyTaskSuccess).toHaveBeenCalledWith({
        taskKey: 'hot-data-fetch',
        taskLabel: '热榜抓取',
        runId: 'cron-ok-1',
        trigger: 'cron',
        startedAt: new Date('2026-11-29T09:59:00.000Z'),
        finishedAt: now,
        durationMs: 60_000,
        summary: { succeeded: 10 },
        channels: ['feishu'],
      });

      // includeManual=false 时手动触发成功/失败都不推送
      customNotifications.notifyTaskSuccess.mockClear();
      await policyService.finishRun(
        buildRun({ id: 'manual-ok-1', trigger: 'manual' }),
        { status: 'success' },
      );
      await policyService.finishRun(
        buildRun({ id: 'manual-fail-1', trigger: 'manual' }),
        { status: 'failed', error: 'err' },
      );
      expect(customNotifications.notifyTaskSuccess).not.toHaveBeenCalled();
      expect(customNotifications.notifyTaskFailure).not.toHaveBeenCalled();

      // 关闭失败告警 + 开启手动触发推送
      taskSchedules.getNotificationSettings.mockReturnValue({
        onSuccess: true,
        onFailure: false,
        channels: ['email', 'webhook'],
        includeManual: true,
      });
      await policyService.finishRun(
        buildRun({ id: 'cron-fail-muted', trigger: 'cron' }),
        { status: 'failed', error: 'muted' },
      );
      expect(customNotifications.notifyTaskFailure).not.toHaveBeenCalled();

      await policyService.finishRun(
        buildRun({ id: 'manual-ok-2', trigger: 'manual' }),
        { status: 'success' },
      );
      expect(customNotifications.notifyTaskSuccess).toHaveBeenCalledWith(
        expect.objectContaining({
          runId: 'manual-ok-2',
          trigger: 'manual',
          channels: ['email', 'webhook'],
        }),
      );
    });

    it('notifies only once on consecutive x-posts-sync failures until a subsequent run succeeds', async () => {
      // 首次失败（无历史记录）：正常发送失败告警
      repository.findPreviousTerminal.mockResolvedValueOnce(null);
      await service.finishRun(
        buildRun({
          id: 'x-fail-1',
          taskKey: 'x-posts-sync',
          trigger: 'cron',
        }),
        {
          status: 'failed',
          error: '本批 X 账号同步未完成：SocialData 余额不足',
          summary: { stopReason: 'x_provider_balance' },
        },
      );
      expect(repository.findPreviousTerminal).toHaveBeenCalledWith(
        'x-posts-sync',
        'x-fail-1',
        { includeManualFailures: false },
      );
      expect(notifications.notifyTaskFailure).toHaveBeenCalledTimes(1);

      notifications.notifyTaskFailure.mockClear();

      // 连续第二次失败（上一次已结束记录仍为 failed）：跳过重复告警
      repository.findPreviousTerminal.mockResolvedValueOnce(
        buildRun({
          id: 'x-fail-1',
          taskKey: 'x-posts-sync',
          trigger: 'cron',
          status: 'failed',
        }),
      );
      await service.finishRun(
        buildRun({
          id: 'x-fail-2',
          taskKey: 'x-posts-sync',
          trigger: 'cron',
        }),
        {
          status: 'failed',
          error: '本批 X 账号同步未完成：SocialData 余额不足',
          summary: { stopReason: 'x_provider_balance' },
        },
      );
      expect(notifications.notifyTaskFailure).not.toHaveBeenCalled();

      // 中间成功恢复后再次失败（上一次已结束记录为 success）：重新发送一次告警
      repository.findPreviousTerminal.mockResolvedValueOnce(
        buildRun({
          id: 'x-ok-1',
          taskKey: 'x-posts-sync',
          trigger: 'manual',
          status: 'success',
        }),
      );
      await service.finishRun(
        buildRun({
          id: 'x-fail-3',
          taskKey: 'x-posts-sync',
          trigger: 'cron',
        }),
        {
          status: 'failed',
          error: '本批 X 账号同步未完成：SocialData 请求超时',
        },
      );
      expect(notifications.notifyTaskFailure).toHaveBeenCalledTimes(1);
    });

    it('falls back to notifying when checking previous terminal run fails', async () => {
      repository.findPreviousTerminal.mockRejectedValueOnce(
        new Error('mongo read error'),
      );
      const warn = jest
        .spyOn((service as any).logger, 'warn')
        .mockImplementation(() => undefined);

      await service.finishRun(
        buildRun({
          id: 'x-fail-db-err',
          taskKey: 'x-posts-sync',
          trigger: 'cron',
        }),
        {
          status: 'failed',
          error: '本批 X 账号同步未完成：SocialData 余额不足',
        },
      );

      expect(warn).toHaveBeenCalledWith(
        expect.stringContaining('查询定时任务 x-posts-sync 上次执行状态失败'),
      );
      expect(notifications.notifyTaskFailure).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });

    it('forwards includeManual policy when suppressing consecutive x-posts-sync failures', async () => {
      const taskSchedules = {
        getNotificationSettings: jest.fn().mockReturnValue({
          onSuccess: false,
          onFailure: true,
          channels: [],
          includeManual: true,
        }),
      };
      const policyService = new TaskRunsService(
        repository as never,
        notifications as never,
        taskSchedules as never,
      );
      repository.findPreviousTerminal.mockResolvedValueOnce(
        buildRun({
          id: 'x-manual-fail-1',
          taskKey: 'x-posts-sync',
          trigger: 'manual',
          status: 'failed',
        }),
      );

      await policyService.finishRun(
        buildRun({
          id: 'x-cron-fail-2',
          taskKey: 'x-posts-sync',
          trigger: 'cron',
        }),
        { status: 'failed', error: 'still broken' },
      );

      expect(repository.findPreviousTerminal).toHaveBeenCalledWith(
        'x-posts-sync',
        'x-cron-fail-2',
        { includeManualFailures: true },
      );
      expect(notifications.notifyTaskFailure).not.toHaveBeenCalled();
    });
  });

  describe('recordWorkflowTerminalAudit', () => {
    it('notifies when a cron workflow audit fails and is newly written', async () => {
      const result = await service.recordWorkflowTerminalAudit(
        {
          id: 'wf-run-1',
          taskKey: 'workflow/wf-1',
          trigger: 'cron',
          status: 'failed',
          startedAt: new Date('2026-11-29T09:59:00.000Z'),
          finishedAt: now,
          durationMs: 60_000,
          actor: 'scheduler',
          attemptSeq: 1,
          summary: { workflowName: 'AI 早报' },
          error: 'model error',
        },
        now,
      );

      expect(result).toBe('written');
      expect(notifications.notifyTaskFailure).toHaveBeenCalledWith(
        expect.objectContaining({
          taskKey: 'workflow/wf-1',
          taskLabel: 'AI 早报',
          runId: 'wf-run-1',
          trigger: 'cron',
          error: 'model error',
        }),
      );
    });

    it('skips notification for manual, success, stale_skipped, or expired workflow audits', async () => {
      await service.recordWorkflowTerminalAudit(
        {
          id: 'wf-run-2',
          taskKey: 'workflow/wf-1',
          trigger: 'manual',
          status: 'failed',
          startedAt: new Date('2026-11-29T09:59:00.000Z'),
          finishedAt: now,
          durationMs: 60_000,
          actor: 'admin',
          attemptSeq: 1,
          summary: {},
          error: 'err',
        },
        now,
      );
      await service.recordWorkflowTerminalAudit(
        {
          id: 'wf-run-3',
          taskKey: 'workflow/wf-1',
          trigger: 'cron',
          status: 'success',
          startedAt: new Date('2026-11-29T09:59:00.000Z'),
          finishedAt: now,
          durationMs: 60_000,
          actor: 'scheduler',
          attemptSeq: 1,
          summary: {},
        },
        now,
      );
      repository.upsertTerminalAudit.mockResolvedValueOnce(false);
      await service.recordWorkflowTerminalAudit(
        {
          id: 'wf-run-4',
          taskKey: 'workflow/wf-1',
          trigger: 'cron',
          status: 'failed',
          startedAt: new Date('2026-11-29T09:59:00.000Z'),
          finishedAt: now,
          durationMs: 60_000,
          actor: 'scheduler',
          attemptSeq: 1,
          summary: {},
          error: 'stale',
        },
        now,
      );
      await service.recordWorkflowTerminalAudit(
        {
          id: 'wf-run-5',
          taskKey: 'workflow/wf-1',
          trigger: 'cron',
          status: 'failed',
          startedAt: new Date('2026-10-01T00:00:00.000Z'),
          finishedAt: new Date('2026-10-01T00:01:00.000Z'),
          durationMs: 60_000,
          actor: 'scheduler',
          attemptSeq: 1,
          summary: {},
          error: 'expired',
        },
        now,
      );

      expect(notifications.notifyTaskFailure).not.toHaveBeenCalled();
    });
  });

  describe('recordCustomTaskTerminalAudit', () => {
    it('notifies when a cron custom task audit fails and skips manual/success', async () => {
      const result = await service.recordCustomTaskTerminalAudit(
        {
          id: 'ct-run-1',
          taskKey: 'custom-task/ct-1',
          trigger: 'cron',
          status: 'failed',
          startedAt: new Date('2026-11-29T09:59:00.000Z'),
          finishedAt: now,
          durationMs: 60_000,
          actor: 'scheduler',
          attemptSeq: 1,
          summary: { customTaskName: '每日科技精读' },
          error: 'AI timeout',
        },
        now,
      );

      expect(result).toBe('written');
      expect(notifications.notifyTaskFailure).toHaveBeenCalledWith(
        expect.objectContaining({
          taskKey: 'custom-task/ct-1',
          taskLabel: '每日科技精读',
          runId: 'ct-run-1',
          trigger: 'cron',
          error: 'AI timeout',
        }),
      );

      notifications.notifyTaskFailure.mockClear();

      await service.recordCustomTaskTerminalAudit(
        {
          id: 'ct-run-2',
          taskKey: 'custom-task/ct-1',
          trigger: 'manual',
          status: 'failed',
          startedAt: new Date('2026-11-29T09:59:00.000Z'),
          finishedAt: now,
          durationMs: 60_000,
          actor: 'admin',
          attemptSeq: 1,
          summary: { customTaskName: '每日科技精读' },
          error: 'manual fail',
        },
        now,
      );
      expect(notifications.notifyTaskFailure).not.toHaveBeenCalled();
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
