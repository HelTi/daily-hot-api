import type { SearchTimeRange } from '../../daily-brief/interfaces/search-provider.interface';
import { isValidIanaTimeZone } from './window';

export const DEFAULT_WORKFLOW_TIMEZONE = 'Asia/Shanghai';

export type WorkflowSearchTimeRange =
  'auto' | 'day' | 'week' | 'month' | 'year' | 'none';

export interface WorkflowExecutionTimeContext {
  asOf: Date;
  windowStart: Date;
  timezone: string;
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export function resolveWorkflowTimezone(timezone?: string | null): string {
  if (timezone && isValidIanaTimeZone(timezone)) {
    return timezone;
  }
  return DEFAULT_WORKFLOW_TIMEZONE;
}

export function formatDateInTimezone(date: Date, timezone: string): string {
  const tz = resolveWorkflowTimezone(timezone);
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
  } catch {
    return date.toISOString().slice(0, 10);
  }
}

export function formatDateTimeInTimezone(date: Date, timezone: string): string {
  const tz = resolveWorkflowTimezone(timezone);
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(date);
    const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
    const hour = map.hour === '24' ? '00' : (map.hour ?? '00');
    return `${map.year ?? '1970'}-${map.month ?? '01'}-${map.day ?? '01'} ${hour}:${map.minute ?? '00'}`;
  } catch {
    return `${date.toISOString().slice(0, 10)} ${date.toISOString().slice(11, 16)}`;
  }
}

export function resolveSearchQueryTemplates(
  queries: readonly string[],
  ctx: WorkflowExecutionTimeContext,
): string[] {
  const tz = resolveWorkflowTimezone(ctx.timezone);
  const today = formatDateInTimezone(ctx.asOf, tz);
  const yesterday = formatDateInTimezone(
    new Date(ctx.asOf.getTime() - DAY_MS),
    tz,
  );
  const windowStart = formatDateInTimezone(ctx.windowStart, tz);
  const vars: Record<string, string> = {
    today,
    date: today,
    yesterday,
    year: today.slice(0, 4),
    month: today.slice(0, 7),
    windowstart: windowStart,
  };

  return queries
    .map((query) =>
      query
        .replace(
          /\{\{\s*(today|date|yesterday|year|month|windowStart)\s*\}\}/gi,
          (_match, name: string) => vars[name.toLowerCase()] ?? _match,
        )
        .replace(/\s{2,}/g, ' ')
        .trim(),
    )
    .filter(Boolean);
}

export function resolveSearchTimeRange(
  configured: WorkflowSearchTimeRange | undefined,
  windowStart: Date,
  asOf: Date,
): SearchTimeRange | undefined {
  if (configured === 'none') {
    return undefined;
  }
  if (
    configured === 'day' ||
    configured === 'week' ||
    configured === 'month' ||
    configured === 'year'
  ) {
    return configured;
  }
  const hours = Math.max(0, (asOf.getTime() - windowStart.getTime()) / HOUR_MS);
  if (hours <= 36) return 'day';
  if (hours <= 168) return 'week';
  if (hours <= 744) return 'month';
  return 'year';
}
