import type { PublicWorkflowEdition } from '../database/repositories/workflow-result.repository';
import type {
  WorkflowCoverageStatus,
  WorkflowPartialReason,
  WorkflowRunOutcome,
} from '../database/schemas/workflow-result.schema';
import type {
  Workflow,
  WorkflowPublicationBatch,
} from '../database/schemas/workflow.schema';
import { computeNextRunAt } from '../task-schedules/cron-next-run';
import { findPreviousScheduledSlot } from './execution/window';

export const FEED_GRACE_PERIOD_MS = 10 * 60_000;

export type FeedContentState = 'items' | 'empty' | 'none';
export type FeedUpdateState =
  'current' | 'updating' | 'delayed' | 'paused' | 'frozen';

export interface PublicFeedStatusDto {
  slug: string;
  major: number;
  issueId: string | null;
  windowStart: string | null;
  asOf: string | null;
  issuedAt: string | null;
  observedThrough: string | null;
  lastCheckedFor: string | null;
  lastCheckedAt: string | null;
  checkOutcome: WorkflowRunOutcome | null;
  contentState: FeedContentState;
  coverage: WorkflowCoverageStatus | null;
  partialReasons: WorkflowPartialReason[];
  checkedSources: string[];
  updateState: FeedUpdateState;
  expectedFor: string | null;
  nextExpectedAt: string | null;
  timezone: string;
  migratedTo: string | null;
}

export interface ReaderBadge {
  tone: 'info' | 'warning' | 'neutral' | 'success';
  text: string;
}

export interface ReaderStatusPresentation {
  /** 严格最多 2 枚主标签：所读期次内容状态 + 本主版本更新状态。 */
  primaryBadges: ReaderBadge[];
  /** 期次附注（如部分覆盖原因说明，不占更新状态位）。 */
  coverageFootnote: string | null;
  /** 顶部期次与检查时间副标题。 */
  headline: string;
  /** 时区中文标签（如“上海时间”或 IANA 名称）。 */
  timezoneLabel: string;
  /** 合法空刊时的友好提示。 */
  emptyNotice: string | null;
  /** 冻结时的迁移目标路径。 */
  migratedToHref: string | null;
}

const TIMEZONE_LABELS: Record<string, string> = {
  'Asia/Shanghai': '上海时间',
  'Asia/Hong_Kong': '香港时间',
  'Asia/Tokyo': '东京时间',
  'America/New_York': '美东时间',
  'Europe/London': '伦敦时间',
  UTC: 'UTC 时间',
};

const PARTIAL_REASON_LABELS: Record<WorkflowPartialReason, string> = {
  missing_published_at: '部分候选缺发布时间',
  optional_source_unavailable: '部分可选来源暂不可用',
  candidate_budget_truncated: '受单期核验上限截断',
};

export function formatTimezoneLabel(timezone: string): string {
  return TIMEZONE_LABELS[timezone] ?? timezone;
}

export function formatTimeInTimezone(
  isoOrDate: string | Date,
  timezone: string,
): string {
  const date = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(date.getTime())) return '';
  try {
    const parts = new Intl.DateTimeFormat('zh-CN', {
      timeZone: timezone,
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    return `${map.month ?? ''} 月 ${map.day ?? ''} 日 ${map.hour ?? '00'}:${map.minute ?? '00'}`;
  } catch {
    return date.toISOString();
  }
}

export function formatClockInTimezone(
  isoOrDate: string | Date,
  timezone: string,
): string {
  const date = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (Number.isNaN(date.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(date);
  } catch {
    return date.toISOString().slice(11, 16);
  }
}

export function formatCardPublishedAt(
  raw: string | undefined,
  timezone: string,
): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (/^\d{4}-\d{2}-\d{2}/.test(trimmed)) {
    const ms = Date.parse(trimmed);
    if (!Number.isNaN(ms)) {
      return formatTimeInTimezone(new Date(ms), timezone);
    }
  }
  return trimmed;
}

const WEEKDAY_NAMES: Record<number, string> = {
  0: '日',
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
  7: '日',
};

export function formatScheduleSummary(
  plan: Record<string, unknown> | null | undefined,
  scheduleEnabled: boolean,
): string {
  if (!scheduleEnabled || !plan || typeof plan !== 'object') {
    return '按需更新';
  }
  const freq = plan.frequency;
  const time = typeof plan.time === 'string' ? plan.time : '09:00';
  if (freq === 'hours' || freq === 'hourly') {
    const interval =
      typeof plan.interval === 'number' && plan.interval > 1
        ? plan.interval
        : 1;
    return interval === 1 ? '每小时更新' : `每 ${interval} 小时更新`;
  }
  if (freq === 'daily') {
    return `每日 ${time} 更新`;
  }
  if (freq === 'weekly') {
    const days = Array.isArray(plan.daysOfWeek)
      ? (plan.daysOfWeek as number[])
      : [];
    const sorted = [...new Set(days.map((d) => (d === 7 ? 0 : d)))].sort(
      (a, b) => a - b,
    );
    if (sorted.join(',') === '1,2,3,4,5') {
      return `工作日 ${time} 更新`;
    }
    if (sorted.length > 0) {
      return `每周${sorted.map((d) => WEEKDAY_NAMES[d] ?? String(d)).join('、')} ${time} 更新`;
    }
    return `每周 ${time} 更新`;
  }
  if (freq === 'monthly') {
    const dom = typeof plan.dayOfMonth === 'number' ? plan.dayOfMonth : 1;
    return `每月 ${dom} 日 ${time} 更新`;
  }
  return '定时自动更新';
}

/**
 * 计算 `/api/feeds/:slug/v:major/status` 的三轴状态：
 * - `contentState`: items | empty | none
 * - `coverage`: complete | partial | null
 * - `updateState`: frozen > paused > updating/delayed > current（统一 10 分钟宽限期）
 */
export function computeFeedStatus(params: {
  workflow: Workflow;
  major: number;
  batch: WorkflowPublicationBatch;
  latestEdition: PublicWorkflowEdition | null;
  latestCheck: {
    asOf: Date;
    lastCheckedAt: Date | null;
    outcome: WorkflowRunOutcome | null;
  } | null;
  expectedSlotState?: 'none' | 'running' | 'failed';
  /** 当前公开批次最近一次失败尝试（用于“本轮已确认失败立即显示延迟”）。 */
  latestFailedCheck?: { asOf: Date } | null;
  now?: Date;
}): PublicFeedStatusDto {
  const now = params.now ?? new Date();
  const { workflow, major, batch, latestEdition, latestCheck } = params;
  const timezone = workflow.timezone || 'Asia/Shanghai';

  const contentState: FeedContentState = !latestEdition
    ? 'none'
    : latestEdition.validItemCount > 0
      ? 'items'
      : 'empty';

  const isFrozen =
    batch.closedAt !== null || workflow.publication.activeMajor !== major;

  let expectedForDate: Date | null = null;
  let nextExpectedAt: string | null = null;
  let updateState: FeedUpdateState;

  if (isFrozen) {
    updateState = 'frozen';
  } else if (!workflow.scheduleEnabled || !workflow.cronExpression) {
    updateState = 'paused';
  } else {
    nextExpectedAt = computeNextRunAt(workflow.cronExpression, timezone, now);
    const { previousSlot } = findPreviousScheduledSlot(
      workflow.cronExpression,
      timezone,
      new Date(now.getTime() + 1_000),
      168,
    );
    // 只有落在批次开启之后的档期才计入本批次承诺时刻
    if (previousSlot && previousSlot.getTime() >= batch.openedAt.getTime()) {
      expectedForDate = previousSlot;
    }

    if (!expectedForDate) {
      updateState = 'current';
    } else {
      const latestCheckCoversSlot =
        latestCheck !== null &&
        latestCheck.asOf.getTime() >= expectedForDate.getTime();
      const latestEditionCoversSlot =
        latestEdition !== null &&
        latestEdition.asOf.getTime() >= expectedForDate.getTime();
      const failedForExpectedSlot =
        params.expectedSlotState === 'failed' ||
        (params.latestFailedCheck != null &&
          params.latestFailedCheck.asOf.getTime() >= expectedForDate.getTime());

      if (latestCheckCoversSlot || latestEditionCoversSlot) {
        updateState = 'current';
      } else if (failedForExpectedSlot) {
        updateState = 'delayed';
      } else if (
        now.getTime() - expectedForDate.getTime() <=
        FEED_GRACE_PERIOD_MS
      ) {
        updateState = 'updating';
      } else {
        updateState = 'delayed';
      }
    }
  }

  const migratedTo =
    isFrozen &&
    workflow.publication.visible &&
    workflow.publication.activeMajor !== null &&
    workflow.publication.activeMajor !== major
      ? `/api/feeds/${workflow.slug}/v${workflow.publication.activeMajor}/latest`
      : null;

  return {
    slug: workflow.slug,
    major,
    issueId: latestEdition?._id ?? null,
    windowStart: latestEdition?.windowStart?.toISOString() ?? null,
    asOf: latestEdition?.asOf?.toISOString() ?? null,
    issuedAt: latestEdition?.issuedAt?.toISOString() ?? null,
    observedThrough: latestEdition?.observedThrough?.toISOString() ?? null,
    lastCheckedFor: latestCheck?.asOf?.toISOString() ?? null,
    lastCheckedAt: latestCheck?.lastCheckedAt?.toISOString() ?? null,
    checkOutcome: latestCheck?.outcome ?? null,
    contentState,
    coverage: latestEdition?.coverage ?? null,
    partialReasons: latestEdition?.partialReasons ?? [],
    checkedSources: latestEdition?.checkedSourceNames ?? [],
    updateState,
    expectedFor: expectedForDate?.toISOString() ?? null,
    nextExpectedAt,
    timezone,
    migratedTo,
  };
}

/**
 * 读者端状态展示映射（严格遵守“至多两枚主标签 + 一条附注”与产品文案表）。
 */
export function presentReaderStatus(
  status: PublicFeedStatusDto,
  options?: { isFixedIssue?: boolean },
): ReaderStatusPresentation {
  const tzLabel = formatTimezoneLabel(status.timezone);
  const issueTimeStr = status.asOf
    ? `${formatTimeInTimezone(status.asOf, status.timezone)} 期（${tzLabel}）`
    : '暂无可读期次';

  const primaryBadges: ReaderBadge[] = [];

  // 主标签 1：所读期次内容状态
  if (status.contentState === 'none') {
    primaryBadges.push({ tone: 'neutral', text: '暂无可读期次' });
  } else if (status.contentState === 'empty') {
    primaryBadges.push({ tone: 'info', text: '本期无新增' });
  } else if (options?.isFixedIssue) {
    primaryBadges.push({ tone: 'neutral', text: '固定历史期次' });
  }

  // 主标签 2：本主版本更新状态（仅展示最高优先级的一项）
  if (!options?.isFixedIssue && status.contentState !== 'none') {
    switch (status.updateState) {
      case 'frozen':
        primaryBadges.push({ tone: 'warning', text: '此版本已停止更新' });
        break;
      case 'paused':
        primaryBadges.push({ tone: 'neutral', text: '自动更新已暂停' });
        break;
      case 'updating':
        primaryBadges.push({
          tone: 'info',
          text: '本期更新中（预计 10 分钟内完成）',
        });
        break;
      case 'delayed':
        primaryBadges.push({ tone: 'warning', text: '本期更新延迟' });
        break;
      case 'current':
        if (primaryBadges.length === 0) {
          primaryBadges.push({ tone: 'success', text: '当前最新' });
        }
        break;
    }
  }

  // 附注：部分覆盖说明（不占主标签位）
  let coverageFootnote: string | null = null;
  if (status.coverage === 'partial') {
    const reasons = status.partialReasons
      .map((code) => PARTIAL_REASON_LABELS[code])
      .filter(Boolean);
    const detail =
      reasons.length > 0 ? reasons.join(' / ') : '部分候选未能核验';
    coverageFootnote = `${detail}，已展示已核实条目`;
  }

  // 顶部副标题文案
  let headline = issueTimeStr;
  if (status.contentState === 'none') {
    headline = '暂无可读期次';
  } else if (
    !options?.isFixedIssue &&
    status.checkOutcome === 'no_change' &&
    status.lastCheckedFor &&
    status.updateState === 'current'
  ) {
    const slotText = formatTimeInTimezone(
      status.lastCheckedFor,
      status.timezone,
    );
    const doneClock = status.lastCheckedAt
      ? `（${formatClockInTimezone(status.lastCheckedAt, status.timezone)} 完成）`
      : '';
    headline = `${slotText} 档已检查${doneClock}，无新增 · 当前展示 ${issueTimeStr}`;
  } else if (!options?.isFixedIssue && status.updateState === 'updating') {
    headline = `本期更新中（预计 10 分钟内完成）· 当前展示 ${issueTimeStr}`;
  } else if (!options?.isFixedIssue && status.updateState === 'delayed') {
    headline = `本期更新延迟 · 当前展示 ${issueTimeStr}`;
  } else if (!options?.isFixedIssue && status.updateState === 'paused') {
    headline = `自动更新已暂停 · 最近一期 ${issueTimeStr}`;
  }

  const emptyNotice =
    status.contentState === 'empty'
      ? `${issueTimeStr}：本期在所选来源中没有找到符合条件的更新`
      : null;

  const migratedToHref = status.migratedTo ? `/feeds/${status.slug}` : null;

  return {
    primaryBadges: primaryBadges.slice(0, 2),
    coverageFootnote,
    headline,
    timezoneLabel: tzLabel,
    emptyNotice,
    migratedToHref,
  };
}
