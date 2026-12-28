import {
  CustomTasksAiClient,
  selectBalancedSearchResults,
} from './custom-tasks.ai.client';

type OpenAiCreateMock = (
  body: unknown,
  opts: unknown,
  options: unknown,
) => Promise<unknown>;

class TestableCustomTasksAiClient extends CustomTasksAiClient {
  constructor(
    runtimeSettings: unknown,
    dailyBriefConfig: unknown,
    private readonly createMock: OpenAiCreateMock,
  ) {
    super(runtimeSettings as never, dailyBriefConfig as never);
  }

  protected override createOpenAiClient(options: {
    apiKey: string;
    baseURL: string;
    timeout: number;
    maxRetries: number;
  }) {
    return {
      chat: {
        completions: {
          create: (body: unknown, opts: unknown) =>
            this.createMock(body, opts, options),
        },
      },
    } as never;
  }
}

describe('CustomTasksAiClient', () => {
  const buildClient = (createMock: OpenAiCreateMock) => {
    const runtimeSettings = {
      isReady: () => true,
      adminMode: 'manage',
      requireSnapshot: () => ({
        values: {
          OPENAI_API_KEY: 'sk-test',
          OPENAI_API_BASE_URL: 'https://api.deepseek.com',
          AI_MODEL: 'deepseek-v4-flash',
          AI_MAX_RETRIES: 2,
        },
      }),
      get: (key: string) =>
        key === 'OPENAI_API_KEY' ? 'sk-test' : 'deepseek-v4-flash',
      getBaseline: () => ({
        OPENAI_API_KEY: 'sk-test',
        OPENAI_API_BASE_URL: 'https://api.deepseek.com',
        AI_MODEL: 'deepseek-v4-flash',
        AI_MAX_RETRIES: 2,
      }),
    };
    const dailyBriefConfig = {
      resolveOpenAiBaseUrl: (url: string) => url,
      aiTimeoutMs: 30_000,
    };
    return new TestableCustomTasksAiClient(
      runtimeSettings,
      dailyBriefConfig,
      createMock,
    );
  };

  it('plans search queries from context and recent excluded titles', async () => {
    const createMock = jest.fn().mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              queries: [
                '贵州茅台 600519 最新公告 2026-12-16',
                '英伟达 NVDA AI 芯片 2026-12-16',
                '重复测试',
                '重复测试',
              ],
            }),
          },
        },
      ],
      usage: { prompt_tokens: 100, completion_tokens: 40 },
    });

    const client = buildClient(createMock);
    const result = await client.planSearchQueries({
      taskName: '每日持股复盘',
      prompt: '分析我的持仓',
      privateContext: '贵州茅台 30%，英伟达 20%',
      hintQueries: ['fallback'],
      recentExcludedTitles: ['昨日旧闻'],
      maxQueries: 2,
      today: '2026-12-16',
    });

    expect(result.queries).toEqual([
      '贵州茅台 600519 最新公告 2026-12-16',
      '英伟达 NVDA AI 芯片 2026-12-16',
    ]);
    expect(result.modelCalls).toBe(1);
    const [requestBody] = createMock.mock.calls[0] as [
      { messages: Array<{ content: string }> },
    ];
    expect(requestBody.messages[1].content).toContain(
      '贵州茅台 30%，英伟达 20%',
    );
    expect(requestBody.messages[1].content).toContain('昨日旧闻');
  });

  it('injects recent excluded titles into generateReport prompt and parses fenced JSON', async () => {
    const createMock = jest.fn().mockResolvedValue({
      choices: [
        {
          message: {
            content:
              '```json\n' +
              JSON.stringify({
                title: 'AI 芯片新架构发布',
                topics: ['AI 芯片新架构发布'],
                markdown: '## 摘要\n新突破发生于今日。',
              }) +
              '\n```',
          },
        },
      ],
      usage: { prompt_tokens: 200, completion_tokens: 120 },
    });

    const client = buildClient(createMock);
    const result = await client.generateReport({
      taskName: '每日科技精读',
      prompt: '选一篇科技新闻',
      privateContext: '',
      hotItems: [
        {
          source: '36kr',
          sourceTitle: '36氪',
          title: '新芯片发布',
          url: 'https://36kr.com/p/1',
        },
      ],
      searchResults: [],
      recentExcludedTitles: ['前天推过的老新闻A', '昨天推过的老新闻B'],
      recentHistoryDays: 3,
      today: '2026-12-16',
      timezone: 'Asia/Shanghai',
    });

    expect(result.title).toBe('AI 芯片新架构发布');
    expect(result.topics).toEqual(['AI 芯片新架构发布']);
    expect(result.markdown).toContain('## 摘要');

    const [requestBody] = createMock.mock.calls[0] as [
      { messages: Array<{ content: string }> },
    ];
    expect(requestBody.messages[1].content).toContain(
      '近 3 天已推送过的标题/主题',
    );
    expect(requestBody.messages[1].content).toContain('前天推过的老新闻A');
  });

  it('falls back to raw markdown if model ignores JSON instruction', async () => {
    const createMock = jest.fn().mockResolvedValue({
      choices: [{ message: { content: '## 纯文本报告\n正文内容' } }],
      usage: { prompt_tokens: 50, completion_tokens: 30 },
    });
    const client = buildClient(createMock);
    const result = await client.generateReport({
      taskName: '主题追踪',
      prompt: '整理动态',
      privateContext: '',
      hotItems: [],
      searchResults: [
        {
          query: 'AI',
          provider: 'tavily',
          title: 'News',
          snippet: 'Details',
        },
      ],
      recentExcludedTitles: [],
      recentHistoryDays: 3,
      today: '2026-12-16',
      timezone: 'Asia/Shanghai',
    });

    expect(result.title).toBe('主题追踪');
    expect(result.markdown).toBe('## 纯文本报告\n正文内容');
    expect(result.modelCalls).toBe(2);
  });

  it('injects portfolio summary into planSearchQueries and portfolio markdown into generateReport', async () => {
    const createMock = jest
      .fn()
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({
                queries: ['贵州茅台 600519 最新公告 2026-12-16'],
              }),
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: '持仓盘后复盘',
                topics: ['贵州茅台'],
                markdown: '## 市场与持仓归因\n茅台今日稳健上涨。',
              }),
            },
          },
        ],
      });

    const client = buildClient(createMock);
    const planned = await client.planSearchQueries({
      taskName: '每日持股仓位复盘',
      prompt: '复盘持仓',
      privateContext: '',
      portfolioSymbolsSummary:
        '- 贵州茅台 (SH600519)：最新价 1520，今日涨跌 +1.50%',
      hintQueries: [],
      recentExcludedTitles: [],
      maxQueries: 3,
      today: '2026-12-16',
    });
    expect(planned.queries).toEqual(['贵州茅台 600519 最新公告 2026-12-16']);

    await client.generateReport({
      taskName: '每日持股仓位复盘',
      prompt: '复盘持仓',
      privateContext: '',
      portfolioMarkdown:
        '| 标的 | 最新价 |\n| --- | --- |\n| 贵州茅台 | 1520 |',
      hotItems: [],
      searchResults: [],
      recentExcludedTitles: [],
      recentHistoryDays: 3,
      today: '2026-12-16',
      timezone: 'Asia/Shanghai',
    });

    const [planReq] = createMock.mock.calls[0] as [
      { messages: Array<{ content: string }> },
    ];
    const [reportReq] = createMock.mock.calls[1] as [
      { messages: Array<{ content: string }> },
    ];
    expect(planReq.messages[1].content).toContain('贵州茅台 (SH600519)');
    expect(reportReq.messages[1].content).toContain(
      '系统实时采集的 A 股持仓行情与盈亏表',
    );
    expect(reportReq.messages[1].content).toContain('| 贵州茅台 | 1520 |');
  });

  it('injects previous run summary into query planning & report generation and returns summary', async () => {
    const createMock = jest
      .fn()
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({
                queries: ['茅台 批价 最新跟踪 2026-12-16'],
              }),
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({
                title: '持仓跟踪第 2 期',
                topics: ['茅台批价回升'],
                summary: '茅台批价延续温和回升，下期继续观察双节备货兑现情况。',
                markdown: '## 变化对比\n相较上期批价企稳。',
              }),
            },
          },
        ],
      });

    const client = buildClient(createMock);
    const previousSummary = {
      runId: 'run-prev',
      date: '2026-12-15',
      title: '持仓跟踪第 1 期',
      summary: '上期关注年底茅台批价走势与经销商备货节奏。',
    };

    await client.planSearchQueries({
      taskName: '每日持股仓位复盘',
      prompt: '复盘持仓',
      privateContext: '',
      previousSummary,
      hintQueries: [],
      recentExcludedTitles: [],
      maxQueries: 2,
      today: '2026-12-16',
    });

    const report = await client.generateReport({
      taskName: '每日持股仓位复盘',
      prompt: '复盘持仓',
      privateContext: '',
      previousSummary,
      hotItems: [],
      searchResults: [],
      recentExcludedTitles: [],
      recentHistoryDays: 3,
      today: '2026-12-16',
      timezone: 'Asia/Shanghai',
    });

    expect(report.summary).toBe(
      '茅台批价延续温和回升，下期继续观察双节备货兑现情况。',
    );
    const [planReq] = createMock.mock.calls[0] as [
      { messages: Array<{ content: string }> },
    ];
    const [reportReq] = createMock.mock.calls[1] as [
      { messages: Array<{ content: string }> },
    ];
    expect(planReq.messages[1].content).toContain('上期报告摘要（2026-12-15');
    expect(reportReq.messages[1].content).toContain('上期报告记忆摘要');
  });

  it('parses portfolio draft text and tolerates string numbers and warnings', async () => {
    const createMock = jest.fn().mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              cashBalance: '50,000元',
              holdings: [
                {
                  code: 688018,
                  exchange: 'sh',
                  parsedName: '乐鑫科技',
                  shares: '1,000股',
                  costPrice: 165.31,
                  note: '核心底仓',
                },
                {
                  code: '',
                  parsedName: '未知股票',
                  shares: null,
                  costPrice: 0,
                },
              ],
              warnings: ['已跳过美股 NVDA'],
            }),
          },
        },
      ],
    });
    const client = buildClient(createMock);
    const res = await client.parsePortfolioText({
      rawText: '现金5万，乐鑫科技1000股成本165.31，NVDA 10股',
    });

    expect(res.cashBalance).toBe(50000);
    expect(res.items).toEqual([
      {
        code: '688018',
        exchange: 'SH',
        parsedName: '乐鑫科技',
        shares: 1000,
        costPrice: 165.31,
        note: '核心底仓',
      },
      {
        code: '',
        parsedName: '未知股票',
      },
    ]);
    expect(res.warnings).toEqual(['已跳过美股 NVDA']);
    expect(res.usedModel).toBe('deepseek-v4-flash');
  });

  it('suggests portfolio context & holding notes and crafts style-aware analysis prompts', async () => {
    const createMock = jest
      .fn()
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({
                privateContext: '- 偏向半导体成长风格，关注 AIoT 景气度',
                holdingNotes: [
                  {
                    symbol: 'sh688018',
                    code: '688018',
                    note: '关注 AIoT 芯片出货与毛利率变化',
                  },
                ],
              }),
            },
          },
        ],
      })
      .mockResolvedValueOnce({
        choices: [
          {
            message: {
              content: JSON.stringify({
                prompt: '1. 归因分析\n2. 严禁编造股价',
                summary: '按短线异动风格优化并保留行情护栏',
              }),
            },
          },
        ],
      });

    const client = buildClient(createMock);
    const ctxRes = await client.suggestPortfolioContextAndNotes({
      taskName: '每日持股仓位复盘',
      portfolioMarkdown: '| 乐鑫科技 | SH688018 | 170 |',
      holdings: [{ symbol: 'SH688018', code: '688018', name: '乐鑫科技' }],
    });
    expect(ctxRes.privateContext).toContain('半导体成长风格');
    expect(ctxRes.holdingNotes).toEqual([
      {
        symbol: 'SH688018',
        code: '688018',
        note: '关注 AIoT 芯片出货与毛利率变化',
      },
    ]);

    const promptRes = await client.craftAnalysisPrompt({
      style: 'short_term',
      userInstruction: '重点看资金流和板块联动',
      hasPortfolio: true,
      holdingNames: ['乐鑫科技'],
      hasHotSources: true,
      hasWebSearch: true,
      includePreviousSummary: true,
    });
    expect(promptRes.prompt).toContain('严禁编造股价');
    expect(promptRes.summary).toContain('短线异动');
    const [, promptCall] = createMock.mock.calls as [
      unknown,
      [{ messages: Array<{ content: string }> }],
    ];
    expect(promptCall[0].messages[0].content).toContain(
      '无需重复输出整张持仓表格',
    );
  });

  it('uses general briefing framing for non-portfolio prompt crafting', async () => {
    const createMock = jest.fn().mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              prompt:
                '请选择今日最具价值的一条科技动态撰写深度精读，仅引用真实链接。',
              summary: '已按「深度精读」生成分析指令',
            }),
          },
        },
      ],
    });
    const client = buildClient(createMock);
    const promptRes = await client.craftAnalysisPrompt({
      style: 'deep_read',
      hasPortfolio: false,
      hasHotSources: true,
      hasWebSearch: true,
      includePreviousSummary: false,
    });
    expect(promptRes.summary).toContain('深度精读');
    const [callArg] = createMock.mock.calls[0] as [
      { messages: Array<{ content: string }> },
    ];
    expect(callArg.messages[0].content).not.toContain('持仓表格');
    expect(callArg.messages[0].content).not.toContain('复盘风格');
    expect(callArg.messages[0].content).toContain('内容风格');
    expect(callArg.messages[1].content).toContain('深度精读');
    expect(callArg.messages[1].content).toContain('站内热榜');
  });

  it('parses natural language trades without letting AI compute final balances', async () => {
    const createMock = jest.fn().mockResolvedValue({
      choices: [
        {
          message: {
            content: JSON.stringify({
              trades: [
                {
                  action: 'sell',
                  code: '688018',
                  exchange: 'sh',
                  name: '乐鑫科技',
                  shares: '200股',
                  price: '158',
                  date: '2026-12-25',
                },
                {
                  action: 'dividend',
                  code: '600519',
                  name: '贵州茅台',
                  amount: '1500元',
                },
              ],
              warnings: [],
            }),
          },
        },
      ],
    });
    const client = buildClient(createMock);
    const res = await client.parseTradeText({
      rawText: '今天158卖了200股乐鑫科技，茅台分红1500元',
      holdings: [
        { code: '688018', exchange: 'SH', name: '乐鑫科技', shares: 1000 },
      ],
      cashBalance: 50000,
      today: '2026-12-25',
    });

    expect(res.trades).toEqual([
      {
        action: 'sell',
        code: '688018',
        exchange: 'SH',
        name: '乐鑫科技',
        shares: 200,
        price: 158,
        date: '2026-12-25',
      },
      {
        action: 'dividend',
        code: '600519',
        name: '贵州茅台',
        amount: 1500,
        date: '2026-12-25',
      },
    ]);
  });

  it('balances search results round-robin across queries when capped', () => {
    const candidates = [
      { query: 'q1', provider: 'tavily', title: 'q1-1', snippet: '' },
      { query: 'q1', provider: 'tavily', title: 'q1-2', snippet: '' },
      { query: 'q1', provider: 'tavily', title: 'q1-3', snippet: '' },
      { query: 'q2', provider: 'tavily', title: 'q2-1', snippet: '' },
      { query: 'q2', provider: 'tavily', title: 'q2-2', snippet: '' },
      { query: 'q3', provider: 'tavily', title: 'q3-1', snippet: '' },
    ];
    const picked = selectBalancedSearchResults(candidates, 4);
    expect(picked.map((item) => item.title)).toEqual([
      'q1-1',
      'q2-1',
      'q3-1',
      'q1-2',
    ]);
  });
});
