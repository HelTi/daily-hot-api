import { CronTime } from 'cron';
import type { TaskSchedulePlan } from '../../admin/contracts';
import { computeNextRunAt } from '../../task-schedules/cron-next-run';
import { compileSchedulePlan } from '../../task-schedules/task-schedule-plan';
import type { WorkflowWindowSpec } from '../workflow.types';

const HOUR_MS = 3_600_000;
const MINUTE_MS = 60_000;
const DAY_MS = 24 * HOUR_MS;
const SEVEN_DAYS_MS = 7 * DAY_MS;

/** 无法识别 cron 频率时的保守回溯窗口（覆盖月度计划的最大间隔）。 */
const FALLBACK_PROBE_MS = 62 * DAY_MS;

export const ALLOWED_WORKFLOW_FREQUENCIES = new Set<
  TaskSchedulePlan['frequency']
>(['hours', 'daily', 'weekly', 'monthly']);

export interface ComputedWorkflowWindow {
  windowStart: Date;
  asOf: Date;
  truncatedByMaxHours: boolean;
}

export interface PreviousScheduledSlotResult {
  /** 严格早于 `asOf` 的实际上一档计划时刻；估算窗口内没有档期时为 null。 */
  previousSlot: Date | null;
  /** 上一档距 `asOf` 超过 `maxHours`（窗口应按 `maxHours` 截断）。 */
  hitMaxHoursBound: boolean;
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

/** 解析星号、步长（星号斜杠 n）与固定值；无法解析时返回 null。 */
function cronFieldStep(field: string): number | null {
  if (field === '*') return 1;
  const step = /^\*\/(\d+)$/.exec(field);
  return step ? Number(step[1]) : null;
}

/**
 * 估算同一 cron 表达式相邻两档之间的最大间隔，用于确定回溯起点。
 *
 * 工作流计划由 `compileSchedulePlan` 生成，只可能是按小时/天/周/月四类；
 * 该函数必须覆盖它们的最坏间隔（月度 `dayOfMonth=31` 相邻档可达 59 天），
 * 否则会漏掉真实上一档，退回按 `maxHours` 截断的旧缺陷。
 */
function estimateMaxGapMs(cronExpression: string): number {
  const fields = cronExpression.trim().split(/\s+/);
  if (fields.length !== 5 && fields.length !== 6) {
    return FALLBACK_PROBE_MS;
  }
  const [minute, hour, dayOfMonth, , dayOfWeek] =
    fields.length === 6 ? fields.slice(1) : fields;

  const minuteStep = cronFieldStep(minute);
  const hourStep = cronFieldStep(hour);
  // 小时/分钟级：相邻档期不超过步长（DST 偏移再加 1 小时缓冲）。
  if (hour === '*' && minuteStep !== null) {
    return minuteStep * MINUTE_MS;
  }
  if (hourStep !== null) {
    return hourStep * HOUR_MS;
  }
  // 每日：24 小时（夏令时 +1 小时缓冲由调用方 probe 缓冲覆盖）。
  if (dayOfMonth === '*' && dayOfWeek === '*') {
    return DAY_MS;
  }
  // 每周：最长间隔为 7 天，加 1 天缓冲覆盖周末与 DST。
  if (dayOfWeek !== '*') {
    return 8 * DAY_MS;
  }
  return FALLBACK_PROBE_MS;
}

/**
 * 精确查找严格早于 `asOf` 的同一计划上一档执行时刻（显式传 IANA 时区，
 * 兼容夏令时跳变）。
 *
 * 实现从「`asOf - 估算最大间隔 - 1 小时」开始正向推进，最多几步即可命中；
 * 旧实现从未知起点线性扫描 500 档，按小时计划会返回 4–5 小时前的错误档期，
 * 月度计划还会把 `maxHours` 下界伪装成档期。返回值为**真实档期**，窗口截断
 * 只通过 `hitMaxHoursBound` 表达，由 `computeWorkflowWindow` 决定是否夹紧。
 */
export function findPreviousScheduledSlot(
  cronExpression: string,
  timezone: string,
  asOf: Date,
  maxHours: number,
): PreviousScheduledSlotResult {
  let cronTime: CronTime;
  try {
    cronTime = new CronTime(cronExpression, timezone);
  } catch {
    return { previousSlot: null, hitMaxHoursBound: false };
  }

  const maxGapMs = estimateMaxGapMs(cronExpression);
  // 额外留 1 小时缓冲，覆盖 DST 跳变与估算误差。
  const probeStart = new Date(asOf.getTime() - maxGapMs - HOUR_MS);
  const asOfMs = asOf.getTime();

  let cursor = probeStart;
  let previousSlot: Date | null = null;
  // 估算窗口内正常只需 1–3 次；上限用于防御异常的 cron 表达式。
  for (let i = 0; i < 64; i += 1) {
    let nextDate: Date;
    try {
      nextDate = cronTime.getNextDateFrom(cursor, timezone).toJSDate();
    } catch {
      return { previousSlot: null, hitMaxHoursBound: false };
    }
    const nextMs = nextDate.getTime();
    if (!Number.isFinite(nextMs) || nextMs >= asOfMs) break;
    previousSlot = nextDate;
    cursor = new Date(nextMs + 1_000);
  }

  if (!previousSlot) {
    return { previousSlot: null, hitMaxHoursBound: false };
  }

  return {
    previousSlot,
    hitMaxHoursBound: previousSlot.getTime() < asOfMs - maxHours * HOUR_MS,
  };
}

/**
 * 统一的时间窗口计算器（调度器、执行器与计划预览共用同一函数）：
 * - 固定窗口：`(asOf - hours, asOf]`
 * - 上一档窗口（`previous_slot`）：取严格早于 `asOf` 的上一计划时刻；
 *   超过 `maxHours` 时窗口起点夹紧到 `asOf - maxHours` 并标记截断；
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

  const maxHoursFloorMs = asOf.getTime() - windowSpec.maxHours * HOUR_MS;
  const truncated =
    hitMaxHoursBound || previousSlot.getTime() < maxHoursFloorMs;

  return {
    windowStart: new Date(truncated ? maxHoursFloorMs : previousSlot.getTime()),
    asOf,
    truncatedByMaxHours: truncated,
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
