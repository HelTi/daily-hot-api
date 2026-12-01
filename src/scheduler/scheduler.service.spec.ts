import { ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { SchedulerService } from './scheduler.service';
import { TaskRunRecord } from '../database/repositories/task-run.repository';
import { TaskSchedulesService } from '../task-schedules/task-schedules.service';

const buildRun = (overrides: Partial<TaskRunRecord> = {}): TaskRunRecord => ({
  id: 'run-1',
  taskKey: 'hot-data-fetch',
  trigger: 'cron',
  status: 'running',
  startedAt: new Date('2026-11-29T00:00:00.000Z'),
  ...overrides,
});

describe('SchedulerService', () => {
  const now = Date.now();
  let schedules: TaskSchedulesService;

  afterEach(() => schedules.onModuleDestroy());

  /**
   * 统一的构造入口：registry/config/来源配置都给出可用默认值，
   * 只把每个用例真正关心的 taskRuns 与 executeBatch 暴露出来。
   */
  const buildService = async (options: {
    executeBatch: jest.Mock;
    startRun?: jest.Mock;
    finishRun?: jest.Mock;
    runtimeReady?: boolean;
    autoStart?: boolean;
    enabledConfigs?: Array<Record<string, unknown>>;
    getAllSources?: () => string[];
  }) => {
    const registry = new SchedulerRegistry();
    const config = new ConfigService({
      ADMIN_MODE: 'off',
      SCHEDULER_AUTO_START: options.autoStart ?? false,
      SCHEDULER_CRON_EXPRESSION: '0 */12 * * *',
      IGNORE_SAVE_SOURCES: 'ignored',
    });
    schedules = new TaskSchedulesService(
      registry,
      config,
      {} as never,
      {} as never,
    );
    const startRun =
      options.startRun ?? jest.fn().mockResolvedValue(buildRun());
    const finishRun =
      options.finishRun ?? jest.fn().mockResolvedValue(undefined);
    const service = new SchedulerService(
      registry,
      config,
      {
        isReady: () => options.runtimeReady ?? true,
        requireSnapshot: () => {
          if (options.runtimeReady === false) {
            throw new ServiceUnavailableException('运行时配置尚未就绪');
          }
          return {};
        },
      } as never,
      {
        getAllSources: options.getAllSources ?? (() => ['due', 'new']),
      } as never,
      {
        initializeConfigs: jest.fn().mockResolvedValue(undefined),
        findEnabled: jest.fn().mockResolvedValue(
          options.enabledConfigs ?? [
            {
              source: 'fresh',
              interval: 30,
              lastFetchAt: new Date(now - 1_000),
            },
            {
              source: 'due',
              interval: 30,
              lastFetchAt: new Date(now - 31 * 60_000),
            },
            { source: 'new', interval: 30 },
            { source: 'ignored', interval: 30 },
          ],
        ),
      } as never,
      { executeBatch: options.executeBatch } as never,
      { startRun, finishRun } as never,
      schedules,
    );
    await service.onModuleInit();
    await schedules.onApplicationBootstrap();
    return { service, startRun, finishRun };
  };

  it('fetches only due sources on cron and keeps runtime state on reconfigure', async () => {
    const executeBatch = jest.fn().mockResolvedValue([]);
    const { service, startRun, finishRun } = await buildService({
      executeBatch,
    });

    service.start();
    service.reconfigureCron();
    expect(service.getStatus().schedulerEnabled).toBe(true);
    await service.handleCron();
    expect(executeBatch).toHaveBeenCalledWith(['due', 'new']);
    // 每次 Cron 执行都写一条执行记录：执行前抢占、成功收尾
    expect(startRun).toHaveBeenCalledWith({
      taskKey: 'hot-data-fetch',
      trigger: 'cron',
      actor: 'scheduler',
    });
    expect(finishRun).toHaveBeenCalledWith(
      expect.objectContaining({
        id: 'run-1',
        taskKey: 'hot-data-fetch',
      }),
      {
        status: 'success',
        summary: {
          sourceCount: 2,
          succeeded: 0,
          failed: 0,
          failedSources: [],
        },
      },
    );
    service.stop();
  });

  it('returns a run ID before a manual fetch completes', async () => {
    let finish: (value: unknown) => void = () => undefined;
    const executeBatch = jest.fn(
      () => new Promise((resolve) => (finish = resolve)),
    );
    const { service } = await buildService({
      executeBatch,
      getAllSources: () => ['demo'],
    });

    const run = await service.triggerFetch('demo');
    expect(run.runId).toEqual(expect.any(String));
    expect(service.getRun(run.runId).status).toBe('running');
    expect(executeBatch).toHaveBeenCalledWith(['demo']);

    finish([
      { sourceName: 'demo', success: true, items: [{ title: 'secret' }] },
    ]);
    await new Promise((resolve) => setImmediate(resolve));
    expect(service.getRun(run.runId)).toMatchObject({
      status: 'completed',
      results: [{ sourceName: 'demo', success: true }],
    });
    expect(service.getRun(run.runId).results?.[0]).not.toHaveProperty('items');
  });

  it('skips cron and returns 503 on manual trigger while settings are not ready', async () => {
    const executeBatch = jest.fn().mockResolvedValue([]);
    const { service, startRun } = await buildService({
      executeBatch,
      runtimeReady: false,
      autoStart: true,
      getAllSources: () => ['demo'],
    });
    const warn = jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);

    await service.handleCron();
    expect(warn).toHaveBeenCalledWith('运行时配置未就绪，跳过本次热榜抓取');
    expect(startRun).not.toHaveBeenCalled();
    expect(executeBatch).not.toHaveBeenCalled();

    // 手动触发是 HTTP 路径：必须在来源校验之前返回 503
    await expect(service.triggerFetch('demo')).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(executeBatch).not.toHaveBeenCalled();
  });

  it('does not start fetching when the scheduler is disabled', async () => {
    const executeBatch = jest.fn().mockResolvedValue([]);
    const { service, startRun } = await buildService({ executeBatch });

    await service.handleCron();

    expect(startRun).not.toHaveBeenCalled();
    expect(executeBatch).not.toHaveBeenCalled();
  });

  it('marks the cron run as failed when the fetch batch throws', async () => {
    const executeBatch = jest.fn().mockRejectedValue(new Error('batch failed'));
    const { service, startRun, finishRun } = await buildService({
      executeBatch,
      autoStart: true,
    });
    const error = jest
      .spyOn((service as any).logger, 'error')
      .mockImplementation(() => undefined);

    await service.handleCron();

    expect(startRun).toHaveBeenCalledTimes(1);
    expect(finishRun).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'run-1' }),
      { status: 'failed', error: 'batch failed' },
    );
    // 失败也要复位进程内的运行标记，否则下一次调度会被跳过
    expect(service.getStatus().isRunning).toBe(false);
    expect(error).toHaveBeenCalledWith(
      'Error in scheduled task:',
      expect.any(Error),
    );
  });

  it('skips the cron round when another instance holds the running lock', async () => {
    const executeBatch = jest.fn().mockResolvedValue([]);
    const startRun = jest.fn().mockResolvedValue(null);
    const { service, finishRun } = await buildService({
      executeBatch,
      startRun,
      autoStart: true,
    });
    const warn = jest
      .spyOn((service as any).logger, 'warn')
      .mockImplementation(() => undefined);

    await service.handleCron();

    expect(executeBatch).not.toHaveBeenCalled();
    expect(finishRun).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith('已有热榜抓取任务在执行，跳过本轮调度');
  });

  it('does not start fetching when the run record cannot be written', async () => {
    const executeBatch = jest.fn().mockResolvedValue([]);
    const startRun = jest.fn().mockRejectedValue(new Error('mongo down'));
    const { service, finishRun } = await buildService({
      executeBatch,
      startRun,
      autoStart: true,
    });
    const error = jest
      .spyOn((service as any).logger, 'error')
      .mockImplementation(() => undefined);

    await service.handleCron();

    expect(executeBatch).not.toHaveBeenCalled();
    expect(finishRun).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith('记录热榜抓取任务失败: mongo down');
  });
});
