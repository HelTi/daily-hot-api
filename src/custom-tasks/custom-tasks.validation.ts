import { z } from 'zod';
import type { AdminFieldError } from '../admin/contracts';
import { parseEmailRecipients } from '../notifications/channels/email-smtp.config';
import { computeNextRunAt } from '../task-schedules/cron-next-run';
import { compileSchedulePlan } from '../task-schedules/task-schedule-plan';
import type {
  AdminCustomTaskAiAssistRequest,
  CustomTaskPayload,
  CustomTaskPortfolioHolding,
  CustomTaskPortfolioInput,
  CustomTaskSchedulePlan,
} from './custom-tasks.types';
import { parseAShareSymbol } from './quotes/a-share-symbol';

export const MAX_CUSTOM_TASKS = 30;
export const MAX_PRIVATE_CONTEXT_CHARS = 8000;
export const MAX_AI_PROMPT_CHARS = 4000;
export const MAX_HOT_SOURCES_PER_TASK = 10;
export const MAX_WEB_SEARCH_QUERIES = 15;
export const MAX_PORTFOLIO_HOLDINGS = 25;
export const MAX_COST_PRICE_DECIMALS = 3;
export const DEFAULT_CUSTOM_TASK_TIMEZONE = 'Asia/Shanghai';

export function hasAtMostDecimals(value: number, maxDecimals: number): boolean {
  if (!Number.isFinite(value)) return false;
  const factor = 10 ** maxDecimals;
  return Math.round(value * factor) / factor === value;
}

const clockSchema = z
  .string()
  .length(5, '时间格式须为 HH:mm')
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, '时间格式须为 HH:mm');

const customTaskPlanSchema = z.discriminatedUnion('frequency', [
  z
    .object({
      frequency: z.literal('hours'),
      interval: z
        .number()
        .int()
        .min(1)
        .max(12)
        .refine((interval) => 24 % interval === 0, '小时间隔须能整除 24'),
      minute: z.number().int().min(0).max(59),
    })
    .strict(),
  z.object({ frequency: z.literal('daily'), time: clockSchema }).strict(),
  z
    .object({
      frequency: z.literal('weekly'),
      daysOfWeek: z
        .array(z.number().int().min(0).max(6))
        .min(1, '请至少选择一天')
        .max(7)
        .refine((days) => new Set(days).size === days.length, '星期不能重复'),
      time: clockSchema,
    })
    .strict(),
  z
    .object({
      frequency: z.literal('monthly'),
      dayOfMonth: z.number().int().min(1).max(31),
      time: clockSchema,
    })
    .strict(),
]);

const portfolioHoldingSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(1, '股票代码不能为空')
      .max(16, '股票代码最多 16 字符'),
    exchange: z.enum(['SH', 'SZ', 'BJ']).optional(),
    name: z.string().trim().max(32, '标的名称最多 32 字').optional(),
    shares: z
      .number()
      .finite('持仓股数必须是合法数字')
      .min(0, '持仓股数不能为负数')
      .max(1_000_000_000, '持仓股数过大')
      .optional(),
    costPrice: z
      .number()
      .finite('成本价必须是合法数字')
      .gt(0, '成本价须大于 0')
      .max(1_000_000, '成本价过高')
      .refine(
        (val) => hasAtMostDecimals(val, MAX_COST_PRICE_DECIMALS),
        `成本价最多保留 ${MAX_COST_PRICE_DECIMALS} 位小数`,
      )
      .optional(),
    weightPercent: z
      .number()
      .finite('参考仓位必须是合法数字')
      .min(0, '参考仓位不能为负数')
      .max(100, '参考仓位不能超过 100%')
      .optional(),
    stopLossPrice: z
      .number()
      .finite('止损观察价必须是合法数字')
      .gt(0, '止损观察价须大于 0')
      .max(1_000_000, '止损观察价过高')
      .optional(),
    takeProfitPrice: z
      .number()
      .finite('止盈观察价必须是合法数字')
      .gt(0, '止盈观察价须大于 0')
      .max(1_000_000, '止盈观察价过高')
      .optional(),
    note: z.string().trim().max(120, '备注最多 120 字').optional(),
  })
  .strict();

const MAX_RECENT_PORTFOLIO_TRADES = 20;

const portfolioTradeRecordSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    date: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{2}-\d{2}$/, '交易日期须为 YYYY-MM-DD'),
    action: z.enum(['buy', 'sell', 'dividend', 'cash_in', 'cash_out']),
    code: z.string().trim().max(16).optional(),
    exchange: z.enum(['SH', 'SZ', 'BJ']).optional(),
    name: z.string().trim().max(32).optional(),
    shares: z.number().finite().min(0).max(1_000_000_000).optional(),
    price: z.number().finite().gt(0).max(1_000_000).optional(),
    amount: z.number().finite().min(0).max(1_000_000_000).optional(),
    note: z.string().trim().max(120).optional(),
  })
  .strict();

const portfolioInputSchema = z
  .object({
    enabled: z.boolean().default(false),
    cashBalance: z
      .number()
      .finite('现金余额必须是合法数字')
      .min(0, '现金余额不能为负数')
      .max(1_000_000_000, '现金余额过大')
      .optional(),
    skipNonTradingDays: z.boolean().optional(),
    recentTrades: z
      .array(portfolioTradeRecordSchema)
      .max(
        MAX_RECENT_PORTFOLIO_TRADES,
        `最多保留 ${MAX_RECENT_PORTFOLIO_TRADES} 条近期调仓记录`,
      )
      .optional(),
    holdings: z
      .array(portfolioHoldingSchema)
      .max(
        MAX_PORTFOLIO_HOLDINGS,
        `最多配置 ${MAX_PORTFOLIO_HOLDINGS} 个持仓标的`,
      )
      .default([]),
  })
  .strict();

export function validatePortfolioInput(
  raw: unknown,
  options: { allowEmpty?: boolean; fieldPrefix?: string } = {},
):
  | { ok: true; value: CustomTaskPortfolioInput }
  | { ok: false; fieldErrors: AdminFieldError[] } {
  const prefix = options.fieldPrefix ?? 'inputs.portfolio';
  const parsed = portfolioInputSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      fieldErrors: parsed.error.issues.map((issue) => ({
        field:
          issue.path.length > 0 ? `${prefix}.${issue.path.join('.')}` : prefix,
        message: issue.message,
      })),
    };
  }

  const data = parsed.data;
  const fieldErrors: AdminFieldError[] = [];
  const normalizedHoldings: CustomTaskPortfolioHolding[] = [];
  const seenSymbols = new Set<string>();

  data.holdings.forEach((item, index) => {
    const normalized = parseAShareSymbol(item.code, item.exchange);
    if (!normalized) {
      fieldErrors.push({
        field: `${prefix}.holdings.${index}.code`,
        message: `无法识别的 A 股代码：${item.code}（请输入 6 位沪深北代码，如 600519、000858、510300）`,
      });
      return;
    }

    if (seenSymbols.has(normalized.symbol)) {
      fieldErrors.push({
        field: `${prefix}.holdings.${index}.code`,
        message: `持仓标的代码重复：${normalized.symbol}`,
      });
      return;
    }
    seenSymbols.add(normalized.symbol);

    normalizedHoldings.push({
      code: normalized.code,
      exchange: normalized.exchange,
      ...(item.name ? { name: item.name } : {}),
      ...(item.shares !== undefined ? { shares: item.shares } : {}),
      ...(item.costPrice !== undefined ? { costPrice: item.costPrice } : {}),
      ...(item.weightPercent !== undefined
        ? { weightPercent: item.weightPercent }
        : {}),
      ...(item.stopLossPrice !== undefined
        ? { stopLossPrice: item.stopLossPrice }
        : {}),
      ...(item.takeProfitPrice !== undefined
        ? { takeProfitPrice: item.takeProfitPrice }
        : {}),
      ...(item.note ? { note: item.note } : {}),
    });
  });

  if (data.enabled && data.holdings.length === 0 && !options.allowEmpty) {
    fieldErrors.push({
      field: `${prefix}.holdings`,
      message: '开启 A 股持仓行情时请至少添加 1 个持仓标的',
    });
  }

  if (fieldErrors.length > 0) {
    return { ok: false, fieldErrors };
  }

  return {
    ok: true,
    value: {
      enabled: data.enabled,
      ...(data.cashBalance !== undefined
        ? { cashBalance: data.cashBalance }
        : {}),
      ...(data.skipNonTradingDays !== undefined
        ? { skipNonTradingDays: data.skipNonTradingDays }
        : {}),
      ...(data.recentTrades && data.recentTrades.length > 0
        ? { recentTrades: data.recentTrades }
        : {}),
      holdings: normalizedHoldings,
    },
  };
}

const customTaskPayloadSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, '任务名称不能为空')
      .max(64, '任务名称最多 64 字'),
    description: z.string().trim().max(200, '任务描述最多 200 字').default(''),
    enabled: z.boolean(),
    schedule: z
      .object({
        plan: customTaskPlanSchema,
        timezone: z
          .string()
          .trim()
          .min(1)
          .max(64)
          .default(DEFAULT_CUSTOM_TASK_TIMEZONE),
      })
      .strict(),
    inputs: z
      .object({
        privateContext: z
          .string()
          .trim()
          .max(
            MAX_PRIVATE_CONTEXT_CHARS,
            `个人上下文最多 ${MAX_PRIVATE_CONTEXT_CHARS} 字`,
          )
          .default(''),
        hotSources: z
          .object({
            enabled: z.boolean(),
            sources: z
              .array(z.string().trim().min(1))
              .max(MAX_HOT_SOURCES_PER_TASK),
            topPerSource: z.number().int().min(1).max(20),
            mode: z.enum(['live', 'history']),
            lookbackHours: z.number().int().min(1).max(72),
          })
          .strict(),
        webSearch: z
          .object({
            enabled: z.boolean(),
            mode: z.enum(['static', 'ai_planned']),
            queries: z
              .array(
                z
                  .string()
                  .trim()
                  .min(1, '搜索关键词不能为空')
                  .max(200, '单条搜索词最多 200 字'),
              )
              .max(
                MAX_WEB_SEARCH_QUERIES,
                `最多配置 ${MAX_WEB_SEARCH_QUERIES} 条搜索词`,
              ),
            maxQueries: z.number().int().min(1).max(MAX_WEB_SEARCH_QUERIES),
            timeRange: z.enum(['day', 'week', 'month', 'none']),
            providers: z
              .array(z.enum(['tavily', 'deepseek']))
              .min(1, '请至少选择 1 个搜索供应商')
              .max(2)
              .refine(
                (items) => new Set(items).size === items.length,
                '搜索供应商不能重复',
              ),
          })
          .strict(),
        portfolio: portfolioInputSchema.optional(),
      })
      .strict(),
    ai: z
      .object({
        prompt: z
          .string()
          .trim()
          .min(1, '请填写 AI 分析指令')
          .max(
            MAX_AI_PROMPT_CHARS,
            `AI 分析指令最多 ${MAX_AI_PROMPT_CHARS} 字`,
          ),
        model: z.string().trim().max(128, '模型标识最多 128 字').default(''),
        avoidRecentDuplicates: z.boolean().default(true),
        recentHistoryDays: z.number().int().min(1).max(7).default(3),
        includePreviousSummary: z.boolean().default(false),
      })
      .strict(),
    delivery: z
      .object({
        channels: z
          .array(z.enum(['email', 'feishu', 'dingtalk', 'telegram', 'webhook']))
          .min(1, '请至少选择一种推送渠道')
          .max(5)
          .refine(
            (items) => new Set(items).size === items.length,
            '推送渠道不能重复',
          ),
        emailSubject: z
          .string()
          .trim()
          .min(1, '请填写推送标题模板')
          .max(200, '推送标题模板最多 200 字'),
        emailTo: z
          .string()
          .trim()
          .max(512, '收件邮箱最多 512 字符')
          .default(''),
        onEmpty: z.enum(['send', 'skip']),
      })
      .strict(),
  })
  .strict();

export interface ValidatedCustomTaskInput {
  payload: CustomTaskPayload;
  cronExpression: string;
  nextRunAt: Date | null;
}

export function isValidIanaTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

export function validateCustomTaskPayload(
  raw: unknown,
  knownHotSources: ReadonlySet<string>,
  now: Date = new Date(),
):
  | { ok: true; value: ValidatedCustomTaskInput }
  | { ok: false; fieldErrors: AdminFieldError[] } {
  const parsed = customTaskPayloadSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: AdminFieldError[] = parsed.error.issues.map((issue) => ({
      field: issue.path.join('.') || 'payload',
      message: issue.message,
    }));
    return { ok: false, fieldErrors };
  }

  const data = parsed.data;
  const fieldErrors: AdminFieldError[] = [];

  if (!isValidIanaTimezone(data.schedule.timezone)) {
    fieldErrors.push({
      field: 'schedule.timezone',
      message: `无效的时区标识：${data.schedule.timezone}`,
    });
  }

  const cronExpression = compileSchedulePlan(data.schedule.plan);
  if (!cronExpression) {
    fieldErrors.push({
      field: 'schedule.plan',
      message: '执行计划无法编译为合法的 Cron 表达式',
    });
  }

  const uniqueSources = [...new Set(data.inputs.hotSources.sources)];
  if (uniqueSources.length !== data.inputs.hotSources.sources.length) {
    fieldErrors.push({
      field: 'inputs.hotSources.sources',
      message: '热榜来源不能重复',
    });
  }
  if (data.inputs.hotSources.enabled) {
    if (uniqueSources.length === 0) {
      fieldErrors.push({
        field: 'inputs.hotSources.sources',
        message: '开启热榜输入时请至少选择 1 个来源',
      });
    } else {
      const unknown = uniqueSources.filter((s) => !knownHotSources.has(s));
      if (unknown.length > 0) {
        fieldErrors.push({
          field: 'inputs.hotSources.sources',
          message: `未知的热榜来源：${unknown.join(', ')}`,
        });
      }
    }
  }

  if (
    data.inputs.webSearch.enabled &&
    data.inputs.webSearch.mode === 'static' &&
    data.inputs.webSearch.queries.length === 0
  ) {
    fieldErrors.push({
      field: 'inputs.webSearch.queries',
      message: '固定关键词搜索模式下请至少填写 1 条搜索词',
    });
  }

  let validatedPortfolio: CustomTaskPortfolioInput = {
    enabled: false,
    holdings: [],
  };
  if (data.inputs.portfolio !== undefined) {
    const portfolioCheck = validatePortfolioInput(data.inputs.portfolio);
    if (!portfolioCheck.ok) {
      fieldErrors.push(...portfolioCheck.fieldErrors);
    } else {
      validatedPortfolio = portfolioCheck.value;
    }
  }

  if (
    !data.inputs.privateContext &&
    !data.inputs.hotSources.enabled &&
    !data.inputs.webSearch.enabled &&
    !validatedPortfolio.enabled
  ) {
    fieldErrors.push({
      field: 'inputs',
      message: '请至少启用热榜、联网搜索、持仓行情或填写个人上下文中的一项输入',
    });
  }

  if (data.delivery.emailTo) {
    const parsedTo = parseEmailRecipients(data.delivery.emailTo);
    if (!parsedTo.ok) {
      fieldErrors.push({
        field: 'delivery.emailTo',
        message: parsedTo.message,
      });
    }
  }

  if (fieldErrors.length > 0 || !cronExpression) {
    return { ok: false, fieldErrors };
  }

  let nextRunAt: Date | null = null;
  if (data.enabled) {
    const nextIso = computeNextRunAt(
      cronExpression,
      data.schedule.timezone,
      new Date(now.getTime() + 1000),
    );
    if (!nextIso) {
      return {
        ok: false,
        fieldErrors: [
          {
            field: 'schedule.plan',
            message: '无法根据当前执行计划计算下次执行时间',
          },
        ],
      };
    }
    nextRunAt = new Date(nextIso);
  }

  const plan: CustomTaskSchedulePlan = data.schedule.plan;
  return {
    ok: true,
    value: {
      payload: {
        name: data.name,
        description: data.description,
        enabled: data.enabled,
        schedule: {
          plan,
          timezone: data.schedule.timezone,
        },
        inputs: {
          privateContext: data.inputs.privateContext,
          hotSources: {
            ...data.inputs.hotSources,
            sources: uniqueSources,
          },
          webSearch: data.inputs.webSearch,
          portfolio: validatedPortfolio,
        },
        ai: data.ai,
        delivery: data.delivery,
      },
      cronExpression,
      nextRunAt,
    },
  };
}

export const MAX_AI_ASSIST_RAW_TEXT_CHARS = 4000;
export const MAX_AI_ASSIST_USER_INSTRUCTION_CHARS = 500;

const aiAssistPortfolioRequestSchema = z
  .object({
    scope: z.literal('portfolio'),
    rawText: z
      .string()
      .trim()
      .min(1, '请先粘贴持仓文本')
      .max(
        MAX_AI_ASSIST_RAW_TEXT_CHARS,
        `持仓文本最多 ${MAX_AI_ASSIST_RAW_TEXT_CHARS} 字`,
      ),
    model: z.string().trim().max(128, '模型标识最多 128 字').optional(),
  })
  .strict();

const aiAssistContextRequestSchema = z
  .object({
    scope: z.literal('context'),
    taskName: z.string().trim().max(64, '任务名称最多 64 字').optional(),
    privateContext: z
      .string()
      .trim()
      .max(
        MAX_PRIVATE_CONTEXT_CHARS,
        `个人上下文最多 ${MAX_PRIVATE_CONTEXT_CHARS} 字`,
      )
      .optional(),
    portfolio: z
      .object({
        cashBalance: z
          .number()
          .finite('现金余额必须是合法数字')
          .min(0, '现金余额不能为负数')
          .max(1_000_000_000, '现金余额过大')
          .optional(),
        holdings: z.array(z.unknown()),
      })
      .strict(),
    model: z.string().trim().max(128, '模型标识最多 128 字').optional(),
  })
  .strict();

const aiAssistPromptRequestSchema = z
  .object({
    scope: z.literal('prompt'),
    style: z.enum([
      'fundamental',
      'short_term',
      'concise',
      'risk_first',
      'deep_read',
      'digest',
      'trend_insight',
      'custom',
    ]),
    userInstruction: z
      .string()
      .trim()
      .max(
        MAX_AI_ASSIST_USER_INSTRUCTION_CHARS,
        `补充要求最多 ${MAX_AI_ASSIST_USER_INSTRUCTION_CHARS} 字`,
      )
      .optional(),
    currentPrompt: z
      .string()
      .trim()
      .max(MAX_AI_PROMPT_CHARS, `当前指令最多 ${MAX_AI_PROMPT_CHARS} 字`)
      .optional(),
    taskName: z.string().trim().max(64, '任务名称最多 64 字').optional(),
    privateContext: z
      .string()
      .trim()
      .max(
        MAX_PRIVATE_CONTEXT_CHARS,
        `个人上下文最多 ${MAX_PRIVATE_CONTEXT_CHARS} 字`,
      )
      .optional(),
    hasPortfolio: z.boolean(),
    holdingNames: z
      .array(z.string().trim().min(1).max(40))
      .max(MAX_PORTFOLIO_HOLDINGS, `最多传入 ${MAX_PORTFOLIO_HOLDINGS} 个标的`)
      .optional(),
    hasHotSources: z.boolean(),
    hasWebSearch: z.boolean(),
    includePreviousSummary: z.boolean(),
    model: z.string().trim().max(128, '模型标识最多 128 字').optional(),
  })
  .strict();

const aiAssistTradeRequestSchema = z
  .object({
    scope: z.literal('trade'),
    rawText: z
      .string()
      .trim()
      .min(1, '请先输入调仓描述')
      .max(2000, '调仓描述最多 2000 字'),
    portfolio: z
      .object({
        cashBalance: z
          .number()
          .finite('现金余额必须是合法数字')
          .min(0, '现金余额不能为负数')
          .max(1_000_000_000, '现金余额过大')
          .optional(),
        holdings: z.array(z.unknown()).default([]),
      })
      .strict(),
    model: z.string().trim().max(128, '模型标识最多 128 字').optional(),
  })
  .strict();

const aiAssistRequestSchema = z.discriminatedUnion('scope', [
  aiAssistPortfolioRequestSchema,
  aiAssistContextRequestSchema,
  aiAssistPromptRequestSchema,
  aiAssistTradeRequestSchema,
]);

export function validateCustomTaskAiAssistRequest(
  raw: unknown,
):
  | { ok: true; value: AdminCustomTaskAiAssistRequest }
  | { ok: false; fieldErrors: AdminFieldError[] } {
  const parsed = aiAssistRequestSchema.safeParse(raw);
  if (!parsed.success) {
    return {
      ok: false,
      fieldErrors: parsed.error.issues.map((issue) => ({
        field: issue.path.join('.') || 'payload',
        message: issue.message,
      })),
    };
  }

  const data = parsed.data;
  if (data.scope === 'portfolio') {
    return {
      ok: true,
      value: {
        scope: 'portfolio',
        rawText: data.rawText,
        ...(data.model ? { model: data.model } : {}),
      },
    };
  }

  if (data.scope === 'context') {
    const portfolioCheck = validatePortfolioInput(
      {
        enabled: true,
        ...(data.portfolio.cashBalance !== undefined
          ? { cashBalance: data.portfolio.cashBalance }
          : {}),
        holdings: data.portfolio.holdings,
      },
      { allowEmpty: false, fieldPrefix: 'portfolio' },
    );
    if (!portfolioCheck.ok) {
      return portfolioCheck;
    }
    return {
      ok: true,
      value: {
        scope: 'context',
        ...(data.taskName ? { taskName: data.taskName } : {}),
        ...(data.privateContext ? { privateContext: data.privateContext } : {}),
        portfolio: {
          ...(portfolioCheck.value.cashBalance !== undefined
            ? { cashBalance: portfolioCheck.value.cashBalance }
            : {}),
          holdings: portfolioCheck.value.holdings,
        },
        ...(data.model ? { model: data.model } : {}),
      },
    };
  }

  if (data.scope === 'trade') {
    const portfolioCheck = validatePortfolioInput(
      {
        enabled: true,
        ...(data.portfolio.cashBalance !== undefined
          ? { cashBalance: data.portfolio.cashBalance }
          : {}),
        holdings: data.portfolio.holdings,
      },
      { allowEmpty: true, fieldPrefix: 'portfolio' },
    );
    if (!portfolioCheck.ok) {
      return portfolioCheck;
    }
    return {
      ok: true,
      value: {
        scope: 'trade',
        rawText: data.rawText,
        portfolio: {
          ...(portfolioCheck.value.cashBalance !== undefined
            ? { cashBalance: portfolioCheck.value.cashBalance }
            : {}),
          holdings: portfolioCheck.value.holdings,
        },
        ...(data.model ? { model: data.model } : {}),
      },
    };
  }

  return {
    ok: true,
    value: {
      scope: 'prompt',
      style: data.style,
      ...(data.userInstruction
        ? { userInstruction: data.userInstruction }
        : {}),
      ...(data.currentPrompt ? { currentPrompt: data.currentPrompt } : {}),
      ...(data.taskName ? { taskName: data.taskName } : {}),
      ...(data.privateContext ? { privateContext: data.privateContext } : {}),
      hasPortfolio: data.hasPortfolio,
      ...(data.holdingNames && data.holdingNames.length > 0
        ? { holdingNames: data.holdingNames }
        : {}),
      hasHotSources: data.hasHotSources,
      hasWebSearch: data.hasWebSearch,
      includePreviousSummary: data.includePreviousSummary,
      ...(data.model ? { model: data.model } : {}),
    },
  };
}
