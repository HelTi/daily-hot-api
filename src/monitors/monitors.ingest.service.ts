import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  MonitorCandidateRepository,
  type EnqueueCandidateInput,
} from '../database/repositories/monitor-candidate.repository';
import { MonitorQuotaUsageRepository } from '../database/repositories/monitor-quota-usage.repository';
import { MonitorRuleRepository } from '../database/repositories/monitor-rule.repository';
import { MonitorSettingsRepository } from '../database/repositories/monitor-settings.repository';
import type { MonitorRule } from '../database/schemas/monitor-rule.schema';
import {
  MonitorIngestBus,
  type MonitorIngestHotItemsEvent,
  type MonitorIngestXPostsEvent,
} from '../monitor-events/monitor-ingest.bus';
import { MonitorsConfigService } from './monitors.config';
import { toMonitorGlobalSettings } from './monitors.mapper';
import type { MonitorItemSnapshot } from './monitors.types';
import {
  buildHotItemKey,
  formatDateKeyInTimezone,
  matchesPrefilter,
} from './monitors.validation';
import { MonitorsWorkerService } from './monitors.worker.service';

const RULE_CACHE_TTL_MS = 15_000;

@Injectable()
export class MonitorsIngestService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MonitorsIngestService.name);
  private unsubscribe?: () => void;
  private cachedRules: MonitorRule[] = [];
  private cacheExpiresAt = 0;
  private cachedTimezone = 'Asia/Shanghai';
  private refreshTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly config: MonitorsConfigService,
    private readonly ingestBus: MonitorIngestBus,
    private readonly ruleRepo: MonitorRuleRepository,
    private readonly settingsRepo: MonitorSettingsRepository,
    private readonly candidateRepo: MonitorCandidateRepository,
    private readonly quotaRepo: MonitorQuotaUsageRepository,
    private readonly worker: MonitorsWorkerService,
  ) {}

  onModuleInit(): void {
    // ADMIN_MODE=off 时完全跳过；read/manage 下常驻监听并按动态开关即时启停。
    if (this.config.adminMode === 'off') return;
    this.unsubscribe = this.ingestBus.registerListener({
      isActive: () => this.config.active,
      onHotItems: async (event) => {
        await this.handleHotItems(event);
      },
      onXPosts: async (event) => {
        await this.handleXPosts(event);
      },
    });
    this.refreshTimer = setInterval(() => {
      void this.refreshRulesCache();
    }, RULE_CACHE_TTL_MS);
    this.refreshTimer.unref();
  }

  onModuleDestroy(): void {
    this.unsubscribe?.();
    this.unsubscribe = undefined;
    if (this.refreshTimer) {
      clearInterval(this.refreshTimer);
      this.refreshTimer = null;
    }
  }

  invalidateRulesCache(): void {
    this.cacheExpiresAt = 0;
  }

  private async getEnabledRules(): Promise<MonitorRule[]> {
    const now = Date.now();
    if (now < this.cacheExpiresAt) {
      return this.cachedRules;
    }
    await this.refreshRulesCache();
    return this.cachedRules;
  }

  private async refreshRulesCache(): Promise<void> {
    if (!this.config.active || !this.config.isRuntimeReady()) return;
    try {
      const [rules, settingsDoc] = await Promise.all([
        this.ruleRepo.findEnabled(),
        this.settingsRepo.findGlobal(),
      ]);
      this.cachedRules = rules;
      const settings = toMonitorGlobalSettings(settingsDoc);
      this.cachedTimezone = settings.quietHours.timezone || 'Asia/Shanghai';
      this.cacheExpiresAt = Date.now() + RULE_CACHE_TTL_MS;
    } catch (error) {
      this.logger.warn(
        `刷新监控规则缓存失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async handleHotItems(event: MonitorIngestHotItemsEvent): Promise<number> {
    if (!this.config.active || !this.config.isRuntimeReady()) return 0;
    const snapshots: MonitorItemSnapshot[] = event.items.map((item) => ({
      sourceType: 'hot_item',
      itemId: buildHotItemKey(event.source, item.url),
      sourceKey: event.source,
      sourceLabel: event.sourceTitle || event.source,
      title: item.title,
      text: [item.title, item.desc].filter(Boolean).join('\n').trim(),
      url: item.url,
      publishedAt: new Date(
        item.timestamp || event.fetchedAt.getTime(),
      ).toISOString(),
      quote: null,
    }));
    return this.ingestSnapshots(snapshots, event.fetchedAt);
  }

  async handleXPosts(event: MonitorIngestXPostsEvent): Promise<number> {
    if (!this.config.active || !this.config.isRuntimeReady()) return 0;
    const sourceLabel = `${event.account.displayName} (@${event.account.username})`;
    const snapshots: MonitorItemSnapshot[] = event.posts.map((post) => ({
      sourceType: 'x_post',
      itemId: post._id,
      sourceKey: event.account.username,
      sourceLabel,
      xAccountId: event.account.id,
      xPostType: post.type,
      title: (post.text || `${sourceLabel} 的新帖子`).slice(0, 100),
      text: post.text ?? '',
      url: post.url,
      publishedAt:
        post.publishedAt instanceof Date
          ? post.publishedAt.toISOString()
          : new Date(post.publishedAt).toISOString(),
      quote: post.quote
        ? {
            authorUsername: post.quote.author?.username ?? 'unknown',
            authorDisplayName: post.quote.author?.displayName ?? '未知作者',
            text: post.quote.text ?? '',
            url: post.quote.url,
          }
        : null,
    }));
    return this.ingestSnapshots(snapshots, event.fetchedAt);
  }

  private async ingestSnapshots(
    snapshots: MonitorItemSnapshot[],
    now: Date,
  ): Promise<number> {
    if (snapshots.length === 0) return 0;
    const ready = await this.worker.ensureIndexesReady();
    if (!ready) return 0;

    const rules = await this.getEnabledRules();
    const dateKey = formatDateKeyInTimezone(now, this.cachedTimezone);

    // 先记录全局今日接收到的新条目数。
    await this.quotaRepo.increment(
      dateKey,
      'global',
      { ingested: snapshots.length },
      now,
    );

    if (rules.length === 0) return 0;

    const toEnqueue: EnqueueCandidateInput[] = [];
    const ruleIngestedCounts = new Map<string, number>();
    const rulePrefilteredCounts = new Map<string, number>();

    for (const rule of rules) {
      let matchedScope = 0;
      let passedPrefilter = 0;

      for (const item of snapshots) {
        const inRuleScope =
          item.sourceType === 'x_post'
            ? rule.sources.xPosts.enabled &&
              (rule.sources.xPosts.scope === 'all' ||
                Boolean(
                  item.xAccountId &&
                  rule.sources.xPosts.accountIds.includes(item.xAccountId),
                ))
            : rule.sources.hotItems.enabled &&
              rule.sources.hotItems.sources.includes(item.sourceKey);

        if (!inRuleScope) continue;
        matchedScope += 1;

        const prefilter = matchesPrefilter(rule, item, now);
        if (!prefilter.passed) continue;

        passedPrefilter += 1;
        toEnqueue.push({
          _id: randomUUID(),
          ruleId: rule._id,
          sourceType: item.sourceType,
          itemId: item.itemId,
          item,
        });
      }

      if (matchedScope > 0) ruleIngestedCounts.set(rule._id, matchedScope);
      if (passedPrefilter > 0) {
        rulePrefilteredCounts.set(rule._id, passedPrefilter);
      }
    }

    let insertedCount = 0;
    if (toEnqueue.length > 0) {
      insertedCount = await this.candidateRepo.enqueueMany(toEnqueue);
    }

    const tasks: Promise<void>[] = [];
    for (const [ruleId, count] of ruleIngestedCounts) {
      tasks.push(
        this.quotaRepo.increment(
          dateKey,
          `rule:${ruleId}`,
          { ingested: count },
          now,
        ),
      );
    }
    if (insertedCount > 0) {
      tasks.push(
        this.quotaRepo.increment(
          dateKey,
          'global',
          { prefiltered: insertedCount },
          now,
        ),
      );
      for (const [ruleId, count] of rulePrefilteredCounts) {
        tasks.push(
          this.quotaRepo.increment(
            dateKey,
            `rule:${ruleId}`,
            { prefiltered: count },
            now,
          ),
        );
      }
    }
    if (tasks.length > 0) {
      await Promise.allSettled(tasks);
    }

    if (insertedCount > 0) {
      this.worker.wake();
    }
    return insertedCount;
  }
}
