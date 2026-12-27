import type { MonitorRuleTemplate } from './monitors.types';

export const MONITOR_RULE_TEMPLATES: readonly MonitorRuleTemplate[] = [
  {
    key: 'x-person-topic',
    name: 'X 人物专题追踪',
    description:
      '盯着指定 X 账号（如马斯克）的原创与引用帖，识别特定主题的实质性进展并联网补充背景。',
    config: {
      name: '马斯克 SpaceX 动态',
      description: '追踪与 SpaceX、星舰试飞、星链或融资/IPO 相关的实质性动态。',
      enabled: true,
      sources: {
        xPosts: {
          enabled: true,
          scope: 'all',
          accountIds: [],
          postType: 'all',
          includeQuoteContext: true,
        },
        hotItems: {
          enabled: false,
          sources: [],
        },
      },
      filter: {
        includeKeywords: [],
        excludeKeywords: [],
        maxAgeMinutes: 360,
      },
      ai: {
        condition:
          '当内容涉及 SpaceX、Starship（星舰）试飞与发射计划、Starlink（星链）重大进展、估值融资或 IPO 等实质性消息时触发；忽略纯玩梗、表情回复、寒暄或无关话题。',
        minConfidence: 'high',
        webSearch: {
          enabled: true,
          providers: ['tavily', 'deepseek'],
          maxResults: 5,
          focusPrompt:
            '重点补充该事件最新进展、官方确认时间点，以及对全球航天或相关产业链的潜在影响。',
        },
      },
      delivery: {
        mode: 'batch',
        batchWindowMinutes: 15,
        batchMaxItems: 10,
        channels: ['email'],
        emailTo: '',
        quietHoursMode: 'global',
        customQuietHours: {
          enabled: true,
          start: '23:00',
          end: '07:30',
          timezone: 'Asia/Shanghai',
        },
        quietAction: 'defer_digest',
        bypassHighUrgency: false,
        dailyEvalLimit: 120,
        dailyPushLimit: 20,
      },
    },
  },
  {
    key: 'finance-breaking',
    name: '财经快讯突发异动',
    description:
      '监听财联社、金十、华尔街见闻等快讯源，捕捉重大政策、利率变化或龙头公司突发利好利空。',
    config: {
      name: '财经突发政策与异动',
      description: '覆盖宏观政策、央行利率、关税贸易及重磅行业事件。',
      enabled: true,
      sources: {
        xPosts: {
          enabled: false,
          scope: 'all',
          accountIds: [],
          postType: 'all',
          includeQuoteContext: true,
        },
        hotItems: {
          enabled: true,
          sources: ['cls', 'jin10', 'wallstreet'],
        },
      },
      filter: {
        includeKeywords: [
          '央行',
          '降准',
          '降息',
          '美联储',
          '关税',
          '证监会',
          '财政部',
        ],
        excludeKeywords: ['广告', '直播回放', '每日复盘'],
        maxAgeMinutes: 180,
      },
      ai: {
        condition:
          '当快讯涉及重大宏观政策发布、央行/美联储超预期动作、关税变动或足以引发市场显著波动的突发事件时触发；忽略常规数据预告或市场事后点评。',
        minConfidence: 'high',
        webSearch: {
          enabled: true,
          providers: ['tavily', 'deepseek'],
          maxResults: 5,
          focusPrompt:
            '重点补充历史预期差、机构解读及可能受影响的核心资产或板块。',
        },
      },
      delivery: {
        mode: 'batch',
        batchWindowMinutes: 10,
        batchMaxItems: 8,
        channels: ['email'],
        emailTo: '',
        quietHoursMode: 'global',
        customQuietHours: {
          enabled: true,
          start: '23:00',
          end: '07:30',
          timezone: 'Asia/Shanghai',
        },
        quietAction: 'defer_digest',
        bypassHighUrgency: true,
        dailyEvalLimit: 200,
        dailyPushLimit: 30,
      },
    },
  },
  {
    key: 'tech-ai-release',
    name: '科技 / AI 重大发布',
    description: '追踪 AI 大模型发布、重磅开源项目及科技巨头产品动态。',
    config: {
      name: 'AI 重大模型与开源发布',
      description: '关注前沿模型发布、重大融资收购与重要开发者工具更新。',
      enabled: true,
      sources: {
        xPosts: {
          enabled: false,
          scope: 'all',
          accountIds: [],
          postType: 'all',
          includeQuoteContext: true,
        },
        hotItems: {
          enabled: true,
          sources: ['36kr', 'hackernews', 'github'],
        },
      },
      filter: {
        includeKeywords: [
          'AI',
          'LLM',
          'GPT',
          'Claude',
          'Gemini',
          'DeepSeek',
          '开源',
          '模型',
        ],
        excludeKeywords: [],
        maxAgeMinutes: 360,
      },
      ai: {
        condition:
          '当涉及主流 AI 模型重磅发布、颠覆性开源项目登顶、重要定价/API 变化或大额融资收购时触发；忽略入门教程、周报汇总或营销软文。',
        minConfidence: 'medium',
        webSearch: {
          enabled: true,
          providers: ['tavily', 'deepseek'],
          maxResults: 5,
          focusPrompt: '重点补充核心能力升级点、定价对比与开源协议信息。',
        },
      },
      delivery: {
        mode: 'batch',
        batchWindowMinutes: 30,
        batchMaxItems: 10,
        channels: ['email'],
        emailTo: '',
        quietHoursMode: 'global',
        customQuietHours: {
          enabled: true,
          start: '23:00',
          end: '07:30',
          timezone: 'Asia/Shanghai',
        },
        quietAction: 'defer_digest',
        bypassHighUrgency: false,
        dailyEvalLimit: 150,
        dailyPushLimit: 15,
      },
    },
  },
];
