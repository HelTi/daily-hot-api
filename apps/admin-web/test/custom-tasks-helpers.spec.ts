import {
  PORTFOLIO_TEMPLATE_ID,
  applyPortfolioQuotePreviewNames,
  applySuggestedHoldingNotes,
  createEmptyCustomTaskPayload,
  formatCurrencyYuan,
  formatSignedPercent,
  hasAtMostDecimals,
  isSafeHttpUrl,
  isValidAShareCodeDraft,
  mergeImportedPortfolioHoldings,
  normalizeDraftAShareSymbol,
  parseQueriesText,
  patchPortfolioHolding,
  resolveCustomTaskFormSections,
  roundMaxDecimals,
  sanitizeDecimalInput,
  switchCustomTaskFrequency,
  validateCustomTaskDraft,
} from '../src/pages/tasks/customTaskHelpers';
import type { CustomTaskSummary } from '@contracts';

describe('customTaskHelpers', () => {
  it('validates custom task drafts and enforces inputs & static queries', () => {
    const valid = createEmptyCustomTaskPayload();
    valid.name = '每日科技精读';
    valid.ai.prompt = '选出一篇科技新闻';
    expect(validateCustomTaskDraft(valid)).toBeNull();

    const emptyInputs = createEmptyCustomTaskPayload();
    emptyInputs.name = '空输入任务';
    emptyInputs.ai.prompt = '分析';
    emptyInputs.inputs.hotSources.enabled = false;
    expect(validateCustomTaskDraft(emptyInputs)).toContain('请至少开启');

    const emptyStatic = createEmptyCustomTaskPayload();
    emptyStatic.name = '静态搜索';
    emptyStatic.ai.prompt = '分析';
    emptyStatic.inputs.webSearch.enabled = true;
    emptyStatic.inputs.webSearch.mode = 'static';
    emptyStatic.inputs.webSearch.queries = [];
    expect(validateCustomTaskDraft(emptyStatic)).toContain('固定关键词');
  });

  it('switches frequencies and parses queries safely', () => {
    expect(
      switchCustomTaskFrequency(
        { frequency: 'daily', time: '09:30' },
        'weekly',
      ),
    ).toEqual({
      frequency: 'weekly',
      daysOfWeek: [1, 2, 3, 4, 5],
      time: '09:30',
    });
    expect(parseQueriesText(' line 1 \n\n line 2 ')).toEqual([
      'line 1',
      'line 2',
    ]);
    expect(isSafeHttpUrl('https://example.com')).toBe(true);
    expect(isSafeHttpUrl('javascript:alert(1)')).toBe(false);
  });

  it('validates A-share portfolio holdings drafts and formats PnL values', () => {
    const task = createEmptyCustomTaskPayload();
    task.name = '持股复盘';
    task.ai.prompt = '分析持仓';
    task.inputs.hotSources.enabled = false;
    task.inputs.portfolio = {
      enabled: true,
      cashBalance: 5000,
      holdings: [{ code: '600519', shares: 100, costPrice: 1400 }],
    };
    expect(validateCustomTaskDraft(task)).toBeNull();

    task.inputs.portfolio.holdings = [{ code: 'NVDA' }];
    expect(validateCustomTaskDraft(task)).toContain('6 位 A 股代码');

    expect(isValidAShareCodeDraft('sh600519')).toBe(true);
    expect(isValidAShareCodeDraft('300750.SZ')).toBe(true);
    expect(isValidAShareCodeDraft('NVDA')).toBe(false);
    expect(formatCurrencyYuan(12500, true)).toBe('+¥12,500.00');
    expect(formatSignedPercent(-1.25)).toBe('-1.25%');
  });

  it('requires at least one delivery channel and preserves includePreviousSummary', () => {
    const task = createEmptyCustomTaskPayload();
    task.name = '飞书追踪';
    task.ai.prompt = '总结进展';
    task.ai.includePreviousSummary = true;
    task.delivery.channels = [];
    expect(validateCustomTaskDraft(task)).toContain('推送渠道');

    task.delivery.channels = ['feishu', 'telegram'];
    expect(validateCustomTaskDraft(task)).toBeNull();
  });

  it('normalizes draft A-share symbols consistently with backend rules', () => {
    expect(normalizeDraftAShareSymbol('600519')).toBe('SH600519');
    expect(normalizeDraftAShareSymbol('sh600519')).toBe('SH600519');
    expect(normalizeDraftAShareSymbol('600519.SH')).toBe('SH600519');
    expect(normalizeDraftAShareSymbol('1.600519')).toBe('SH600519');
    expect(normalizeDraftAShareSymbol('0.000858')).toBe('SZ000858');
    expect(normalizeDraftAShareSymbol('BJ832566')).toBe('BJ832566');
    expect(normalizeDraftAShareSymbol('000001', 'SH')).toBe('SH000001');
    expect(normalizeDraftAShareSymbol('000001', 'SZ')).toBe('SZ000001');
    expect(normalizeDraftAShareSymbol('NVDA')).toBeNull();
  });

  it('clears cached name when code or exchange changes and preserves it otherwise', () => {
    const initial = {
      code: '600519',
      exchange: 'SH' as const,
      name: '贵州茅台',
      shares: 100,
      costPrice: 1400,
      note: '底仓',
    };

    const sharesUpdated = patchPortfolioHolding(initial, { shares: 200 });
    expect(sharesUpdated.name).toBe('贵州茅台');
    expect(sharesUpdated.shares).toBe(200);

    const costUpdated = patchPortfolioHolding(initial, { costPrice: 1450 });
    expect(costUpdated.name).toBe('贵州茅台');

    const noteCleared = patchPortfolioHolding(initial, { note: undefined });
    expect(noteCleared.name).toBe('贵州茅台');
    expect('note' in noteCleared).toBe(false);

    const codeChanged = patchPortfolioHolding(initial, { code: '300750' });
    expect('name' in codeChanged).toBe(false);

    const exchangeChanged = patchPortfolioHolding(initial, {
      exchange: undefined,
    });
    expect('exchange' in exchangeChanged).toBe(false);
    expect('name' in exchangeChanged).toBe(false);
  });

  it('backfills holding names from successful quote snapshots only and clamps length', () => {
    const longName = '超长标的名称'.repeat(10);
    const holdings = [
      { code: '600519' },
      { code: '300750', exchange: 'SZ' as const, name: '旧简称' },
      { code: '510300', exchange: 'SH' as const, name: '沪深300ETF' },
      { code: '000001', exchange: 'SZ' as const },
    ];

    const updated = applyPortfolioQuotePreviewNames(holdings, [
      {
        symbol: 'SH600519',
        exchange: 'SH',
        code: '600519',
        name: '贵州茅台',
        quoteStatus: 'ok',
      },
      {
        symbol: 'SZ300750',
        exchange: 'SZ',
        code: '300750',
        name: longName,
        quoteStatus: 'ok',
      },
      {
        symbol: 'SH510300',
        exchange: 'SH',
        code: '510300',
        name: 'SH510300',
        quoteStatus: 'unavailable',
      },
      {
        symbol: 'SZ000001',
        exchange: 'SZ',
        code: '000001',
        name: 'SZ000001',
        quoteStatus: 'ok',
      },
    ]);

    expect(updated[0]).toEqual({ code: '600519', name: '贵州茅台' });
    expect(updated[1]).toEqual({
      code: '300750',
      exchange: 'SZ',
      name: longName.slice(0, 32),
    });
    expect(updated[2]).toEqual({
      code: '510300',
      exchange: 'SH',
      name: '沪深300ETF',
    });
    expect(updated[3]).toEqual({ code: '000001', exchange: 'SZ' });
    expect('exchange' in updated[0]).toBe(false);
  });

  it('merges imported portfolio holdings in append and replace modes with cap tracking', () => {
    const existing = [
      { code: '688018', exchange: 'SH' as const, name: '乐鑫科技', shares: 1000, note: '底仓' },
    ];
    const imported = [
      { code: 'sh688018', costPrice: 165.31, shares: 1200 },
      { code: '300750', exchange: 'SZ' as const, name: '宁德时代', shares: 200 },
    ];

    const appended = mergeImportedPortfolioHoldings(existing, imported, 'append');
    expect(appended.truncatedCount).toBe(0);
    expect(appended.holdings).toEqual([
      {
        code: '688018',
        exchange: 'SH',
        name: '乐鑫科技',
        shares: 1200,
        costPrice: 165.31,
        note: '底仓',
      },
      {
        code: '300750',
        exchange: 'SZ',
        name: '宁德时代',
        shares: 200,
      },
    ]);

    const replaced = mergeImportedPortfolioHoldings(
      existing,
      [
        { code: '600519', exchange: 'SH' as const, name: '贵州茅台' },
        { code: '600519', exchange: 'SH' as const, shares: 100 },
      ],
      'replace',
    );
    expect(replaced.holdings).toEqual([
      { code: '600519', exchange: 'SH', name: '贵州茅台', shares: 100 },
    ]);
  });

  it('applies suggested holding notes with fill-empty vs overwrite modes and backfills missing names', () => {
    const holdings = [
      { code: '688018', exchange: 'SH' as const, note: '已有备注' },
      { code: '300750', exchange: 'SZ' as const },
    ];
    const suggestions = [
      {
        symbol: 'SH688018',
        code: '688018',
        name: '乐鑫科技',
        note: 'AI 建议的新备注',
      },
      {
        symbol: 'SZ300750',
        code: '300750',
        name: '宁德时代',
        note: '关注排产与出海',
      },
    ];

    const filledOnly = applySuggestedHoldingNotes(holdings, suggestions, false);
    expect(filledOnly[0]).toMatchObject({ name: '乐鑫科技', note: '已有备注' });
    expect(filledOnly[1]).toMatchObject({ name: '宁德时代', note: '关注排产与出海' });

    const overwritten = applySuggestedHoldingNotes(holdings, suggestions, true);
    expect(overwritten[0].note).toBe('AI 建议的新备注');
    expect(overwritten[1].note).toBe('关注排产与出海');
  });

  it('resolves form section visibility strictly by template and existing task data', () => {
    const basePayload = createEmptyCustomTaskPayload();

    expect(
      resolveCustomTaskFormSections({
        isCreate: true,
        selectedTemplateId: null,
        editingTask: null,
        payload: basePayload,
      }),
    ).toEqual({ showPortfolio: false, showPrivateContext: false });

    expect(
      resolveCustomTaskFormSections({
        isCreate: true,
        selectedTemplateId: 'tech-daily-read',
        editingTask: null,
        payload: basePayload,
      }),
    ).toEqual({ showPortfolio: false, showPrivateContext: false });

    expect(
      resolveCustomTaskFormSections({
        isCreate: true,
        selectedTemplateId: 'topic-daily-tracker',
        editingTask: null,
        payload: basePayload,
      }),
    ).toEqual({ showPortfolio: false, showPrivateContext: false });

    expect(
      resolveCustomTaskFormSections({
        isCreate: true,
        selectedTemplateId: PORTFOLIO_TEMPLATE_ID,
        editingTask: null,
        payload: basePayload,
      }),
    ).toEqual({ showPortfolio: true, showPrivateContext: true });

    const makeSummary = (
      overrides: Partial<CustomTaskSummary['inputs']>,
    ): CustomTaskSummary => ({
      id: 't1',
      name: '测试任务',
      description: '',
      enabled: true,
      revision: 1,
      running: false,
      schedule: {
        plan: { frequency: 'daily', time: '08:30' },
        cronExpression: '30 8 * * *',
        timezone: 'Asia/Shanghai',
        nextRunAt: null,
      },
      inputs: {
        ...createEmptyCustomTaskPayload().inputs,
        ...overrides,
      },
      ai: createEmptyCustomTaskPayload().ai,
      delivery: createEmptyCustomTaskPayload().delivery,
      lastRunAt: null,
      lastRunStatus: null,
      lastRunId: null,
      lastReportTitle: null,
      createdAt: null,
      updatedAt: null,
    });

    expect(
      resolveCustomTaskFormSections({
        isCreate: false,
        selectedTemplateId: null,
        editingTask: makeSummary({}),
        payload: basePayload,
      }),
    ).toEqual({ showPortfolio: false, showPrivateContext: false });

    expect(
      resolveCustomTaskFormSections({
        isCreate: false,
        selectedTemplateId: null,
        editingTask: makeSummary({
          portfolio: { enabled: true, holdings: [{ code: '600519' }] },
        }),
        payload: basePayload,
      }),
    ).toEqual({ showPortfolio: true, showPrivateContext: true });

    expect(
      resolveCustomTaskFormSections({
        isCreate: false,
        selectedTemplateId: null,
        editingTask: makeSummary({
          privateContext: '只看开源 AI 进展',
          portfolio: { enabled: false, holdings: [] },
        }),
        payload: basePayload,
      }),
    ).toEqual({ showPortfolio: false, showPrivateContext: true });
  });

  it('omits hidden portfolio/context hints when validating general tasks', () => {
    const emptyInputs = createEmptyCustomTaskPayload();
    emptyInputs.name = '空输入科技任务';
    emptyInputs.ai.prompt = '分析';
    emptyInputs.inputs.hotSources.enabled = false;
    emptyInputs.inputs.webSearch.enabled = false;

    const msg = validateCustomTaskDraft(emptyInputs, {
      includePortfolioAndContext: false,
    });
    expect(msg).toBe('请至少开启热榜数据源或联网搜索中的一项');
    expect(msg).not.toContain('A 股持仓');
    expect(msg).not.toContain('个人上下文');
  });

  it('restricts costPrice to at most 3 decimal places in helpers, validation, and imports', () => {
    expect(hasAtMostDecimals(1500, 3)).toBe(true);
    expect(hasAtMostDecimals(49.5, 3)).toBe(true);
    expect(hasAtMostDecimals(32.826, 3)).toBe(true);
    expect(hasAtMostDecimals(0.001, 3)).toBe(true);
    expect(hasAtMostDecimals(66.8628, 3)).toBe(false);

    expect(roundMaxDecimals(66.8628, 3)).toBe(66.863);
    expect(roundMaxDecimals(11.5624, 3)).toBe(11.562);

    expect(sanitizeDecimalInput('32.8267', 3)).toBe('32.826');
    expect(sanitizeDecimalInput('32.', 3)).toBe('32.');
    expect(sanitizeDecimalInput('32.1.234', 3)).toBe('32.123');
    expect(sanitizeDecimalInput('¥12.3456', 3)).toBe('12.345');

    const task = createEmptyCustomTaskPayload();
    task.name = '持股复盘';
    task.ai.prompt = '分析持仓';
    task.inputs.hotSources.enabled = false;
    task.inputs.portfolio = {
      enabled: true,
      holdings: [{ code: '603296', shares: 400, costPrice: 66.8628 }],
    };
    expect(validateCustomTaskDraft(task)).toContain('最多保留 3 位小数');

    const merged = mergeImportedPortfolioHoldings(
      [],
      [{ code: '603296', exchange: 'SH', shares: 400, costPrice: 66.8628 }],
      'replace',
    );
    expect(merged.holdings[0].costPrice).toBe(66.863);
  });
});
