import type {
  WorkflowEvidenceItem,
  WorkflowExtractedRow,
  WorkflowShapeNode,
  WorkflowSpecV1,
  WorkflowTemplateDefinition,
} from '../workflow.types';

/**
 * 模板一：官方公告（默认公开阅读页和 API，直接对齐架构文档完整示例）。
 */
export const OFFICIAL_ANNOUNCEMENTS_SPEC: WorkflowSpecV1 = {
  formatVersion: 1,
  window: { hours: 24, basis: 'publishedAt' },
  coverage: {
    requiredInputs: ['search', 'official'],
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
      id: 'search',
      kind: 'web.search',
      inputs: [],
      params: {
        queries: ['AI 开发工具 官方 发布 更新'],
        providers: ['tavily', 'deepseek'],
      },
    },
    {
      id: 'official',
      kind: 'official.read',
      inputs: ['search'],
      params: {
        sourcePolicy: 'tool-official',
        requirePublishedAt: true,
        maxCandidates: 8,
      },
    },
    {
      id: 'selected',
      kind: 'evidence.select',
      inputs: ['official'],
      params: {
        dedupeBy: 'canonicalUrl',
        maxItems: 20,
      },
    },
    {
      id: 'rows',
      kind: 'ai.extract',
      inputs: ['selected'],
      params: {
        fields: { product: 'string', change: 'string' },
        instruction: '提取产品名称并用一句中文说明本次更新。',
      },
    },
    {
      id: 'final',
      kind: 'rows.select',
      inputs: ['rows'],
      params: {
        orderBy: 'evidence.publishedAt',
        descending: true,
        distinctBy: 'row.product',
        take: 5,
      },
    },
  ],
  output: {
    rows: 'final',
    deliveryMode: 'reader_and_api',
    readerView: {
      layout: 'list',
      items: '/updates',
      title: 'product',
      summary: 'change',
      publishedAt: 'publishedAt',
      sourceUrl: 'sourceUrl',
    },
    shape: {
      object: {
        updates: {
          each: {
            object: {
              product: { field: 'row.product' },
              change: { field: 'row.change' },
              publishedAt: { field: 'evidence.publishedAt' },
              sourceUrl: { field: 'evidence.canonicalUrl' },
            },
          },
        },
      },
    },
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['updates'],
      properties: {
        updates: {
          type: 'array',
          maxItems: 5,
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['product', 'change', 'publishedAt', 'sourceUrl'],
            properties: {
              product: { type: 'string', minLength: 1 },
              change: { type: 'string', minLength: 1, maxLength: 160 },
              publishedAt: { type: 'string', format: 'date-time' },
              sourceUrl: { type: 'string', format: 'uri' },
            },
          },
        },
      },
    },
    fieldSemantics: {
      '/updates/*/product': { label: '产品名称' },
      '/updates/*/change': { label: '本次变化' },
      '/updates/*/publishedAt': {
        label: '官方发布时间',
        timeMeaning: 'official_published_at',
      },
      '/updates/*/sourceUrl': { label: '官方出处链接' },
    },
  },
};

const OFFICIAL_SAMPLE_EVIDENCE: WorkflowEvidenceItem[] = [
  {
    ref: 'E1',
    source: 'tool-official',
    sourceName: '示例官方发布页',
    url: 'https://releases.example.org/notes/2-1',
    canonicalUrl: 'https://releases.example.org/notes/2-1',
    title: '示例工具 v2.1 发布说明',
    excerpt: '示例工具发布 2.1 版本，新增批量导出功能与性能优化。',
    observedAt: '2026-12-01T00:30:00Z',
    publishedAt: '2026-11-30T10:00:00+08:00',
    publishedAtSource: 'json-ld',
  },
];

const OFFICIAL_SAMPLE_ROWS: WorkflowExtractedRow[] = [
  {
    primaryRef: 'E1',
    refs: ['E1'],
    fields: {
      product: '示例工具',
      change: '新增批量导出功能',
    },
  },
];

export const OFFICIAL_SAMPLE_PAYLOAD = {
  updates: [
    {
      product: '示例工具',
      change: '新增批量导出功能',
      publishedAt: '2026-11-30T10:00:00+08:00',
      sourceUrl: 'https://releases.example.org/notes/2-1',
    },
  ],
};

export const OFFICIAL_EMPTY_PAYLOAD = {
  updates: [],
};

/**
 * 模板二：热榜摘要（默认仅 API 交付，直接返回裸数组，无需 AI 调用即可跑通；可切换分组计数或开启阅读页）。
 */
export const HOT_LIST_DIGEST_ARRAY_SPEC: WorkflowSpecV1 = {
  formatVersion: 1,
  window: { hours: 24, basis: 'observedAt' },
  coverage: {
    requiredInputs: ['hot', 'history'],
    onEmpty: 'publish',
    onIncomplete: 'retain_previous',
  },
  limits: {
    searchCalls: 0,
    articleReads: 0,
    modelCalls: 0,
    deadlineMs: 60_000,
  },
  nodes: [
    {
      id: 'hot',
      kind: 'hot.list',
      inputs: [],
      params: {
        sources: ['cls', 'zhihu'],
        topPerSource: 10,
        sampling: 'window',
      },
    },
    {
      id: 'history',
      kind: 'history.read',
      inputs: [],
      params: {
        sources: ['cls', 'zhihu'],
        topPerSource: 10,
        timeField: 'createdAt',
      },
    },
    {
      id: 'selected',
      kind: 'evidence.select',
      inputs: ['hot', 'history'],
      params: {
        dedupeBy: 'canonicalUrl',
        maxItems: 20,
      },
    },
  ],
  output: {
    rows: 'selected',
    deliveryMode: 'api_only',
    readerView: {
      layout: 'list',
      items: '',
      title: 'title',
      sourceUrl: 'url',
      sourceName: 'source',
    },
    shape: {
      each: {
        object: {
          title: { field: 'evidence.title' },
          url: { field: 'evidence.canonicalUrl' },
          source: { field: 'evidence.source' },
        },
      },
    },
    schema: {
      type: 'array',
      maxItems: 20,
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['title', 'url', 'source'],
        properties: {
          title: { type: 'string', minLength: 1 },
          url: { type: 'string', format: 'uri' },
          source: { type: 'string', minLength: 1 },
        },
      },
    },
    fieldSemantics: {
      '/*/title': { label: '热点标题' },
      '/*/url': { label: '原文链接' },
      '/*/source': { label: '来源平台' },
    },
  },
};

/** 实施文档示例：热榜按来源分组计数的投影形状与契约（纯计数，适配 api_only）。 */
export const HOT_LIST_GROUPED_COUNT_SHAPE: WorkflowShapeNode = {
  object: {
    total: { count: true },
    groups: {
      groupBy: {
        by: 'evidence.source',
        item: {
          object: {
            source: { field: 'group.key' },
            total: { count: true },
          },
        },
      },
    },
  },
};

export const HOT_LIST_GROUPED_COUNT_SPEC: WorkflowSpecV1 = {
  ...HOT_LIST_DIGEST_ARRAY_SPEC,
  output: {
    rows: 'selected',
    deliveryMode: 'api_only',
    readerView: null,
    shape: HOT_LIST_GROUPED_COUNT_SHAPE,
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['total', 'groups'],
      properties: {
        total: { type: 'integer', minimum: 0 },
        groups: {
          type: 'array',
          items: {
            type: 'object',
            additionalProperties: false,
            required: ['source', 'total'],
            properties: {
              source: { type: 'string', minLength: 1 },
              total: { type: 'integer', minimum: 1 },
            },
          },
        },
      },
    },
    fieldSemantics: {
      '/total': { label: '热点总数', aggregation: 'total_count' },
      '/groups/*/source': { label: '来源标识' },
      '/groups/*/total': { label: '来源条数', aggregation: 'per_source_count' },
    },
  },
};

const HOT_SAMPLE_EVIDENCE: WorkflowEvidenceItem[] = [
  {
    ref: 'H1',
    source: 'cls',
    sourceName: '财联社',
    url: 'https://example.org/hot/cls-1',
    canonicalUrl: 'https://example.org/hot/cls-1',
    title: '示例热点一',
    observedAt: '2026-12-01T00:10:00Z',
    publishedAt: null,
  },
  {
    ref: 'H2',
    source: 'cls',
    sourceName: '财联社',
    url: 'https://example.org/hot/cls-2',
    canonicalUrl: 'https://example.org/hot/cls-2',
    title: '示例热点二',
    observedAt: '2026-12-01T00:15:00Z',
    publishedAt: null,
  },
  {
    ref: 'H3',
    source: 'zhihu',
    sourceName: '知乎',
    url: 'https://example.org/hot/zhihu-1',
    canonicalUrl: 'https://example.org/hot/zhihu-1',
    title: '示例热点三',
    observedAt: '2026-12-01T00:20:00Z',
    publishedAt: null,
  },
];

const HOT_SAMPLE_ROWS: WorkflowExtractedRow[] = HOT_SAMPLE_EVIDENCE.map(
  (item) => ({
    primaryRef: item.ref,
    refs: [item.ref],
    fields: {},
  }),
);

export const HOT_SAMPLE_ARRAY_PAYLOAD = HOT_SAMPLE_EVIDENCE.map((item) => ({
  title: item.title,
  url: item.canonicalUrl,
  source: item.source,
}));

/**
 * 模板三：热榜 AI 精选简报（开箱即用推荐：直接聚合站内热榜 + AI 提炼中文要点并生成阅读页与 API，无需配置外部搜索密钥或官网白名单）。
 */
export const HOT_AI_BRIEF_SPEC: WorkflowSpecV1 = {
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
    modelCalls: 2,
    maxEvidence: 30,
    deadlineMs: 120_000,
  },
  nodes: [
    {
      id: 'hot',
      kind: 'hot.list',
      inputs: [],
      params: {
        sources: ['cls', '36kr', 'ithome', 'zhihu'],
        topPerSource: 8,
        sampling: 'window',
      },
    },
    {
      id: 'selected',
      kind: 'evidence.select',
      inputs: ['hot'],
      params: {
        dedupeBy: 'canonicalUrl',
        maxItems: 24,
      },
    },
    {
      id: 'rows',
      kind: 'ai.extract',
      inputs: ['selected'],
      params: {
        fields: { headline: 'string', summary: 'string' },
        instruction:
          '从候选热点中筛选最有信息价值的重要动态，生成简明中文标题（headline）并用一两句话概括核心看点（summary），去除纯标题党与重复事件。',
      },
    },
    {
      id: 'final',
      kind: 'rows.select',
      inputs: ['rows'],
      params: {
        orderBy: 'evidence.observedAt',
        descending: true,
        distinctBy: 'row.headline',
        take: 8,
      },
    },
  ],
  output: {
    rows: 'final',
    deliveryMode: 'reader_and_api',
    readerView: {
      layout: 'list',
      items: '/items',
      title: 'headline',
      summary: 'summary',
      publishedAt: 'observedAt',
      sourceUrl: 'sourceUrl',
      sourceName: 'sourceName',
    },
    shape: {
      object: {
        items: {
          each: {
            object: {
              headline: { field: 'row.headline' },
              summary: { field: 'row.summary' },
              sourceName: { field: 'evidence.sourceName' },
              observedAt: { field: 'evidence.observedAt' },
              sourceUrl: { field: 'evidence.canonicalUrl' },
            },
          },
        },
      },
    },
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['items'],
      properties: {
        items: {
          type: 'array',
          maxItems: 8,
          items: {
            type: 'object',
            additionalProperties: false,
            required: [
              'headline',
              'summary',
              'sourceName',
              'observedAt',
              'sourceUrl',
            ],
            properties: {
              headline: { type: 'string', minLength: 1, maxLength: 120 },
              summary: { type: 'string', minLength: 1, maxLength: 300 },
              sourceName: { type: 'string', minLength: 1 },
              observedAt: { type: 'string', format: 'date-time' },
              sourceUrl: { type: 'string', format: 'uri' },
            },
          },
        },
      },
    },
    fieldSemantics: {
      '/items/*/headline': { label: '精选标题' },
      '/items/*/summary': { label: '核心看点' },
      '/items/*/sourceName': { label: '来源平台' },
      '/items/*/observedAt': {
        label: '收录时间',
        timeMeaning: 'observed_at',
      },
      '/items/*/sourceUrl': { label: '原文链接' },
    },
  },
};

const HOT_AI_SAMPLE_EVIDENCE: WorkflowEvidenceItem[] = [
  {
    ref: 'E1',
    source: '36kr',
    sourceName: '36氪',
    url: 'https://36kr.com/p/example-1',
    canonicalUrl: 'https://36kr.com/p/example-1',
    title: '多家云厂商下调推理模型 API 调用价格，最高降幅达 50%',
    excerpt: '伴随推理算力优化，主流大模型服务商宣布新一轮长上下文价格调整。',
    observedAt: '2026-12-02T01:00:00Z',
    publishedAt: '2026-12-02T00:45:00Z',
  },
  {
    ref: 'E2',
    source: 'cls',
    sourceName: '财联社',
    url: 'https://www.cls.cn/detail/example-2',
    canonicalUrl: 'https://www.cls.cn/detail/example-2',
    title: '端侧 AI 芯片出货量四季度环比显著增长',
    excerpt: 'PC 与穿戴设备换机需求带动新一代低功耗 NPU 订单回升。',
    observedAt: '2026-12-02T00:30:00Z',
    publishedAt: '2026-12-02T00:20:00Z',
  },
];

const HOT_AI_SAMPLE_ROWS: WorkflowExtractedRow[] = [
  {
    primaryRef: 'E1',
    refs: ['E1'],
    fields: {
      headline: '主流云厂商集中下调大模型推理 API 价格',
      summary:
        '受推理效率提升带动，多家厂商下调长文本与高并发模型单价，企业接入成本进一步下降。',
    },
  },
  {
    primaryRef: 'E2',
    refs: ['E2'],
    fields: {
      headline: '四季度端侧 AI 芯片订单与出货环比走高',
      summary: 'AI PC 与智能终端新品密集上市，拉动低功耗端侧算力芯片备货。',
    },
  },
];

export const HOT_AI_SAMPLE_PAYLOAD = {
  items: [
    {
      headline: '主流云厂商集中下调大模型推理 API 价格',
      summary:
        '受推理效率提升带动，多家厂商下调长文本与高并发模型单价，企业接入成本进一步下降。',
      sourceName: '36氪',
      observedAt: '2026-12-02T01:00:00Z',
      sourceUrl: 'https://36kr.com/p/example-1',
    },
    {
      headline: '四季度端侧 AI 芯片订单与出货环比走高',
      summary: 'AI PC 与智能终端新品密集上市，拉动低功耗端侧算力芯片备货。',
      sourceName: '财联社',
      observedAt: '2026-12-02T00:30:00Z',
      sourceUrl: 'https://www.cls.cn/detail/example-2',
    },
  ],
};

export const HOT_AI_EMPTY_PAYLOAD = {
  items: [],
};

/**
 * 模板四：搜索线索追踪（无需官网白名单）。
 * 用搜索服务发现动态并由 AI 提炼要点：链接与时间来自搜索结果与收录时刻，
 * 不做官网原文抓取与发布时间核验（需要核验时请用 official.read 模板并配置白名单）。
 */
export const SEARCH_DISCOVERY_SPEC: WorkflowSpecV1 = {
  formatVersion: 1,
  window: { hours: 24, basis: 'observedAt' },
  coverage: {
    requiredInputs: ['search'],
    onEmpty: 'publish',
    onIncomplete: 'publish_verified',
  },
  limits: {
    searchCalls: 4,
    articleReads: 0,
    modelCalls: 2,
    maxEvidence: 30,
    deadlineMs: 120_000,
  },
  nodes: [
    {
      id: 'search',
      kind: 'web.search',
      inputs: [],
      params: {
        queries: ['AI 开发工具 官方 发布 更新'],
        providers: ['tavily', 'deepseek'],
        maxResultsPerQuery: 5,
      },
    },
    {
      id: 'selected',
      kind: 'evidence.select',
      inputs: ['search'],
      params: {
        dedupeBy: 'canonicalUrl',
        maxItems: 24,
      },
    },
    {
      id: 'rows',
      kind: 'ai.extract',
      inputs: ['selected'],
      params: {
        fields: { headline: 'string', summary: 'string' },
        instruction:
          '从搜索线索中筛选与目标主题相关的重要动态，生成简明中文标题（headline）并用一两句话概括核心信息（summary），忽略广告、导航页与重复报道。',
        maxRows: 8,
      },
    },
    {
      id: 'final',
      kind: 'rows.select',
      inputs: ['rows'],
      params: {
        orderBy: 'evidence.observedAt',
        descending: true,
        distinctBy: 'row.headline',
        take: 8,
      },
    },
  ],
  output: {
    rows: 'final',
    deliveryMode: 'reader_and_api',
    readerView: {
      layout: 'list',
      items: '/items',
      title: 'headline',
      summary: 'summary',
      sourceUrl: 'sourceUrl',
      sourceName: 'sourceName',
    },
    shape: {
      object: {
        items: {
          each: {
            object: {
              headline: { field: 'row.headline' },
              summary: { field: 'row.summary' },
              sourceName: { field: 'evidence.sourceName' },
              observedAt: { field: 'evidence.observedAt' },
              sourceUrl: { field: 'evidence.canonicalUrl' },
            },
          },
        },
      },
    },
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['items'],
      properties: {
        items: {
          type: 'array',
          maxItems: 8,
          items: {
            type: 'object',
            additionalProperties: false,
            required: [
              'headline',
              'summary',
              'sourceName',
              'observedAt',
              'sourceUrl',
            ],
            properties: {
              headline: { type: 'string', minLength: 1, maxLength: 120 },
              summary: { type: 'string', minLength: 1, maxLength: 300 },
              sourceName: { type: 'string', minLength: 1 },
              observedAt: { type: 'string', format: 'date-time' },
              sourceUrl: { type: 'string', format: 'uri' },
            },
          },
        },
      },
    },
    fieldSemantics: {
      '/items/*/headline': { label: '标题' },
      '/items/*/summary': { label: '核心摘要' },
      '/items/*/sourceName': { label: '搜索来源' },
      '/items/*/observedAt': { label: '收录时间', timeMeaning: 'observed_at' },
      '/items/*/sourceUrl': { label: '原文链接' },
    },
  },
};

const SEARCH_SAMPLE_EVIDENCE: WorkflowEvidenceItem[] = [
  {
    ref: 'E1',
    source: 'search:tavily',
    sourceName: 'Tavily',
    url: 'https://www.cursor.com/changelog/2-1',
    canonicalUrl: 'https://www.cursor.com/changelog/2-1',
    title: 'Cursor 2.1 发布：新增多文件编辑与更快的补全',
    excerpt:
      'Cursor 更新日志提到 2.1 版本带来多文件编辑能力，补全延迟进一步下降。',
    observedAt: '2026-12-02T09:00:00Z',
    publishedAt: null,
    publishedAtSource: 'none',
  },
  {
    ref: 'E2',
    source: 'search:deepseek',
    sourceName: 'DeepSeek Search',
    url: 'https://github.com/example/ai-cli/releases/tag/v3.4.0',
    canonicalUrl: 'https://github.com/example/ai-cli/releases/tag/v3.4.0',
    title: '示例 AI CLI v3.4.0 发布，支持本地模型接入',
    excerpt: '示例 AI CLI 新版本支持接入本地推理服务，并新增批量任务排队能力。',
    observedAt: '2026-12-02T08:30:00Z',
    publishedAt: null,
    publishedAtSource: 'none',
  },
];

const SEARCH_SAMPLE_ROWS: WorkflowExtractedRow[] = [
  {
    primaryRef: 'E1',
    refs: ['E1'],
    fields: {
      headline: 'Cursor 2.1 新增多文件编辑并降低补全延迟',
      summary:
        '更新日志显示 2.1 版本带来多文件编辑能力，代码补全延迟进一步下降。',
    },
  },
  {
    primaryRef: 'E2',
    refs: ['E2'],
    fields: {
      headline: '示例 AI CLI v3.4.0 支持接入本地模型',
      summary: '新版本可接入本地推理服务，并新增批量任务排队能力。',
    },
  },
];

export const SEARCH_SAMPLE_PAYLOAD = {
  items: [
    {
      headline: 'Cursor 2.1 新增多文件编辑并降低补全延迟',
      summary:
        '更新日志显示 2.1 版本带来多文件编辑能力，代码补全延迟进一步下降。',
      sourceName: 'Tavily',
      observedAt: '2026-12-02T09:00:00Z',
      sourceUrl: 'https://www.cursor.com/changelog/2-1',
    },
    {
      headline: '示例 AI CLI v3.4.0 支持接入本地模型',
      summary: '新版本可接入本地推理服务，并新增批量任务排队能力。',
      sourceName: 'DeepSeek Search',
      observedAt: '2026-12-02T08:30:00Z',
      sourceUrl: 'https://github.com/example/ai-cli/releases/tag/v3.4.0',
    },
  ],
};

export const SEARCH_EMPTY_PAYLOAD = {
  items: [],
};

/**
 * 模板五：搜索指标提取（单对象 JSON API，默认仅 API 交付、不包外层数组）。
 */
export const SEARCH_METRIC_OBJECT_SPEC: WorkflowSpecV1 = {
  formatVersion: 1,
  window: { hours: 24, basis: 'observedAt' },
  coverage: {
    requiredInputs: ['search'],
    onEmpty: 'retain_previous',
    onIncomplete: 'publish_verified',
  },
  limits: {
    searchCalls: 4,
    articleReads: 0,
    modelCalls: 2,
    maxEvidence: 15,
    deadlineMs: 120_000,
  },
  nodes: [
    {
      id: 'search',
      kind: 'web.search',
      inputs: [],
      params: {
        queries: ['纳斯达克综合指数 最新收盘点位 {{today}} {{yesterday}}'],
        providers: ['tavily', 'deepseek'],
        maxResultsPerQuery: 5,
        timeRange: 'week',
      },
    },
    {
      id: 'selected',
      kind: 'evidence.select',
      inputs: ['search'],
      params: {
        dedupeBy: 'canonicalUrl',
        maxItems: 10,
      },
    },
    {
      id: 'rows',
      kind: 'ai.extract',
      inputs: ['selected'],
      params: {
        fields: {
          NasdaqIndex: {
            type: 'number',
            description:
              '纳斯达克综合指数最新收盘点位，纯数字（不含千分位逗号）',
          },
          TradeDate: {
            type: 'string',
            description: '收盘交易日期，格式 YYYY-MM-DD',
          },
          ChangePercent: {
            type: 'number',
            description:
              '当日涨跌幅百分比数字（如 0.85 或 -0.42），材料未提及时填 null',
            nullable: true,
          },
        },
        instruction:
          '结合当前基准时间，从搜索结果中提取最近一个交易日的纳斯达克综合指数收盘行情，汇总输出最新 1 条记录。',
        maxRows: 1,
      },
    },
    {
      id: 'final',
      kind: 'rows.select',
      inputs: ['rows'],
      params: {
        orderBy: 'evidence.observedAt',
        descending: true,
        take: 1,
      },
    },
  ],
  output: {
    rows: 'final',
    deliveryMode: 'api_only',
    readerView: null,
    shape: {
      first: {
        object: {
          NasdaqIndex: { field: 'row.NasdaqIndex' },
          TradeDate: { field: 'row.TradeDate' },
          ChangePercent: { field: 'row.ChangePercent' },
        },
      },
    },
    schema: {
      type: 'object',
      additionalProperties: false,
      required: ['NasdaqIndex', 'TradeDate', 'ChangePercent'],
      properties: {
        NasdaqIndex: {
          type: 'number',
          description: '纳斯达克综合指数最新收盘点位，纯数字（不含千分位逗号）',
        },
        TradeDate: {
          type: 'string',
          minLength: 1,
          maxLength: 50,
          description: '收盘交易日期，格式 YYYY-MM-DD',
        },
        ChangePercent: {
          type: ['number', 'null'],
          description:
            '当日涨跌幅百分比数字（如 0.85 或 -0.42），材料未提及时填 null',
        },
      },
    },
    fieldSemantics: {
      '/NasdaqIndex': { label: '纳斯达克收盘指数' },
      '/TradeDate': { label: '收盘交易日期' },
      '/ChangePercent': { label: '涨跌幅', unit: '%' },
    },
  },
};

const SEARCH_METRIC_OBJECT_SAMPLE_EVIDENCE: WorkflowEvidenceItem[] = [
  {
    ref: 'E1',
    source: 'search:tavily',
    sourceName: 'Tavily',
    url: 'https://finance.example.com/nasdaq-close',
    canonicalUrl: 'https://finance.example.com/nasdaq-close',
    title: '纳斯达克综合指数收报 19850.25 点，上涨 0.85%',
    excerpt:
      '美东时间 2026-12-07 收盘，纳斯达克综合指数报 19850.25 点，较前一交易日上涨 0.85%。',
    observedAt: '2026-12-08T01:00:00Z',
    publishedAt: null,
    publishedAtSource: 'none',
  },
];

const SEARCH_METRIC_OBJECT_SAMPLE_ROWS: WorkflowExtractedRow[] = [
  {
    primaryRef: 'E1',
    refs: ['E1'],
    fields: {
      NasdaqIndex: 19850.25,
      TradeDate: '2026-12-07',
      ChangePercent: 0.85,
    },
  },
];

export const SEARCH_METRIC_OBJECT_SAMPLE_PAYLOAD = {
  NasdaqIndex: 19850.25,
  TradeDate: '2026-12-07',
  ChangePercent: 0.85,
};

export const BUILTIN_WORKFLOW_TEMPLATES: readonly WorkflowTemplateDefinition[] =
  [
    {
      id: 'hot-ai-brief',
      name: '热榜 AI 精选简报（推荐）',
      description:
        '直接从站内 60+ 热榜筛选高价值动态并由 AI 提炼中文要点，无需配置官网白名单或外部搜索即可开箱生成公开阅读页与 API。',
      defaultDeliveryMode: 'reader_and_api',
      spec: HOT_AI_BRIEF_SPEC,
      fieldLabels: {
        headline: '精选标题',
        summary: '核心看点',
        sourceName: '来源平台',
        observedAt: '收录时间',
        sourceUrl: '原文链接',
      },
      sampleEvidence: HOT_AI_SAMPLE_EVIDENCE,
      sampleRows: HOT_AI_SAMPLE_ROWS,
      samplePayload: HOT_AI_SAMPLE_PAYLOAD,
      emptyPayload: HOT_AI_EMPTY_PAYLOAD,
    },
    {
      id: 'search-discovery',
      name: '搜索线索追踪',
      description:
        '用搜索服务（Tavily / DeepSeek）主动发现目标领域的最新动态并由 AI 提炼要点；链接与时间来自搜索结果与收录时刻，不做官网原文抓取与发布时间核验，因此无需配置官网白名单（需搜索与 AI 密钥）。',
      defaultDeliveryMode: 'reader_and_api',
      spec: SEARCH_DISCOVERY_SPEC,
      fieldLabels: {
        headline: '标题',
        summary: '核心摘要',
        sourceName: '搜索来源',
        observedAt: '收录时间',
        sourceUrl: '原文链接',
      },
      sampleEvidence: SEARCH_SAMPLE_EVIDENCE,
      sampleRows: SEARCH_SAMPLE_ROWS,
      samplePayload: SEARCH_SAMPLE_PAYLOAD,
      emptyPayload: SEARCH_EMPTY_PAYLOAD,
    },
    {
      id: 'official-announcements',
      name: '官方公告核验追踪',
      description:
        '主动搜索并在已授权官网白名单内核验发布时间与原文链接，按产品归并输出最新更新列表（需配置搜索密钥与官网白名单）。第 2 步会由服务端直接抓取官网页面，白名单与搜索 Key 无关；没有白名单时请改用「搜索线索追踪」模板（只依赖搜索与 AI 密钥，但不核验原文发布时间）。',
      defaultDeliveryMode: 'reader_and_api',
      spec: OFFICIAL_ANNOUNCEMENTS_SPEC,
      fieldLabels: {
        product: '产品名称',
        change: '更新摘要',
        publishedAt: '发布时间',
        sourceUrl: '官方出处',
      },
      sampleEvidence: OFFICIAL_SAMPLE_EVIDENCE,
      sampleRows: OFFICIAL_SAMPLE_ROWS,
      samplePayload: OFFICIAL_SAMPLE_PAYLOAD,
      emptyPayload: OFFICIAL_EMPTY_PAYLOAD,
    },
    {
      id: 'hot-list-digest',
      name: '多源热榜纯数据聚合',
      description:
        '零模型消耗！直接合并指定热榜与历史库去重输出固定 JSON API（也可开启公开阅读页），适合下游程序直接消费。',
      defaultDeliveryMode: 'api_only',
      spec: HOT_LIST_DIGEST_ARRAY_SPEC,
      fieldLabels: {
        title: '热点标题',
        url: '原文链接',
        source: '来源平台',
      },
      sampleEvidence: HOT_SAMPLE_EVIDENCE,
      sampleRows: HOT_SAMPLE_ROWS,
      samplePayload: HOT_SAMPLE_ARRAY_PAYLOAD,
      emptyPayload: [],
    },
    {
      id: 'search-metric-object',
      name: '搜索指标提取（单对象 JSON API）',
      description:
        '通过联网搜索结合日期变量与 AI 逐字段提取描述，将最新行情、汇率或业务指标直接输出为顶层单对象 JSON API（不包外层数组，无命中时自动沿用上期；需配置搜索与 AI 密钥）。',
      defaultDeliveryMode: 'api_only',
      spec: SEARCH_METRIC_OBJECT_SPEC,
      fieldLabels: {
        NasdaqIndex: '纳斯达克收盘指数',
        TradeDate: '收盘交易日期',
        ChangePercent: '涨跌幅 (%)',
      },
      sampleEvidence: SEARCH_METRIC_OBJECT_SAMPLE_EVIDENCE,
      sampleRows: SEARCH_METRIC_OBJECT_SAMPLE_ROWS,
      samplePayload: SEARCH_METRIC_OBJECT_SAMPLE_PAYLOAD,
    },
  ];

export function getWorkflowTemplate(
  templateId: string,
): WorkflowTemplateDefinition | undefined {
  return BUILTIN_WORKFLOW_TEMPLATES.find((tpl) => tpl.id === templateId);
}
