import {
  createEmptyCustomTaskPayload,
  formatCurrencyYuan,
  formatSignedPercent,
  isSafeHttpUrl,
  isValidAShareCodeDraft,
  parseQueriesText,
  switchCustomTaskFrequency,
  validateCustomTaskDraft,
} from '../src/pages/tasks/customTaskHelpers';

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
});
