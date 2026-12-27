import { MonitorIngestBus } from '../monitor-events/monitor-ingest.bus';
import { MonitorsConfigService } from './monitors.config';
import { MonitorsIngestService } from './monitors.ingest.service';
import { MONITOR_RULE_TEMPLATES } from './monitors.templates';
import { MonitorsWorkerService } from './monitors.worker.service';
import type { MonitorRule } from '../database/schemas/monitor-rule.schema';

describe('monitors ingest & worker engine', () => {
  const makeRule = (overrides: Partial<MonitorRule> = {}): MonitorRule => ({
    ...structuredClone(MONITOR_RULE_TEMPLATES[0].config),
    _id: 'rule-1',
    name: 'SpaceX 监控',
    description: '',
    enabled: true,
    revision: 1,
    updatedBy: 'admin',
    ...overrides,
  });

  it('isolates listener errors inside MonitorIngestBus', () => {
    const bus = new MonitorIngestBus();
    const okListener = jest.fn();
    bus.registerListener({
      onHotItems: () => {
        throw new Error('boom');
      },
    });
    bus.registerListener({ onHotItems: okListener });
    expect(() =>
      bus.emitHotItems({
        source: 'cls',
        sourceTitle: '财联社',
        fetchedAt: new Date(),
        items: [
          {
            id: '1',
            title: 'test',
            url: 'https://example.com/1',
            mobileUrl: 'https://example.com/1',
            timestamp: Date.now(),
            createdAt: new Date(),
          },
        ],
      }),
    ).not.toThrow();
    expect(okListener).toHaveBeenCalledTimes(1);
  });

  it('enqueues prefiltered X posts and wakes worker', async () => {
    const rule = makeRule();
    const enqueueMany = jest.fn().mockResolvedValue(1);
    const increment = jest.fn().mockResolvedValue(undefined);
    const wake = jest.fn();
    const worker = {
      ensureIndexesReady: jest.fn().mockResolvedValue(true),
      wake,
    } as unknown as MonitorsWorkerService;

    const ingest = new MonitorsIngestService(
      { active: true, isRuntimeReady: () => true } as never,
      new MonitorIngestBus(),
      { findEnabled: jest.fn().mockResolvedValue([rule]) } as never,
      { findGlobal: jest.fn().mockResolvedValue(null) } as never,
      { enqueueMany } as never,
      { increment } as never,
      worker,
    );

    const inserted = await ingest.handleXPosts({
      account: {
        id: '44196397',
        username: 'elonmusk',
        displayName: 'Elon Musk',
      },
      fetchedAt: new Date(),
      posts: [
        {
          _id: 't-1',
          xUserId: '44196397',
          publishedAt: new Date(),
          fetchedAt: new Date(),
          text: 'SpaceX launch update',
          type: 'original',
          url: 'https://x.com/elonmusk/status/1',
          quoteUrl: null,
          media: [],
        },
      ],
    });

    expect(inserted).toBe(1);
    expect(enqueueMany).toHaveBeenCalledTimes(1);
    expect(wake).toHaveBeenCalledTimes(1);
  });

  it('evaluates batch, degrades gracefully on search failure, and queues rule batch dispatch', async () => {
    const rule = makeRule();
    const now = new Date('2026-12-27T04:00:00Z'); // 12:00 Asia/Shanghai (not quiet)
    const candidate = {
      _id: 'cand-1',
      ruleId: rule._id,
      sourceType: 'x_post' as const,
      itemId: 't-1',
      item: {
        sourceType: 'x_post' as const,
        itemId: 't-1',
        sourceKey: 'elonmusk',
        sourceLabel: 'Elon Musk (@elonmusk)',
        xAccountId: '44196397',
        xPostType: 'original' as const,
        title: 'SpaceX launch',
        text: 'SpaceX launch tonight',
        url: 'https://x.com/elonmusk/status/1',
        publishedAt: now.toISOString(),
      },
      status: 'evaluating' as const,
      leaseOwner: 'w',
      leaseUntil: null,
      attempts: 1,
      lastError: null,
      skipReason: null,
    };

    const insertIdempotent = jest.fn((doc: unknown) =>
      Promise.resolve({
        hit: doc,
        created: true,
      }),
    );
    const appendHitToCollectingOrCreate = jest
      .fn()
      .mockResolvedValue({ _id: 'disp-1' });
    const updateDelivery = jest.fn().mockResolvedValue(undefined);
    const markDone = jest.fn().mockResolvedValue(undefined);

    const worker = new MonitorsWorkerService(
      {
        active: true,
        isRuntimeReady: () => true,
        isAiConfigured: () => true,
      } as never,
      { findById: jest.fn().mockResolvedValue(rule) } as never,
      { findGlobal: jest.fn().mockResolvedValue(null) } as never,
      {
        reclaimExpiredLeases: jest.fn().mockResolvedValue(0),
        findPendingRuleIds: jest.fn().mockResolvedValue([rule._id]),
        claimBatchForRule: jest.fn().mockResolvedValue([candidate]),
        markDone,
      } as never,
      { insertIdempotent, updateDelivery } as never,
      { appendHitToCollectingOrCreate } as never,
      {
        findByDateAndScope: jest.fn().mockResolvedValue(null),
        increment: jest.fn().mockResolvedValue(undefined),
      } as never,
      {
        evaluateBatch: jest.fn().mockResolvedValue({
          usedModel: 'test-model',
          evaluations: [
            {
              matched: true,
              confidence: 'high',
              urgency: 'normal',
              headline: '星舰发射预告',
              summaryZh: 'SpaceX 今晚发射',
              reason: '命中发射条件',
              searchQuery: 'SpaceX launch',
              usedModel: 'test-model',
            },
          ],
        }),
      } as never,
      {
        search: jest.fn().mockResolvedValue({
          ok: false,
          provider: null,
          citations: [],
          error: '搜索超时',
        }),
      } as never,
      { sendMonitorAlertToChannels: jest.fn() } as never,
    );

    const processed = await worker.processPendingCandidates(
      {
        revision: 0,
        updatedBy: '',
        updatedAt: null,
        quietHours: {
          enabled: true,
          start: '23:00',
          end: '07:30',
          timezone: 'Asia/Shanghai',
        },
        dailyEvalLimit: 300,
        dailySearchLimit: 60,
        dailyPushLimit: 50,
      },
      '2026-12-27',
      now,
    );

    expect(processed).toBe(1);
    expect(insertIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({
        webSearch: expect.objectContaining({ status: 'degraded' }),
        deliveryStatus: 'queued_batch',
      }),
    );
    expect(appendHitToCollectingOrCreate).toHaveBeenCalledTimes(1);
    expect(updateDelivery).toHaveBeenCalledWith(
      [expect.any(String)],
      'queued_batch',
      'disp-1',
    );
    expect(markDone).toHaveBeenCalledWith(['cand-1'], now);
  });

  it('skips creating indexes safely when MongoDB is not yet connected', async () => {
    const ensureIndexes = jest.fn().mockResolvedValue(undefined);
    const repo = { ensureIndexes };
    const worker = new MonitorsWorkerService(
      { active: true, isRuntimeReady: () => true } as never,
      repo as never,
      repo as never,
      repo as never,
      repo as never,
      repo as never,
      repo as never,
      {} as never,
      {} as never,
      {} as never,
      { readyState: 0 } as never,
    );
    await expect(worker.ensureIndexesReady()).resolves.toBe(false);
    expect(ensureIndexes).not.toHaveBeenCalled();
  });

  it('preserves sent status on original hit when manual resend fails', async () => {
    const rule = makeRule();
    const sentHit = {
      _id: 'hit-sent-1',
      ruleId: rule._id,
      ruleName: rule.name,
      sourceType: 'x_post' as const,
      itemId: 't-1',
      item: {
        sourceType: 'x_post' as const,
        itemId: 't-1',
        sourceKey: 'elonmusk',
        sourceLabel: 'Elon Musk (@elonmusk)',
        title: 'SpaceX launch',
        text: 'SpaceX launch tonight',
        url: 'https://x.com/elonmusk/status/1',
        publishedAt: new Date().toISOString(),
      },
      evaluation: {
        matched: true,
        confidence: 'high' as const,
        urgency: 'normal' as const,
        headline: '星舰发射预告',
        summaryZh: '今晚发射',
        reason: '命中条件',
        searchQuery: '',
        usedModel: 'test-model',
      },
      webSearch: {
        status: 'disabled' as const,
        query: '',
        provider: null,
        contextBullets: [],
        impactNote: '',
        citations: [],
      },
      deliveryStatus: 'sent' as const,
      dispatchId: 'disp-orig-sent',
      feedback: null,
    };

    const updateDelivery = jest.fn().mockResolvedValue(undefined);
    const markFailed = jest.fn().mockResolvedValue(undefined);
    const createdDispatch = {
      _id: 'disp-resend-1',
      ruleId: rule._id,
      ruleName: rule.name,
      kind: 'manual_resend' as const,
      status: 'sending' as const,
      hitIds: [sentHit._id],
      maxItems: 1,
      channels: ['email' as const],
      emailTo: '',
      scheduledSendAt: new Date(),
      sentAt: null,
      leaseUntil: new Date(Date.now() + 60_000),
      overviewSummary: '',
      subject: '',
      text: '',
      html: '',
      results: [],
      error: null,
    };

    const worker = new MonitorsWorkerService(
      {
        active: true,
        isRuntimeReady: () => true,
        isAiConfigured: () => false,
      } as never,
      { findById: jest.fn().mockResolvedValue(rule) } as never,
      { findGlobal: jest.fn().mockResolvedValue(null) } as never,
      {} as never,
      {
        findByIds: jest.fn().mockResolvedValue([sentHit]),
        updateDelivery,
      } as never,
      {
        create: jest.fn().mockResolvedValue(createdDispatch),
        findById: jest
          .fn()
          .mockResolvedValue({ ...createdDispatch, status: 'failed' }),
        markFailed,
      } as never,
      {
        findByDateAndScope: jest.fn().mockResolvedValue(null),
        increment: jest.fn().mockResolvedValue(undefined),
      } as never,
      {} as never,
      {} as never,
      {
        sendMonitorAlertToChannels: jest
          .fn()
          .mockResolvedValue([
            { channelId: 'email', ok: false, error: '未配置邮箱通知参数' },
          ]),
      } as never,
    );

    const res = await worker.resendHit(sentHit);
    expect(res.status).toBe('failed');
    expect(markFailed).toHaveBeenCalledTimes(1);
    expect(updateDelivery).not.toHaveBeenCalled();
  });

  it('dynamically toggles MonitorsConfigService and MonitorIngestBus via runtime override', () => {
    let override: Record<string, unknown> = {};
    const configService = {
      getOrThrow: (key: string) => {
        if (key === 'MONITORS_ENABLED') return false;
        if (key === 'ADMIN_MODE') return 'manage';
        throw new Error(`unexpected key: ${key}`);
      },
    };
    const runtimeSettings = {
      isReady: () => true,
      getCurrentOverrides: () => override,
    };
    const monitorsConfig = new MonitorsConfigService(
      configService as never,
      runtimeSettings as never,
      {} as never,
    );
    expect(monitorsConfig.enabledFlag).toBe(false);
    expect(monitorsConfig.active).toBe(false);
    expect(monitorsConfig.manageEnabled).toBe(false);

    const bus = new MonitorIngestBus();
    const onHotItems = jest.fn();
    bus.registerListener({
      isActive: () => monitorsConfig.active,
      onHotItems,
    });
    expect(bus.hasListeners()).toBe(false);
    bus.emitHotItems({
      source: 'cls',
      sourceTitle: '财联社',
      fetchedAt: new Date(),
      items: [
        {
          id: '1',
          title: 'test',
          url: 'https://example.com/1',
          mobileUrl: 'https://example.com/1',
          timestamp: Date.now(),
          createdAt: new Date(),
        },
      ],
    });
    expect(onHotItems).not.toHaveBeenCalled();

    override = { MONITORS_ENABLED: true };
    expect(monitorsConfig.enabledFlag).toBe(true);
    expect(monitorsConfig.active).toBe(true);
    expect(monitorsConfig.manageEnabled).toBe(true);
    expect(bus.hasListeners()).toBe(true);
    bus.emitHotItems({
      source: 'cls',
      sourceTitle: '财联社',
      fetchedAt: new Date(),
      items: [
        {
          id: '1',
          title: 'test',
          url: 'https://example.com/1',
          mobileUrl: 'https://example.com/1',
          timestamp: Date.now(),
          createdAt: new Date(),
        },
      ],
    });
    expect(onHotItems).toHaveBeenCalledTimes(1);
  });
});
