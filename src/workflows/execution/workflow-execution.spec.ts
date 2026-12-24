import { randomUUID } from 'node:crypto';
import { parseWorkflowsOfficialSources } from '../../config/validation.schema';
import type { WorkflowEvidence } from '../../database/schemas/workflow-evidence.schema';
import type { WorkflowQuotaKind } from '../../database/schemas/workflow-quota-usage.schema';
import { HotHistoryConnector } from '../connectors/hot-history.connector';
import {
  OfficialReadConnector,
  parseOfficialDocument,
} from '../connectors/official-read.connector';
import { WorkflowSearchConnector } from '../connectors/search.connector';
import {
  SsrfFetchError,
  SsrfHttpClient,
  isBlockedIpAddress,
} from '../connectors/ssrf-http-client';
import {
  HOT_LIST_DIGEST_ARRAY_SPEC,
  HOT_LIST_GROUPED_COUNT_SPEC,
  OFFICIAL_ANNOUNCEMENTS_SPEC,
  OFFICIAL_EMPTY_PAYLOAD,
  OFFICIAL_SAMPLE_PAYLOAD,
  SEARCH_DISCOVERY_SPEC,
  SEARCH_METRIC_OBJECT_SPEC,
  compileWorkflowSpec,
  type WorkflowSpecV1,
} from '../definition';
import {
  AiWorkflowClient,
  WorkflowAiOutputError,
  type ChatCompletionAdapter,
  parseAndVerifyExtractedRows,
} from './ai-workflow.client';
import { QuotaLedgerService } from './quota-ledger.service';
import {
  computeWorkflowWindow,
  findPreviousScheduledSlot,
  previewScheduleWindows,
} from './window';
import {
  WorkflowExecutorService,
  diffJsonPayloads,
} from './workflow-executor.service';
import {
  WORKFLOW_TRACE_SAMPLE_BYTES,
  WorkflowPreviewTraceRecorder,
} from './workflow-preview-trace';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 内存级额度账本替身，用于确定性单测。 */
function createInMemoryQuotaLedger() {
  const buckets = new Map<
    string,
    {
      search: number;
      articleRead: number;
      model: number;
      receipts: Set<string>;
    }
  >();

  const repoStub = {
    reserve: jest.fn(
      ({
        workflowId,
        kind,
        limit,
        receiptKey,
        now = new Date(),
      }: {
        workflowId: string;
        kind: WorkflowQuotaKind;
        limit: number;
        receiptKey: string;
        now?: Date;
      }) => {
        const dateUtc = now.toISOString().slice(0, 10);
        const key = `${workflowId}:${dateUtc}`;
        let b = buckets.get(key);
        if (!b) {
          b = { search: 0, articleRead: 0, model: 0, receipts: new Set() };
          buckets.set(key, b);
        }
        if (b.receipts.has(receiptKey)) {
          return Promise.resolve({
            ok: true as const,
            idempotentReplay: true,
            dateUtc,
            used: b[kind],
            limit,
            resetsAt: new Date(Date.parse(`${dateUtc}T00:00:00Z`) + 86_400_000),
          });
        }
        if (b[kind] >= limit) {
          return Promise.resolve({
            ok: false as const,
            reason: 'quota_exceeded' as const,
            kind,
            dateUtc,
            used: b[kind],
            limit,
            resetsAt: new Date(Date.parse(`${dateUtc}T00:00:00Z`) + 86_400_000),
          });
        }
        b[kind] += 1;
        b.receipts.add(receiptKey);
        return Promise.resolve({
          ok: true as const,
          idempotentReplay: false,
          dateUtc,
          used: b[kind],
          limit,
          resetsAt: new Date(Date.parse(`${dateUtc}T00:00:00Z`) + 86_400_000),
        });
      },
    ),
    release: jest.fn(
      ({
        workflowId,
        kind,
        dateUtc,
        receiptKey,
      }: {
        workflowId: string;
        kind: WorkflowQuotaKind;
        dateUtc: string;
        receiptKey: string;
      }) => {
        const b = buckets.get(`${workflowId}:${dateUtc}`);
        if (!b || !b.receipts.has(receiptKey) || b[kind] <= 0) {
          return Promise.resolve(false);
        }
        b.receipts.delete(receiptKey);
        b[kind] -= 1;
        return Promise.resolve(true);
      },
    ),
  };

  return new QuotaLedgerService(repoStub as never);
}

describe('Workflow Stage 3: config, SSRF, connectors, windows, executor & replay', () => {
  describe('official sources config & SSRF defenses', () => {
    it('validates WORKFLOWS_OFFICIAL_SOURCES and blocks insecure or IP URLs', () => {
      expect(
        parseWorkflowsOfficialSources(
          '{"tool-official":["https://releases.example.org/notes/"]}',
        ),
      ).toEqual({
        'tool-official': ['https://releases.example.org/notes/'],
      });

      expect(() =>
        parseWorkflowsOfficialSources(
          '{"bad":["http://releases.example.org/"]}',
        ),
      ).toThrow(/https/);
      expect(() =>
        parseWorkflowsOfficialSources('{"bad":["https://127.0.0.1/notes/"]}'),
      ).toThrow(/IP/);
      expect(() =>
        parseWorkflowsOfficialSources('{"bad":["https://user:pass@a.com/"]}'),
      ).toThrow(/credentials/);
      expect(() =>
        parseWorkflowsOfficialSources('{"bad":["https://a.com:8443/notes/"]}'),
      ).toThrow(/443/);
    });

    it('blocks private, loopback, 0.0.0.0/8, CGNAT, metadata, multicast, mapped-IPv6 & NAT64 addresses', () => {
      const blocked = [
        '127.0.0.1',
        '0.0.0.0',
        '0.1.2.3',
        '10.0.0.1',
        '172.16.5.1',
        '192.168.1.10',
        '169.254.169.254',
        '100.64.0.1',
        '224.0.0.1',
        '240.0.0.1',
        '::1',
        '::',
        'fc00::1',
        'fd12::1',
        'fe80::1',
        'ff02::1',
        '::ffff:127.0.0.1',
        '::ffff:169.254.169.254',
        '64:ff9b::169.254.169.254',
      ];
      for (const ip of blocked) {
        expect(isBlockedIpAddress(ip)).toBe(true);
      }
      expect(isBlockedIpAddress('93.184.216.34')).toBe(false);
      expect(isBlockedIpAddress('2606:2800:220:1:248:1893:25c8:1946')).toBe(
        false,
      );
    });

    it('blocks out-of-policy URLs and DNS-to-private-IP before sending any socket traffic', async () => {
      const client = new SsrfHttpClient();
      await expect(
        client.fetchOfficialPage('https://evil.example.org/notes/1', {
          allowedPrefixes: ['https://releases.example.org/notes/'],
        }),
      ).rejects.toMatchObject({ code: 'ssrf_policy_denied' });

      await expect(
        client.fetchOfficialPage('https://releases.example.org/notes/1', {
          allowedPrefixes: ['https://releases.example.org/notes/'],
          dnsResolver: () =>
            Promise.resolve([{ address: '169.254.169.254', family: 4 }]),
        }),
      ).rejects.toMatchObject({ code: 'ssrf_private_ip' });
    });

    it('parses official document metadata and detects conflicting publishedAt timestamps', () => {
      const cleanHtml = `
        <html>
          <head>
            <title>示例工具 v2.1</title>
            <link rel="canonical" href="https://releases.example.org/notes/2-1?utm_source=x" />
            <script type="application/ld+json">{"datePublished":"2026-11-30T10:00:00+08:00"}</script>
          </head>
          <body><article><h1>示例工具 v2.1 发布说明</h1><p>新增批量导出功能。</p></article></body>
        </html>
      `;
      const ok = parseOfficialDocument(
        cleanHtml,
        'https://releases.example.org/notes/2-1',
        ['https://releases.example.org/notes/'],
      );
      expect(ok.canonicalUrl).toBe('https://releases.example.org/notes/2-1');
      expect(ok.publishedAt).toBe('2026-11-30T02:00:00.000Z');
      expect(ok.publishedAtConflict).toBe(false);

      // 同一页面给出相差多天的冲突发布时间 -> 标记为时间待核验
      const conflictHtml = `
        <html>
          <head>
            <meta property="article:published_time" content="2026-11-30T10:00:00+08:00" />
          </head>
          <body><time datetime="2026-11-20T10:00:00+08:00">2026-11-20</time></body>
        </html>
      `;
      const conflict = parseOfficialDocument(
        conflictHtml,
        'https://releases.example.org/notes/conflict',
        ['https://releases.example.org/notes/'],
      );
      expect(conflict.publishedAt).toBeNull();
      expect(conflict.publishedAtConflict).toBe(true);
      expect(conflict.publishedAtSource).toBe('conflict');
    });
  });

  describe('window computation & schedule preview (including DST & frequency limits)', () => {
    it('computes fixed 24h window and previous_slot across weekend for Asia/Shanghai workdays', () => {
      const mondayAsOf = new Date('2026-12-07T00:30:00.000Z'); // 周一上海 08:30

      const fixed = computeWorkflowWindow(
        { hours: 24, basis: 'publishedAt' },
        mondayAsOf,
      );
      expect(fixed.windowStart.toISOString()).toBe('2026-12-06T00:30:00.000Z');

      const prevSlot = computeWorkflowWindow(
        {
          mode: 'previous_slot',
          initialHours: 24,
          maxHours: 96,
          basis: 'publishedAt',
        },
        mondayAsOf,
        {
          cronExpression: '30 8 * * 1,2,3,4,5',
          timezone: 'Asia/Shanghai',
        },
      );
      // 周五上海 08:30 = 2026-12-04T00:30:00.000Z
      expect(prevSlot.windowStart.toISOString()).toBe(
        '2026-12-04T00:30:00.000Z',
      );
      expect(prevSlot.truncatedByMaxHours).toBe(false);
    });

    it('finds the real previous slot for hourly and monthly plans (regression: 500-slot scan truncation)', () => {
      // 按小时计划：asOf=13:30Z 的上一档必须是 13:00Z，而不是旧实现返回的 09:00Z
      const hourly = findPreviousScheduledSlot(
        '0 * * * *',
        'Asia/Shanghai',
        new Date('2026-12-15T13:30:00.000Z'),
        168,
      );
      expect(hourly.previousSlot?.toISOString()).toBe(
        '2026-12-15T13:00:00.000Z',
      );
      expect(hourly.hitMaxHoursBound).toBe(false);

      // 月度计划：上一档是真实发行时刻 12-01 09:00 上海时间（01:00Z），
      // 不能把 maxHours 下界（now-168h）伪装成档期，也不能返回 null。
      const monthly = findPreviousScheduledSlot(
        '0 9 1 * *',
        'Asia/Shanghai',
        new Date('2026-12-15T01:30:00.000Z'),
        168,
      );
      expect(monthly.previousSlot?.toISOString()).toBe(
        '2026-12-01T01:00:00.000Z',
      );
      expect(monthly.hitMaxHoursBound).toBe(true);

      // 同一月度计划在 maxHours 能覆盖的范围内不应标记截断
      const monthlyWithinBound = findPreviousScheduledSlot(
        '0 9 1 * *',
        'Asia/Shanghai',
        new Date('2026-12-05T01:30:00.000Z'),
        336,
      );
      expect(monthlyWithinBound.previousSlot?.toISOString()).toBe(
        '2026-12-01T01:00:00.000Z',
      );
      expect(monthlyWithinBound.hitMaxHoursBound).toBe(false);
    });

    it('clamps previous_slot window to maxHours while keeping the real slot separately', () => {
      const computed = computeWorkflowWindow(
        {
          mode: 'previous_slot',
          initialHours: 24,
          maxHours: 96,
          basis: 'observedAt',
        },
        new Date('2026-12-15T01:30:00.000Z'),
        { cronExpression: '0 9 1 * *', timezone: 'Asia/Shanghai' },
      );
      // 真实上一档为 12-01T01:00Z，距 asOf 超过 96h，窗口按 maxHours 截断
      expect(computed.windowStart.toISOString()).toBe(
        '2026-12-11T01:30:00.000Z',
      );
      expect(computed.truncatedByMaxHours).toBe(true);
    });

    it('rejects minutes frequency and previews next 3 slots & 7-day count with DST timezone', () => {
      expect(
        previewScheduleWindows({
          plan: { frequency: 'minutes', interval: 5 },
          timezone: 'Asia/Shanghai',
          window: { hours: 24, basis: 'publishedAt' },
        }),
      ).toBeNull();

      // 上海工作日 08:30，未来 7 天共 5 档
      const shPreview = previewScheduleWindows({
        plan: {
          frequency: 'weekly',
          daysOfWeek: [1, 2, 3, 4, 5],
          time: '08:30',
        },
        timezone: 'Asia/Shanghai',
        window: {
          mode: 'previous_slot',
          initialHours: 24,
          maxHours: 96,
          basis: 'publishedAt',
        },
        from: new Date('2026-12-04T00:00:00.000Z'), // 周五 08:00 上海
      });
      expect(shPreview).not.toBeNull();
      expect(shPreview!.slots).toHaveLength(3);
      expect(shPreview!.slots[0].scheduledFor).toBe('2026-12-04T00:30:00.000Z');
      expect(shPreview!.slots[1].scheduledFor).toBe('2026-12-07T00:30:00.000Z');
      expect(shPreview!.slots[1].windowStart).toBe('2026-12-04T00:30:00.000Z');
      expect(shPreview!.runsInNext7Days).toBe(5);

      // 覆盖美国夏令时切换（2026-11-01 02:00 EDT -> EST）：10/31 09:00 为 13:00Z，11/01 09:00 为 14:00Z
      const nyPreview = previewScheduleWindows({
        plan: { frequency: 'daily', time: '09:00' },
        timezone: 'America/New_York',
        window: { hours: 24, basis: 'publishedAt' },
        from: new Date('2026-10-31T12:00:00.000Z'),
        count: 2,
      });
      expect(nyPreview?.slots[0].scheduledFor).toBe('2026-10-31T13:00:00.000Z');
      expect(nyPreview?.slots[1].scheduledFor).toBe('2026-11-01T14:00:00.000Z');
    });
  });

  describe('search fallback, official announcement pipeline, coverage rules & replay', () => {
    function buildHarness(overrides?: {
      officialPrefixes?: Record<string, string[]>;
      tavilySearch?: jest.Mock;
      deepseekSearch?: jest.Mock;
      fetchOfficialPage?: jest.Mock;
      fetchHotData?: jest.Mock;
      historyFirstSeen?: jest.Mock;
      aiComplete?: ChatCompletionAdapter['completeJson'];
    }) {
      const officialPrefixes = overrides?.officialPrefixes ?? {
        'tool-official': ['https://releases.example.org/notes/'],
      };
      const configStub = {
        getOfficialPrefixes: (policy: string) => [
          ...(officialPrefixes[policy] ?? []),
        ],
        captureModelSnapshot: () => ({
          apiKey: 'sk-fixture',
          baseUrl: 'https://api.example.com',
          model: 'fixture-model',
          timeoutMs: 10_000,
        }),
      };

      const tavilyStub = {
        name: 'tavily' as const,
        isConfigured: () => true,
        search:
          overrides?.tavilySearch ??
          jest.fn().mockResolvedValue([
            {
              title: '示例工具 10:00 更新',
              url: 'https://releases.example.org/notes/2-1',
              content: '新增批量导出功能',
            },
          ]),
      };
      const deepseekStub = {
        name: 'deepseek' as const,
        isConfigured: () => true,
        search: overrides?.deepseekSearch ?? jest.fn().mockResolvedValue([]),
      };

      const searchConnector = new WorkflowSearchConnector(
        tavilyStub as never,
        deepseekStub as never,
      );

      const ssrfStub = {
        fetchOfficialPage:
          overrides?.fetchOfficialPage ??
          jest.fn().mockResolvedValue({
            finalUrl: 'https://releases.example.org/notes/2-1',
            contentType: 'text/html',
            bodyText:
              '<html><head><script type="application/ld+json">{"datePublished":"2026-11-30T10:00:00+08:00"}</script></head><body><h1>示例工具</h1><p>新增批量导出功能</p></body></html>',
            byteLength: 200,
          }),
      };
      const officialConnector = new OfficialReadConnector(ssrfStub as never);

      const hotTaskStub = {
        execute:
          overrides?.fetchHotData ??
          jest.fn().mockResolvedValue({
            sourceName: 'cls',
            success: true,
            duration: 10,
            savedCount: 1,
            totalCount: 1,
            items: [],
          }),
      };
      const hotRepoStub = {
        getFirstSeenByTimeRange:
          overrides?.historyFirstSeen ?? jest.fn().mockResolvedValue([]),
        getDataByTimeRange: jest.fn().mockResolvedValue([]),
      };
      const hotHistoryConnector = new HotHistoryConnector(
        hotTaskStub as never,
        hotRepoStub as never,
      );

      const aiClient = new AiWorkflowClient(configStub as never).withAdapter({
        completeJson:
          overrides?.aiComplete ??
          jest.fn().mockResolvedValue({
            content: JSON.stringify({
              rows: [
                {
                  primaryRef: 'E1',
                  refs: ['E1'],
                  fields: {
                    product: '示例工具',
                    change: '新增批量导出功能',
                  },
                },
              ],
            }),
            promptTokens: 120,
            completionTokens: 40,
          }),
      });

      const savedSnapshots = new Map<string, WorkflowEvidence>();
      const evidenceRepoStub = {
        saveSnapshot: jest.fn(
          (input: {
            snapshotId: string;
            workflowId: string;
            runId: string;
            attemptSeq: number;
            acquisitionHash: string;
            windowStart: Date;
            asOf: Date;
            coverage: 'complete' | 'partial';
            partialReasons?: string[];
            sourcePolicySnapshot?: Record<string, string[]>;
            sourceDiagnostics?: unknown[];
            items: unknown[];
            now?: Date;
          }) => {
            const now = input.now ?? new Date();
            const doc = {
              _id: input.snapshotId,
              workflowId: input.workflowId,
              runId: input.runId,
              attemptSeq: input.attemptSeq,
              acquisitionHash: input.acquisitionHash,
              windowStart: input.windowStart,
              asOf: input.asOf,
              coverage: input.coverage,
              partialReasons: input.partialReasons ?? [],
              sourcePolicySnapshot: input.sourcePolicySnapshot ?? {},
              sourceDiagnostics: input.sourceDiagnostics ?? [],
              items: input.items,
              createdAt: now,
              expiresAt: new Date(now.getTime() + 30 * 86_400_000),
            } as WorkflowEvidence;
            savedSnapshots.set(doc._id, doc);
            return Promise.resolve(doc);
          },
        ),
        findRawByWorkflowAndId: jest.fn((wfId: string, id: string) => {
          const found = savedSnapshots.get(id);
          return Promise.resolve(
            found && found.workflowId === wfId ? found : null,
          );
        }),
      };

      const quotaLedger = createInMemoryQuotaLedger();
      const executor = new WorkflowExecutorService(
        configStub as never,
        searchConnector,
        officialConnector,
        hotHistoryConnector,
        aiClient,
        quotaLedger,
        evidenceRepoStub as never,
      );

      return {
        executor,
        tavilyStub,
        deepseekStub,
        ssrfStub,
        hotTaskStub,
        savedSnapshots,
        officialPrefixes,
      };
    }

    it.each(['evidence.select', 'the acquisition exit'])(
      'keeps web search results acquired after asOf through %s',
      async (filterStage) => {
        const asOf = new Date('2026-12-01T08:30:00+08:00');
        const windowStart = new Date('2026-11-30T08:30:00+08:00');
        const observedAt = new Date(asOf.getTime() + 2_000);
        const spec = clone(SEARCH_DISCOVERY_SPEC);
        if (filterStage === 'the acquisition exit') {
          spec.nodes = spec.nodes
            .filter((node) => node.kind !== 'evidence.select')
            .map((node) =>
              node.kind === 'ai.extract'
                ? { ...node, inputs: ['search'] }
                : node,
            );
        }
        const fields = {
          headline: '示例工具更新',
          summary: '新增批量导出功能',
        };
        const harness = buildHarness({
          aiComplete: jest.fn().mockResolvedValue({
            content: JSON.stringify({
              rows: [{ primaryRef: 'E1', refs: ['E1'], fields }],
            }),
            promptTokens: 40,
            completionTokens: 20,
          }),
        });

        const result = await harness.executor.execute({
          workflowId: randomUUID(),
          runId: randomUUID(),
          attemptSeq: 1,
          spec,
          windowStart,
          asOf,
          dailyLimits: { searchCalls: 10, articleReads: 0, modelCalls: 10 },
          now: () => observedAt,
        });

        expect(result.state).toBe('success');
        expect(result.outcome).toBe('edition');
        expect(result.usage.modelCalls).toBe(1);
        expect(result.observedThrough).toEqual(observedAt);
        expect(result.payload).toEqual({
          items: [
            {
              ...fields,
              observedAt: observedAt.toISOString(),
              sourceName: 'tavily',
              sourceUrl: 'https://releases.example.org/notes/2-1',
            },
          ],
        });
        expect(harness.savedSnapshots.get(result.snapshotId!)?.asOf).toEqual(
          asOf,
        );
      },
    );

    it('falls back to provider B when provider A times out, excludes left boundary, picks latest per product, and replays with zero search/fetch', async () => {
      const asOf = new Date('2026-12-01T08:30:00+08:00');
      const windowStart = new Date('2026-11-30T08:30:00+08:00');

      const tavilySearch = jest.fn().mockRejectedValue(new Error('timeout'));
      const deepseekSearch = jest.fn().mockResolvedValue([
        {
          title: '边界公告',
          url: 'https://releases.example.org/notes/boundary',
          content: '刚好落在左边界，应被排除',
        },
        {
          title: '旧版本',
          url: 'https://releases.example.org/notes/2-0',
          content: '09:00 发布',
        },
        {
          title: '新版本',
          url: 'https://releases.example.org/notes/2-1',
          content: '10:00 发布',
        },
      ]);

      const pages: Record<string, string> = {
        'https://releases.example.org/notes/boundary':
          '<html><head><script type="application/ld+json">{"datePublished":"2026-11-30T08:30:00+08:00"}</script></head><body><h1>示例工具</h1><p>边界公告</p></body></html>',
        'https://releases.example.org/notes/2-0':
          '<html><head><script type="application/ld+json">{"datePublished":"2026-11-30T09:00:00+08:00"}</script></head><body><h1>示例工具</h1><p>旧版改动</p></body></html>',
        'https://releases.example.org/notes/2-1':
          '<html><head><script type="application/ld+json">{"datePublished":"2026-11-30T10:00:00+08:00"}</script></head><body><h1>示例工具</h1><p>新增批量导出功能</p></body></html>',
      };
      const fetchOfficialPage = jest.fn((url: string) =>
        Promise.resolve({
          finalUrl: url,
          contentType: 'text/html',
          bodyText: pages[url],
          byteLength: pages[url].length,
        }),
      );

      let aiCallCount = 0;
      const aiComplete = jest.fn(() => {
        aiCallCount += 1;
        if (aiCallCount === 1) {
          return Promise.resolve({
            content: JSON.stringify({
              rows: [
                {
                  primaryRef: 'E1',
                  refs: ['E1'],
                  fields: { product: '示例工具', change: '旧版改动' },
                },
                {
                  primaryRef: 'E2',
                  refs: ['E2'],
                  fields: { product: '示例工具', change: '新增批量导出功能' },
                },
              ],
            }),
            promptTokens: 200,
            completionTokens: 80,
          });
        }
        // 回放时改写摘要措辞
        return Promise.resolve({
          content: JSON.stringify({
            rows: [
              {
                primaryRef: 'E2',
                refs: ['E2'],
                fields: { product: '示例工具', change: '支持一键批量导出数据' },
              },
            ],
          }),
          promptTokens: 180,
          completionTokens: 60,
        });
      });

      const harness = buildHarness({
        tavilySearch,
        deepseekSearch,
        fetchOfficialPage,
        aiComplete,
      });

      const wfId = randomUUID();
      const res = await harness.executor.execute({
        workflowId: wfId,
        runId: randomUUID(),
        attemptSeq: 1,
        spec: OFFICIAL_ANNOUNCEMENTS_SPEC,
        windowStart,
        asOf,
        dailyLimits: { searchCalls: 10, articleReads: 20, modelCalls: 10 },
        now: () => asOf,
      });

      expect(res.state).toBe('success');
      expect(res.outcome).toBe('edition');
      expect(res.coverage).toBe('complete');
      expect(res.payload).toEqual({
        updates: [
          {
            product: '示例工具',
            change: '新增批量导出功能',
            publishedAt: '2026-11-30T02:00:00.000Z',
            sourceUrl: 'https://releases.example.org/notes/2-1',
          },
        ],
      });
      expect(res.snapshotId).toBeTruthy();

      // 回放：修改提示词，搜索与官网抓取计数严格保持原值（新增为 0）
      const searchCallsBefore = deepseekSearch.mock.calls.length;
      const fetchCallsBefore = fetchOfficialPage.mock.calls.length;

      const replaySpec = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
      replaySpec.nodes[3].params.instruction = '用更简洁的中文总结更新。';
      const replayTrace = new WorkflowPreviewTraceRecorder(
        () => asOf,
        jest.fn().mockResolvedValue(undefined),
      );

      const replay = await harness.executor.replayFromSnapshot({
        workflowId: wfId,
        runId: randomUUID(),
        attemptSeq: 1,
        draftSpec: replaySpec,
        snapshotId: res.snapshotId!,
        previousPayload: res.payload,
        dailyLimits: { searchCalls: 10, articleReads: 20, modelCalls: 10 },
        now: () => asOf,
        trace: replayTrace,
      });

      expect(replay.ok).toBe(true);
      if (!replay.ok) return;
      expect(deepseekSearch.mock.calls.length).toBe(searchCallsBefore);
      expect(fetchOfficialPage.mock.calls.length).toBe(fetchCallsBefore);
      expect(replay.execution.usage.searchCalls).toBe(0);
      expect(replay.execution.usage.articleReads).toBe(0);
      expect(replay.execution.usage.modelCalls).toBe(1);
      const trace = replayTrace.finish();
      expect(trace.steps.map(({ nodeId, status }) => [nodeId, status])).toEqual(
        [
          ['search', 'skipped'],
          ['official', 'skipped'],
          ['selected', 'skipped'],
          ['rows', 'ok'],
          ['final', 'ok'],
          ['__output__', 'ok'],
        ],
      );
      expect(trace.data?.search).toBeUndefined();
      expect(trace.data?.rows.input.upstream[0].sample.json).toContain('"E1"');
      expect(JSON.parse(trace.data!.__output__.output!.json)).toEqual(
        replay.execution.payload,
      );
      expect(replay.diff).toEqual([
        {
          path: '/updates/0/change',
          before: '新增批量导出功能',
          after: '支持一键批量导出数据',
        },
      ]);

      // 变更采集查询词 -> 422 replay_incompatible
      const changedSourceSpec = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
      changedSourceSpec.nodes[0].params.queries = ['换一个关键词'];
      const incompat = await harness.executor.replayFromSnapshot({
        workflowId: wfId,
        runId: randomUUID(),
        attemptSeq: 1,
        draftSpec: changedSourceSpec,
        snapshotId: res.snapshotId!,
        dailyLimits: { searchCalls: 10, articleReads: 20, modelCalls: 10 },
        now: () => asOf,
      });
      expect(incompat.ok).toBe(false);
      if (!incompat.ok) {
        expect(incompat.httpStatus).toBe(422);
        expect(incompat.code).toBe('workflow_replay_incompatible');
      }

      // 超过 30 天过期快照 -> 410 snapshot_expired
      const expired = await harness.executor.replayFromSnapshot({
        workflowId: wfId,
        runId: randomUUID(),
        attemptSeq: 1,
        draftSpec: replaySpec,
        snapshotId: res.snapshotId!,
        dailyLimits: { searchCalls: 10, articleReads: 20, modelCalls: 10 },
        now: () => new Date(asOf.getTime() + 31 * 86_400_000),
      });
      expect(expired.ok).toBe(false);
      if (!expired.ok) {
        expect(expired.httpStatus).toBe(410);
        expect(expired.code).toBe('workflow_snapshot_expired');
      }

      // 撤销官网授权 -> 403 source_policy_revoked，不能再送入模型
      harness.officialPrefixes['tool-official'] = [];
      const revoked = await harness.executor.replayFromSnapshot({
        workflowId: wfId,
        runId: randomUUID(),
        attemptSeq: 1,
        draftSpec: replaySpec,
        snapshotId: res.snapshotId!,
        dailyLimits: { searchCalls: 10, articleReads: 20, modelCalls: 10 },
        now: () => asOf,
      });
      expect(revoked.ok).toBe(false);
      if (!revoked.ok) {
        expect(revoked.httpStatus).toBe(403);
        expect(revoked.code).toBe('workflow_source_policy_revoked');
      }
    });

    it('distinguishes true empty, retain_previous no_change, required failure, partial publish_verified vs strict retain', async () => {
      const asOf = new Date('2026-12-01T08:30:00+08:00');
      const windowStart = new Date('2026-11-30T08:30:00+08:00');

      // 1. 必查搜索全部失败 -> coverage_incomplete
      const allFail = buildHarness({
        tavilySearch: jest.fn().mockRejectedValue(new Error('500')),
        deepseekSearch: jest.fn().mockRejectedValue(new Error('500')),
      });
      const failRes = await allFail.executor.execute({
        workflowId: 'wf-empty',
        runId: randomUUID(),
        attemptSeq: 1,
        spec: OFFICIAL_ANNOUNCEMENTS_SPEC,
        windowStart,
        asOf,
        dailyLimits: { searchCalls: 10, articleReads: 20, modelCalls: 10 },
        now: () => asOf,
      });
      expect(failRes.state).toBe('failed');
      expect(failRes.errorCode).toBe('coverage_incomplete');

      // 2. 完整核查且确实零命中：onEmpty=publish -> 合法空刊且零模型调用
      const zeroHarness = buildHarness({
        tavilySearch: jest.fn().mockResolvedValue([]),
      });
      const zeroPub = await zeroHarness.executor.execute({
        workflowId: 'wf-empty',
        runId: randomUUID(),
        attemptSeq: 1,
        spec: OFFICIAL_ANNOUNCEMENTS_SPEC,
        windowStart,
        asOf,
        dailyLimits: { searchCalls: 10, articleReads: 20, modelCalls: 10 },
        now: () => asOf,
      });
      expect(zeroPub.state).toBe('success');
      expect(zeroPub.outcome).toBe('edition');
      expect(zeroPub.coverage).toBe('complete');
      expect(zeroPub.payload).toEqual(OFFICIAL_EMPTY_PAYLOAD);
      expect(zeroPub.usage.modelCalls).toBe(0);

      // 3. onEmpty=retain_previous -> outcome=no_change
      const retainSpec = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
      retainSpec.coverage.onEmpty = 'retain_previous';
      const zeroRetain = await zeroHarness.executor.execute({
        workflowId: 'wf-empty',
        runId: randomUUID(),
        attemptSeq: 1,
        spec: retainSpec,
        windowStart,
        asOf,
        dailyLimits: { searchCalls: 10, articleReads: 20, modelCalls: 10 },
        now: () => asOf,
      });
      expect(zeroRetain.state).toBe('success');
      expect(zeroRetain.outcome).toBe('no_change');
      expect(zeroRetain.coverage).toBe('complete');

      // 4. 1 篇核实 + 1 篇缺发布时间 -> publish_verified 发已核实条目并标 partial；retain_previous 整期失败
      const partialHarness = buildHarness({
        tavilySearch: jest.fn().mockResolvedValue([
          {
            title: 'A',
            url: 'https://releases.example.org/notes/ok',
            content: '',
          },
          {
            title: 'B',
            url: 'https://releases.example.org/notes/no-date',
            content: '',
          },
        ]),
        fetchOfficialPage: jest.fn((url: string) =>
          Promise.resolve({
            finalUrl: url,
            contentType: 'text/html',
            bodyText: url.endsWith('/ok')
              ? '<html><head><script type="application/ld+json">{"datePublished":"2026-11-30T10:00:00+08:00"}</script></head><body><h1>示例工具</h1></body></html>'
              : '<html><body><h1>无日期公告</h1></body></html>',
            byteLength: 100,
          }),
        ),
      });

      const partialPub = await partialHarness.executor.execute({
        workflowId: 'wf-partial',
        runId: randomUUID(),
        attemptSeq: 1,
        spec: OFFICIAL_ANNOUNCEMENTS_SPEC,
        windowStart,
        asOf,
        dailyLimits: { searchCalls: 10, articleReads: 20, modelCalls: 10 },
        now: () => asOf,
      });
      expect(partialPub.state).toBe('success');
      expect(partialPub.coverage).toBe('partial');
      expect(partialPub.partialReasons).toEqual(['missing_published_at']);

      const strictSpec = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
      strictSpec.coverage.onIncomplete = 'retain_previous';
      const partialStrict = await partialHarness.executor.execute({
        workflowId: 'wf-partial',
        runId: randomUUID(),
        attemptSeq: 1,
        spec: strictSpec,
        windowStart,
        asOf,
        dailyLimits: { searchCalls: 10, articleReads: 20, modelCalls: 10 },
        now: () => asOf,
      });
      expect(partialStrict.state).toBe('failed');
      expect(partialStrict.errorCode).toBe('coverage_incomplete');
    });

    it('retries once on fabricated refs or schema violation, fails with output_invalid or budget_exhausted', async () => {
      const asOf = new Date('2026-12-01T08:30:00+08:00');
      const windowStart = new Date('2026-11-30T08:30:00+08:00');

      // 首次编造 E99，第二次修复成功
      let attempts = 0;
      const repairHarness = buildHarness({
        aiComplete: jest.fn(() => {
          attempts += 1;
          if (attempts === 1) {
            return Promise.resolve({
              content: JSON.stringify({
                rows: [
                  {
                    primaryRef: 'E99',
                    refs: ['E99'],
                    fields: { product: '示例工具', change: '编造引用' },
                  },
                ],
              }),
            });
          }
          return Promise.resolve({
            content: JSON.stringify({
              rows: [
                {
                  primaryRef: 'E1',
                  refs: ['E1'],
                  fields: { product: '示例工具', change: '已修复引用' },
                },
              ],
            }),
          });
        }),
      });

      const repaired = await repairHarness.executor.execute({
        workflowId: 'wf-repair',
        runId: randomUUID(),
        attemptSeq: 1,
        spec: OFFICIAL_ANNOUNCEMENTS_SPEC,
        windowStart,
        asOf,
        dailyLimits: { searchCalls: 10, articleReads: 20, modelCalls: 10 },
        now: () => asOf,
      });
      expect(repaired.state).toBe('success');
      expect(repaired.usage.modelCalls).toBe(2);

      // 预算上限只有 1 次模型调用时，修复重试直接报 budget_exhausted
      const tightSpec = clone(OFFICIAL_ANNOUNCEMENTS_SPEC);
      tightSpec.limits.modelCalls = 1;
      const budgetHarness = buildHarness({
        aiComplete: jest.fn().mockResolvedValue({
          content: JSON.stringify({
            rows: [
              {
                primaryRef: 'E99',
                refs: ['E99'],
                fields: { product: '示例工具', change: '坏引用' },
              },
            ],
          }),
        }),
      });
      const failedTrace = new WorkflowPreviewTraceRecorder(
        () => asOf,
        jest.fn().mockResolvedValue(undefined),
      );
      const exhausted = await budgetHarness.executor.execute({
        workflowId: 'wf-tight',
        runId: randomUUID(),
        attemptSeq: 1,
        spec: tightSpec,
        windowStart,
        asOf,
        dailyLimits: { searchCalls: 10, articleReads: 20, modelCalls: 10 },
        now: () => asOf,
        trace: failedTrace,
      });
      expect(exhausted.state).toBe('failed');
      expect(exhausted.errorCode).toBe('budget_exhausted');
      const trace = failedTrace.finish();
      expect(trace.steps).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            nodeId: 'rows',
            status: 'failed',
            attempt: 2,
            inputCount: 1,
          }),
          expect.objectContaining({ nodeId: '__output__', status: 'skipped' }),
        ]),
      );
      expect(trace.data?.search.output).not.toBeNull();
      expect(trace.data?.rows.output).toBeNull();
    });

    it('bounds UTF-8 node samples while keeping the actual output count', () => {
      const res = compileWorkflowSpec(OFFICIAL_ANNOUNCEMENTS_SPEC);
      if (!res.ok) throw new Error('fixture should compile');
      const trace = new WorkflowPreviewTraceRecorder(
        () => new Date(0),
        jest.fn().mockResolvedValue(undefined),
      );
      trace.plan(res.compiled);
      trace.begin('search', { queries: ['示例'] });
      trace.end('search', 'ok', { data: ['证'.repeat(30_000)], count: 1 });
      const finished = trace.finish();
      const output = finished.data!.search.output!;

      expect(output.truncated).toBe(true);
      expect(Buffer.byteLength(output.json)).toBeLessThanOrEqual(
        WORKFLOW_TRACE_SAMPLE_BYTES,
      );
      expect(output.json).toMatch(/证…$/u);
      expect(finished.steps[0].outputCount).toBe(1);
    });

    it('runs hot list + history deduplication into bare array and grouped count with zero AI calls', async () => {
      const asOf = new Date('2026-12-01T08:30:00+08:00');
      const windowStart = new Date('2026-11-30T08:30:00+08:00');

      const fetchHotData = jest.fn((source: string) => {
        if (source === 'cls') {
          return Promise.resolve({
            sourceName: 'cls',
            success: true,
            duration: 5,
            savedCount: 2,
            totalCount: 2,
            items: [
              {
                title: '甲1',
                url: 'https://example.org/a/1',
                timestamp: asOf.getTime() - 1000,
              },
              {
                title: '甲2',
                url: 'https://example.org/a/2',
                timestamp: asOf.getTime() - 2000,
              },
            ],
          });
        }
        return Promise.resolve({
          sourceName: 'zhihu',
          success: true,
          duration: 5,
          savedCount: 1,
          totalCount: 1,
          items: [
            {
              title: '乙1',
              url: 'https://example.org/b/1',
              timestamp: asOf.getTime() - 3000,
            },
          ],
        });
      });

      const historyFirstSeen = jest.fn((source: string) => {
        if (source === 'cls') {
          return Promise.resolve([
            {
              source: 'cls',
              title: '甲1（历史重复）',
              url: 'https://example.org/a/1?utm_source=feed',
              timestamp: asOf.getTime() - 1000,
              createdAt: new Date(asOf.getTime() - 5000),
            },
          ]);
        }
        return Promise.resolve([]);
      });

      const harness = buildHarness({ fetchHotData, historyFirstSeen });

      // 1. 裸数组 + live 采样记录 observedThrough
      const liveArraySpec = clone(HOT_LIST_DIGEST_ARRAY_SPEC);
      liveArraySpec.nodes[0].params.sampling = 'live';
      const arrayRes = await harness.executor.execute({
        workflowId: 'wf-hot',
        runId: randomUUID(),
        attemptSeq: 1,
        spec: liveArraySpec,
        windowStart,
        asOf,
        dailyLimits: { searchCalls: 0, articleReads: 0, modelCalls: 0 },
        now: () => asOf,
      });
      expect(arrayRes.state).toBe('success');
      expect(arrayRes.observedThrough).toEqual(asOf);
      expect(arrayRes.usage.modelCalls).toBe(0);
      expect(Array.isArray(arrayRes.payload)).toBe(true);
      expect((arrayRes.payload as unknown[]).length).toBe(3);

      // 2. 分组计数：total=3, cls=2, zhihu=1
      const groupRes = await harness.executor.execute({
        workflowId: 'wf-hot-group',
        runId: randomUUID(),
        attemptSeq: 1,
        spec: HOT_LIST_GROUPED_COUNT_SPEC,
        windowStart,
        asOf,
        dailyLimits: { searchCalls: 0, articleReads: 0, modelCalls: 0 },
        now: () => asOf,
      });
      expect(groupRes.state).toBe('success');
      expect(groupRes.payload).toEqual({
        total: 3,
        groups: [
          { source: 'cls', total: 2 },
          { source: 'zhihu', total: 1 },
        ],
      });
    });

    it('keeps window-sampled hot list items when execution runs after asOf (regression: hot templates published empty issues)', async () => {
      const asOf = new Date('2026-12-01T08:30:00+08:00');
      const windowStart = new Date('2026-11-30T08:30:00+08:00');
      // 定时槽位/手动受理后总是晚于 asOf 才真正执行；旧实现会把所有条目过滤掉。
      const executedAt = new Date(asOf.getTime() + 2_000);

      const fetchHotData = jest.fn((source: string) =>
        Promise.resolve({
          sourceName: source,
          success: true,
          duration: 5,
          savedCount: 2,
          totalCount: 2,
          items: [
            {
              title: '甲1',
              url: 'https://example.org/a/1',
              timestamp: asOf.getTime() - 1_000,
            },
            {
              title: '甲2',
              url: 'https://example.org/a/2',
              timestamp: asOf.getTime() - 2_000,
            },
          ],
        }),
      );

      const harness = buildHarness({ fetchHotData });
      const windowSpec = clone(HOT_LIST_DIGEST_ARRAY_SPEC);
      windowSpec.nodes = [
        {
          id: 'hot',
          kind: 'hot.list',
          inputs: [],
          params: { sources: ['cls'], topPerSource: 10, sampling: 'window' },
        },
      ];
      windowSpec.coverage.requiredInputs = ['hot'];
      windowSpec.output.rows = 'hot';

      const result = await harness.executor.execute({
        workflowId: 'wf-hot-window-regression',
        runId: randomUUID(),
        attemptSeq: 1,
        spec: windowSpec,
        windowStart,
        asOf,
        dailyLimits: { searchCalls: 0, articleReads: 0, modelCalls: 0 },
        now: () => executedAt,
      });

      expect(result.state).toBe('success');
      expect(result.outcome).toBe('edition');
      expect(result.validItemCount).toBe(2);
      expect(result.payload).toEqual([
        {
          title: '甲1',
          url: 'https://example.org/a/1',
          source: 'cls',
        },
        {
          title: '甲2',
          url: 'https://example.org/a/2',
          source: 'cls',
        },
      ]);
      // window 采样不记录实时 observedThrough
      expect(result.observedThrough).toBeNull();
    });

    it('diffs nested JSON payloads cleanly for replay comparison', () => {
      expect(
        diffJsonPayloads(OFFICIAL_SAMPLE_PAYLOAD, {
          updates: [
            {
              ...OFFICIAL_SAMPLE_PAYLOAD.updates[0],
              change: '改写后的摘要',
            },
          ],
        }),
      ).toEqual([
        {
          path: '/updates/0/change',
          before: '新增批量导出功能',
          after: '改写后的摘要',
        },
      ]);
      expect(new SsrfFetchError('ssrf_private_ip', 'blocked').code).toBe(
        'ssrf_private_ip',
      );
    });

    it('resumes directly from snapshot when resumeSnapshotId is provided (zero search and article reads)', async () => {
      const asOf = new Date('2026-12-01T08:30:00+08:00');
      const windowStart = new Date('2026-11-30T08:30:00+08:00');
      const tavilySearch = jest.fn();
      const deepseekSearch = jest.fn().mockResolvedValue([
        {
          title: '版本 2.1',
          url: 'https://releases.example.org/notes/2-1',
          content: '10:00 发布',
        },
      ]);
      const fetchOfficialPage = jest.fn((url: string) =>
        Promise.resolve({
          finalUrl: url,
          contentType: 'text/html',
          bodyText:
            '<html><head><script type="application/ld+json">{"datePublished":"2026-11-30T10:00:00+08:00"}</script></head><body><h1>示例工具</h1><p>新增批量导出功能</p></body></html>',
          byteLength: 160,
        }),
      );
      let call = 0;
      const aiComplete = jest.fn(() => {
        call += 1;
        return Promise.resolve({
          content: JSON.stringify({
            rows: [
              {
                primaryRef: 'E1',
                refs: ['E1'],
                fields: {
                  product: '示例工具',
                  change:
                    call === 1 ? '初版表述存在笔误' : '更正后的准确功能说明',
                },
              },
            ],
          }),
          promptTokens: 120,
          completionTokens: 50,
        });
      });

      const harness = buildHarness({
        tavilySearch,
        deepseekSearch,
        fetchOfficialPage,
        aiComplete,
      });

      const wfId = randomUUID();
      const first = await harness.executor.execute({
        workflowId: wfId,
        runId: randomUUID(),
        attemptSeq: 1,
        spec: OFFICIAL_ANNOUNCEMENTS_SPEC,
        windowStart,
        asOf,
        dailyLimits: { searchCalls: 10, articleReads: 20, modelCalls: 10 },
        now: () => asOf,
      });
      expect(first.state).toBe('success');
      expect(first.snapshotId).toBeTruthy();

      deepseekSearch.mockClear();
      fetchOfficialPage.mockClear();

      const resumed = await harness.executor.execute({
        workflowId: wfId,
        runId: randomUUID(),
        attemptSeq: 1,
        spec: OFFICIAL_ANNOUNCEMENTS_SPEC,
        windowStart,
        asOf,
        dailyLimits: { searchCalls: 10, articleReads: 20, modelCalls: 10 },
        resumeSnapshotId: first.snapshotId,
        now: () => asOf,
      });

      expect(resumed.state).toBe('success');
      expect(resumed.snapshotId).toBe(first.snapshotId);
      expect(resumed.usage.searchCalls).toBe(0);
      expect(resumed.usage.articleReads).toBe(0);
      expect(resumed.usage.modelCalls).toBe(1);
      expect(deepseekSearch).not.toHaveBeenCalled();
      expect(fetchOfficialPage).not.toHaveBeenCalled();
      expect(resumed.payload).toEqual({
        updates: [
          {
            product: '示例工具',
            change: '更正后的准确功能说明',
            publishedAt: '2026-11-30T02:00:00.000Z',
            sourceUrl: 'https://releases.example.org/notes/2-1',
          },
        ],
      });
    });

    it('normalizes acquisition exit (unique E1..En refs, window filtering, and maxEvidence cap) when evidence.select is skipped', async () => {
      const asOf = new Date('2026-12-01T08:30:00+08:00');
      const windowStart = new Date('2026-11-30T08:30:00+08:00');

      const searchByQuery: Record<
        string,
        Array<{ title: string; url: string; content: string }>
      > = {
        'query-a': [
          {
            title: '产品A 更新',
            url: 'https://releases.example.org/notes/a',
            content: 'A 发布',
          },
          {
            title: '产品A 窗口外旧闻',
            url: 'https://releases.example.org/notes/old',
            content: '旧发布',
          },
        ],
        'query-b': [
          {
            title: '产品B 更新',
            url: 'https://releases.example.org/notes/b',
            content: 'B 发布',
          },
          {
            title: '产品C 缺日期',
            url: 'https://releases.example.org/notes/nodate',
            content: '无日期',
          },
        ],
      };

      const deepseekSearch = jest.fn((query: string) =>
        Promise.resolve(searchByQuery[query] ?? []),
      );
      const fetchOfficialPage = jest.fn((url: string) => {
        if (url.endsWith('/a')) {
          return Promise.resolve({
            finalUrl: url,
            contentType: 'text/html',
            bodyText:
              '<html><head><script type="application/ld+json">{"datePublished":"2026-11-30T10:00:00+08:00"}</script></head><body><h1>产品A</h1><p>A 更新</p></body></html>',
            byteLength: 120,
          });
        }
        if (url.endsWith('/old')) {
          return Promise.resolve({
            finalUrl: url,
            contentType: 'text/html',
            bodyText:
              '<html><head><script type="application/ld+json">{"datePublished":"2026-11-29T10:00:00+08:00"}</script></head><body><h1>产品Old</h1><p>超窗</p></body></html>',
            byteLength: 120,
          });
        }
        if (url.endsWith('/b')) {
          return Promise.resolve({
            finalUrl: url,
            contentType: 'text/html',
            bodyText:
              '<html><head><script type="application/ld+json">{"datePublished":"2026-11-30T11:00:00+08:00"}</script></head><body><h1>产品B</h1><p>B 更新</p></body></html>',
            byteLength: 120,
          });
        }
        return Promise.resolve({
          finalUrl: url,
          contentType: 'text/html',
          bodyText: '<html><body><h1>产品C</h1><p>缺时间</p></body></html>',
          byteLength: 80,
        });
      });

      const aiComplete = jest.fn(() =>
        Promise.resolve({
          content: JSON.stringify({
            rows: [
              {
                primaryRef: 'E1',
                refs: ['E1'],
                fields: { product: '产品A', change: 'A 说明' },
              },
              {
                primaryRef: 'E2',
                refs: ['E2'],
                fields: { product: '产品B', change: 'B 说明' },
              },
            ],
          }),
          promptTokens: 100,
          completionTokens: 40,
        }),
      );

      const harness = buildHarness({
        tavilySearch: jest.fn(),
        deepseekSearch,
        fetchOfficialPage,
        aiComplete,
      });

      // 1. 两个独立 web.search（均产出 ref=E1）跳过 evidence.select 直接汇入 official.read -> ai.extract
      const directSpec: WorkflowSpecV1 = {
        formatVersion: 1,
        window: { hours: 24, basis: 'publishedAt' },
        coverage: {
          requiredInputs: ['searchA', 'searchB', 'official'],
          onEmpty: 'publish',
          onIncomplete: 'publish_verified',
        },
        limits: {
          searchCalls: 4,
          articleReads: 8,
          modelCalls: 2,
          deadlineMs: 180_000,
        },
        nodes: [
          {
            id: 'searchA',
            kind: 'web.search',
            inputs: [],
            params: { queries: ['query-a'], providers: ['deepseek'] },
          },
          {
            id: 'searchB',
            kind: 'web.search',
            inputs: [],
            params: { queries: ['query-b'], providers: ['deepseek'] },
          },
          {
            id: 'official',
            kind: 'official.read',
            inputs: ['searchA', 'searchB'],
            params: {
              sourcePolicy: 'tool-official',
              requirePublishedAt: false,
              maxCandidates: 8,
            },
          },
          {
            id: 'rows',
            kind: 'ai.extract',
            inputs: ['official'],
            params: {
              fields: { product: 'string', change: 'string' },
              instruction: '提取更新',
            },
          },
          {
            id: 'final',
            kind: 'rows.select',
            inputs: ['rows'],
            params: {
              orderBy: 'evidence.publishedAt',
              descending: true,
              take: 5,
            },
          },
        ],
        // 该用例允许缺发布时间的条目，契约必须同步声明 publishedAt 可空：
        // 否则静态一致性校验会拒绝“编译通过但可能输出 null”的定义。
        output: (() => {
          const output = clone(OFFICIAL_ANNOUNCEMENTS_SPEC.output);
          const updates = output.schema.properties!.updates;
          updates.items!.properties!.publishedAt = {
            type: ['string', 'null'],
            format: 'date-time',
          };
          return output;
        })(),
      };

      const directRes = await harness.executor.execute({
        workflowId: 'wf-direct',
        runId: randomUUID(),
        attemptSeq: 1,
        spec: directSpec,
        windowStart,
        asOf,
        dailyLimits: { searchCalls: 10, articleReads: 20, modelCalls: 10 },
        now: () => asOf,
      });

      expect(directRes.state).toBe('success');
      expect(directRes.coverage).toBe('partial');
      expect(directRes.partialReasons).toContain('missing_published_at');
      expect(directRes.payload).toEqual({
        updates: [
          {
            product: '产品B',
            change: 'B 说明',
            publishedAt: '2026-11-30T03:00:00.000Z',
            sourceUrl: 'https://releases.example.org/notes/b',
          },
          {
            product: '产品A',
            change: 'A 说明',
            publishedAt: '2026-11-30T02:00:00.000Z',
            sourceUrl: 'https://releases.example.org/notes/a',
          },
        ],
      });
      const snap = harness.savedSnapshots.get(directRes.snapshotId!);
      expect(snap?.items.map((item) => item.ref)).toEqual(['E1', 'E2']);

      // 2. hot.list 开启 sampling='live' 且跳过 evidence.select 直接输出，验证 maxEvidence 截断与 observedThrough 窗口
      const fetchHotData = jest.fn().mockResolvedValue({
        sourceName: 'cls',
        success: true,
        duration: 10,
        savedCount: 5,
        totalCount: 5,
        items: [1, 2, 3, 4, 5].map((idx) => ({
          title: `热榜第 ${idx} 条`,
          url: `https://cls.cn/detail/${idx}`,
          desc: '摘要',
          timestamp: asOf.getTime(),
        })),
      });
      const hotHarness = buildHarness({ fetchHotData });
      const hotLiveDirectSpec: WorkflowSpecV1 = {
        formatVersion: 1,
        window: { hours: 24, basis: 'observedAt' },
        coverage: {
          requiredInputs: ['hot'],
          onEmpty: 'publish',
          onIncomplete: 'publish_verified',
        },
        limits: {
          searchCalls: 0,
          articleReads: 0,
          modelCalls: 0,
          maxEvidence: 3,
          deadlineMs: 60_000,
        },
        nodes: [
          {
            id: 'hot',
            kind: 'hot.list',
            inputs: [],
            params: {
              sources: ['cls'],
              topPerSource: 10,
              sampling: 'live',
            },
          },
        ],
        output: {
          ...clone(HOT_LIST_DIGEST_ARRAY_SPEC.output),
          rows: 'hot',
        },
      };

      const liveNow = new Date(asOf.getTime() + 2_000);
      const hotDirectRes = await hotHarness.executor.execute({
        workflowId: 'wf-hot-direct',
        runId: randomUUID(),
        attemptSeq: 1,
        spec: hotLiveDirectSpec,
        windowStart,
        asOf,
        dailyLimits: { searchCalls: 0, articleReads: 0, modelCalls: 0 },
        now: () => liveNow,
      });

      expect(hotDirectRes.state).toBe('success');
      expect(hotDirectRes.observedThrough).toEqual(liveNow);
      expect(hotDirectRes.coverage).toBe('partial');
      expect(hotDirectRes.partialReasons).toEqual([
        'candidate_budget_truncated',
      ]);
      expect(Array.isArray(hotDirectRes.payload)).toBe(true);
      expect((hotDirectRes.payload as unknown[]).length).toBe(3);
      const hotSnap = hotHarness.savedSnapshots.get(hotDirectRes.snapshotId!);
      expect(hotSnap?.items.map((item) => item.ref)).toEqual([
        'E1',
        'E2',
        'E3',
      ]);
    });

    it('surfaces explicit budget_exhausted reason in web.search diagnostics when search quota runs out', async () => {
      const asOf = new Date('2026-12-24T08:00:00.000Z');
      const windowStart = new Date('2026-12-23T08:00:00.000Z');
      const deepseekSearch = jest.fn().mockResolvedValue([
        {
          title: '上证指数收盘',
          url: 'https://finance.example.com/sse',
          content: '上证指数报 3385 点',
        },
      ]);
      const harness = buildHarness({ deepseekSearch });
      const searchSpec = clone(SEARCH_METRIC_OBJECT_SPEC);
      searchSpec.limits.searchCalls = 2;
      searchSpec.nodes[0].params = {
        queries: ['上证指数', '深证成指'],
        providers: ['deepseek'],
        maxResultsPerQuery: 5,
      };

      // 单次允许 2 次，但当日限额仅剩 1 次，第 2 条触发 budget_exhausted
      const result = await harness.executor.execute({
        workflowId: 'wf-search-budget-msg',
        runId: randomUUID(),
        attemptSeq: 1,
        spec: searchSpec,
        windowStart,
        asOf,
        dailyLimits: { searchCalls: 1, articleReads: 0, modelCalls: 5 },
        bypassSearchCache: true,
        now: () => asOf,
      });

      expect(result.state).toBe('failed');
      expect(result.errorCode).toBe('coverage_incomplete');
      const searchDiag = result.diagnostics.find((d) => d.nodeId === 'search');
      expect(searchDiag?.status).toBe('failed');
      expect(searchDiag?.detail).toContain('超出栏目当日搜索调用配额上限');
      expect(searchDiag?.detail).toContain('排期、配额与接入设置');
    });
  });

  describe('ai.extract enum enforcement', () => {
    it('validates extracted row enum constraints and injects allowed values into prompts', async () => {
      const validRefs = new Set(['E1']);
      const fields = {
        MarketStatus: {
          type: 'string' as const,
          enum: ['open', 'closed'],
          description: '当前交易状态',
        },
        TrendCode: {
          type: 'integer' as const,
          nullable: true,
          enum: [-1, 0, 1],
        },
      };

      expect(
        parseAndVerifyExtractedRows(
          JSON.stringify({
            rows: [
              {
                primaryRef: 'E1',
                refs: ['E1'],
                fields: { MarketStatus: 'closed', TrendCode: null },
              },
            ],
          }),
          validRefs,
          fields,
        ),
      ).toEqual([
        {
          primaryRef: 'E1',
          refs: ['E1'],
          fields: { MarketStatus: 'closed', TrendCode: null },
        },
      ]);

      expect(() =>
        parseAndVerifyExtractedRows(
          JSON.stringify({
            rows: [
              {
                primaryRef: 'E1',
                refs: ['E1'],
                fields: { MarketStatus: 'halted', TrendCode: 1 },
              },
            ],
          }),
          validRefs,
          fields,
        ),
      ).toThrow(WorkflowAiOutputError);

      let capturedUserPrompt = '';
      const client = new AiWorkflowClient({
        captureModelSnapshot: () => ({
          apiKey: 'test-key',
          baseUrl: 'https://api.example.com',
          model: 'test-model',
          timeoutMs: 10_000,
        }),
      } as never).withAdapter({
        completeJson: ({ userPrompt }) => {
          capturedUserPrompt = userPrompt;
          return Promise.resolve({
            content: JSON.stringify({
              rows: [
                {
                  primaryRef: 'E1',
                  refs: ['E1'],
                  fields: { MarketStatus: 'open', TrendCode: 1 },
                },
              ],
            }),
          });
        },
      });

      const res = await client.extractRows({
        instruction: '提取市场状态',
        fields,
        evidence: [
          {
            ref: 'E1',
            source: 'web',
            url: 'https://example.com/1',
            canonicalUrl: 'https://example.com/1',
            title: '纳斯达克开盘快讯',
            excerpt: '当前正常交易，上涨。',
            publishedAt: null,
            observedAt: '2026-12-08T00:00:00.000Z',
          },
        ],
      });

      expect(res.rows[0]?.fields.MarketStatus).toBe('open');
      expect(capturedUserPrompt).toContain('"open" | "closed"');
      expect(capturedUserPrompt).toContain('-1 | 0 | 1');
    });
  });
});
