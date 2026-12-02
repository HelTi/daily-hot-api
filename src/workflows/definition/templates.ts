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

export const BUILTIN_WORKFLOW_TEMPLATES: readonly WorkflowTemplateDefinition[] =
  [
    {
      id: 'official-announcements',
      name: '官方公告',
      description:
        '主动搜索并在许可官网核验发布时间与原文链接，按产品归并输出最新更新列表（默认开放阅读页与 API）。',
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
      name: '热榜摘要',
      description:
        '聚合指定热榜与历史库条目，默认以裸数组或按来源分组计数形式交付 API，可按需开启公开阅读页。',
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
  ];

export function getWorkflowTemplate(
  templateId: string,
): WorkflowTemplateDefinition | undefined {
  return BUILTIN_WORKFLOW_TEMPLATES.find((tpl) => tpl.id === templateId);
}
