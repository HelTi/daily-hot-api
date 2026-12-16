import { CustomTasksDispatcherService } from './custom-tasks.dispatcher';

describe('CustomTasksDispatcherService', () => {
  it('does nothing when ADMIN_MODE=off', async () => {
    const customTaskRepo = {
      ensureIndexes: jest.fn(),
      findDueTasks: jest.fn(),
    };
    const dispatcher = new CustomTasksDispatcherService(
      { adminMode: 'off', isReady: () => true } as never,
      customTaskRepo as never,
      { ensureIndexes: jest.fn() } as never,
      { ensureIndexes: jest.fn() } as never,
      { executeRun: jest.fn() } as never,
    );

    dispatcher.onApplicationBootstrap();
    await expect(dispatcher.tick()).resolves.toBe(0);
    expect(customTaskRepo.findDueTasks).not.toHaveBeenCalled();
    dispatcher.onModuleDestroy();
  });

  it('atomically claims due tasks, advances nextRunAt to future slot, and executes', async () => {
    const dueAt = new Date('2026-12-15T00:30:00.000Z');
    const now = new Date('2026-12-16T01:00:00.000Z');
    const dueTask = {
      _id: 'ct-1',
      name: '每日科技精读',
      enabled: true,
      schedule: {
        plan: { frequency: 'daily', time: '08:30' },
        cronExpression: '30 8 * * *',
        timezone: 'Asia/Shanghai',
        nextRunAt: dueAt,
      },
    };
    const customTaskRepo = {
      ensureIndexes: jest.fn().mockResolvedValue(undefined),
      findDueTasks: jest.fn().mockResolvedValue([dueTask]),
      claimDueSlot: jest.fn().mockResolvedValue(dueTask),
    };
    const runDoc = { _id: 'run-1', taskId: 'ct-1', startedAt: now };
    const customTaskRunRepo = {
      ensureIndexes: jest.fn().mockResolvedValue(undefined),
      reclaimStale: jest.fn().mockResolvedValue(0),
      insertRunning: jest.fn().mockResolvedValue(runDoc),
    };
    const runner = { executeRun: jest.fn().mockResolvedValue(undefined) };

    const dispatcher = new CustomTasksDispatcherService(
      { adminMode: 'manage', isReady: () => true } as never,
      customTaskRepo as never,
      customTaskRunRepo as never,
      { ensureIndexes: jest.fn().mockResolvedValue(undefined) } as never,
      runner as never,
    );

    const dispatched = await dispatcher.tick(now);

    expect(dispatched).toBe(1);
    expect(customTaskRepo.claimDueSlot).toHaveBeenCalledWith(
      'ct-1',
      dueAt,
      expect.any(Date),
    );
    const [, , claimedNext] = customTaskRepo.claimDueSlot.mock.calls[0] as [
      string,
      Date,
      Date,
    ];
    expect(claimedNext.getTime()).toBeGreaterThan(now.getTime());
    expect(runner.executeRun).toHaveBeenCalledWith(dueTask, runDoc, {
      sendDelivery: true,
    });
  });
});
