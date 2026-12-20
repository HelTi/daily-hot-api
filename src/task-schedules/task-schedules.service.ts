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
  TaskScheduleNotifications,
  TaskSchedulePlan,
  TaskScheduleSettings,
} from '../admin/contracts';
import { TaskScheduleRepository } from '../database/repositories/task-schedule.repository';
import type { TaskSchedule } from '../database/schemas/task-schedule.schema';
import type { ScheduledTaskKey } from '../task-runs/task.registry';
import { computeNextRunAt } from './cron-next-run';
import {
  cloneDefaultTaskNotifications,
  normalizeTaskNotifications,
  sameTaskNotifications,
  validateStoredTaskNotifications,
  validateTaskNotifications,
} from './task-schedule-notifications';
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
  /** 成功应用过至少一次设置；坏记录出现时据此保留上一份可用计划。 */
  applied?: boolean;
  /** 上一次创建 CronJob 失败，下一轮同步需要重试。 */
  retry?: boolean;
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
  private readError?: string;
  private readonly taskErrors = new Map<ScheduledTaskKey, string>();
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
      notifications: normalizeTaskNotifications(task.settings.notifications),
      revision: task.stored?.revision ?? 0,
      active: nextRunAt !== null,
      cronJobExists: !!task.job,
      nextRunAt,
    };
  }

  /** 读取任务当前生效的通知策略；任务未登记时安全回退默认值。 */
  getNotificationSettings(key: ScheduledTaskKey): TaskScheduleNotifications {
    const task = this.tasks.get(key);
    if (!task) return cloneDefaultTaskNotifications();
    return normalizeTaskNotifications(task.settings.notifications);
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
    const validatedNotifications =
      input.notifications === undefined
        ? undefined
        : validateTaskNotifications(input.notifications);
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
        // 单独切换开关或更新通知策略时，从编辑者看到的配置版本继承原时间和时区。
        await this.readAndApply();
        if (input.baseRevision !== (task.stored?.revision ?? 0)) {
          throw revisionConflict(task);
        }
      }
      const notifications =
        validatedNotifications ??
        normalizeTaskNotifications(task.settings.notifications);
      const settings = validateSchedule({
        enabled: input.enabled,
        cronExpression: cronExpression ?? task.settings.cronExpression,
        timezone: cronExpression === null ? task.settings.timezone : null,
        notifications,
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
      return {
        ...settings,
        notifications,
        revision: saved.revision,
      };
    });
  }

  refresh(): Promise<void> {
    if (this.mode === 'off' || this.closed) return Promise.resolve();
    this.refreshing ??= this.serialize(() => this.readAndApply())
      .catch((error: unknown) => {
        // 持续断连时每 15 秒重试，只在原因变化时打日志，避免刷屏。
        const message = `读取定时任务配置失败：${errorMessage(error)}`;
        if (this.readError !== message) this.logger.warn(message);
        this.readError = message;
      })
      .finally(() => {
        this.refreshing = undefined;
      });
    return this.refreshing;
  }

  private async readAndApply(): Promise<void> {
    const records = await this.repository.list();
    if (this.closed) return;
    this.readError = undefined;
    this.applyOverrides(records);
  }

  private applyOverrides(records: TaskSchedule[]): void {
    const overrides = new Map(records.map((record) => [record._id, record]));
    const firstLoad = !this.ready;
    this.ready = true;
    for (const task of [...this.tasks.values()]) {
      const stored = overrides.get(task.key);
      if (!firstLoad && !task.retry && sameOverride(task.stored, stored)) {
        continue;
      }
      // 单个任务的配置不兼容只影响它自己：其他任务必须继续应用，
      // 否则一条坏文档会让全集群所有定时任务一起停摆。
      if (stored) {
        this.applyStored(task, stored);
      } else {
        const settings = this.readBaseline(task);
        if (settings) this.apply(task, settings);
      }
    }
  }

  private applyStored(task: RegisteredTask, stored: TaskSchedule): void {
    let settings: TaskScheduleSettings;
    try {
      settings = validateStored(stored);
    } catch (error) {
      const label = `已保存的调度配置（版本 ${stored.revision}）`;
      // 记录本身保留在 task.stored 里：后台据此拿到真实 revision，
      // 保存新计划时可以覆盖这条不兼容记录，而不是卡在版本 0。
      task.stored = stored;
      task.retry = true;
      if (task.applied) {
        this.logTaskError(
          task.key,
          `${label}不可用，继续使用之前已生效的计划：${errorMessage(error)}`,
        );
        return;
      }
      const fallback = this.readBaseline(task);
      if (!fallback) return;
      this.logTaskError(
        task.key,
        `${label}不可用，改用启动默认值：${errorMessage(error)}`,
      );
      this.apply(task, fallback);
      // apply() 成功会清掉 retry；坏记录还在，下一轮必须继续校验，
      // 以便修好或后台覆盖后自动恢复。
      task.retry = true;
      return;
    }
    task.stored = stored;
    this.apply(task, settings);
  }

  private readBaseline(task: RegisteredTask): TaskScheduleSettings | null {
    try {
      return validateSchedule(task.baseline);
    } catch (error) {
      this.logTaskError(
        task.key,
        `启动默认调度配置不可用：${errorMessage(error)}`,
      );
      return null;
    }
  }

  private apply(task: RegisteredTask, settings: TaskScheduleSettings): void {
    this.stopJob(task);
    task.settings = settings;
    task.retry = false;
    if (!this.ready || this.closed || !settings.enabled) {
      task.applied = true;
      this.clearTaskError(task.key);
      return;
    }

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
      task.applied = true;
      this.clearTaskError(task.key);
    } catch (error) {
      this.stopJob(task);
      // 失败原因可能是另一个进程/模块占用了同名 CronJob 或 cron 库异常，
      // 下一轮 15 秒同步重试，不能静默停用。
      task.retry = true;
      this.logTaskError(task.key, `无法启动定时任务：${errorMessage(error)}`);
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

  private logTaskError(key: ScheduledTaskKey, message: string): void {
    if (this.taskErrors.get(key) === message) return;
    this.taskErrors.set(key, message);
    this.logger.error(`定时任务 ${key}：${message}`);
  }

  private clearTaskError(key: ScheduledTaskKey): void {
    this.taskErrors.delete(key);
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

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sameOverride(
  a: TaskSchedule | undefined,
  b: TaskSchedule | undefined,
) {
  return (
    a?.revision === b?.revision &&
    a?.enabled === b?.enabled &&
    a?.cronExpression === b?.cronExpression &&
    a?.timezone === b?.timezone &&
    sameTaskNotifications(a?.notifications, b?.notifications)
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
  const notifications = validateStoredTaskNotifications(record.notifications);
  return validateSchedule({
    enabled: record.enabled,
    cronExpression: record.cronExpression,
    timezone: record.timezone,
    notifications,
  });
}

function validateSchedule(
  settings: TaskScheduleSettings,
): TaskScheduleSettings {
  const cronExpression = settings.cronExpression.trim();
  const timezone = settings.timezone?.trim() ?? null;
  const notifications = normalizeTaskNotifications(settings.notifications);
  // 停用的任务不参与调度，允许保留不可执行的旧 Cron（例如历史 env 值），
  // 重新启用时再由 update() 校验；否则一个停用任务的坏表达式会让它永远
  // 无法在后台改回可用状态。
  if (!settings.enabled) {
    return { enabled: false, cronExpression, timezone, notifications };
  }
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
  return { enabled: settings.enabled, cronExpression, timezone, notifications };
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
