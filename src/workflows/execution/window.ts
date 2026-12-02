import { CronTime } from 'cron';
import type { TaskSchedulePlan } from '../../admin/contracts';
import { computeNextRunAt } from '../../task-schedules/cron-next-run';
import { compileSchedulePlan } from '../../task-schedules/task-schedule-plan';
import type { WorkflowWindowSpec } from '../workflow.types';

const HOUR_MS = 3_600_000;
const SEVEN_DAYS_MS = 7 * 24 * HOUR_MS;

export const ALLOWED_WORKFLOW_FREQUENCIES = new Set<
  TaskSchedulePlan['frequency']
>(['hours', 'daily', 'weekly', 'monthly']);

export interface ComputedWorkflowWindow {
  windowStart: Date;
  asOf: Date;
  truncatedByMaxHours: boolean;
}

export interface ScheduleWindowPreviewItem {
  scheduledFor: string;
  windowStart: string;
  asOf: string;
  truncatedByMaxHours: boolean;
}

export interface ScheduleWindowPreviewResult {
  cronExpression: string;
  timezone: string;
  slots: ScheduleWindowPreviewItem[];
  runsInNext7Days: number;
}

export function isValidIanaTimeZone(timezone: string): boolean {
  if (!timezone || typeof timezone !== 'string') return false;
  try {
    Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export function compileWorkflowSchedulePlan(
  plan: TaskSchedulePlan,
): string | null {
  if (!ALLOWED_WORKFLOW_FREQUENCIES.has(plan.frequency)) {
    return null;
  }
  return compileSchedulePlan(plan);
}

/**
 * 精确查找严格早于 `asOf` 的同一计划上一档执行时刻（使用 cron 库显式传 IANA 时区，
 * 兼容夏令时跳变，搜索上界由 `maxHours` 限定）。
 */
export function findPreviousScheduledSlot(
  cronExpression: string,
  timezone: string,
  asOf: Date,
  maxHours: number,
): { previousSlot: Date | null; hitMaxHoursBound: boolean } {
  const searchFloorMs = asOf.getTime() - maxHours * HOUR_MS;
  // 从略早于 searchFloor 开始推进，以便能探测是否存在更早的档期导致被 maxHours 截短
  const probeStart = new Date(searchFloorMs - 14 * 24 * HOUR_MS);

  let cronTime: CronTime;
  try {
    cronTime = new CronTime(cronExpression, timezone);
  } catch {
    return { previousSlot: null, hitMaxHoursBound: false };
  }

  let cursor = probeStart;
  let lastBeforeAsOf: Date | null = null;
  const asOfMs = asOf.getTime();
  // 防御上限（最多扫描 500 档，覆盖 2 周内按小时计划）
  for (let i = 0; i < 500; i += 1) {
    const nextDate = cronTime.getNextDateFrom(cursor, timezone).toJSDate();
    const nextMs = nextDate.getTime();
    if (nextMs >= asOfMs) break;
    lastBeforeAsOf = nextDate;
    cursor = new Date(nextMs + 1_000);
  }

  if (!lastBeforeAsOf) {
    return { previousSlot: null, hitMaxHoursBound: false };
  }
  if (lastBeforeAsOf.getTime() < searchFloorMs) {
    return {
      previousSlot: new Date(searchFloorMs),
      hitMaxHoursBound: true,
    };
  }
  return { previousSlot: lastBeforeAsOf, hitMaxHoursBound: false };
}

/**
 * 统一的时间窗口计算器（调度器、执行器与计划预览共用同一函数）：
 * - 固定窗口：`(asOf - hours, asOf]`
 * - 上一档窗口（`previous_slot`）：取严格早于 `asOf` 的上一计划时刻，受 `maxHours` 限制；
 *   首档/无有效计划时回退 `initialHours`。
 */
export function computeWorkflowWindow(
  windowSpec: WorkflowWindowSpec,
  asOf: Date,
  schedule?: {
    cronExpression?: string | null;
    timezone?: string | null;
    isFirstSlot?: boolean;
  },
): ComputedWorkflowWindow {
  if (windowSpec.mode !== 'previous_slot') {
    return {
      windowStart: new Date(asOf.getTime() - windowSpec.hours * HOUR_MS),
      asOf,
      truncatedByMaxHours: false,
    };
  }

  if (
    schedule?.isFirstSlot ||
    !schedule?.cronExpression ||
    !schedule?.timezone
  ) {
    return {
      windowStart: new Date(asOf.getTime() - windowSpec.initialHours * HOUR_MS),
      asOf,
      truncatedByMaxHours: false,
    };
  }

  const { previousSlot, hitMaxHoursBound } = findPreviousScheduledSlot(
    schedule.cronExpression,
    schedule.timezone,
    asOf,
    windowSpec.maxHours,
  );

  if (!previousSlot) {
    return {
      windowStart: new Date(asOf.getTime() - windowSpec.initialHours * HOUR_MS),
      asOf,
      truncatedByMaxHours: false,
    };
  }

  return {
    windowStart: previousSlot,
    asOf,
    truncatedByMaxHours: hitMaxHoursBound,
  };
}

/**
 * 预览未来 N 档执行时刻、对应数据窗口及未来 7 天的计划执行档数。
 */
export function previewScheduleWindows(input: {
  plan: TaskSchedulePlan;
  timezone: string;
  window: WorkflowWindowSpec;
  from?: Date;
  count?: number;
}): ScheduleWindowPreviewResult | null {
  if (!isValidIanaTimeZone(input.timezone)) return null;
  const cronExpression = compileWorkflowSchedulePlan(input.plan);
  if (!cronExpression) return null;

  const from = input.from ?? new Date();
  const count = Math.max(1, Math.min(input.count ?? 3, 10));
  const slots: ScheduleWindowPreviewItem[] = [];

  let cursor = from;
  for (let i = 0; i < count; i += 1) {
    const nextIso = computeNextRunAt(cronExpression, input.timezone, cursor);
    if (!nextIso) break;
    const asOf = new Date(nextIso);
    const computed = computeWorkflowWindow(input.window, asOf, {
      cronExpression,
      timezone: input.timezone,
    });
    slots.push({
      scheduledFor: nextIso,
      windowStart: computed.windowStart.toISOString(),
      asOf: computed.asOf.toISOString(),
      truncatedByMaxHours: computed.truncatedByMaxHours,
    });
    cursor = new Date(asOf.getTime() + 1_000);
  }

  // 计算未来 7 天内的计划执行档数（用于前端估算 7 天调用上限）
  const end7dMs = from.getTime() + SEVEN_DAYS_MS;
  let runsInNext7Days = 0;
  let scanCursor = from;
  for (let i = 0; i < 200; i += 1) {
    const nextIso = computeNextRunAt(
      cronExpression,
      input.timezone,
      scanCursor,
    );
    if (!nextIso) break;
    const nextMs = Date.parse(nextIso);
    if (nextMs > end7dMs) break;
    runsInNext7Days += 1;
    scanCursor = new Date(nextMs + 1_000);
  }

  return {
    cronExpression,
    timezone: input.timezone,
    slots,
    runsInNext7Days,
  };
}
