import { CUSTOM_TASK_TEMPLATES } from './custom-tasks.templates';
import {
  validateCustomTaskAiAssistRequest,
  validateCustomTaskPayload,
} from './custom-tasks.validation';

describe('custom-tasks.validation', () => {
  const knownSources = new Set([
    '36kr',
    'ithome',
    'hackernews',
    'cls',
    'eastmoney',
    'wallstreet',
  ]);
  const now = new Date('2026-12-16T01:00:00.000Z');

  it('accepts all built-in templates and computes nextRunAt', () => {
    for (const template of CUSTOM_TASK_TEMPLATES) {
      const res = validateCustomTaskPayload(
        template.payload,
        knownSources,
        now,
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.nextRunAt).toBeInstanceOf(Date);
        expect(res.value.cronExpression).toBeTruthy();
      }
    }
  });

  it('rejects minute-level schedule plans', () => {
    const base = structuredClone(CUSTOM_TASK_TEMPLATES[0].payload);
    const invalid = {
      ...base,
      schedule: {
        ...base.schedule,
        plan: { frequency: 'minutes', interval: 5 },
      },
    };
    const res = validateCustomTaskPayload(invalid, knownSources, now);
    expect(res.ok).toBe(false);
  });

  it('rejects unknown hot sources, empty static queries, invalid emailTo, and empty inputs', () => {
    const base = structuredClone(CUSTOM_TASK_TEMPLATES[0].payload);

    const badSource = structuredClone(base);
    badSource.inputs.hotSources.sources = ['unknown-source'];
    expect(
      validateCustomTaskPayload(badSource, knownSources, now),
    ).toMatchObject({
      ok: false,
      fieldErrors: expect.arrayContaining([
        expect.objectContaining({ field: 'inputs.hotSources.sources' }),
      ]),
    });

    const badStatic = structuredClone(base);
    badStatic.inputs.webSearch.mode = 'static';
    badStatic.inputs.webSearch.queries = [];
    expect(
      validateCustomTaskPayload(badStatic, knownSources, now),
    ).toMatchObject({
      ok: false,
      fieldErrors: expect.arrayContaining([
        expect.objectContaining({ field: 'inputs.webSearch.queries' }),
      ]),
    });

    const badEmail = structuredClone(base);
    badEmail.delivery.emailTo = 'not-an-email';
    expect(
      validateCustomTaskPayload(badEmail, knownSources, now),
    ).toMatchObject({
      ok: false,
      fieldErrors: expect.arrayContaining([
        expect.objectContaining({ field: 'delivery.emailTo' }),
      ]),
    });

    const noInputs = structuredClone(base);
    noInputs.inputs.privateContext = '';
    noInputs.inputs.hotSources.enabled = false;
    noInputs.inputs.webSearch.enabled = false;
    expect(
      validateCustomTaskPayload(noInputs, knownSources, now),
    ).toMatchObject({
      ok: false,
      fieldErrors: expect.arrayContaining([
        expect.objectContaining({ field: 'inputs' }),
      ]),
    });
  });

  it('sets nextRunAt to null when task is paused', () => {
    const base = structuredClone(CUSTOM_TASK_TEMPLATES[0].payload);
    base.enabled = false;
    const res = validateCustomTaskPayload(base, knownSources, now);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.nextRunAt).toBeNull();
    }
  });

  it('normalizes A-share portfolio holdings and rejects duplicates or invalid symbols', () => {
    const base = structuredClone(CUSTOM_TASK_TEMPLATES[1].payload);
    base.inputs.privateContext = '';
    base.inputs.hotSources.enabled = false;
    base.inputs.webSearch.enabled = false;
    base.inputs.portfolio = {
      enabled: true,
      cashBalance: 10000,
      holdings: [{ code: 'sh600519', shares: 100, costPrice: 1500 }],
    };

    const okRes = validateCustomTaskPayload(base, knownSources, now);
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.value.payload.inputs.portfolio?.holdings[0]).toMatchObject({
        code: '600519',
        exchange: 'SH',
      });
    }

    const dup = structuredClone(base);
    dup.inputs.portfolio = {
      enabled: true,
      holdings: [{ code: '600519' }, { code: 'SH600519' }],
    };
    expect(validateCustomTaskPayload(dup, knownSources, now)).toMatchObject({
      ok: false,
      fieldErrors: expect.arrayContaining([
        expect.objectContaining({ field: 'inputs.portfolio.holdings.1.code' }),
      ]),
    });

    const nonAShare = structuredClone(base);
    nonAShare.inputs.portfolio = {
      enabled: true,
      holdings: [{ code: 'NVDA' }],
    };
    expect(
      validateCustomTaskPayload(nonAShare, knownSources, now),
    ).toMatchObject({
      ok: false,
      fieldErrors: expect.arrayContaining([
        expect.objectContaining({ field: 'inputs.portfolio.holdings.0.code' }),
      ]),
    });

    for (const validCost of [1500, 49.5, 10.69, 32.826, 0.001]) {
      const costOk = structuredClone(base);
      costOk.inputs.portfolio = {
        enabled: true,
        holdings: [{ code: '600519', shares: 100, costPrice: validCost }],
      };
      expect(
        validateCustomTaskPayload(costOk, knownSources, now),
      ).toMatchObject({ ok: true });
    }

    const tooManyDecimals = structuredClone(base);
    tooManyDecimals.inputs.portfolio = {
      enabled: true,
      holdings: [{ code: '600519', shares: 100, costPrice: 66.8628 }],
    };
    expect(
      validateCustomTaskPayload(tooManyDecimals, knownSources, now),
    ).toMatchObject({
      ok: false,
      fieldErrors: expect.arrayContaining([
        expect.objectContaining({
          field: 'inputs.portfolio.holdings.0.costPrice',
        }),
      ]),
    });
  });

  it('supports multi-channel delivery & includePreviousSummary flag and rejects duplicates', () => {
    const base = structuredClone(CUSTOM_TASK_TEMPLATES[0].payload);
    base.ai.includePreviousSummary = true;
    base.delivery.channels = [
      'email',
      'feishu',
      'dingtalk',
      'telegram',
      'webhook',
    ];

    const ok = validateCustomTaskPayload(base, knownSources, now);
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.payload.ai.includePreviousSummary).toBe(true);
      expect(ok.value.payload.delivery.channels).toEqual([
        'email',
        'feishu',
        'dingtalk',
        'telegram',
        'webhook',
      ]);
    }

    const dupChannels = structuredClone(base);
    dupChannels.delivery.channels = ['feishu', 'feishu'];
    expect(
      validateCustomTaskPayload(dupChannels, knownSources, now),
    ).toMatchObject({
      ok: false,
      fieldErrors: expect.arrayContaining([
        expect.objectContaining({ field: 'delivery.channels' }),
      ]),
    });
  });

  it('validates ai-assist requests across portfolio, context, and prompt scopes', () => {
    expect(
      validateCustomTaskAiAssistRequest({
        scope: 'portfolio',
        rawText: '现金5万，乐鑫科技 1000股 成本165.31',
      }),
    ).toMatchObject({
      ok: true,
      value: {
        scope: 'portfolio',
        rawText: '现金5万，乐鑫科技 1000股 成本165.31',
      },
    });
    expect(
      validateCustomTaskAiAssistRequest({
        scope: 'portfolio',
        rawText: '   ',
      }),
    ).toMatchObject({
      ok: false,
      fieldErrors: expect.arrayContaining([
        expect.objectContaining({ field: 'rawText' }),
      ]),
    });

    expect(
      validateCustomTaskAiAssistRequest({
        scope: 'context',
        portfolio: {
          cashBalance: 20000,
          holdings: [{ code: '688018', shares: 1000 }],
        },
      }),
    ).toMatchObject({
      ok: true,
      value: {
        scope: 'context',
        portfolio: {
          cashBalance: 20000,
          holdings: [{ code: '688018', exchange: 'SH', shares: 1000 }],
        },
      },
    });
    expect(
      validateCustomTaskAiAssistRequest({
        scope: 'context',
        portfolio: { holdings: [] },
      }),
    ).toMatchObject({
      ok: false,
      fieldErrors: expect.arrayContaining([
        expect.objectContaining({ field: 'portfolio.holdings' }),
      ]),
    });

    expect(
      validateCustomTaskAiAssistRequest({
        scope: 'prompt',
        style: 'fundamental',
        userInstruction: '重点关注估值和业绩',
        hasPortfolio: true,
        holdingNames: ['乐鑫科技'],
        hasHotSources: true,
        hasWebSearch: true,
        includePreviousSummary: true,
      }),
    ).toMatchObject({
      ok: true,
      value: {
        scope: 'prompt',
        style: 'fundamental',
        hasPortfolio: true,
      },
    });
    for (const style of ['deep_read', 'digest', 'trend_insight'] as const) {
      expect(
        validateCustomTaskAiAssistRequest({
          scope: 'prompt',
          style,
          hasPortfolio: false,
          hasHotSources: true,
          hasWebSearch: true,
          includePreviousSummary: false,
        }),
      ).toMatchObject({
        ok: true,
        value: {
          scope: 'prompt',
          style,
          hasPortfolio: false,
        },
      });
    }
    expect(
      validateCustomTaskAiAssistRequest({
        scope: 'prompt',
        style: 'invalid_style',
        hasPortfolio: true,
        hasHotSources: false,
        hasWebSearch: false,
        includePreviousSummary: false,
      }),
    ).toMatchObject({ ok: false });

    expect(
      validateCustomTaskAiAssistRequest({
        scope: 'trade',
        rawText: '今天 158 卖了 200 股乐鑫科技',
        portfolio: {
          cashBalance: 50000,
          holdings: [
            {
              code: '688018',
              shares: 1000,
              costPrice: 165.31,
              stopLossPrice: 150,
              takeProfitPrice: 210,
            },
          ],
        },
      }),
    ).toMatchObject({
      ok: true,
      value: {
        scope: 'trade',
        rawText: '今天 158 卖了 200 股乐鑫科技',
        portfolio: {
          cashBalance: 50000,
          holdings: [
            {
              code: '688018',
              exchange: 'SH',
              stopLossPrice: 150,
              takeProfitPrice: 210,
            },
          ],
        },
      },
    });
    const ok15 = structuredClone(CUSTOM_TASK_TEMPLATES[1].payload);
    ok15.inputs.webSearch.maxQueries = 15;
    expect(validateCustomTaskPayload(ok15, knownSources, now)).toMatchObject({
      ok: true,
    });

    const over15 = structuredClone(CUSTOM_TASK_TEMPLATES[1].payload);
    over15.inputs.webSearch.maxQueries = 16;
    expect(validateCustomTaskPayload(over15, knownSources, now)).toMatchObject({
      ok: false,
      fieldErrors: expect.arrayContaining([
        expect.objectContaining({ field: 'inputs.webSearch.maxQueries' }),
      ]),
    });
  });
});
