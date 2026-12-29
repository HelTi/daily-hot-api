import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { CustomTasksAiClient } from '../../custom-tasks/custom-tasks.ai.client';
import { CustomTasksDispatcherService } from '../../custom-tasks/custom-tasks.dispatcher';
import { CustomTasksRunnerService } from '../../custom-tasks/custom-tasks.runner';
import { CUSTOM_TASK_TEMPLATES } from '../../custom-tasks/custom-tasks.templates';
import {
  MAX_CUSTOM_TASKS,
  validateCustomTaskAiAssistRequest,
  validateCustomTaskPayload,
  validatePortfolioInput,
} from '../../custom-tasks/custom-tasks.validation';
import {
  A_SHARE_BENCHMARK_SYMBOLS,
  isLikelySameStockName,
  parseAShareSymbol,
  type NormalizedAShareSymbol,
} from '../../custom-tasks/quotes/a-share-symbol';
import { AShareQuoteService } from '../../custom-tasks/quotes/a-share-quote.service';
import {
  buildPortfolioSnapshot,
  extractBenchmarkQuotes,
  extractRecentTradeSymbolsForDate,
} from '../../custom-tasks/quotes/portfolio-calculator';
import { DailyBriefConfigService } from '../../daily-brief/daily-brief.config';
import {
  CustomTaskRunConflictError,
  CustomTaskRunRepository,
} from '../../database/repositories/custom-task-run.repository';
import { CustomTaskRepository } from '../../database/repositories/custom-task.repository';
import type { CustomTaskRun } from '../../database/schemas/custom-task-run.schema';
import type { CustomTask } from '../../database/schemas/custom-task.schema';
import { HotListsService } from '../../host-lists/hot-lists.service';
import { EmailNotificationChannel } from '../../notifications/channels/email-notification.channel';
import { NotificationsService } from '../../notifications/notifications.service';
import { RuntimeSettingsService } from '../../runtime-settings/runtime-settings.service';
import { TaskSchedulesService } from '../../task-schedules/task-schedules.service';
import type {
  AdminCustomTaskAiAssistResponse,
  AdminCustomTaskPortfolioHistoryResponse,
  AdminCustomTaskQuotePreviewResponse,
  AdminCustomTaskRunsResponse,
  AdminCustomTasksCapabilitiesResponse,
  AdminCustomTasksListResponse,
  AdminCustomTaskTriggerResponse,
  CustomTaskAiAssistHoldingNoteSuggestion,
  CustomTaskAiAssistPortfolioItem,
  CustomTaskAiAssistTradeDraft,
  CustomTaskDetail,
  CustomTaskRunDetail,
  CustomTaskRunItem,
  CustomTaskSummary,
} from '../contracts';

const STALE_RUN_MINUTES = 10;

@Injectable()
export class AdminCustomTasksService {
  private readonly logger = new Logger(AdminCustomTasksService.name);

  constructor(
    private readonly customTaskRepo: CustomTaskRepository,
    private readonly customTaskRunRepo: CustomTaskRunRepository,
    private readonly dispatcher: CustomTasksDispatcherService,
    private readonly runner: CustomTasksRunnerService,
    private readonly aiClient: CustomTasksAiClient,
    private readonly hotListsService: HotListsService,
    private readonly dailyBriefConfig: DailyBriefConfigService,
    private readonly emailChannel: EmailNotificationChannel,
    private readonly runtimeSettings: RuntimeSettingsService,
    private readonly taskSchedules: TaskSchedulesService,
    @Optional() private readonly quoteService?: AShareQuoteService,
    @Optional() private readonly notifications?: NotificationsService,
  ) {}

  getCapabilities(): AdminCustomTasksCapabilitiesResponse {
    const defaultModel = this.runtimeSettings.isReady()
      ? this.runtimeSettings.get('AI_MODEL')
      : this.runtimeSettings.getBaseline().AI_MODEL;

    const channels = this.notifications
      ? this.notifications.getChannelStatuses()
      : {
          email: this.emailChannel.isConfigured(),
          feishu: false,
          dingtalk: false,
          telegram: false,
          webhook: false,
        };

    return {
      templates: [...CUSTOM_TASK_TEMPLATES],
      hotSources: this.hotListsService.getAllSourcesDetail().map((source) => ({
        name: source.name,
        title: source.title,
        type: source.type,
      })),
      providers: {
        aiConfigured: this.aiClient.isConfigured(),
        tavilyConfigured: this.dailyBriefConfig.tavilyConfigured,
        deepseekSearchConfigured:
          this.dailyBriefConfig.deepseekSearchConfigured,
        emailConfigured: channels.email,
        channels,
        defaultModel,
      },
      serverTimezone: this.taskSchedules.serverTimezone,
      maxTasks: MAX_CUSTOM_TASKS,
    };
  }

  async listTasks(): Promise<AdminCustomTasksListResponse> {
    await this.ensureReady();
    const tasks = await this.withStorage(() => this.customTaskRepo.findAll());
    const now = new Date();
    const staleBefore = new Date(now.getTime() - STALE_RUN_MINUTES * 60_000);
    await this.withStorage(() =>
      Promise.all(
        tasks.map((task) =>
          this.customTaskRunRepo.reclaimStale(task._id, staleBefore, now),
        ),
      ),
    );
    const runningTaskIds = await this.withStorage(() =>
      this.customTaskRunRepo.findRunningTaskIds(tasks.map((task) => task._id)),
    );

    return {
      items: tasks.map((task) =>
        toCustomTaskSummary(task, runningTaskIds.has(task._id)),
      ),
      serverTimezone: this.taskSchedules.serverTimezone,
    };
  }

  async getTask(id: string): Promise<CustomTaskDetail> {
    await this.ensureReady();
    const task = await this.requireTask(id);
    const now = new Date();
    await this.withStorage(() =>
      this.customTaskRunRepo.reclaimStale(
        id,
        new Date(now.getTime() - STALE_RUN_MINUTES * 60_000),
        now,
      ),
    );
    const runningSet = await this.withStorage(() =>
      this.customTaskRunRepo.findRunningTaskIds([id]),
    );
    return toCustomTaskSummary(task, runningSet.has(id));
  }

  async createTask(rawPayload: unknown): Promise<CustomTaskDetail> {
    await this.ensureReady();
    const count = await this.withStorage(() => this.customTaskRepo.countAll());
    if (count >= MAX_CUSTOM_TASKS) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: `最多只能创建 ${MAX_CUSTOM_TASKS} 个自定义任务，请先清理不用的任务`,
      });
    }

    const knownSources = new Set(this.hotListsService.getAllSources());
    const validation = validateCustomTaskPayload(rawPayload, knownSources);
    if (!validation.ok) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '提交的自定义任务配置不合法',
        fieldErrors: validation.fieldErrors,
      });
    }

    const { payload, cronExpression, nextRunAt } = validation.value;
    const created = await this.withStorage(() =>
      this.customTaskRepo.create({
        id: randomUUID(),
        name: payload.name,
        description: payload.description,
        enabled: payload.enabled,
        schedule: {
          plan: payload.schedule.plan,
          cronExpression,
          timezone: payload.schedule.timezone,
          nextRunAt,
        },
        inputs: payload.inputs,
        ai: payload.ai,
        delivery: payload.delivery,
      }),
    );

    return toCustomTaskSummary(created, false);
  }

  async updateTask(
    id: string,
    rawBody: Record<string, unknown>,
  ): Promise<CustomTaskDetail> {
    await this.ensureReady();
    const baseRevision = rawBody?.baseRevision;
    if (
      typeof baseRevision !== 'number' ||
      !Number.isInteger(baseRevision) ||
      baseRevision < 1
    ) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '缺少有效的 baseRevision',
      });
    }

    const payloadInput = { ...rawBody };
    delete payloadInput.baseRevision;

    const knownSources = new Set(this.hotListsService.getAllSources());
    const validation = validateCustomTaskPayload(payloadInput, knownSources);
    if (!validation.ok) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '提交的自定义任务配置不合法',
        fieldErrors: validation.fieldErrors,
      });
    }

    const { payload, cronExpression, nextRunAt } = validation.value;
    const result = await this.withStorage(() =>
      this.customTaskRepo.updateWithRevision(id, baseRevision, {
        name: payload.name,
        description: payload.description,
        enabled: payload.enabled,
        schedule: {
          plan: payload.schedule.plan,
          cronExpression,
          timezone: payload.schedule.timezone,
          nextRunAt,
        },
        inputs: payload.inputs,
        ai: payload.ai,
        delivery: payload.delivery,
      }),
    );

    if (!result.ok) {
      if (result.reason === 'not_found') {
        throw new NotFoundException({
          code: 'not_found',
          message: '未找到该自定义任务',
        });
      }
      throw new ConflictException({
        code: 'revision_conflict',
        message: '任务配置已被其他修改更新，请刷新后重试',
        currentRevision: result.currentRevision,
      });
    }

    const runningSet = await this.withStorage(() =>
      this.customTaskRunRepo.findRunningTaskIds([id]),
    );
    return toCustomTaskSummary(result.task, runningSet.has(id));
  }

  async deleteTask(id: string): Promise<void> {
    await this.ensureReady();
    const deleted = await this.withStorage(() =>
      this.customTaskRepo.deleteById(id),
    );
    if (!deleted) {
      throw new NotFoundException({
        code: 'not_found',
        message: '未找到该自定义任务',
      });
    }
    await this.withStorage(() => this.customTaskRunRepo.deleteByTaskId(id));
  }

  async triggerRun(
    id: string,
    options: { sendDelivery: boolean },
  ): Promise<AdminCustomTaskTriggerResponse> {
    await this.ensureReady();
    const task = await this.requireTask(id);

    if (!this.aiClient.isConfigured()) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '请先在「配置 → 运行时配置 → 共用模型」配置 OPENAI_API_KEY',
      });
    }

    if (options.sendDelivery && task.delivery.channels.length > 0) {
      const invalidChannels: string[] = [];
      for (const ch of task.delivery.channels) {
        const check = this.notifications
          ? this.notifications.inspectChannel(
              ch,
              task.delivery.emailTo || undefined,
            )
          : ch === 'email'
            ? this.emailChannel.inspectConfig(
                task.delivery.emailTo || undefined,
              )
            : { ok: false, message: `推送渠道 ${ch} 尚未配置` };
        if (!check.ok) {
          invalidChannels.push(`${ch}: ${check.message}`);
        }
      }
      if (invalidChannels.length > 0) {
        throw new BadRequestException({
          code: 'invalid_request',
          message: `所选推送渠道未就绪（${invalidChannels.join('；')}）`,
        });
      }
    }

    const now = new Date();
    const staleBefore = new Date(now.getTime() - STALE_RUN_MINUTES * 60_000);
    await this.withStorage(() =>
      this.customTaskRunRepo.reclaimStale(id, staleBefore, now),
    );

    let run: CustomTaskRun;
    try {
      run = await this.customTaskRunRepo.insertRunning({
        id: randomUUID(),
        taskId: task._id,
        taskName: task.name,
        trigger: options.sendDelivery ? 'manual' : 'preview',
        sendDelivery: options.sendDelivery,
        startedAt: now,
      });
    } catch (error) {
      if (error instanceof CustomTaskRunConflictError) {
        throw new ConflictException({
          code: 'task_running',
          message: error.message,
        });
      }
      throw this.storageUnavailable(error);
    }

    void this.runner.executeRun(task, run, {
      sendDelivery: options.sendDelivery,
    });

    return {
      runId: run._id,
      taskId: task._id,
      status: 'running',
      sendDelivery: options.sendDelivery,
    };
  }

  async listRuns(
    taskId: string,
    page = 1,
    limit = 20,
  ): Promise<AdminCustomTaskRunsResponse> {
    await this.ensureReady();
    await this.requireTask(taskId);
    const safePage = Math.max(1, Math.trunc(page));
    const safeLimit = Math.min(100, Math.max(1, Math.trunc(limit)));

    const now = new Date();
    await this.withStorage(() =>
      this.customTaskRunRepo.reclaimStale(
        taskId,
        new Date(now.getTime() - STALE_RUN_MINUTES * 60_000),
        now,
      ),
    );

    const result = await this.withStorage(() =>
      this.customTaskRunRepo.listByTask(taskId, safePage, safeLimit),
    );
    return {
      items: result.items.map(toCustomTaskRunItem),
      total: result.total,
      page: safePage,
      limit: safeLimit,
    };
  }

  async getRunDetail(
    taskId: string,
    runId: string,
  ): Promise<CustomTaskRunDetail> {
    await this.ensureReady();
    const run = await this.withStorage(() =>
      this.customTaskRunRepo.findById(taskId, runId),
    );
    if (!run) {
      throw new NotFoundException({
        code: 'not_found',
        message: '未找到该执行报告记录',
      });
    }
    return {
      ...toCustomTaskRunItem(run),
      evidenceBriefs: run.evidenceBriefs ?? [],
      ...(run.reportMarkdown !== undefined
        ? { reportMarkdown: run.reportMarkdown }
        : {}),
      ...(run.portfolioSnapshot !== undefined
        ? { portfolioSnapshot: run.portfolioSnapshot }
        : {}),
      ...(run.previousRunSummary !== undefined
        ? { previousRunSummary: run.previousRunSummary }
        : {}),
    };
  }

  async getPortfolioHistory(
    taskId: string,
  ): Promise<AdminCustomTaskPortfolioHistoryResponse> {
    await this.ensureReady();
    const task = await this.requireTask(taskId);
    const points = await this.withStorage(() =>
      this.customTaskRunRepo.listPortfolioHistory(
        taskId,
        task.schedule.timezone || this.taskSchedules.serverTimezone,
      ),
    );
    return { points };
  }

  async previewPortfolioQuotes(
    rawBody: Record<string, unknown>,
  ): Promise<AdminCustomTaskQuotePreviewResponse> {
    const validation = validatePortfolioInput(
      {
        enabled: true,
        cashBalance: rawBody?.cashBalance,
        recentTrades: rawBody?.recentTrades,
        holdings: rawBody?.holdings,
      },
      { allowEmpty: false, fieldPrefix: 'portfolio' },
    );
    if (!validation.ok) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '持仓行情预览参数不合法',
        fieldErrors: validation.fieldErrors,
      });
    }

    const symbols = validation.value.holdings
      .map((item) => parseAShareSymbol(item.code, item.exchange))
      .filter((sym): sym is NormalizedAShareSymbol => Boolean(sym));
    const holdingSymbolSet = new Set(symbols.map((sym) => sym.symbol));
    const todayYmd = new Intl.DateTimeFormat('en-CA', {
      timeZone: this.taskSchedules.serverTimezone || 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const extraTradeSymbols = extractRecentTradeSymbolsForDate(
      validation.value.recentTrades,
      todayYmd,
      holdingSymbolSet,
    );

    const quoteOutcome = this.quoteService
      ? await this.quoteService.fetchQuotes(
          [...symbols, ...extraTradeSymbols, ...A_SHARE_BENCHMARK_SYMBOLS],
          { noCache: true },
        )
      : { quotes: new Map(), providersUsed: [], missingSymbols: [] };

    const benchmarks = extractBenchmarkQuotes(quoteOutcome.quotes);

    return buildPortfolioSnapshot(
      validation.value,
      quoteOutcome.quotes,
      quoteOutcome.providersUsed,
      new Date(),
      this.taskSchedules.serverTimezone,
      { benchmarks },
    );
  }

  async assistForm(
    rawBody: Record<string, unknown>,
  ): Promise<AdminCustomTaskAiAssistResponse> {
    const validation = validateCustomTaskAiAssistRequest(rawBody);
    if (!validation.ok) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'AI 辅助参数不合法',
        fieldErrors: validation.fieldErrors,
      });
    }

    if (!this.aiClient.isConfigured()) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '请先在「配置 → 运行时配置 → 共用模型」配置 OPENAI_API_KEY',
      });
    }

    const req = validation.value;
    try {
      if (req.scope === 'portfolio') {
        const parsed = await this.aiClient.parsePortfolioText({
          rawText: req.rawText,
          modelOverride: req.model,
        });

        const warnings = [...parsed.warnings];
        const normalizedList: Array<{
          raw: (typeof parsed.items)[number];
          normalized: NormalizedAShareSymbol | null;
        }> = [];
        const seenSymbols = new Set<string>();
        const validSymbols: NormalizedAShareSymbol[] = [];

        for (const rawItem of parsed.items) {
          const normalized = parseAShareSymbol(rawItem.code, rawItem.exchange);
          if (normalized) {
            if (seenSymbols.has(normalized.symbol)) {
              warnings.push(
                `已合并重复标的 ${rawItem.parsedName ? `${rawItem.parsedName} (` : ''}${normalized.symbol}${rawItem.parsedName ? ')' : ''}`,
              );
              continue;
            }
            seenSymbols.add(normalized.symbol);
            validSymbols.push(normalized);
          }
          normalizedList.push({ raw: rawItem, normalized });
        }

        const quoteOutcome =
          validSymbols.length > 0 && this.quoteService
            ? await this.quoteService.fetchQuotes(validSymbols, {
                noCache: true,
              })
            : { quotes: new Map(), providersUsed: [], missingSymbols: [] };

        const items: CustomTaskAiAssistPortfolioItem[] = normalizedList.map(
          ({ raw, normalized }) => {
            const base = {
              code: normalized?.code ?? raw.code,
              ...(normalized
                ? { exchange: normalized.exchange, symbol: normalized.symbol }
                : raw.exchange
                  ? { exchange: raw.exchange }
                  : {}),
              ...(raw.parsedName ? { parsedName: raw.parsedName } : {}),
              ...(raw.shares !== undefined ? { shares: raw.shares } : {}),
              ...(raw.costPrice !== undefined
                ? { costPrice: raw.costPrice }
                : {}),
              ...(raw.note ? { note: raw.note } : {}),
            };

            if (!normalized) {
              return {
                ...base,
                status: 'invalid_code',
                warning: raw.code
                  ? `无法识别的 A 股代码「${raw.code}」，请核对`
                  : '未识别到 6 位 A 股代码，请手动补全',
              };
            }

            const quote = quoteOutcome.quotes.get(normalized.symbol);
            if (!quote) {
              return {
                ...base,
                status: 'quote_missing',
                warning: '未获取到实时行情，请核对代码是否正确',
              };
            }

            const verifiedName = quote.name?.trim() || undefined;
            if (!isLikelySameStockName(raw.parsedName, verifiedName)) {
              return {
                ...base,
                ...(verifiedName ? { verifiedName } : {}),
                price: quote.price,
                status: 'name_mismatch',
                warning: `文本名称「${raw.parsedName}」与代码实际简称「${verifiedName}」不一致，请核对代码`,
              };
            }

            return {
              ...base,
              ...(verifiedName ? { verifiedName } : {}),
              price: quote.price,
              status: 'verified',
            };
          },
        );

        return {
          scope: 'portfolio',
          ...(parsed.cashBalance !== undefined
            ? { cashBalance: parsed.cashBalance }
            : {}),
          items,
          warnings,
          usedModel: parsed.usedModel,
        };
      }

      if (req.scope === 'context') {
        const symbols = req.portfolio.holdings
          .map((item) => parseAShareSymbol(item.code, item.exchange))
          .filter((sym): sym is NormalizedAShareSymbol => Boolean(sym));

        let quoteOutcome: Awaited<
          ReturnType<AShareQuoteService['fetchQuotes']>
        > = {
          quotes: new Map(),
          providersUsed: [],
          missingSymbols: [],
        };
        if (this.quoteService && symbols.length > 0) {
          try {
            quoteOutcome = await this.quoteService.fetchQuotes(symbols, {
              noCache: true,
            });
          } catch (error) {
            this.logger.warn(
              `生成持仓关注点时拉取行情失败，将按表单已有信息继续：${
                error instanceof Error ? error.message : String(error)
              }`,
            );
          }
        }

        const snapshot = buildPortfolioSnapshot(
          {
            enabled: true,
            ...(req.portfolio.cashBalance !== undefined
              ? { cashBalance: req.portfolio.cashBalance }
              : {}),
            holdings: req.portfolio.holdings,
          },
          quoteOutcome.quotes,
          quoteOutcome.providersUsed,
          new Date(),
          this.taskSchedules.serverTimezone,
        );

        const aiResult = await this.aiClient.suggestPortfolioContextAndNotes({
          taskName: req.taskName,
          privateContext: req.privateContext,
          portfolioMarkdown: snapshot.markdownTable,
          holdings: snapshot.holdings.map((row) => ({
            symbol: row.symbol,
            code: row.code,
            name: row.name,
            ...(row.note ? { existingNote: row.note } : {}),
          })),
          modelOverride: req.model,
        });

        const noteBySymbol = new Map<string, string>();
        const noteByCode = new Map<string, string>();
        for (const item of aiResult.holdingNotes) {
          if (item.symbol) noteBySymbol.set(item.symbol, item.note);
          if (item.code) noteByCode.set(item.code, item.note);
        }

        const holdingNotes: CustomTaskAiAssistHoldingNoteSuggestion[] =
          snapshot.holdings
            .map((row) => {
              const note =
                noteBySymbol.get(row.symbol) ?? noteByCode.get(row.code);
              if (!note) return null;
              return {
                symbol: row.symbol,
                code: row.code,
                name: row.name,
                note,
              };
            })
            .filter(
              (item): item is CustomTaskAiAssistHoldingNoteSuggestion =>
                item !== null,
            );

        return {
          scope: 'context',
          privateContext: aiResult.privateContext,
          holdingNotes,
          usedModel: aiResult.usedModel,
        };
      }

      if (req.scope === 'trade') {
        const todayYmd = new Intl.DateTimeFormat('en-CA', {
          timeZone: this.taskSchedules.serverTimezone || 'Asia/Shanghai',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
        }).format(new Date());

        const parsed = await this.aiClient.parseTradeText({
          rawText: req.rawText,
          holdings: req.portfolio.holdings,
          cashBalance: req.portfolio.cashBalance,
          today: todayYmd,
          modelOverride: req.model,
        });

        const symbolTargets: NormalizedAShareSymbol[] = [];
        for (const item of parsed.trades) {
          if (!item.code) continue;
          const sym = parseAShareSymbol(item.code, item.exchange);
          if (sym) symbolTargets.push(sym);
        }

        let quotesMap = new Map<string, { name?: string; price?: number }>();
        if (this.quoteService && symbolTargets.length > 0) {
          try {
            const quoteOutcome = await this.quoteService.fetchQuotes(
              symbolTargets,
              { noCache: true },
            );
            quotesMap = quoteOutcome.quotes;
          } catch (error) {
            this.logger.warn(
              `交易解析核验行情失败，跳过简称核验：${
                error instanceof Error ? error.message : String(error)
              }`,
            );
          }
        }

        const trades: CustomTaskAiAssistTradeDraft[] = parsed.trades.map(
          (item) => {
            const normalized = item.code
              ? parseAShareSymbol(item.code, item.exchange)
              : null;
            const quote = normalized
              ? quotesMap.get(normalized.symbol)
              : undefined;
            const verifiedName = quote?.name?.trim() || undefined;
            let warning: string | undefined;
            if (item.code && !normalized) {
              warning = `无法识别的 A 股代码「${item.code}」`;
            } else if (
              normalized &&
              item.name &&
              verifiedName &&
              !isLikelySameStockName(item.name, verifiedName)
            ) {
              warning = `名称「${item.name}」与代码实际简称「${verifiedName}」不一致`;
            }

            return {
              action: item.action,
              ...(normalized
                ? {
                    code: normalized.code,
                    exchange: normalized.exchange,
                    symbol: normalized.symbol,
                  }
                : item.code
                  ? { code: item.code }
                  : {}),
              ...(item.name ? { name: item.name } : {}),
              ...(verifiedName ? { verifiedName } : {}),
              ...(item.shares !== undefined ? { shares: item.shares } : {}),
              ...(item.price !== undefined ? { price: item.price } : {}),
              ...(item.amount !== undefined ? { amount: item.amount } : {}),
              ...(item.date ? { date: item.date } : {}),
              ...(item.note ? { note: item.note } : {}),
              ...(warning ? { warning } : {}),
            };
          },
        );

        return {
          scope: 'trade',
          trades,
          warnings: parsed.warnings,
          usedModel: parsed.usedModel,
        };
      }

      const promptResult = await this.aiClient.craftAnalysisPrompt({
        style: req.style,
        userInstruction: req.userInstruction,
        currentPrompt: req.currentPrompt,
        taskName: req.taskName,
        privateContext: req.privateContext,
        hasPortfolio: req.hasPortfolio,
        holdingNames: req.holdingNames,
        hasHotSources: req.hasHotSources,
        hasWebSearch: req.hasWebSearch,
        includePreviousSummary: req.includePreviousSummary,
        modelOverride: req.model,
      });

      return {
        scope: 'prompt',
        prompt: promptResult.prompt,
        summary: promptResult.summary,
        usedModel: promptResult.usedModel,
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(
        `自定义任务 AI 辅助生成失败（${req.scope}）: ${reason}`,
      );
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message: 'AI 辅助生成失败，请稍后重试',
      });
    }
  }

  private async ensureReady(): Promise<void> {
    const ready = await this.dispatcher.ensureIndexesReady();
    if (!ready) {
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message: '自定义任务存储暂不可用，请稍后重试',
      });
    }
  }

  private async requireTask(id: string): Promise<CustomTask> {
    const task = await this.withStorage(() => this.customTaskRepo.findById(id));
    if (!task) {
      throw new NotFoundException({
        code: 'not_found',
        message: '未找到该自定义任务',
      });
    }
    return task;
  }

  private async withStorage<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw this.storageUnavailable(error);
    }
  }

  private storageUnavailable(error: unknown): ServiceUnavailableException {
    const reason = error instanceof Error ? error.message : String(error);
    this.logger.error(`自定义任务存储不可用: ${reason}`);
    return new ServiceUnavailableException({
      code: 'unavailable',
      message: '自定义任务存储暂不可用，请稍后重试',
    });
  }
}

function toCustomTaskSummary(
  task: CustomTask,
  running: boolean,
): CustomTaskSummary {
  return {
    id: task._id,
    name: task.name,
    description: task.description,
    enabled: task.enabled,
    revision: task.revision,
    running,
    schedule: {
      plan: task.schedule.plan,
      cronExpression: task.schedule.cronExpression,
      timezone: task.schedule.timezone,
      nextRunAt: task.schedule.nextRunAt
        ? task.schedule.nextRunAt.toISOString()
        : null,
    },
    inputs: {
      ...task.inputs,
      portfolio: task.inputs.portfolio ?? { enabled: false, holdings: [] },
    },
    ai: {
      ...task.ai,
      includePreviousSummary: task.ai.includePreviousSummary ?? false,
    },
    delivery: task.delivery,
    lastRunAt: task.lastRunAt ? task.lastRunAt.toISOString() : null,
    lastRunStatus: task.lastRunStatus,
    lastRunId: task.lastRunId,
    lastReportTitle: task.lastReportTitle,
    createdAt: task.createdAt ? task.createdAt.toISOString() : null,
    updatedAt: task.updatedAt ? task.updatedAt.toISOString() : null,
  };
}

function toCustomTaskRunItem(run: CustomTaskRun): CustomTaskRunItem {
  return {
    runId: run._id,
    taskId: run.taskId,
    taskName: run.taskName,
    trigger: run.trigger,
    status: run.status,
    sendDelivery: run.sendDelivery,
    plannedQueries: run.plannedQueries ?? [],
    recentExcludedTitles: run.recentExcludedTitles ?? [],
    evidenceCount: run.evidenceCount ?? 0,
    ...(run.reportTitle !== undefined ? { reportTitle: run.reportTitle } : {}),
    reportTopics: run.reportTopics ?? [],
    ...(run.reportSummary !== undefined
      ? { reportSummary: run.reportSummary }
      : {}),
    ...(run.previousSummaryUsed !== undefined
      ? { previousSummaryUsed: run.previousSummaryUsed }
      : {}),
    deliveryResults: run.deliveryResults ?? [],
    usage: run.usage ?? { searchCalls: 0, modelCalls: 0 },
    ...(run.error !== undefined ? { error: run.error } : {}),
    startedAt: run.startedAt.toISOString(),
    ...(run.finishedAt ? { finishedAt: run.finishedAt.toISOString() } : {}),
    ...(run.durationMs !== undefined ? { durationMs: run.durationMs } : {}),
  };
}
