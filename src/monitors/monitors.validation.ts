import { createHash } from 'node:crypto';
import { z } from 'zod';
import type {
  MonitorConfidence,
  MonitorGlobalSettings,
  MonitorItemSnapshot,
  MonitorQuietHoursConfig,
  MonitorRawConfidence,
  MonitorRuleConfig,
} from './monitors.types';

const HHMM_PATTERN = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTimeZone(tz: string): boolean {
  if (!tz || typeof tz !== 'string') return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export function isValidEmailRecipientList(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return true;
  const parts = trimmed
    .split(',')
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return true;
  return parts.every((addr) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(addr));
}

const keywordListSchema = z
  .array(z.string().trim().min(1).max(60))
  .max(50)
  .transform((list) => [...new Set(list)]);

export const quietHoursSchema = z.object({
  enabled: z.boolean(),
  start: z.string().trim().regex(HHMM_PATTERN, '开始时间格式必须为 HH:mm'),
  end: z.string().trim().regex(HHMM_PATTERN, '结束时间格式必须为 HH:mm'),
  timezone: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .refine(isValidTimeZone, '不是合法的 IANA 时区名称'),
});

export const monitorGlobalSettingsPayloadSchema = z.object({
  baseRevision: z.number().int().min(0),
  quietHours: quietHoursSchema,
  dailyEvalLimit: z.number().int().min(1).max(50000),
  dailySearchLimit: z.number().int().min(1).max(5000),
  dailyPushLimit: z.number().int().min(1).max(5000),
});

export const monitorRuleConfigSchema = z
  .object({
    name: z.string().trim().min(1, '规则名称不能为空').max(80),
    description: z.string().trim().max(300).default(''),
    enabled: z.boolean().default(true),
    sources: z.object({
      xPosts: z.object({
        enabled: z.boolean(),
        scope: z.enum(['all', 'selected']).default('selected'),
        accountIds: z
          .array(z.string().trim().min(1).max(64))
          .max(100)
          .default([])
          .transform((list) => [...new Set(list)]),
        postType: z.enum(['all', 'original', 'quote']).default('all'),
        includeQuoteContext: z.boolean().default(true),
      }),
      hotItems: z.object({
        enabled: z.boolean(),
        sources: z
          .array(z.string().trim().min(1).max(64))
          .max(80)
          .default([])
          .transform((list) => [...new Set(list)]),
      }),
    }),
    filter: z.object({
      includeKeywords: keywordListSchema.default([]),
      excludeKeywords: keywordListSchema.default([]),
      maxAgeMinutes: z
        .number()
        .int()
        .min(10)
        .max(7 * 24 * 60)
        .default(360),
    }),
    ai: z.object({
      condition: z
        .string()
        .trim()
        .min(4, 'AI 触发条件至少填写 4 个字符')
        .max(2000, 'AI 触发条件不能超过 2000 字符'),
      minConfidence: z.enum(['high', 'medium']).default('high'),
      webSearch: z.object({
        enabled: z.boolean().default(true),
        providers: z
          .array(z.enum(['tavily', 'deepseek']))
          .min(1)
          .max(2)
          .default(['tavily', 'deepseek'])
          .transform((list) => [...new Set(list)]),
        maxResults: z.number().int().min(1).max(10).default(5),
        focusPrompt: z.string().trim().max(600).default(''),
      }),
    }),
    delivery: z.object({
      mode: z.enum(['batch', 'immediate', 'record_only']).default('batch'),
      batchWindowMinutes: z.number().int().min(5).max(120).default(15),
      batchMaxItems: z.number().int().min(1).max(30).default(10),
      channels: z
        .array(z.enum(['email', 'feishu', 'dingtalk', 'telegram', 'webhook']))
        .min(1, '至少选择一个推送渠道')
        .max(5)
        .default(['email'])
        .transform((list) => [...new Set(list)]),
      emailTo: z
        .string()
        .trim()
        .max(500)
        .default('')
        .refine(
          isValidEmailRecipientList,
          '覆盖收件邮箱格式不合法（多个邮箱用英文逗号分隔）',
        ),
      quietHoursMode: z.enum(['global', 'custom', 'off']).default('global'),
      customQuietHours: quietHoursSchema.default({
        enabled: true,
        start: '23:00',
        end: '07:30',
        timezone: 'Asia/Shanghai',
      }),
      quietAction: z
        .enum(['defer_digest', 'record_only'])
        .default('defer_digest'),
      bypassHighUrgency: z.boolean().default(false),
      dailyEvalLimit: z.number().int().min(1).max(5000).default(100),
      dailyPushLimit: z.number().int().min(1).max(500).default(20),
    }),
  })
  .superRefine((data, ctx) => {
    if (!data.sources.xPosts.enabled && !data.sources.hotItems.enabled) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sources'],
        message: '至少启用「X 帖子」或「热榜/快讯」其中一种监控来源',
      });
    }
    if (
      data.sources.xPosts.enabled &&
      data.sources.xPosts.scope === 'selected' &&
      data.sources.xPosts.accountIds.length === 0
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sources', 'xPosts', 'accountIds'],
        message: '指定账号模式下请至少选择 1 个已监控的 X 账号',
      });
    }
    if (
      data.sources.hotItems.enabled &&
      data.sources.hotItems.sources.length === 0
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sources', 'hotItems', 'sources'],
        message: '启用热榜/快讯监控时请至少选择 1 个来源',
      });
    }
    if (
      data.delivery.quietHoursMode === 'custom' &&
      data.delivery.customQuietHours.enabled &&
      data.delivery.customQuietHours.start ===
        data.delivery.customQuietHours.end
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['delivery', 'customQuietHours', 'end'],
        message: '静音开始与结束时间不能相同',
      });
    }
  });

export const monitorRuleUpdatePayloadSchema = monitorRuleConfigSchema.and(
  z.object({ baseRevision: z.number().int().min(1) }),
);

export const monitorRuleTogglePayloadSchema = z.object({
  baseRevision: z.number().int().min(1),
  enabled: z.boolean(),
});

export const monitorFeedbackPayloadSchema = z.object({
  feedback: z.enum(['accurate', 'false_positive']).nullable(),
});

export const monitorDryRunPayloadSchema = z.object({
  rule: monitorRuleConfigSchema,
  sampleLimit: z.number().int().min(1).max(30).default(20),
  includeWebSearch: z.boolean().default(false),
});

export const monitorAiAssistPayloadSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(4, '请至少用 4 个字描述你想监控的内容')
    .max(1000, '描述内容不能超过 1000 个字符'),
});

/** 将热榜 (source, url) 映射为固定长度摘要键，规避 MongoDB 1024 字节索引上限。 */
export function buildHotItemKey(source: string, url: string): string {
  return createHash('sha256').update(`${source}\0${url}`).digest('hex');
}

/** 构造用于粗筛匹配的正文文本。 */
export function buildSearchableItemText(
  item: MonitorItemSnapshot,
  includeQuoteContext: boolean,
): string {
  const parts: string[] = [item.title, item.text];
  if (includeQuoteContext && item.quote?.text) {
    parts.push(item.quote.authorUsername, item.quote.text);
  }
  return parts.filter(Boolean).join('\n').toLowerCase();
}

export interface PrefilterResult {
  passed: boolean;
  reason?: string;
}

/** 阶段 0：零成本内存粗筛。 */
export function matchesPrefilter(
  rule: Pick<MonitorRuleConfig, 'sources' | 'filter' | 'ai'>,
  item: MonitorItemSnapshot,
  now: Date = new Date(),
): PrefilterResult {
  if (item.sourceType === 'x_post') {
    if (!rule.sources.xPosts.enabled) {
      return { passed: false, reason: '规则未启用 X 帖子监控' };
    }
    if (
      rule.sources.xPosts.scope === 'selected' &&
      (!item.xAccountId ||
        !rule.sources.xPosts.accountIds.includes(item.xAccountId))
    ) {
      return { passed: false, reason: '不在指定的 X 账号范围内' };
    }
    if (
      rule.sources.xPosts.postType !== 'all' &&
      item.xPostType !== rule.sources.xPosts.postType
    ) {
      return { passed: false, reason: '帖子类型不匹配' };
    }
  } else {
    if (!rule.sources.hotItems.enabled) {
      return { passed: false, reason: '规则未启用热榜/快讯监控' };
    }
    if (!rule.sources.hotItems.sources.includes(item.sourceKey)) {
      return { passed: false, reason: '不在指定的热榜来源范围内' };
    }
  }

  const publishedMs = Date.parse(item.publishedAt);
  const maxAgeMs = rule.filter.maxAgeMinutes * 60_000;
  if (Number.isFinite(publishedMs) && now.getTime() - publishedMs > maxAgeMs) {
    return {
      passed: false,
      reason: `超过时效上限（${rule.filter.maxAgeMinutes} 分钟）`,
    };
  }

  const haystack = buildSearchableItemText(
    item,
    rule.sources.xPosts.includeQuoteContext,
  );
  if (rule.filter.excludeKeywords.length > 0) {
    const excluded = rule.filter.excludeKeywords.find((kw) =>
      haystack.includes(kw.toLowerCase()),
    );
    if (excluded) {
      return { passed: false, reason: `命中排除词「${excluded}」` };
    }
  }
  if (rule.filter.includeKeywords.length > 0) {
    const included = rule.filter.includeKeywords.some((kw) =>
      haystack.includes(kw.toLowerCase()),
    );
    if (!included) {
      return { passed: false, reason: '未命中任何包含关键词' };
    }
  }

  return { passed: true };
}

export function meetsConfidenceThreshold(
  actual: MonitorRawConfidence,
  minimum: MonitorConfidence,
): boolean {
  if (minimum === 'high') return actual === 'high';
  return actual === 'high' || actual === 'medium';
}

export function resolveEffectiveQuietHours(
  rule: Pick<MonitorRuleConfig, 'delivery'>,
  globalSettings: Pick<MonitorGlobalSettings, 'quietHours'>,
): MonitorQuietHoursConfig | null {
  if (rule.delivery.quietHoursMode === 'off') return null;
  const candidate =
    rule.delivery.quietHoursMode === 'custom'
      ? rule.delivery.customQuietHours
      : globalSettings.quietHours;
  if (!candidate.enabled) return null;
  if (candidate.start === candidate.end) return null;
  return candidate;
}

function parseHhmmToMinutes(hhmm: string): number {
  const [hh, mm] = hhmm.split(':').map(Number);
  return hh * 60 + mm;
}

function getZonedDateParts(
  date: Date,
  timeZone: string,
): {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
} {
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = formatter.formatToParts(date);
  const pick = (type: Intl.DateTimeFormatPartTypes): number => {
    const raw = parts.find((p) => p.type === type)?.value ?? '0';
    return Number(raw);
  };
  const hour = pick('hour');
  return {
    year: pick('year'),
    month: pick('month'),
    day: pick('day'),
    hour: hour === 24 ? 0 : hour,
    minute: pick('minute'),
    second: pick('second'),
  };
}

/** 计算给定日期在指定时区下的 YYYY-MM-DD。 */
export function formatDateKeyInTimezone(date: Date, timeZone: string): string {
  const safeTz = isValidTimeZone(timeZone) ? timeZone : 'Asia/Shanghai';
  const parts = getZonedDateParts(date, safeTz);
  return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
}

/** 将指定时区的本地日期时间转换为 UTC Date。 */
function zonedLocalToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  // 先构造近似 UTC 时间戳，再按实际时区偏移修正（兼容夏令时）。
  const guessUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  const actual = getZonedDateParts(new Date(guessUtc), timeZone);
  const actualAsUtc = Date.UTC(
    actual.year,
    actual.month - 1,
    actual.day,
    actual.hour,
    actual.minute,
    actual.second,
    0,
  );
  const offsetMs = actualAsUtc - guessUtc;
  return new Date(guessUtc - offsetMs);
}

/** 判断某时刻是否处于静音时段内（支持跨零点，如 23:00–07:30）。 */
export function isInQuietHours(
  quiet: MonitorQuietHoursConfig | null,
  date: Date,
): boolean {
  if (!quiet || !quiet.enabled) return false;
  if (quiet.start === quiet.end) return false;
  const startMin = parseHhmmToMinutes(quiet.start);
  const endMin = parseHhmmToMinutes(quiet.end);
  const tz = isValidTimeZone(quiet.timezone) ? quiet.timezone : 'Asia/Shanghai';
  const local = getZonedDateParts(date, tz);
  const currentMin = local.hour * 60 + local.minute;

  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  // 跨零点：如 23:00–07:30，则在 [23:00, 24:00) 或 [00:00, 07:30)
  return currentMin >= startMin || currentMin < endMin;
}

/** 若 date 处于静音时段内，返回本次静音时段结束的准确 UTC 时刻；否则返回 date。 */
export function computeQuietHoursEnd(
  quiet: MonitorQuietHoursConfig | null,
  date: Date,
): Date {
  if (!isInQuietHours(quiet, date) || !quiet) return date;
  const tz = isValidTimeZone(quiet.timezone) ? quiet.timezone : 'Asia/Shanghai';
  const local = getZonedDateParts(date, tz);
  const startMin = parseHhmmToMinutes(quiet.start);
  const endMin = parseHhmmToMinutes(quiet.end);
  const currentMin = local.hour * 60 + local.minute;
  const [endHour, endMinute] = quiet.end.split(':').map(Number);

  // 跨零点且当前在晚间（>= start）时，结束时刻在明天
  const addDays = startMin > endMin && currentMin >= startMin ? 1 : 0;
  const targetDayDate = new Date(
    Date.UTC(local.year, local.month - 1, local.day + addDays),
  );
  return zonedLocalToUtc(
    targetDayDate.getUTCFullYear(),
    targetDayDate.getUTCMonth() + 1,
    targetDayDate.getUTCDate(),
    endHour,
    endMinute,
    tz,
  );
}
