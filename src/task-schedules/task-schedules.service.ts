import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectConnection } from '@nestjs/mongoose';
import { SchedulerRegistry } from '@nestjs/schedule';
import { CronJob, CronTime } from 'cron';
import { Connection } from 'mongoose';
import type {
  AdminMode,
  AdminTaskSchedule,
  AdminTaskSchedulePatch,
  AdminTaskSchedulePreview,
  TaskSchedulePlan,
  TaskScheduleSettings,
} from '../admin/contracts';
import { TaskScheduleRepository } from '../database/repositories/task-schedule.repository';
import type { TaskSchedule } from '../database/schemas/task-schedule.schema';
import type { ScheduledTaskKey } from '../task-runs/task.registry';
import { computeNextRunAt } from './cron-next-run';
import { compileSchedulePlan } from './task-schedule-plan';

const REFRESH_INTERVAL_MS = 15_000;

interface TaskRegistration {
  key: ScheduledTaskKey;
  jobName: string;
  baseline: TaskScheduleSettings;
  run: () => Promise<void>;
  available?: () => boolean;
}

interface RegisteredTask extends TaskRegistration {
  settings: TaskScheduleSettings;
  stored?: TaskSchedule;
  job?: CronJob;
}

export interface TaskScheduleStatus extends AdminTaskSchedule {
  active: boolean;
  cronJobExists: boolean;
  nextRunAt: string | null;
}

@Injectable()
export class TaskSchedulesService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  readonly serverTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  private readonly logger = new Logger(TaskSchedulesService.name);
  private readonly mode: AdminMode;
  private readonly tasks = new Map<ScheduledTaskKey, RegisteredTask>();
  private ready = false;
  private closed = false;
  private timer?: NodeJS.Timeout;
  private refreshing?: Promise<void>;
  private pending = Promise.resolve();
  private readonly onConnected = () => void this.refresh();

  constructor(
    private readonly registry: SchedulerRegistry,
    config: ConfigService,
    private readonly repository: TaskScheduleRepository,
    @InjectConnection() private readonly connection: Connection,
  ) {
    this.mode = config.getOrThrow<AdminMode>('ADMIN_MODE');
  }

  register(registration: TaskRegistration): void {
    if (this.tasks.has(registration.key)) {
      throw new Error(`重复注册定时任务 ${registration.key}`);
    }
    this.tasks.set(registration.key, {
      ...registration,
      settings: registration.baseline,
    });
  }

  async onApplicationBootstrap(): Promise<void> {
    if (this.mode === 'off') {
      this.applyOverrides([]);
      return;
    }
    this.connection.on('connected', this.onConnected);
    await this.refresh();
    if (this.closed) return;
    this.timer = setInterval(this.onConnected, REFRESH_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    this.closed = true;
    clearInterval(this.timer);
    if (this.mode !== 'off') this.connection.off('connected', this.onConnected);
    for (const task of this.tasks.values()) this.stopJob(task);
  }

  getStatus(key: ScheduledTaskKey): TaskScheduleStatus {
    const task = this.getTask(key);
    const nextRunAt =
      task.job?.isActive && task.available?.() !== false
        ? task.job.nextDate().toJSDate().toISOString()
        : null;
    return {
      ...task.settings,
      revision: task.stored?.revision ?? 0,
      active: nextRunAt !== null,
      cronJobExists: !!task.job,
      nextRunAt,
    };
  }

  isEnabled(key: ScheduledTaskKey): boolean {
    return this.ready && !this.closed && this.getTask(key).settings.enabled;
  }

  /** 旧运维接口的启停仍只作用于当前进程。 */
  setEnabled(key: ScheduledTaskKey, enabled: boolean): void {
    const task = this.getTask(key);
    this.apply(task, { ...task.settings, enabled });
  }

  reconfigure(key: ScheduledTaskKey): void {
    const task = this.getTask(key);
    this.apply(task, task.settings);
  }

  preview(plan: TaskSchedulePlan): AdminTaskSchedulePreview {
    const nextRunAt = computeNextRunAt(requireCron(plan), null);
    if (!nextRunAt)
      throw invalidSchedule('这个计划没有可执行的时间，请重新选择');
    return { nextRunAt };
  }

  async update(
    key: ScheduledTaskKey,
    input: AdminTaskSchedulePatch,
  ): Promise<AdminTaskSchedule> {
    const cronExpression =
      input.plan === undefined ? null : requireCron(input.plan);
    return this.serialize(async () => {
      if (this.mode !== 'manage' || !this.ready || this.closed) {
        throw new ServiceUnavailableException({
          code: 'unavailable',
          message: '定时任务配置暂不可用，请稍后重试',
        });
      }
      const task = this.getTask(key);
      if (
        cronExpression === null &&
        input.baseRevision !== (task.stored?.revision ?? 0)
      ) {
        // 单独切换开关时，从编辑者看到的配置版本继承原时间和时区。
        await this.readAndApply();
        if (input.baseRevision !== (task.stored?.revision ?? 0)) {
          throw revisionConflict(task);
        }
      }
      const settings = validateSchedule({
        enabled: input.enabled,
        cronExpression: cronExpression ?? task.settings.cronExpression,
        timezone: cronExpression === null ? task.settings.timezone : null,
      });
      const saved = await this.repository.save(
        key,
        input.baseRevision,
        settings,
      );
      if (!saved) {
        await this.readAndApply();
        throw revisionConflict(task);
      }
      task.stored = saved;
      this.apply(task, settings);
      return { ...settings, revision: saved.revision };
    });
  }

  refresh(): Promise<void> {
    if (this.mode === 'off' || this.closed) return Promise.resolve();
    this.refreshing ??= this.serialize(() => this.readAndApply())
      .catch((error: unknown) => {
        this.logger.warn(
          `读取定时任务配置失败：${error instanceof Error ? error.message : String(error)}`,
        );
      })
      .finally(() => {
        this.refreshing = undefined;
      });
    return this.refreshing;
  }

  private async readAndApply(): Promise<void> {
    const records = await this.repository.list();
    if (!this.closed) this.applyOverrides(records);
  }

  private applyOverrides(records: TaskSchedule[]): void {
    const overrides = new Map(records.map((record) => [record._id, record]));
    const updates = [...this.tasks.values()].flatMap((task) => {
      const stored = overrides.get(task.key);
      if (this.ready && sameOverride(task.stored, stored)) return [];
      return [
        {
          task,
          stored,
          settings: stored ? validateStored(stored) : task.baseline,
        },
      ];
    });
    this.ready = true;
    for (const { task, stored, settings } of updates) {
      task.stored = stored;
      this.apply(task, settings);
    }
  }

  private apply(task: RegisteredTask, settings: TaskScheduleSettings): void {
    this.stopJob(task);
    task.settings = settings;
    if (!this.ready || this.closed || !settings.enabled) return;

    try {
      const job = new CronJob(
        settings.cronExpression,
        () => (task.job === job ? task.run() : undefined),
        null,
        false,
        settings.timezone ?? undefined,
      );
      this.registry.addCronJob(task.jobName, job);
      task.job = job;
      job.start();
    } catch (error) {
      this.stopJob(task);
      this.logger.error(`无法启动定时任务 ${task.key}`, error);
    }
  }

  private stopJob(task: RegisteredTask): void {
    if (!task.job) return;
    task.job = undefined;
    if (this.registry.doesExist('cron', task.jobName)) {
      this.registry.deleteCronJob(task.jobName);
    }
  }

  private getTask(key: ScheduledTaskKey): RegisteredTask {
    const task = this.tasks.get(key);
    if (!task) throw new Error(`定时任务尚未注册 ${key}`);
    return task;
  }

  // 同进程内按序应用主库读写，避免修改前开始的轮询覆盖刚保存的配置。
  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.pending.then(operation);
    this.pending = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

function sameOverride(
  a: TaskSchedule | undefined,
  b: TaskSchedule | undefined,
) {
  return (
    a?.revision === b?.revision &&
    a?.enabled === b?.enabled &&
    a?.cronExpression === b?.cronExpression &&
    a?.timezone === b?.timezone
  );
}

function validateStored(record: TaskSchedule): TaskScheduleSettings {
  if (
    !Number.isSafeInteger(record.revision) ||
    record.revision < 1 ||
    typeof record.enabled !== 'boolean' ||
    typeof record.cronExpression !== 'string' ||
    (record.timezone !== null && typeof record.timezone !== 'string')
  ) {
    throw new Error(`定时任务配置不兼容 ${record._id}`);
  }
  return validateSchedule(record);
}

function validateSchedule(
  settings: TaskScheduleSettings,
): TaskScheduleSettings {
  const cronExpression = settings.cronExpression.trim();
  const timezone = settings.timezone?.trim() ?? null;
  if (timezone !== null) {
    try {
      if (!timezone) throw new Error();
      new CronTime('0 0 * * *', timezone);
    } catch {
      throw invalidSchedule('已有计划的时区不可用，请重新选择执行时间');
    }
  }
  if (!computeNextRunAt(cronExpression, timezone)) {
    throw invalidSchedule('这个计划没有可执行的时间，请重新选择');
  }
  return { enabled: settings.enabled, cronExpression, timezone };
}

function requireCron(plan: TaskSchedulePlan): string {
  const expression = compileSchedulePlan(plan);
  if (!expression) throw invalidSchedule('请选择有效的执行频率和时间');
  return expression;
}

function invalidSchedule(message: string): BadRequestException {
  return new BadRequestException({
    code: 'invalid_request',
    message,
    fieldErrors: [{ field: 'plan', message }],
  });
}

function revisionConflict(task: RegisteredTask): ConflictException {
  return new ConflictException({
    code: 'revision_conflict',
    message: '调度配置已更新，请重新打开后核对',
    currentRevision: task.stored?.revision ?? 0,
  });
}
