import { z } from 'zod';
import type {
  WorkflowExtractFieldType,
  WorkflowLimitsSpec,
  WorkflowNodeCapabilityInfo,
  WorkflowNodeCategory,
  WorkflowNodeKind,
  WorkflowParamDescriptor,
  WorkflowPortType,
  WorkflowStepArtifact,
} from '../workflow.types';
import {
  WORKFLOW_FIELD_NAME_PATTERN,
  WORKFLOW_HARD_LIMITS,
  WORKFLOW_MAX_FIELDS,
  isSafePropertyName,
} from './limits';

/** 执行阶段（阶段 3）传给节点实现的上下文契约。 */
export interface WorkflowRunContext<TParams = unknown> {
  workflowId: string;
  releaseId: string;
  runId: string;
  attemptSeq: number;
  asOf: Date;
  windowStart: Date;
  timezone: string;
  limits: WorkflowLimitsSpec;
  signal: AbortSignal;
  params: TParams;
}

export interface WorkflowNodeDefinition<TParams = unknown> {
  kind: WorkflowNodeKind;
  version: number;
  category: WorkflowNodeCategory;
  label: string;
  description: string;
  /** 该节点接受的上游输入端口类型。源节点为空数组。 */
  acceptedInputPorts: WorkflowPortType[];
  minInputs: number;
  maxInputs: number;
  outputPort: WorkflowPortType;
  defaultParams: Record<string, unknown>;
  maxCount?: number;
  paramsSchema: z.ZodType<TParams>;
  uiSchema: WorkflowParamDescriptor[];
  execute?: (
    ctx: WorkflowRunContext<TParams>,
    inputs: WorkflowStepArtifact[],
  ) => Promise<WorkflowStepArtifact>;
}

const searchProviderSchema = z.enum(['tavily', 'deepseek']);
const searchTimeRangeSchema = z.enum([
  'auto',
  'day',
  'week',
  'month',
  'year',
  'none',
]);

const webSearchParamsSchema = z
  .object({
    queries: z
      .array(
        z
          .string()
          .trim()
          .min(1, '搜索关键词不能为空')
          .max(200, '单条搜索关键词最多 200 字'),
      )
      .min(1, '请至少填写 1 条搜索关键词')
      .max(
        WORKFLOW_HARD_LIMITS.searchCalls,
        `搜索关键词最多 ${WORKFLOW_HARD_LIMITS.searchCalls} 条`,
      ),
    providers: z
      .array(searchProviderSchema)
      .min(1, '请至少选择 1 个搜索供应商')
      .max(2, '最多选择 2 个搜索供应商')
      .refine((items) => new Set(items).size === items.length, {
        message: '搜索供应商不能重复',
      }),
    maxResultsPerQuery: z.number().int().min(1).max(10).optional(),
    timeRange: searchTimeRangeSchema.optional(),
    followUp: z
      .object({
        enabled: z.boolean(),
        sourcePolicy: z
          .string()
          .trim()
          .min(1, '请填写补搜官方来源策略')
          .max(64, '策略名最多 64 字')
          .optional(),
        maxQueries: z.number().int().min(1).max(2).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

const officialReadParamsSchema = z
  .object({
    sourcePolicy: z
      .string()
      .trim()
      .min(1, '请选择允许的官方来源策略')
      .max(64, '策略名最多 64 字'),
    requirePublishedAt: z.boolean().default(true),
    maxCandidates: z
      .number()
      .int()
      .min(1)
      .max(WORKFLOW_HARD_LIMITS.articleReads),
  })
  .strict();

const hotListParamsSchema = z
  .object({
    sources: z
      .array(z.string().trim().min(1, '热榜来源名不能为空').max(64))
      .min(1, '请至少选择 1 个热榜来源')
      .max(20, '最多选择 20 个热榜来源')
      .refine((items) => new Set(items).size === items.length, {
        message: '热榜来源不能重复',
      }),
    topPerSource: z.number().int().min(1).max(30).default(10),
    sampling: z.enum(['window', 'live']).default('window'),
  })
  .strict();

const historyReadParamsSchema = z
  .object({
    sources: z
      .array(z.string().trim().min(1, '历史来源名不能为空').max(64))
      .min(1, '请至少选择 1 个历史来源')
      .max(20, '最多选择 20 个历史来源')
      .refine((items) => new Set(items).size === items.length, {
        message: '历史来源不能重复',
      }),
    topPerSource: z.number().int().min(1).max(30).default(10),
    timeField: z.enum(['createdAt', 'timestamp']).default('createdAt'),
  })
  .strict();

const evidenceSelectParamsSchema = z
  .object({
    dedupeBy: z.enum(['canonicalUrl', 'url']).default('canonicalUrl'),
    maxItems: z.number().int().min(1).max(WORKFLOW_HARD_LIMITS.maxEvidence),
    requirePublishedAt: z.boolean().optional(),
  })
  .strict();

const extractFieldTypeSchema = z.enum([
  'string',
  'number',
  'integer',
  'boolean',
]);

const extractFieldConfigSchema = z
  .object({
    type: extractFieldTypeSchema,
    description: z
      .string()
      .trim()
      .max(400, '单字段提取描述最多 400 字')
      .optional(),
    nullable: z.boolean().optional(),
    enum: z
      .array(
        z.union([
          z
            .string()
            .trim()
            .min(1, '枚举项不能为空')
            .max(100, '单个枚举项最多 100 字'),
          z.number().finite(),
        ]),
      )
      .min(1, '枚举值列表至少需要 1 项')
      .max(32, '枚举值列表最多支持 32 项')
      .optional(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.enum === undefined) return;
    if (val.type === 'boolean') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['enum'],
        message: 'boolean 类型不支持配置枚举值',
      });
      return;
    }
    for (let idx = 0; idx < val.enum.length; idx += 1) {
      const item = val.enum[idx];
      if (val.type === 'string' && typeof item !== 'string') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['enum', idx],
          message: 'string 字段的枚举值必须全部为字符串',
        });
      } else if (
        val.type === 'integer' &&
        (typeof item !== 'number' || !Number.isInteger(item))
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['enum', idx],
          message: 'integer 字段的枚举值必须全部为整数',
        });
      } else if (
        val.type === 'number' &&
        (typeof item !== 'number' || !Number.isFinite(item))
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['enum', idx],
          message: 'number 字段的枚举值必须全部为有限数字',
        });
      }
    }
    if (new Set(val.enum).size !== val.enum.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['enum'],
        message: '枚举值列表不能包含重复项',
      });
    }
  });

const extractFieldEntrySchema = z.union([
  extractFieldTypeSchema,
  extractFieldConfigSchema,
]);

export interface NormalizedExtractFieldSpec {
  type: WorkflowExtractFieldType;
  description?: string;
  nullable: boolean;
  enum?: Array<string | number>;
}

const VALID_EXTRACT_TYPES = new Set<WorkflowExtractFieldType>([
  'string',
  'number',
  'integer',
  'boolean',
]);

export function normalizeExtractFieldEntry(
  raw: unknown,
): NormalizedExtractFieldSpec | null {
  if (
    typeof raw === 'string' &&
    VALID_EXTRACT_TYPES.has(raw as WorkflowExtractFieldType)
  ) {
    return {
      type: raw as WorkflowExtractFieldType,
      nullable: false,
    };
  }
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const rec = raw as Record<string, unknown>;
    if (
      typeof rec.type === 'string' &&
      VALID_EXTRACT_TYPES.has(rec.type as WorkflowExtractFieldType)
    ) {
      const fieldType = rec.type as WorkflowExtractFieldType;
      const desc =
        typeof rec.description === 'string' && rec.description.trim()
          ? rec.description.trim()
          : undefined;
      const normalizedEnum: Array<string | number> = [];
      if (fieldType !== 'boolean' && Array.isArray(rec.enum)) {
        const seen = new Set<string | number>();
        for (const item of rec.enum) {
          let parsedItem: string | number | null = null;
          if (fieldType === 'string' && typeof item === 'string') {
            const trimmed = item.trim();
            if (trimmed) parsedItem = trimmed;
          } else if (
            fieldType === 'integer' &&
            typeof item === 'number' &&
            Number.isInteger(item)
          ) {
            parsedItem = item;
          } else if (
            fieldType === 'number' &&
            typeof item === 'number' &&
            Number.isFinite(item)
          ) {
            parsedItem = item;
          }
          if (parsedItem !== null && !seen.has(parsedItem)) {
            seen.add(parsedItem);
            normalizedEnum.push(parsedItem);
            if (normalizedEnum.length >= 32) break;
          }
        }
      }
      return {
        type: fieldType,
        ...(desc ? { description: desc } : {}),
        nullable: rec.nullable === true,
        ...(normalizedEnum.length > 0 ? { enum: normalizedEnum } : {}),
      };
    }
  }
  return null;
}

export function normalizeExtractFieldsMap(
  raw: unknown,
): Record<string, NormalizedExtractFieldSpec> {
  const result: Record<string, NormalizedExtractFieldSpec> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return result;
  }
  for (const [key, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!isSafePropertyName(key)) continue;
    const normalized = normalizeExtractFieldEntry(entry);
    if (normalized) {
      result[key] = normalized;
    }
  }
  return result;
}

const aiExtractParamsSchema = z
  .object({
    fields: z
      .record(z.string(), extractFieldEntrySchema)
      .refine((record) => Object.keys(record).length >= 1, {
        message: '至少需要声明一个提取字段',
      })
      .refine((record) => Object.keys(record).length <= WORKFLOW_MAX_FIELDS, {
        message: `提取字段数量不能超过 ${WORKFLOW_MAX_FIELDS}`,
      })
      .refine(
        (record) =>
          Object.keys(record).every(
            (key) =>
              isSafePropertyName(key) && WORKFLOW_FIELD_NAME_PATTERN.test(key),
          ),
        {
          message: '提取字段名须为合法标识符且不能使用保留属性名',
        },
      ),
    instruction: z
      .string()
      .trim()
      .min(1, '请填写 AI 提取说明')
      .max(2000, '提取说明最多 2000 字'),
    maxRows: z
      .number()
      .int()
      .min(1)
      .max(WORKFLOW_HARD_LIMITS.maxEvidence)
      .optional(),
  })
  .strict();

const rowsSelectFieldRefSchema = z
  .string()
  .trim()
  .refine(
    (value) =>
      /^row\.[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(value) ||
      /^evidence\.[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/.test(value),
    {
      message: '字段引用必须以 row. 或 evidence. 开头',
    },
  );

const rowsSelectParamsSchema = z
  .object({
    orderBy: rowsSelectFieldRefSchema,
    descending: z.boolean().default(true),
    distinctBy: rowsSelectFieldRefSchema.optional(),
    take: z.number().int().min(1).max(WORKFLOW_HARD_LIMITS.maxEvidence),
  })
  .strict();

export const WORKFLOW_NODE_DEFINITIONS: readonly WorkflowNodeDefinition[] = [
  {
    kind: 'web.search',
    version: 1,
    category: 'source',
    label: '网页搜索',
    description: '按关键词主动搜索公开网页线索，支持备选供应商与定向补搜。',
    acceptedInputPorts: [],
    minInputs: 0,
    maxInputs: 0,
    outputPort: 'evidence',
    defaultParams: {
      queries: [],
      providers: ['tavily', 'deepseek'],
      maxResultsPerQuery: 5,
      timeRange: 'auto',
    },
    paramsSchema: webSearchParamsSchema,
    uiSchema: [
      {
        key: 'queries',
        label: '搜索关键词',
        control: 'string_list',
        required: true,
        description:
          '用于发现最新公告或动态的查询词列表，支持 {{today}} / {{yesterday}} / {{year}} / {{month}} 日期变量',
      },
      {
        key: 'providers',
        label: '搜索供应商顺序',
        control: 'multi_select',
        required: true,
        options: [
          { value: 'tavily', label: 'Tavily' },
          { value: 'deepseek', label: 'DeepSeek Search' },
        ],
      },
      {
        key: 'maxResultsPerQuery',
        label: '单次搜索条数上限',
        control: 'number',
        unit: '条',
        defaultValue: 5,
      },
      {
        key: 'timeRange',
        label: '搜索时效范围',
        control: 'select',
        defaultValue: 'auto',
        description:
          '限制搜索引擎返回内容的时效（对 Tavily 生效；DeepSeek Search 建议配合 {{today}}/{{yesterday}} 变量）',
        options: [
          { value: 'auto', label: '跟随流程时间窗口（自动）' },
          { value: 'day', label: '最近 1 天（day）' },
          { value: 'week', label: '最近 1 周（week）' },
          { value: 'month', label: '最近 1 月（month）' },
          { value: 'year', label: '最近 1 年（year）' },
          { value: 'none', label: '不限时间（none）' },
        ],
      },
    ],
  },
  {
    kind: 'official.read',
    version: 1,
    category: 'process',
    label: '官方原文核验',
    description: '在已授权的官网域名范围内抓取原文、提取规范链接与发布时间。',
    acceptedInputPorts: ['evidence'],
    minInputs: 1,
    maxInputs: 4,
    outputPort: 'evidence',
    defaultParams: {
      sourcePolicy: '',
      requirePublishedAt: true,
      maxCandidates: 8,
    },
    paramsSchema: officialReadParamsSchema,
    uiSchema: [
      {
        key: 'sourcePolicy',
        label: '允许的官方来源策略',
        control: 'select',
        required: true,
        description: '仅读取该策略登记的 HTTPS 官网及路径前缀',
      },
      {
        key: 'requirePublishedAt',
        label: '要求核验发布时间',
        control: 'boolean',
        defaultValue: true,
      },
      {
        key: 'maxCandidates',
        label: '最多核验候选数',
        control: 'number',
        unit: '篇',
        required: true,
        defaultValue: 8,
      },
    ],
  },
  {
    kind: 'hot.list',
    version: 1,
    category: 'source',
    label: '热榜采集',
    description: '刷新并读取已登记的热榜平台当前榜单条目。',
    acceptedInputPorts: [],
    minInputs: 0,
    maxInputs: 0,
    outputPort: 'evidence',
    defaultParams: {
      sources: [],
      topPerSource: 10,
      sampling: 'window',
    },
    paramsSchema: hotListParamsSchema,
    uiSchema: [
      {
        key: 'sources',
        label: '热榜来源',
        control: 'multi_select',
        required: true,
      },
      {
        key: 'topPerSource',
        label: '每来源读取上限',
        control: 'number',
        unit: '条',
        defaultValue: 10,
      },
      {
        key: 'sampling',
        label: '采样方式',
        control: 'select',
        defaultValue: 'window',
        options: [
          { value: 'window', label: '按窗口截止时间' },
          { value: 'live', label: '实时抓取当次榜单' },
        ],
      },
    ],
  },
  {
    kind: 'history.read',
    version: 1,
    category: 'source',
    label: '历史热点读取',
    description: '按时间窗口读取历史库中已保存的热榜条目。',
    acceptedInputPorts: [],
    minInputs: 0,
    maxInputs: 0,
    outputPort: 'evidence',
    defaultParams: {
      sources: [],
      topPerSource: 10,
      timeField: 'createdAt',
    },
    paramsSchema: historyReadParamsSchema,
    uiSchema: [
      {
        key: 'sources',
        label: '历史来源',
        control: 'multi_select',
        required: true,
      },
      {
        key: 'topPerSource',
        label: '每来源读取上限',
        control: 'number',
        unit: '条',
        defaultValue: 10,
      },
      {
        key: 'timeField',
        label: '时间过滤字段',
        control: 'select',
        defaultValue: 'createdAt',
        options: [
          { value: 'createdAt', label: '首次发现时间（createdAt）' },
          { value: 'timestamp', label: '原始时间戳（timestamp）' },
        ],
      },
    ],
  },
  {
    kind: 'evidence.select',
    version: 1,
    category: 'process',
    label: '证据去重与筛选',
    description: '合并上游证据，按规范链接去重、窗口过滤并控制送入下游的数量。',
    acceptedInputPorts: ['evidence'],
    minInputs: 1,
    maxInputs: 8,
    outputPort: 'evidence',
    defaultParams: {
      dedupeBy: 'canonicalUrl',
      maxItems: 20,
      requirePublishedAt: false,
    },
    paramsSchema: evidenceSelectParamsSchema,
    uiSchema: [
      {
        key: 'dedupeBy',
        label: '去重依据',
        control: 'select',
        defaultValue: 'canonicalUrl',
        options: [
          { value: 'canonicalUrl', label: '规范化链接' },
          { value: 'url', label: '原始链接' },
        ],
      },
      {
        key: 'maxItems',
        label: '最多保留证据数',
        control: 'number',
        unit: '条',
        required: true,
        defaultValue: 20,
      },
      {
        key: 'requirePublishedAt',
        label: '仅保留有发布时间的条目',
        control: 'boolean',
        defaultValue: false,
      },
    ],
  },
  {
    kind: 'ai.extract',
    version: 1,
    category: 'ai',
    label: 'AI 结构化提取',
    description: '基于证据集提取声明字段与原文引用编号，不直接生成最终链接。',
    acceptedInputPorts: ['evidence'],
    minInputs: 1,
    maxInputs: 1,
    outputPort: 'rows',
    maxCount: 1,
    defaultParams: {
      fields: { title: 'string', summary: 'string' },
      instruction: '',
    },
    paramsSchema: aiExtractParamsSchema,
    uiSchema: [
      {
        key: 'fields',
        label: '提取字段',
        control: 'field_map',
        required: true,
      },
      {
        key: 'instruction',
        label: '提取说明',
        control: 'textarea',
        required: true,
      },
      {
        key: 'maxRows',
        label: '最多提取条数',
        control: 'number',
        unit: '条',
      },
    ],
  },
  {
    kind: 'rows.select',
    version: 1,
    category: 'process',
    label: '结果排序与截断',
    description: '按声明字段或证据元数据排序、归并去重并截断输出条数。',
    acceptedInputPorts: ['rows', 'evidence'],
    minInputs: 1,
    maxInputs: 1,
    outputPort: 'rows',
    defaultParams: {
      orderBy: 'evidence.observedAt',
      descending: true,
      take: 10,
    },
    paramsSchema: rowsSelectParamsSchema,
    uiSchema: [
      {
        key: 'orderBy',
        label: '排序字段',
        control: 'string',
        required: true,
      },
      {
        key: 'descending',
        label: '倒序排列',
        control: 'boolean',
        defaultValue: true,
      },
      {
        key: 'distinctBy',
        label: '按字段去重（保留第一条）',
        control: 'string',
      },
      {
        key: 'take',
        label: '最终保留条数',
        control: 'number',
        unit: '条',
        required: true,
        defaultValue: 5,
      },
    ],
  },
];

const NODE_MAP = new Map<WorkflowNodeKind, WorkflowNodeDefinition>(
  WORKFLOW_NODE_DEFINITIONS.map((def) => [def.kind, def]),
);

const ALLOWED_PARAM_KEYS_MAP = new Map<WorkflowNodeKind, ReadonlySet<string>>(
  WORKFLOW_NODE_DEFINITIONS.map((def) => {
    const shape =
      def.paramsSchema instanceof z.ZodObject
        ? (def.paramsSchema.shape as Record<string, unknown>)
        : {};
    return [def.kind, new Set(Object.keys(shape))];
  }),
);

export function isKnownNodeKind(kind: string): kind is WorkflowNodeKind {
  return NODE_MAP.has(kind as WorkflowNodeKind);
}

export function getNodeDefinition(
  kind: WorkflowNodeKind,
): WorkflowNodeDefinition {
  const def = NODE_MAP.get(kind);
  if (!def) {
    throw new Error(`未登记的工作流节点类型: ${kind}`);
  }
  return def;
}

export function getAllowedNodeParamKeys(
  kind: WorkflowNodeKind,
): ReadonlySet<string> {
  return ALLOWED_PARAM_KEYS_MAP.get(kind) ?? new Set<string>();
}

function cloneDefaultParams(
  params: Record<string, unknown>,
): Record<string, unknown> {
  return JSON.parse(JSON.stringify(params)) as Record<string, unknown>;
}

export function listNodeCapabilities(): WorkflowNodeCapabilityInfo[] {
  return WORKFLOW_NODE_DEFINITIONS.map((def) => ({
    kind: def.kind,
    version: def.version,
    category: def.category,
    label: def.label,
    description: def.description,
    inputPorts:
      def.minInputs === 0 ? [] : [def.acceptedInputPorts[0] ?? 'evidence'],
    acceptedInputPorts: [...def.acceptedInputPorts],
    minInputs: def.minInputs,
    maxInputs: def.maxInputs,
    outputPort: def.outputPort,
    defaultParams: cloneDefaultParams(def.defaultParams),
    ...(def.maxCount !== undefined ? { maxCount: def.maxCount } : {}),
    uiSchema: def.uiSchema.map((item) => ({ ...item })),
  }));
}
