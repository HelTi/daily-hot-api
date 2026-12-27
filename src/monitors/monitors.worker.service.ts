import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
  Optional,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection, ConnectionStates } from 'mongoose';
import { randomUUID } from 'node:crypto';
import { MonitorCandidateRepository } from '../database/repositories/monitor-candidate.repository';
import { MonitorDispatchRepository } from '../database/repositories/monitor-dispatch.repository';
import { MonitorHitRepository } from '../database/repositories/monitor-hit.repository';
import { MonitorQuotaUsageRepository } from '../database/repositories/monitor-quota-usage.repository';
import { MonitorRuleRepository } from '../database/repositories/monitor-rule.repository';
import { MonitorSettingsRepository } from '../database/repositories/monitor-settings.repository';
import type { MonitorDispatch } from '../database/schemas/monitor-dispatch.schema';
import type { MonitorHit } from '../database/schemas/monitor-hit.schema';
import type { MonitorRule } from '../database/schemas/monitor-rule.schema';
import { NotificationsService } from '../notifications/notifications.service';
import { MonitorsAiClient } from './monitors.ai.client';
import { MonitorsConfigService } from './monitors.config';
import { renderMonitorEmail } from './monitors.email';
import { toMonitorGlobalSettings } from './monitors.mapper';
import { MonitorsSearchService } from './monitors.search.service';
import type {
  MonitorDeliveryStatus,
  MonitorDispatchKind,
  MonitorEvaluationSnapshot,
  MonitorGlobalSettings,
  MonitorWebSearchResult,
} from './monitors.types';
import {
  computeQuietHoursEnd,
  formatDateKeyInTimezone,
  isInQuietHours,
  meetsConfidenceThreshold,
  resolveEffectiveQuietHours,
} from './monitors.validation';

const POLL_INTERVAL_MS = 15_000;
const BATCH_EVAL_SIZE = 10;
const EVAL_LEASE_MS = 3 * 60_000;
const SEND_LEASE_MS = 2 * 60_000;
const MAX_CANDIDATE_ATTEMPTS = 3;

@Injectable()
export class MonitorsWorkerService
  implements OnApplicationBootstrap, OnModuleDestroy
{
  private readonly logger = new Logger(MonitorsWorkerService.name);
  private readonly shutdown = new AbortController();
  private timer: NodeJS.Timeout | null = null;
  private wakeTimer: NodeJS.Timeout | null = null;
  private ticking = false;
  private indexesReady = false;
  private indexPromise: Promise<boolean> | null = null;
  private readonly onConnectionReady = (): void => {
    if (this.config.active) {
      void this.ensureIndexesReady();
    }
  };

  constructor(
    private readonly config: MonitorsConfigService,
    private readonly ruleRepo: MonitorRuleRepository,
    private readonly settingsRepo: MonitorSettingsRepository,
    private readonly candidateRepo: MonitorCandidateRepository,
    private readonly hitRepo: MonitorHitRepository,
    private readonly dispatchRepo: MonitorDispatchRepository,
    private readonly quotaRepo: MonitorQuotaUsageRepository,
    private readonly aiClient: MonitorsAiClient,
    private readonly searchService: MonitorsSearchService,
    private readonly notifications: NotificationsService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  onApplicationBootstrap(): void {
    // ADMIN_MODE=off 时完全跳过；read/manage 下支持运行时配置热开关。
    if (this.config.adminMode === 'off') return;
    this.connection?.on('connected', this.onConnectionReady);
    if (
      this.config.active &&
      (!this.connection ||
        this.connection.readyState === ConnectionStates.connected)
    ) {
      void this.ensureIndexesReady();
    }
    this.timer = setInterval(() => {
      void this.tick();
    }, POLL_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    this.shutdown.abort();
    this.connection?.off('connected', this.onConnectionReady);
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.wakeTimer) {
      clearTimeout(this.wakeTimer);
      this.wakeTimer = null;
    }
  }

  wake(): void {
    if (!this.config.active || this.shutdown.signal.aborted) return;
    if (this.wakeTimer) return;
    this.wakeTimer = setTimeout(() => {
      this.wakeTimer = null;
      void this.tick();
    }, 300);
    this.wakeTimer.unref();
  }

  async ensureIndexesReady(): Promise<boolean> {
    if (this.indexesReady) return true;
    if (
      this.connection &&
      this.connection.readyState !== ConnectionStates.connected
    ) {
      return false;
    }
    if (this.indexPromise) return this.indexPromise;
    this.indexPromise = Promise.all([
      this.ruleRepo.ensureIndexes(),
      this.settingsRepo.ensureIndexes(),
      this.candidateRepo.ensureIndexes(),
      this.hitRepo.ensureIndexes(),
      this.dispatchRepo.ensureIndexes(),
      this.quotaRepo.ensureIndexes(),
    ])
      .then(() => {
        this.indexesReady = true;
        return true;
      })
      .catch((error) => {
        this.logger.warn(
          `初始化智能监控集合索引失败，将在下轮重试：${error instanceof Error ? error.message : String(error)}`,
        );
        return false;
      })
      .finally(() => {
        this.indexPromise = null;
      });
    return this.indexPromise;
  }

  async tick(now: Date = new Date()): Promise<void> {
    if (
      !this.config.active ||
      !this.config.isRuntimeReady() ||
      this.ticking ||
      this.shutdown.signal.aborted
    ) {
      return;
    }
    this.ticking = true;
    try {
      const ready = await this.ensureIndexesReady();
      if (!ready) return;

      const globalSettings = toMonitorGlobalSettings(
        await this.settingsRepo.findGlobal(),
      );
      const timeZone = globalSettings.quietHours.timezone || 'Asia/Shanghai';
      const dateKey = formatDateKeyInTimezone(now, timeZone);

      await this.processPendingCandidates(globalSettings, dateKey, now);
      await this.processDueDispatches(globalSettings, dateKey, timeZone, now);
    } catch (error) {
      this.logger.warn(
        `智能监控后台循环异常：${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      this.ticking = false;
    }
  }

  async processPendingCandidates(
    globalSettings: MonitorGlobalSettings,
    dateKey: string,
    now: Date = new Date(),
  ): Promise<number> {
    await this.candidateRepo.reclaimExpiredLeases(now);
    if (!this.config.isAiConfigured()) {
      return 0;
    }

    const ruleIds = await this.candidateRepo.findPendingRuleIds(10);
    if (ruleIds.length === 0) return 0;

    let processedTotal = 0;
    for (const ruleId of ruleIds) {
      if (this.shutdown.signal.aborted) break;
      const count = await this.evaluateRuleBatch(
        ruleId,
        globalSettings,
        dateKey,
        now,
      );
      processedTotal += count;
    }
    return processedTotal;
  }

  private async evaluateRuleBatch(
    ruleId: string,
    globalSettings: MonitorGlobalSettings,
    dateKey: string,
    now: Date,
  ): Promise<number> {
    const rule = await this.ruleRepo.findById(ruleId);
    if (!rule || !rule.enabled) {
      const orphan = await this.candidateRepo.claimBatchForRule(
        ruleId,
        50,
        `skip-${randomUUID()}`,
        EVAL_LEASE_MS,
        now,
      );
      await this.candidateRepo.markSkipped(
        orphan.map((c) => c._id),
        '规则已停用或删除',
        now,
      );
      return 0;
    }

    const [globalUsage, ruleUsage] = await Promise.all([
      this.quotaRepo.findByDateAndScope(dateKey, 'global'),
      this.quotaRepo.findByDateAndScope(dateKey, `rule:${rule._id}`),
    ]);

    const globalRemain =
      globalSettings.dailyEvalLimit - (globalUsage?.evaluated ?? 0);
    const ruleRemain =
      rule.delivery.dailyEvalLimit - (ruleUsage?.evaluated ?? 0);
    const allowedBatch = Math.min(BATCH_EVAL_SIZE, globalRemain, ruleRemain);

    if (allowedBatch <= 0) {
      const skipped = await this.candidateRepo.claimBatchForRule(
        ruleId,
        BATCH_EVAL_SIZE,
        `quota-${randomUUID()}`,
        EVAL_LEASE_MS,
        now,
      );
      if (skipped.length > 0) {
        const reason =
          globalRemain <= 0
            ? '已达全局每日 AI 评估上限'
            : '已达本规则每日 AI 评估上限';
        await this.candidateRepo.markSkipped(
          skipped.map((c) => c._id),
          reason,
          now,
        );
      }
      return 0;
    }

    const leaseOwner = `worker-${randomUUID()}`;
    const candidates = await this.candidateRepo.claimBatchForRule(
      ruleId,
      allowedBatch,
      leaseOwner,
      EVAL_LEASE_MS,
      now,
    );
    if (candidates.length === 0) return 0;

    let evaluations: MonitorEvaluationSnapshot[];
    try {
      const evalRes = await this.aiClient.evaluateBatch({
        rule,
        items: candidates.map((c) => c.item),
        signal: this.shutdown.signal,
      });
      evaluations = evalRes.evaluations;
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(`规则「${rule.name}」批量 AI 评估失败：${msg}`);
      await this.candidateRepo.markRetryOrFailed(
        candidates,
        msg,
        MAX_CANDIDATE_ATTEMPTS,
        now,
      );
      return 0;
    }

    await Promise.all([
      this.quotaRepo.increment(
        dateKey,
        'global',
        { evaluated: candidates.length },
        now,
      ),
      this.quotaRepo.increment(
        dateKey,
        `rule:${rule._id}`,
        { evaluated: candidates.length },
        now,
      ),
    ]);

    let matchedCount = 0;
    let searchedCount = 0;
    let currentGlobalSearchUsed = globalUsage?.searched ?? 0;

    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i];
      const evaluation = evaluations[i];
      if (
        !evaluation ||
        !evaluation.matched ||
        !meetsConfidenceThreshold(evaluation.confidence, rule.ai.minConfidence)
      ) {
        continue;
      }

      matchedCount += 1;
      let finalEval = evaluation;
      let webSearch: MonitorWebSearchResult;

      if (!rule.ai.webSearch.enabled) {
        webSearch = {
          status: 'disabled',
          query: '',
          provider: null,
          contextBullets: [],
          impactNote: '',
          citations: [],
        };
      } else if (currentGlobalSearchUsed >= globalSettings.dailySearchLimit) {
        webSearch = {
          status: 'degraded',
          query: evaluation.searchQuery,
          provider: null,
          contextBullets: [],
          impactNote: '',
          citations: [],
          error: '已达全局每日联网搜索上限',
        };
      } else {
        const searchQuery =
          evaluation.searchQuery ||
          `${candidate.item.sourceLabel} ${candidate.item.title}`.slice(0, 100);
        const searchOutcome = await this.searchService.search(
          searchQuery,
          rule.ai.webSearch.providers,
          rule.ai.webSearch.maxResults,
        );
        if (searchOutcome.ok && searchOutcome.citations.length > 0) {
          currentGlobalSearchUsed += 1;
          searchedCount += 1;
          try {
            const enriched = await this.aiClient.enrichHitWithContext({
              rule,
              item: candidate.item,
              evaluation,
              searchResults: searchOutcome.citations,
              signal: this.shutdown.signal,
            });
            finalEval = {
              ...evaluation,
              headline: enriched.headline,
              summaryZh: enriched.summaryZh,
            };
            webSearch = {
              status: 'ok',
              query: searchQuery,
              provider: searchOutcome.provider,
              contextBullets: enriched.contextBullets,
              impactNote: enriched.impactNote,
              citations: enriched.citations,
            };
          } catch (enrichError) {
            const msg =
              enrichError instanceof Error
                ? enrichError.message
                : String(enrichError);
            webSearch = {
              status: 'ok',
              query: searchQuery,
              provider: searchOutcome.provider,
              contextBullets: searchOutcome.citations
                .slice(0, 3)
                .map((c) => `${c.title}：${c.snippet.slice(0, 120)}`),
              impactNote: '',
              citations: searchOutcome.citations.slice(0, 3),
              error: `背景整理降级：${msg}`,
            };
          }
        } else {
          webSearch = {
            status: 'degraded',
            query: searchQuery,
            provider: searchOutcome.provider,
            contextBullets: [],
            impactNote: '',
            citations: [],
            error: searchOutcome.error ?? '联网背景暂不可用',
          };
        }
      }

      const hitId = randomUUID();
      const { deliveryStatus, schedule } = this.decideDeliverySchedule(
        rule,
        globalSettings,
        finalEval,
        now,
      );

      const { hit, created } = await this.hitRepo.insertIdempotent({
        _id: hitId,
        ruleId: rule._id,
        ruleName: rule.name,
        sourceType: candidate.sourceType,
        itemId: candidate.itemId,
        item: candidate.item,
        evaluation: finalEval,
        webSearch,
        deliveryStatus,
        dispatchId: null,
        feedback: null,
      });

      if (created && schedule) {
        let dispatch: MonitorDispatch;
        if (schedule.kind === 'immediate') {
          dispatch = await this.dispatchRepo.create({
            _id: randomUUID(),
            ruleId: rule._id,
            ruleName: rule.name,
            kind: 'immediate',
            hitIds: [hit._id],
            maxItems: 1,
            channels: rule.delivery.channels,
            emailTo: rule.delivery.emailTo,
            scheduledSendAt: schedule.scheduledSendAt,
          });
        } else {
          dispatch = await this.dispatchRepo.appendHitToCollectingOrCreate({
            newId: randomUUID(),
            ruleId: rule._id,
            ruleName: rule.name,
            hitId: hit._id,
            kind: schedule.kind,
            maxItems: rule.delivery.batchMaxItems,
            channels: rule.delivery.channels,
            emailTo: rule.delivery.emailTo,
            scheduledSendAt: schedule.scheduledSendAt,
            now,
          });
        }
        await this.hitRepo.updateDelivery(
          [hit._id],
          deliveryStatus,
          dispatch._id,
        );
      }
    }

    await this.candidateRepo.markDone(
      candidates.map((c) => c._id),
      now,
    );

    if (matchedCount > 0 || searchedCount > 0) {
      await Promise.all([
        this.quotaRepo.increment(
          dateKey,
          'global',
          { matched: matchedCount, searched: searchedCount },
          now,
        ),
        this.quotaRepo.increment(
          dateKey,
          `rule:${rule._id}`,
          { matched: matchedCount, searched: searchedCount },
          now,
        ),
      ]);
    }

    return candidates.length;
  }

  private decideDeliverySchedule(
    rule: MonitorRule,
    globalSettings: MonitorGlobalSettings,
    evaluation: MonitorEvaluationSnapshot,
    now: Date,
  ): {
    deliveryStatus: MonitorDeliveryStatus;
    schedule: { kind: MonitorDispatchKind; scheduledSendAt: Date } | null;
  } {
    if (rule.delivery.mode === 'record_only') {
      return { deliveryStatus: 'record_only', schedule: null };
    }

    const effectiveQuiet = resolveEffectiveQuietHours(rule, globalSettings);
    const bypass =
      rule.delivery.bypassHighUrgency && evaluation.urgency === 'high';
    const baseSendAt =
      rule.delivery.mode === 'immediate'
        ? now
        : new Date(now.getTime() + rule.delivery.batchWindowMinutes * 60_000);

    if (!bypass && isInQuietHours(effectiveQuiet, baseSendAt)) {
      if (rule.delivery.quietAction === 'record_only') {
        return { deliveryStatus: 'record_only', schedule: null };
      }
      const wakeAt = computeQuietHoursEnd(effectiveQuiet, baseSendAt);
      return {
        deliveryStatus: 'deferred_quiet',
        schedule: { kind: 'quiet_digest', scheduledSendAt: wakeAt },
      };
    }

    if (rule.delivery.mode === 'immediate') {
      return {
        deliveryStatus: 'queued_batch',
        schedule: { kind: 'immediate', scheduledSendAt: now },
      };
    }

    return {
      deliveryStatus: 'queued_batch',
      schedule: { kind: 'batch', scheduledSendAt: baseSendAt },
    };
  }

  async processDueDispatches(
    globalSettings: MonitorGlobalSettings,
    dateKey: string,
    timeZone: string,
    now: Date = new Date(),
  ): Promise<number> {
    await this.dispatchRepo.reclaimExpiredSending(now);
    let handled = 0;

    for (let i = 0; i < 10; i += 1) {
      if (this.shutdown.signal.aborted) break;
      const dispatch = await this.dispatchRepo.claimNextDue(now, SEND_LEASE_MS);
      if (!dispatch) break;
      await this.executeDispatch(
        dispatch,
        globalSettings,
        dateKey,
        timeZone,
        now,
      );
      handled += 1;
    }

    return handled;
  }

  private async executeDispatch(
    dispatch: MonitorDispatch,
    globalSettings: MonitorGlobalSettings,
    dateKey: string,
    timeZone: string,
    now: Date,
  ): Promise<void> {
    const hits = await this.hitRepo.findByIds(dispatch.hitIds);
    if (hits.length === 0) {
      await this.dispatchRepo.markFailed(dispatch._id, {
        overviewSummary: '',
        subject: `[监控] ${dispatch.ruleName}`,
        text: '',
        html: '',
        results: [],
        error: '批次关联的命中记录不存在或已过期',
      });
      return;
    }

    const rule = await this.ruleRepo.findById(dispatch.ruleId);
    const bypassHighUrgency =
      dispatch.kind === 'manual_resend' ||
      (Boolean(rule?.delivery.bypassHighUrgency) &&
        hits.some((h) => h.evaluation.urgency === 'high'));

    if (rule && !bypassHighUrgency) {
      const effectiveQuiet = resolveEffectiveQuietHours(rule, globalSettings);
      if (isInQuietHours(effectiveQuiet, now)) {
        if (rule.delivery.quietAction === 'record_only') {
          await this.hitRepo.updateDelivery(
            hits.map((h) => h._id),
            'record_only',
            dispatch._id,
          );
          await this.dispatchRepo.markFailed(dispatch._id, {
            overviewSummary: '',
            subject: '',
            text: '',
            html: '',
            results: [],
            error: '进入静音时段，按规则策略仅记录不补发',
          });
          return;
        }
        const wakeAt = computeQuietHoursEnd(effectiveQuiet, now);
        await this.hitRepo.updateDelivery(
          hits.map((h) => h._id),
          'deferred_quiet',
          dispatch._id,
        );
        await this.dispatchRepo.deferDispatch(
          dispatch._id,
          wakeAt,
          'quiet_digest',
        );
        return;
      }
    }

    if (dispatch.kind !== 'manual_resend') {
      const [globalUsage, ruleUsage] = await Promise.all([
        this.quotaRepo.findByDateAndScope(dateKey, 'global'),
        this.quotaRepo.findByDateAndScope(dateKey, `rule:${dispatch.ruleId}`),
      ]);
      const globalExceeded =
        (globalUsage?.dispatched ?? 0) >= globalSettings.dailyPushLimit;
      const ruleExceeded =
        rule !== null &&
        (ruleUsage?.dispatched ?? 0) >= rule.delivery.dailyPushLimit;
      if (globalExceeded || ruleExceeded) {
        const reason = globalExceeded
          ? '已达全局每日推送上限'
          : '已达本规则每日推送上限';
        await this.hitRepo.updateDelivery(
          hits.map((h) => h._id),
          'failed',
          dispatch._id,
        );
        await this.dispatchRepo.markFailed(dispatch._id, {
          overviewSummary: '',
          subject: `[监控] ${dispatch.ruleName}`,
          text: reason,
          html: '',
          results: [],
          error: reason,
        });
        return;
      }
    }

    const overviewSummary =
      hits.length >= 2 && this.config.isAiConfigured()
        ? await this.aiClient.summarizeBatchOverview({
            ruleName: dispatch.ruleName,
            hits,
            signal: this.shutdown.signal,
          })
        : '';

    const rendered = renderMonitorEmail({
      ruleName: dispatch.ruleName,
      kind: dispatch.kind,
      entries: hits.map((h) => ({
        item: h.item,
        evaluation: h.evaluation,
        webSearch: h.webSearch,
      })),
      overviewSummary,
      timeZone,
    });

    const results = await this.notifications.sendMonitorAlertToChannels({
      channels: dispatch.channels,
      subject: rendered.subject,
      text: rendered.text,
      html: rendered.html,
      emailTo: dispatch.emailTo || undefined,
      metadata: {
        monitorRuleId: dispatch.ruleId,
        monitorDispatchId: dispatch._id,
        hitCount: hits.length,
        kind: dispatch.kind,
      },
    });

    const anyOk = results.some((r) => r.ok);
    const failedSummary = results
      .filter((r) => !r.ok)
      .map((r) => `${r.channelId}: ${r.error ?? '失败'}`)
      .join('; ');

    if (anyOk) {
      await this.dispatchRepo.markSent(dispatch._id, {
        overviewSummary,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
        results,
        sentAt: now,
      });
      await this.hitRepo.updateDelivery(
        hits.map((h) => h._id),
        'sent',
        dispatch._id,
      );
      await Promise.all([
        this.quotaRepo.increment(dateKey, 'global', { dispatched: 1 }, now),
        this.quotaRepo.increment(
          dateKey,
          `rule:${dispatch.ruleId}`,
          { dispatched: 1 },
          now,
        ),
      ]);
    } else {
      await this.dispatchRepo.markFailed(dispatch._id, {
        overviewSummary,
        subject: rendered.subject,
        text: rendered.text,
        html: rendered.html,
        results,
        error: failedSummary || '所有推送渠道均未配置或发送失败',
      });
      // 手动重推失败时不要覆盖原本已发送成功的命中状态与原成功批次关联。
      const hitIdsToMarkFailed =
        dispatch.kind === 'manual_resend'
          ? hits.filter((h) => h.deliveryStatus !== 'sent').map((h) => h._id)
          : hits.map((h) => h._id);
      if (hitIdsToMarkFailed.length > 0) {
        await this.hitRepo.updateDelivery(
          hitIdsToMarkFailed,
          'failed',
          dispatch._id,
        );
      }
    }
  }

  /** 手动重推某个历史推送批次。 */
  async resendDispatch(dispatchId: string): Promise<MonitorDispatch> {
    const existing = await this.dispatchRepo.findById(dispatchId);
    if (!existing) {
      throw new Error('找不到该推送批次');
    }
    const now = new Date();
    const globalSettings = toMonitorGlobalSettings(
      await this.settingsRepo.findGlobal(),
    );
    const timeZone = globalSettings.quietHours.timezone || 'Asia/Shanghai';
    const dateKey = formatDateKeyInTimezone(now, timeZone);

    const cloned = await this.dispatchRepo.create({
      _id: randomUUID(),
      ruleId: existing.ruleId,
      ruleName: existing.ruleName,
      kind: 'manual_resend',
      hitIds: existing.hitIds,
      maxItems: existing.hitIds.length,
      channels: existing.channels,
      emailTo: existing.emailTo,
      scheduledSendAt: now,
      status: 'sending',
      leaseUntil: new Date(now.getTime() + SEND_LEASE_MS),
    });
    await this.executeDispatch(cloned, globalSettings, dateKey, timeZone, now);
    return (await this.dispatchRepo.findById(cloned._id)) ?? cloned;
  }

  /** 手动重推某条单独命中记录。 */
  async resendHit(hit: MonitorHit): Promise<MonitorDispatch> {
    const now = new Date();
    const rule = await this.ruleRepo.findById(hit.ruleId);
    const globalSettings = toMonitorGlobalSettings(
      await this.settingsRepo.findGlobal(),
    );
    const timeZone = globalSettings.quietHours.timezone || 'Asia/Shanghai';
    const dateKey = formatDateKeyInTimezone(now, timeZone);

    const created = await this.dispatchRepo.create({
      _id: randomUUID(),
      ruleId: hit.ruleId,
      ruleName: rule?.name ?? hit.ruleName,
      kind: 'manual_resend',
      hitIds: [hit._id],
      maxItems: 1,
      channels: rule?.delivery.channels ?? ['email'],
      emailTo: rule?.delivery.emailTo ?? '',
      scheduledSendAt: now,
      status: 'sending',
      leaseUntil: new Date(now.getTime() + SEND_LEASE_MS),
    });
    await this.executeDispatch(created, globalSettings, dateKey, timeZone, now);
    return (await this.dispatchRepo.findById(created._id)) ?? created;
  }
}
