import type { CustomTaskTemplate } from './custom-tasks.types';

export const CUSTOM_TASK_TEMPLATES: readonly CustomTaskTemplate[] = [
  {
    id: 'tech-daily-read',
    name: '每日科技精读',
    description:
      '从科技热榜挑选当日最具价值的一条科技动态，联网补搜细节并自动避开近 3 天已推送的旧闻，输出中文深度解读发到邮箱。',
    payload: {
      name: '每日科技精读',
      description: '每天筛选一篇重要科技新闻，AI 深度解读后发送到邮箱。',
      enabled: true,
      schedule: {
        plan: { frequency: 'daily', time: '08:30' },
        timezone: 'Asia/Shanghai',
      },
      inputs: {
        privateContext: '',
        hotSources: {
          enabled: true,
          sources: ['36kr', 'ithome', 'hackernews'],
          topPerSource: 8,
          mode: 'live',
          lookbackHours: 24,
        },
        webSearch: {
          enabled: true,
          mode: 'ai_planned',
          queries: ['AI 科技重大突破 {{today}}'],
          maxQueries: 2,
          timeRange: 'day',
          providers: ['tavily', 'deepseek'],
        },
        portfolio: {
          enabled: false,
          holdings: [],
        },
      },
      ai: {
        prompt: [
          '请从候选科技热榜与联网搜索结果中，挑选今天最具长期行业价值的一篇科技新闻（优先避开近期已推送过的主题），撰写一篇约 600–900 字的中文深度精读。',
          '建议结构：',
          '1. 核心事件摘要（发生了什么、关键主体与时间）',
          '2. 技术或商业亮点（为什么值得关注）',
          '3. 对行业或开发者的影响',
          '4. 参考出处链接（仅引用真实提供的 URL）',
        ].join('\n'),
        model: '',
        avoidRecentDuplicates: true,
        recentHistoryDays: 3,
        includePreviousSummary: false,
      },
      delivery: {
        channels: ['email'],
        emailSubject: '【每日科技精读】{{today}} - {{title}}',
        emailTo: '',
        onEmpty: 'skip',
      },
    },
  },
  {
    id: 'portfolio-daily-review',
    name: '每日持股仓位复盘',
    description:
      '自动拉取 A 股持仓当日收盘价、涨跌幅与浮盈亏，同时由 AI 针对持仓标的检索当日公告与财经舆情，生成盘后复盘与风险提示。',
    payload: {
      name: '每日持股仓位复盘',
      description:
        '工作日收盘后自动拉取 A 股持仓行情与盈亏，结合资讯进行 AI 盘后复盘。',
      enabled: true,
      schedule: {
        plan: {
          frequency: 'weekly',
          daysOfWeek: [1, 2, 3, 4, 5],
          time: '16:30',
        },
        timezone: 'Asia/Shanghai',
      },
      inputs: {
        privateContext: [
          '投资风格与关注重点（可根据个人情况修改）：',
          '- 消费龙头与新能源代表各自作为核心与卫星仓位，ETF 用于平滑组合波动',
          '- 重点关注行业景气度变化、财报/批价数据及重大公告催化',
        ].join('\n'),
        hotSources: {
          enabled: true,
          sources: ['cls', 'eastmoney', 'wallstreet'],
          topPerSource: 8,
          mode: 'live',
          lookbackHours: 24,
        },
        webSearch: {
          enabled: true,
          mode: 'ai_planned',
          queries: [],
          maxQueries: 8,
          timeRange: 'day',
          providers: ['tavily', 'deepseek'],
        },
        portfolio: {
          enabled: true,
          cashBalance: 50000,
          skipNonTradingDays: true,
          holdings: [
            {
              code: '600519',
              exchange: 'SH',
              name: '贵州茅台',
              shares: 100,
              costPrice: 1450,
              note: '核心底仓，关注批价与业绩预期',
            },
            {
              code: '300750',
              exchange: 'SZ',
              name: '宁德时代',
              shares: 200,
              costPrice: 220,
              note: '关注动力电池排产与出海动态',
            },
            {
              code: '510300',
              exchange: 'SH',
              name: '沪深300ETF',
              shares: 5000,
              costPrice: 3.85,
              note: '宽基 ETF 压舱石',
            },
          ],
        },
      },
      ai: {
        prompt: [
          '系统已在前置步骤自动抓取并计算了我的 A 股持仓实时/收盘行情与盈亏明细。',
          '请你基于精准行情数据、今日联网搜索结果与财经热榜，撰写一份盘后复盘报告（正文中无需重复输出整张持仓表格）：',
          '1. 市场与持仓表现归因（结合今日大盘/板块背景，点评显著涨跌标的的核心原因）',
          '2. 逐只持仓动态梳理（针对每只持仓梳理今日最新公告、消息面或行业催化；无新消息请注明「今日无重大公开催化」，严禁编造或篡改股价与盈亏数字）',
          '3. 仓位结构与风险提示（结合现金比例、持仓占比与浮盈亏给出观察要点）',
          '4. 关键参考链接',
        ].join('\n'),
        model: '',
        avoidRecentDuplicates: false,
        recentHistoryDays: 3,
        includePreviousSummary: true,
      },
      delivery: {
        channels: ['email'],
        emailSubject: '【持股盘后复盘】{{today}}',
        emailTo: '',
        onEmpty: 'send',
      },
    },
  },
  {
    id: 'topic-daily-tracker',
    name: '自定义主题每日追踪',
    description:
      '按固定关键词每天定时联网检索指定领域动态，由 AI 汇总整理并自动去重后发送邮件。',
    payload: {
      name: 'AI 大模型每日追踪',
      description: '定时检索指定关键词，提炼每日重要进展。',
      enabled: true,
      schedule: {
        plan: { frequency: 'daily', time: '09:00' },
        timezone: 'Asia/Shanghai',
      },
      inputs: {
        privateContext: '',
        hotSources: {
          enabled: false,
          sources: [],
          topPerSource: 8,
          mode: 'live',
          lookbackHours: 24,
        },
        webSearch: {
          enabled: true,
          mode: 'static',
          queries: ['OpenAI Anthropic DeepSeek 最新模型发布 {{today}}'],
          maxQueries: 3,
          timeRange: 'day',
          providers: ['tavily', 'deepseek'],
        },
        portfolio: {
          enabled: false,
          holdings: [],
        },
      },
      ai: {
        prompt: [
          '请根据检索到的资料整理今日最值得关注的 3–5 条进展，按要点列出事件内容、关键影响与原文链接；若近几日已有相同旧闻则跳过不重复。',
        ].join('\n'),
        model: '',
        avoidRecentDuplicates: true,
        recentHistoryDays: 3,
        includePreviousSummary: true,
      },
      delivery: {
        channels: ['email'],
        emailSubject: '【每日追踪】{{today}} - {{title}}',
        emailTo: '',
        onEmpty: 'skip',
      },
    },
  },
];
