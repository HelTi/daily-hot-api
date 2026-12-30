import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { ZodError } from 'zod';
import { MonitorCandidateRepository } from '../../database/repositories/monitor-candidate.repository';
import { MonitorDispatchRepository } from '../../database/repositories/monitor-dispatch.repository';
import { MonitorHitRepository } from '../../database/repositories/monitor-hit.repository';
import { MonitorQuotaUsageRepository } from '../../database/repositories/monitor-quota-usage.repository';
import { MonitorRuleRepository } from '../../database/repositories/monitor-rule.repository';
import {
  DEFAULT_MONITOR_GLOBAL_SETTINGS,
  MonitorSettingsRepository,
} from '../../database/repositories/monitor-settings.repository';
import { XPostAccountRepository } from '../../database/repositories/x-post-account.repository';
import { HotListsService } from '../../host-lists/hot-lists.service';
import { MonitorsAiClient } from '../../monitors/monitors.ai.client';
import { MonitorsConfigService } from '../../monitors/monitors.config';
import { MonitorsDryRunService } from '../../monitors/monitors.dry-run.service';
import { renderMonitorEmail } from '../../monitors/monitors.email';
import { MonitorsIngestService } from '../../monitors/monitors.ingest.service';
import {
  toMonitorDispatchItem,
  toMonitorGlobalSettings,
  toMonitorHitItem,
  toMonitorRuleDetail,
} from '../../monitors/monitors.mapper';
import { MonitorsSearchService } from '../../monitors/monitors.search.service';
import { MONITOR_RULE_TEMPLATES } from '../../monitors/monitors.templates';
import type {
  AdminMonitorAiAssistResponse,
  AdminMonitorCapabilitiesResponse,
  AdminMonitorDispatchesResponse,
  AdminMonitorDryRunResponse,
  AdminMonitorHitsResponse,
  AdminMonitorOverviewResponse,
  AdminMonitorRulesResponse,
  MonitorConfidence,
  MonitorDeliveryStatus,
  MonitorDispatchDetail,
  MonitorDispatchItem,
  MonitorDispatchStatus,
  MonitorGlobalSettings,
  MonitorHitDetail,
  MonitorRuleDetail,
  MonitorRuleUsageToday,
  MonitorSourceType,
} from '../../monitors/monitors.types';
import {
  formatDateKeyInTimezone,
  monitorAiAssistPayloadSchema,
  monitorDryRunPayloadSchema,
  monitorFeedbackPayloadSchema,
  monitorGlobalSettingsPayloadSchema,
  monitorRuleConfigSchema,
  monitorRuleTogglePayloadSchema,
  monitorRuleUpdatePayloadSchema,
} from '../../monitors/monitors.validation';
import { MonitorsWorkerService } from '../../monitors/monitors.worker.service';
import { NotificationsService } from '../../notifications/notifications.service';
import type { AdminFieldError } from '../contracts';

function zodToFieldErrors(error: ZodError): AdminFieldError[] {
  return error.issues.map((issue) => ({
    field: issue.path.join('.') || 'body',
    message: issue.message,
  }));
}

function emptyUsage(dateKey: string): MonitorRuleUsageToday {
  return {
    dateKey,
    ingested: 0,
    prefiltered: 0,
    evaluated: 0,
    matched: 0,
    searched: 0,
    dispatched: 0,
  };
}

@Injectable()
export class AdminMonitorsService {
  private readonly logger = new Logger(AdminMonitorsService.name);

  constructor(
    private readonly config: MonitorsConfigService,
    private readonly aiClient: MonitorsAiClient,
    private readonly ruleRepo: MonitorRuleRepository,
    private readonly settingsRepo: MonitorSettingsRepository,
    private readonly candidateRepo: MonitorCandidateRepository,
    private readonly hitRepo: MonitorHitRepository,
    private readonly dispatchRepo: MonitorDispatchRepository,
    private readonly quotaRepo: MonitorQuotaUsageRepository,
    private readonly xPostAccountRepo: XPostAccountRepository,
    private readonly hotListsService: HotListsService,
    private readonly searchService: MonitorsSearchService,
    private readonly notifications: NotificationsService,
    private readonly ingestService: MonitorsIngestService,
    private readonly workerService: MonitorsWorkerService,
    private readonly dryRunService: MonitorsDryRunService,
  ) {}

  private assertManageEnabled(): void {
    if (!this.config.manageEnabled) {
      throw new NotFoundException({
        code: 'not_found',
        message: '智能监控功能未启用',
      });
    }
  }

  private async ensureReady(): Promise<void> {
    this.assertManageEnabled();
    const ok = await this.workerService.ensureIndexesReady();
    if (!ok) {
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message: '智能监控存储暂不可用，请检查 MongoDB 连接',
      });
    }
  }

  async getCapabilities(): Promise<AdminMonitorCapabilitiesResponse> {
    this.assertManageEnabled();
    const hotSourcesRaw = this.hotListsService.getAllSourcesWithMetadata();
    let xAccounts: AdminMonitorCapabilitiesResponse['xAccounts'] = [];
    try {
      const accountsRes = await this.xPostAccountRepo.list(1, 100, {
        scope: 'monitored',
      });
      xAccounts = accountsRes.items.map((acc) => ({
        id: acc._id,
        username: acc.username,
        displayName: acc.displayName,
        enabled: acc.enabled,
      }));
    } catch {
      xAccounts = [];
    }

    return {
      aiConfigured: this.config.isAiConfigured(),
      aiModel: this.config.getAiModel(),
      searchProviders: this.searchService.getConfiguredMap(),
      channels: this.notifications.getChannelStatuses(),
      hotSources: hotSourcesRaw.map((source) => ({
        name: source.name,
        title: source.title,
        type: '热榜',
      })),
      xAccounts,
      templates: [...MONITOR_RULE_TEMPLATES],
      defaultSettings: DEFAULT_MONITOR_GLOBAL_SETTINGS,
    };
  }

  async getSettings(): Promise<MonitorGlobalSettings> {
    await this.ensureReady();
    const doc = await this.settingsRepo.findGlobal();
    return toMonitorGlobalSettings(doc);
  }

  async saveSettings(
    body: unknown,
    actor: string,
  ): Promise<MonitorGlobalSettings> {
    await this.ensureReady();
    const parsed = monitorGlobalSettingsPayloadSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '全局监控配置参数不合法',
        fieldErrors: zodToFieldErrors(parsed.error),
      });
    }

    const res = await this.settingsRepo.saveWithRevision(
      parsed.data.baseRevision,
      {
        quietHours: parsed.data.quietHours,
        dailyEvalLimit: parsed.data.dailyEvalLimit,
        dailySearchLimit: parsed.data.dailySearchLimit,
        dailyPushLimit: parsed.data.dailyPushLimit,
        updatedBy: actor,
      },
    );
    if (!res.ok) {
      throw new ConflictException({
        code: 'revision_conflict',
        message: '全局监控配置已被其他修改更新，请刷新后重试',
        currentRevision: res.currentRevision,
      });
    }
    this.ingestService.invalidateRulesCache();
    return toMonitorGlobalSettings(res.doc);
  }

  async getOverview(): Promise<AdminMonitorOverviewResponse> {
    await this.ensureReady();
    const now = new Date();
    const settings = toMonitorGlobalSettings(
      await this.settingsRepo.findGlobal(),
    );
    const timezone = settings.quietHours.timezone || 'Asia/Shanghai';
    const dateKey = formatDateKeyInTimezone(now, timezone);
    const startOfTodayApprox = new Date(now.getTime() - 24 * 60 * 60_000);

    const [rules, globalUsage, queue, recentDispatches] = await Promise.all([
      this.ruleRepo.findAll(),
      this.quotaRepo.findByDateAndScope(dateKey, 'global'),
      this.candidateRepo.countQueueStats(startOfTodayApprox),
      this.dispatchRepo.findRecent(6),
    ]);

    return {
      dateKey,
      timezone,
      active: this.config.active,
      rulesCount: rules.length,
      enabledRulesCount: rules.filter((r) => r.enabled).length,
      queue,
      funnel: {
        ingested: globalUsage?.ingested ?? 0,
        prefiltered: globalUsage?.prefiltered ?? 0,
        evaluated: globalUsage?.evaluated ?? 0,
        matched: globalUsage?.matched ?? 0,
        searched: globalUsage?.searched ?? 0,
        dispatched: globalUsage?.dispatched ?? 0,
      },
      limits: {
        dailyEvalLimit: settings.dailyEvalLimit,
        dailySearchLimit: settings.dailySearchLimit,
        dailyPushLimit: settings.dailyPushLimit,
      },
      recentDispatches: recentDispatches.map(toMonitorDispatchItem),
    };
  }

  async listRules(): Promise<AdminMonitorRulesResponse> {
    await this.ensureReady();
    const now = new Date();
    const settings = toMonitorGlobalSettings(
      await this.settingsRepo.findGlobal(),
    );
    const dateKey = formatDateKeyInTimezone(
      now,
      settings.quietHours.timezone || 'Asia/Shanghai',
    );
    const [rules, usageDocs] = await Promise.all([
      this.ruleRepo.findAll(),
      this.quotaRepo.findByDate(dateKey),
    ]);

    const usageByScope = new Map(usageDocs.map((u) => [u.scope, u]));
    return {
      items: rules.map((rule) => {
        const detail = toMonitorRuleDetail(rule);
        const usage = usageByScope.get(`rule:${rule._id}`);
        return {
          ...detail,
          today: usage
            ? {
                dateKey,
                ingested: usage.ingested ?? 0,
                prefiltered: usage.prefiltered ?? 0,
                evaluated: usage.evaluated ?? 0,
                matched: usage.matched ?? 0,
                searched: usage.searched ?? 0,
                dispatched: usage.dispatched ?? 0,
              }
            : emptyUsage(dateKey),
        };
      }),
    };
  }

  async getRule(id: string): Promise<MonitorRuleDetail> {
    await this.ensureReady();
    const doc = await this.ruleRepo.findById(id);
    if (!doc) {
      throw new NotFoundException({
        code: 'not_found',
        message: '找不到指定的监控规则',
      });
    }
    return toMonitorRuleDetail(doc);
  }

  async createRule(body: unknown, actor: string): Promise<MonitorRuleDetail> {
    await this.ensureReady();
    const parsed = monitorRuleConfigSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '监控规则参数不合法',
        fieldErrors: zodToFieldErrors(parsed.error),
      });
    }
    const created = await this.ruleRepo.create({
      _id: randomUUID(),
      ...parsed.data,
      revision: 1,
      updatedBy: actor,
    });
    this.ingestService.invalidateRulesCache();
    return toMonitorRuleDetail(created);
  }

  async updateRule(
    id: string,
    body: unknown,
    actor: string,
  ): Promise<MonitorRuleDetail> {
    await this.ensureReady();
    const parsed = monitorRuleUpdatePayloadSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '监控规则参数不合法',
        fieldErrors: zodToFieldErrors(parsed.error),
      });
    }

    const { baseRevision, ...config } = parsed.data;
    const updated = await this.ruleRepo.updateWithRevision(id, baseRevision, {
      ...config,
      updatedBy: actor,
    });
    if (!updated) {
      const existing = await this.ruleRepo.findById(id);
      if (!existing) {
        throw new NotFoundException({
          code: 'not_found',
          message: '找不到指定的监控规则',
        });
      }
      throw new ConflictException({
        code: 'revision_conflict',
        message: '该监控规则已被其他修改更新，请刷新后重试',
        currentRevision: existing.revision,
      });
    }
    this.ingestService.invalidateRulesCache();
    return toMonitorRuleDetail(updated);
  }

  async toggleRule(
    id: string,
    body: unknown,
    actor: string,
  ): Promise<MonitorRuleDetail> {
    await this.ensureReady();
    const parsed = monitorRuleTogglePayloadSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '启停参数不合法',
        fieldErrors: zodToFieldErrors(parsed.error),
      });
    }
    const updated = await this.ruleRepo.updateWithRevision(
      id,
      parsed.data.baseRevision,
      {
        enabled: parsed.data.enabled,
        updatedBy: actor,
      },
    );
    if (!updated) {
      const existing = await this.ruleRepo.findById(id);
      if (!existing) {
        throw new NotFoundException({
          code: 'not_found',
          message: '找不到指定的监控规则',
        });
      }
      throw new ConflictException({
        code: 'revision_conflict',
        message: '该监控规则已被其他修改更新，请刷新后重试',
        currentRevision: existing.revision,
      });
    }
    this.ingestService.invalidateRulesCache();
    return toMonitorRuleDetail(updated);
  }

  async deleteRule(id: string, rawBaseRevision: string): Promise<void> {
    await this.ensureReady();
    const baseRevision = Number(rawBaseRevision);
    if (!Number.isInteger(baseRevision) || baseRevision < 1) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '请提供合法的 baseRevision 参数',
      });
    }
    const result = await this.ruleRepo.deleteWithRevision(id, baseRevision);
    if (result === 'not_found') {
      throw new NotFoundException({
        code: 'not_found',
        message: '找不到指定的监控规则',
      });
    }
    if (result === 'conflict') {
      const existing = await this.ruleRepo.findById(id);
      throw new ConflictException({
        code: 'revision_conflict',
        message: '该监控规则已被其他修改更新，请刷新后再删除',
        currentRevision: existing?.revision,
      });
    }
    this.ingestService.invalidateRulesCache();
  }

  async aiAssistDraft(body: unknown): Promise<AdminMonitorAiAssistResponse> {
    this.assertManageEnabled();
    const parsed = monitorAiAssistPayloadSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'AI 帮填描述不合法',
        fieldErrors: zodToFieldErrors(parsed.error),
      });
    }
    if (!this.config.isAiConfigured()) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '请先在「配置 → 运行时配置 → 共用模型」配置 OPENAI_API_KEY',
      });
    }

    try {
      const capabilities = await this.getCapabilities();
      return await this.aiClient.generateRuleDraft({
        prompt: parsed.data.prompt,
        capabilities,
      });
    } catch (error) {
      if (error instanceof HttpException) throw error;
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.error(`生成智能监控规则草稿失败: ${reason}`);
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message: 'AI 生成监控规则草稿失败，请稍后重试',
      });
    }
  }

  async dryRunDraft(body: unknown): Promise<AdminMonitorDryRunResponse> {
    await this.ensureReady();
    const parsed = monitorDryRunPayloadSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '试跑参数不合法',
        fieldErrors: zodToFieldErrors(parsed.error),
      });
    }
    return this.dryRunService.run(parsed.data);
  }

  async dryRunRule(
    id: string,
    body: unknown,
  ): Promise<AdminMonitorDryRunResponse> {
    await this.ensureReady();
    const rule = await this.ruleRepo.findById(id);
    if (!rule) {
      throw new NotFoundException({
        code: 'not_found',
        message: '找不到指定的监控规则',
      });
    }
    const opts =
      body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
    return this.dryRunService.run({
      rule: toMonitorRuleDetail(rule),
      sampleLimit: typeof opts.sampleLimit === 'number' ? opts.sampleLimit : 20,
      includeWebSearch: Boolean(opts.includeWebSearch),
    });
  }

  async listHits(query: {
    ruleId?: string;
    sourceType?: string;
    confidence?: string;
    deliveryStatus?: string;
    q?: string;
    page?: string;
    limit?: string;
  }): Promise<AdminMonitorHitsResponse> {
    await this.ensureReady();
    const sourceType: MonitorSourceType | undefined =
      query.sourceType === 'x_post' || query.sourceType === 'hot_item'
        ? query.sourceType
        : undefined;
    const confidence: MonitorConfidence | undefined =
      query.confidence === 'high' || query.confidence === 'medium'
        ? query.confidence
        : undefined;
    const deliveryStatus: MonitorDeliveryStatus | undefined =
      query.deliveryStatus === 'queued_batch' ||
      query.deliveryStatus === 'deferred_quiet' ||
      query.deliveryStatus === 'sent' ||
      query.deliveryStatus === 'failed' ||
      query.deliveryStatus === 'record_only'
        ? query.deliveryStatus
        : undefined;

    const res = await this.hitRepo.list({
      ruleId: query.ruleId?.trim() || undefined,
      sourceType,
      confidence,
      deliveryStatus,
      q: query.q,
      page: query.page ? Number(query.page) : 1,
      limit: query.limit ? Number(query.limit) : 20,
    });
    return {
      items: res.items.map(toMonitorHitItem),
      total: res.total,
      page: res.page,
      limit: res.limit,
    };
  }

  async getHit(id: string): Promise<MonitorHitDetail> {
    await this.ensureReady();
    const hit = await this.hitRepo.findById(id);
    if (!hit) {
      throw new NotFoundException({
        code: 'not_found',
        message: '找不到该命中记录',
      });
    }
    const dispatchDoc = hit.dispatchId
      ? await this.dispatchRepo.findById(hit.dispatchId)
      : null;
    const emailPreviewHtml =
      dispatchDoc?.html ||
      renderMonitorEmail({
        ruleName: hit.ruleName,
        kind: 'immediate',
        entries: [
          {
            item: hit.item,
            evaluation: hit.evaluation,
            webSearch: hit.webSearch,
          },
        ],
      }).html;

    return {
      ...toMonitorHitItem(hit),
      dispatch: dispatchDoc
        ? {
            id: dispatchDoc._id,
            kind: dispatchDoc.kind,
            status: dispatchDoc.status,
            scheduledSendAt: dispatchDoc.scheduledSendAt.toISOString(),
            sentAt: dispatchDoc.sentAt
              ? dispatchDoc.sentAt.toISOString()
              : null,
            subject: dispatchDoc.subject,
            results: dispatchDoc.results,
            error: dispatchDoc.error ?? null,
          }
        : null,
      emailPreviewHtml,
    };
  }

  async updateHitFeedback(
    id: string,
    body: unknown,
  ): Promise<MonitorHitDetail> {
    await this.ensureReady();
    const parsed = monitorFeedbackPayloadSchema.safeParse(body);
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '反馈参数不合法',
        fieldErrors: zodToFieldErrors(parsed.error),
      });
    }
    const updated = await this.hitRepo.updateFeedback(id, parsed.data.feedback);
    if (!updated) {
      throw new NotFoundException({
        code: 'not_found',
        message: '找不到该命中记录',
      });
    }
    return this.getHit(id);
  }

  async resendHit(id: string): Promise<MonitorDispatchItem> {
    await this.ensureReady();
    const hit = await this.hitRepo.findById(id);
    if (!hit) {
      throw new NotFoundException({
        code: 'not_found',
        message: '找不到该命中记录',
      });
    }
    const dispatch = await this.workerService.resendHit(hit);
    return toMonitorDispatchItem(dispatch);
  }

  async listDispatches(query: {
    ruleId?: string;
    status?: string;
    page?: string;
    limit?: string;
  }): Promise<AdminMonitorDispatchesResponse> {
    await this.ensureReady();
    const status: MonitorDispatchStatus | undefined =
      query.status === 'collecting' ||
      query.status === 'sending' ||
      query.status === 'sent' ||
      query.status === 'failed'
        ? query.status
        : undefined;

    const res = await this.dispatchRepo.list({
      ruleId: query.ruleId?.trim() || undefined,
      status,
      page: query.page ? Number(query.page) : 1,
      limit: query.limit ? Number(query.limit) : 20,
    });
    return {
      items: res.items.map(toMonitorDispatchItem),
      total: res.total,
      page: res.page,
      limit: res.limit,
    };
  }

  async getDispatch(id: string): Promise<MonitorDispatchDetail> {
    await this.ensureReady();
    const doc = await this.dispatchRepo.findById(id);
    if (!doc) {
      throw new NotFoundException({
        code: 'not_found',
        message: '找不到该推送批次',
      });
    }
    const hits = await this.hitRepo.findByIds(doc.hitIds);
    return {
      ...toMonitorDispatchItem(doc),
      text: doc.text ?? '',
      html: doc.html ?? '',
      hits: hits.map(toMonitorHitItem),
    };
  }

  async resendDispatch(id: string): Promise<MonitorDispatchItem> {
    await this.ensureReady();
    const existing = await this.dispatchRepo.findById(id);
    if (!existing) {
      throw new NotFoundException({
        code: 'not_found',
        message: '找不到该推送批次',
      });
    }
    const dispatch = await this.workerService.resendDispatch(id);
    return toMonitorDispatchItem(dispatch);
  }
}
