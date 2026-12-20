import { BadRequestException, ConflictException, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob } from 'cron';
import type { AdminMode } from '../admin/contracts';
import type { TaskSchedule } from '../database/schemas/task-schedule.schema';
import { TaskSchedulesService } from './task-schedules.service';

interface Harness {
  service: TaskSchedulesService;
  registry: SchedulerRegistry;
  repository: { list: jest.Mock; save: jest.Mock };
}

const running: TaskSchedulesService[] = [];

afterEach(() => {
  for (const service of running.splice(0)) service.onModuleDestroy();
  jest.restoreAllMocks();
});

function record(
  key: string,
  revision: number,
  overrides: Partial<TaskSchedule> = {},
): TaskSchedule {
  return {
    _id: key,
    enabled: true,
    cronExpression: '0 * * * *',
    timezone: null,
    revision,
    ...overrides,
  };
}

function buildService(mode: AdminMode = 'manage'): Harness {
  const registry = new SchedulerRegistry();
  const repository = {
    list: jest.fn().mockResolvedValue([] as TaskSchedule[]),
    save: jest.fn(),
  };
  const connection = { on: jest.fn(), off: jest.fn() };
  const config = new ConfigService({ ADMIN_MODE: mode });
  const service = new TaskSchedulesService(
    registry,
    config,
    repository as never,
    connection as never,
  );
  service.register({
    key: 'hot-data-fetch',
    jobName: 'hot-data-fetch',
    baseline: {
      enabled: true,
      cronExpression: '0 */12 * * *',
      timezone: null,
    },
    run: () => Promise.resolve(),
  });
  service.register({
    key: 'daily-brief',
    jobName: 'daily-brief-generate',
    baseline: {
      enabled: true,
      cronExpression: '0 12 * * *',
      timezone: 'Asia/Shanghai',
    },
    run: () => Promise.resolve(),
  });
  running.push(service);
  return { service, registry, repository };
}

describe('TaskSchedulesService', () => {
  describe('启动与同步', () => {
    it('off 模式只应用启动值，不读库', async () => {
      const { service, registry, repository } = buildService('off');

      await service.onApplicationBootstrap();

      expect(repository.list).not.toHaveBeenCalled();
      expect(registry.getCronJobs().size).toBe(2);
      expect(registry.getCronJob('hot-data-fetch').cronTime.source).toBe(
        '0 */12 * * *',
      );
      expect(service.getStatus('hot-data-fetch')).toMatchObject({
        active: true,
        cronExpression: '0 */12 * * *',
        revision: 0,
        nextRunAt: expect.any(String) as unknown,
      });
    });

    it('首次加载失败时暂停全部调度，恢复后按存库配置重建', async () => {
      const { service, registry, repository } = buildService();
      repository.list.mockRejectedValueOnce(new Error('mongo down'));

      await service.onApplicationBootstrap();

      expect(registry.getCronJobs().size).toBe(0);
      expect(service.isEnabled('hot-data-fetch')).toBe(false);

      repository.list.mockResolvedValue([record('hot-data-fetch', 3)]);
      await service.refresh();

      expect(registry.getCronJobs().size).toBe(2);
      expect(registry.getCronJob('hot-data-fetch').cronTime.source).toBe(
        '0 * * * *',
      );
      expect(service.getStatus('hot-data-fetch')).toMatchObject({
        active: true,
        revision: 3,
      });
    });

    it('单条不兼容记录只影响该任务，其他任务继续应用', async () => {
      const errorLog = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const { service, registry, repository } = buildService();
      repository.list.mockResolvedValue([
        record('hot-data-fetch', 2, { cronExpression: '15 2 * * *' }),
        record('daily-brief', 5, { cronExpression: 'not-a-cron' }),
      ]);

      await service.onApplicationBootstrap();

      // 正常记录照常生效。
      expect(registry.getCronJob('hot-data-fetch').cronTime.source).toBe(
        '15 2 * * *',
      );
      // 坏记录退回启动默认值，任务不会静默停摆；revision 仍指向库里
      // 那条坏记录，后台保存新计划时可据此覆盖它。
      expect(registry.getCronJob('daily-brief-generate').cronTime.source).toBe(
        '0 12 * * *',
      );
      expect(service.getStatus('daily-brief')).toMatchObject({
        active: true,
        revision: 5,
        cronExpression: '0 12 * * *',
        timezone: 'Asia/Shanghai',
      });
      expect(errorLog).toHaveBeenCalledTimes(1);
      expect(errorLog).toHaveBeenCalledWith(
        expect.stringContaining('daily-brief'),
      );
    });

    it('已生效的计划遇到不兼容记录时保留上一份，不打断当前 Cron', async () => {
      const errorLog = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
      const { service, registry, repository } = buildService();
      repository.list.mockResolvedValue([
        record('hot-data-fetch', 1, { cronExpression: '0 1 * * *' }),
        record('daily-brief', 1),
      ]);
      await service.onApplicationBootstrap();

      repository.list.mockResolvedValue([
        record('hot-data-fetch', 2, { cronExpression: '0 2 * * *' }),
        record('daily-brief', 2, { timezone: 'Not/AZone' }),
      ]);
      await service.refresh();

      expect(registry.getCronJob('hot-data-fetch').cronTime.source).toBe(
        '0 2 * * *',
      );
      expect(registry.getCronJob('daily-brief-generate').cronTime.source).toBe(
        '0 * * * *',
      );
      // revision 指向库里的新记录，但实际运行仍是上一份可用的计划。
      expect(service.getStatus('daily-brief')).toMatchObject({ revision: 2 });
      expect(registry.getCronJob('daily-brief-generate').cronTime.source).toBe(
        '0 * * * *',
      );
      expect(errorLog).toHaveBeenCalledWith(
        expect.stringContaining('继续使用之前已生效的计划'),
      );
    });

    it('创建 CronJob 失败的下一轮同步会重试，不会静默停用', async () => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { service, registry } = buildService();
      // 模拟同名 CronJob 已被别的路径占用。
      const foreign = new CronJob('0 0 * * *', () => undefined, null, false);
      registry.addCronJob('hot-data-fetch', foreign);

      await service.onApplicationBootstrap();

      expect(service.getStatus('hot-data-fetch')).toMatchObject({
        active: false,
        cronJobExists: false,
      });
      expect(registry.getCronJob('daily-brief-generate')).toBeDefined();

      registry.deleteCronJob('hot-data-fetch');
      await service.refresh();

      expect(registry.getCronJob('hot-data-fetch')).not.toBe(foreign);
      expect(service.getStatus('hot-data-fetch')).toMatchObject({
        active: true,
        nextRunAt: expect.any(String) as unknown,
      });
    });

    it('读取失败原因不变时只告警一次，恢复后重新告警', async () => {
      const warnLog = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      const { service, repository } = buildService();
      repository.list.mockRejectedValue(new Error('mongo down'));

      await service.onApplicationBootstrap();
      await service.refresh();
      expect(warnLog).toHaveBeenCalledTimes(1);

      repository.list.mockResolvedValue([]);
      await service.refresh();
      repository.list.mockRejectedValue(new Error('mongo down'));
      await service.refresh();
      expect(warnLog).toHaveBeenCalledTimes(2);
    });
  });

  describe('保存计划', () => {
    it('只切换开关时继承已有 Cron 与时区', async () => {
      const { service, registry, repository } = buildService();
      repository.list.mockResolvedValue([
        record('hot-data-fetch', 3, {
          cronExpression: '0 9,17 * * *',
          timezone: 'Asia/Shanghai',
        }),
      ]);
      repository.save.mockResolvedValue(
        record('hot-data-fetch', 4, {
          enabled: false,
          cronExpression: '0 9,17 * * *',
          timezone: 'Asia/Shanghai',
        }),
      );
      await service.onApplicationBootstrap();
      expect(registry.doesExist('cron', 'hot-data-fetch')).toBe(true);

      const saved = await service.update('hot-data-fetch', {
        baseRevision: 3,
        enabled: false,
      });

      expect(repository.save).toHaveBeenCalledWith('hot-data-fetch', 3, {
        enabled: false,
        cronExpression: '0 9,17 * * *',
        timezone: 'Asia/Shanghai',
        notifications: {
          onSuccess: false,
          onFailure: true,
          channels: [],
          includeManual: false,
        },
      });
      expect(saved).toEqual({
        enabled: false,
        cronExpression: '0 9,17 * * *',
        timezone: 'Asia/Shanghai',
        notifications: {
          onSuccess: false,
          onFailure: true,
          channels: [],
          includeManual: false,
        },
        revision: 4,
      });
      expect(registry.doesExist('cron', 'hot-data-fetch')).toBe(false);
    });

    it('提交结构化计划时编译 Cron、清空继承时区并立即重建', async () => {
      const { service, registry, repository } = buildService();
      repository.save.mockResolvedValue(
        record('hot-data-fetch', 1, {
          cronExpression: '30 8 * * 1,3,5',
        }),
      );
      await service.onApplicationBootstrap();

      const saved = await service.update('hot-data-fetch', {
        baseRevision: 0,
        enabled: true,
        plan: { frequency: 'weekly', daysOfWeek: [1, 3, 5], time: '08:30' },
      });

      expect(repository.save).toHaveBeenCalledWith('hot-data-fetch', 0, {
        enabled: true,
        cronExpression: '30 8 * * 1,3,5',
        timezone: null,
        notifications: {
          onSuccess: false,
          onFailure: true,
          channels: [],
          includeManual: false,
        },
      });
      expect(saved.revision).toBe(1);
      expect(registry.getCronJob('hot-data-fetch').cronTime.source).toBe(
        '30 8 * * 1,3,5',
      );
    });

    it('不兼容记录可用新计划覆盖，恢复后立即按新计划重建', async () => {
      jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
      const { service, registry, repository } = buildService();
      repository.list.mockResolvedValue([
        record('hot-data-fetch', 6, { cronExpression: 'not-a-cron' }),
      ]);
      repository.save.mockResolvedValue(
        record('hot-data-fetch', 7, { cronExpression: '0 8 * * *' }),
      );
      await service.onApplicationBootstrap();
      expect(service.getStatus('hot-data-fetch')).toMatchObject({
        revision: 6,
        cronExpression: '0 */12 * * *',
      });

      await service.update('hot-data-fetch', {
        baseRevision: 6,
        enabled: true,
        plan: { frequency: 'daily', time: '08:00' },
      });

      expect(repository.save).toHaveBeenCalledWith('hot-data-fetch', 6, {
        enabled: true,
        cronExpression: '0 8 * * *',
        timezone: null,
        notifications: {
          onSuccess: false,
          onFailure: true,
          channels: [],
          includeManual: false,
        },
      });
      expect(registry.getCronJob('hot-data-fetch').cronTime.source).toBe(
        '0 8 * * *',
      );
    });

    it('编辑者版本落后时返回 409 与当前版本，不写库', async () => {
      const { service, repository } = buildService();
      repository.list.mockResolvedValue([record('hot-data-fetch', 2)]);
      repository.save.mockResolvedValue(null);
      await service.onApplicationBootstrap();

      await expect(
        service.update('hot-data-fetch', { baseRevision: 1, enabled: false }),
      ).rejects.toMatchObject({
        response: { code: 'revision_conflict', currentRevision: 2 },
      });
      expect(repository.save).not.toHaveBeenCalled();

      await expect(
        service.update('hot-data-fetch', {
          baseRevision: 2,
          enabled: false,
          plan: { frequency: 'daily', time: '09:00' },
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('停用任务允许保留不可执行的旧 Cron，避免无法改回可用状态', async () => {
      const { service, registry, repository } = buildService();
      repository.list.mockResolvedValue([
        record('hot-data-fetch', 7, {
          enabled: false,
          cronExpression: 'not-a-cron',
        }),
      ]);
      repository.save.mockResolvedValue(
        record('hot-data-fetch', 8, {
          enabled: false,
          cronExpression: 'not-a-cron',
        }),
      );
      await service.onApplicationBootstrap();

      expect(service.getStatus('hot-data-fetch')).toMatchObject({
        enabled: false,
        active: false,
        cronExpression: 'not-a-cron',
      });

      const saved = await service.update('hot-data-fetch', {
        baseRevision: 7,
        enabled: false,
      });

      expect(saved.enabled).toBe(false);
      expect(registry.doesExist('cron', 'hot-data-fetch')).toBe(false);
    });

    it('预览计划返回下次执行时间，非法计划返回 400', () => {
      const { service } = buildService();

      expect(
        service.preview({ frequency: 'daily', time: '12:00' }).nextRunAt,
      ).toEqual(expect.any(String) as unknown);
      expect(() =>
        service.preview({ frequency: 'minutes', interval: 7 }),
      ).toThrow(BadRequestException);
    });

    it('支持单独更新通知策略、保留原计划与时区并校验非法渠道参数', async () => {
      const { service, repository } = buildService();
      repository.list.mockResolvedValue([
        record('hot-data-fetch', 2, {
          cronExpression: '0 9 * * *',
          timezone: 'Asia/Shanghai',
        }),
      ]);
      const nextNotifications = {
        onSuccess: true,
        onFailure: true,
        channels: ['feishu', 'email'] as Array<'feishu' | 'email'>,
        includeManual: true,
      };
      repository.save.mockResolvedValue(
        record('hot-data-fetch', 3, {
          cronExpression: '0 9 * * *',
          timezone: 'Asia/Shanghai',
          notifications: nextNotifications,
        }),
      );
      await service.onApplicationBootstrap();

      // 旧记录缺少 notifications 字段时自动补齐默认值
      expect(service.getNotificationSettings('hot-data-fetch')).toEqual({
        onSuccess: false,
        onFailure: true,
        channels: [],
        includeManual: false,
      });

      const saved = await service.update('hot-data-fetch', {
        baseRevision: 2,
        enabled: true,
        notifications: {
          onSuccess: true,
          onFailure: true,
          channels: ['feishu', 'email', 'feishu'],
          includeManual: true,
        },
      });

      expect(repository.save).toHaveBeenCalledWith('hot-data-fetch', 2, {
        enabled: true,
        cronExpression: '0 9 * * *',
        timezone: 'Asia/Shanghai',
        notifications: nextNotifications,
      });
      expect(saved.notifications).toEqual(nextNotifications);
      expect(service.getNotificationSettings('hot-data-fetch')).toEqual(
        nextNotifications,
      );

      // 返回副本，外部修改不污染内部状态
      const copy = service.getNotificationSettings('hot-data-fetch');
      copy.channels.push('webhook');
      expect(
        service.getNotificationSettings('hot-data-fetch').channels,
      ).toEqual(['feishu', 'email']);

      await expect(
        service.update('hot-data-fetch', {
          baseRevision: 3,
          enabled: true,
          notifications: {
            onSuccess: true,
            onFailure: true,
            channels: ['invalid-channel' as never],
            includeManual: false,
          },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('状态', () => {
    it('停用后 nextRunAt 为 null，启用时来自真实 CronJob', async () => {
      const { service, registry } = buildService();
      await service.onApplicationBootstrap();

      expect(service.getStatus('hot-data-fetch')).toMatchObject({
        active: true,
        cronJobExists: true,
        nextRunAt: expect.any(String) as unknown,
      });

      service.setEnabled('hot-data-fetch', false);

      expect(registry.doesExist('cron', 'hot-data-fetch')).toBe(false);
      expect(service.getStatus('hot-data-fetch')).toMatchObject({
        active: false,
        cronJobExists: false,
        nextRunAt: null,
        enabled: false,
      });
      expect(service.isEnabled('hot-data-fetch')).toBe(false);
    });
  });
});
