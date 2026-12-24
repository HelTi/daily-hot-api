import type {
  AdminWorkflowEvidenceBrief,
  TaskSchedulePlan,
  WorkflowEvidenceItem,
  WorkflowReaderCardItem,
  WorkflowReaderView,
  WorkflowReaderViewModel,
} from '@contracts';

/** 与后端 `src/workflows/definition/limits.ts` 严格对齐的硬上限。 */
export const WORKFLOW_UI_HARD_LIMITS = {
  searchCalls: 6,
  articleReads: 12,
  modelCalls: 3,
  maxEvidence: 40,
  maxFields: 128,
  maxExtractDepth: 4,
  maxWindowHours: 336,
  deadlineMs: 180_000,
} as const;

const WORKFLOW_SLUG_PATTERN = /^[a-z0-9][a-z0-9-]{1,47}$/;

const RESERVED_WORKFLOW_SLUGS = new Set([
  'new',
  'api',
  'admin',
  'feeds',
  'latest',
  'status',
  'schema',
  'method',
  'issues',
  'health',
  'ready',
]);

export function validateWorkflowSlug(raw: string): {
  valid: boolean;
  normalized: string;
  error: string | null;
} {
  const normalized = raw.trim().toLowerCase();
  if (!normalized) {
    return { valid: false, normalized, error: null };
  }
  if (normalized.length < 2 || normalized.length > 48) {
    return {
      valid: false,
      normalized,
      error: '长度需为 2–48 个字符',
    };
  }
  if (RESERVED_WORKFLOW_SLUGS.has(normalized)) {
    return {
      valid: false,
      normalized,
      error: `「${normalized}」是系统保留路径词，请更换其他名称`,
    };
  }
  if (!WORKFLOW_SLUG_PATTERN.test(normalized)) {
    return {
      valid: false,
      normalized,
      error: '仅支持小写英文字母、数字与连字符（-），且以字母或数字开头',
    };
  }
  return { valid: true, normalized, error: null };
}

export const COMMON_TIMEZONE_OPTIONS = [
  { value: 'Asia/Shanghai', label: 'Asia/Shanghai（上海时间 UTC+8）' },
  { value: 'Asia/Hong_Kong', label: 'Asia/Hong_Kong（香港时间 UTC+8）' },
  { value: 'Asia/Tokyo', label: 'Asia/Tokyo（东京时间 UTC+9）' },
  { value: 'UTC', label: 'UTC（协调世界时）' },
  { value: 'America/New_York', label: 'America/New_York（美东时间）' },
  { value: 'America/Los_Angeles', label: 'America/Los_Angeles（美西时间）' },
  { value: 'Europe/London', label: 'Europe/London（伦敦时间）' },
];

export const RUN_STATE_LABELS: Record<string, string> = {
  queued: '排队中',
  running: '执行中',
  retry_wait: '等待重试',
  success: '已完成',
  failed: '执行失败',
};

export function runStateColor(state: string | null | undefined): string {
  switch (state) {
    case 'success':
      return 'green';
    case 'failed':
      return 'red';
    case 'running':
    case 'queued':
      return 'processing';
    case 'retry_wait':
      return 'orange';
    default:
      return 'default';
  }
}

export function formatRunState(state: string | null | undefined): string {
  if (!state) return '尚未运行';
  return RUN_STATE_LABELS[state] ?? state;
}

export const RUN_OUTCOME_LABELS: Record<string, string> = {
  edition: '正常出刊',
  no_change: '核查无新增（沿用上期）',
};

export function formatRunOutcome(outcome: string | null | undefined): string {
  if (!outcome) return '—';
  return RUN_OUTCOME_LABELS[outcome] ?? outcome;
}

export const RUN_KIND_LABELS: Record<string, string> = {
  scheduled: '定时自动出刊',
  manual: '手动出刊',
  candidate: '新版本候选验证',
  correction: '撤回后更正稿',
};

export function formatRunKind(kind: string | null | undefined): string {
  if (!kind) return '—';
  return RUN_KIND_LABELS[kind] ?? kind;
}

export const TRIGGER_LABELS: Record<string, string> = {
  cron: '定时触发',
  manual: '人工触发',
};

export function formatTrigger(trigger: string | null | undefined): string {
  if (!trigger) return '—';
  return TRIGGER_LABELS[trigger] ?? trigger;
}

export const COVERAGE_LABELS: Record<string, string> = {
  complete: '完整覆盖',
  partial: '部分覆盖',
};

export function formatCoverage(coverage: string | null | undefined): string {
  if (!coverage) return '—';
  return COVERAGE_LABELS[coverage] ?? coverage;
}

export const PARTIAL_REASON_LABELS: Record<string, string> = {
  missing_published_at: '部分候选缺少发布时间',
  optional_source_unavailable: '部分可选来源暂不可用',
  candidate_budget_truncated: '超出单期候选核验上限已截断',
};

export function formatPartialReason(code: string): string {
  return PARTIAL_REASON_LABELS[code] ?? code;
}

export const NODE_KIND_LABELS: Record<string, string> = {
  'official.read': '官方网页核验抓取',
  'hot.list': '站内实时热榜',
  'history.read': '站内热榜历史快照',
  'web.search': '搜索引擎检索',
  'evidence.select': '证据去重与时间窗过滤',
  'ai.extract': 'AI 结构化提炼',
  'rows.select': '结果排序与条数截取',
};

export function formatNodeKind(kind: string): string {
  return NODE_KIND_LABELS[kind] ?? kind;
}

export const DIAGNOSTIC_STATUS_META: Record<
  string,
  { label: string; color: string }
> = {
  ok: { label: '正常产出', color: 'green' },
  empty: { label: '0 条命中', color: 'default' },
  partial: { label: '部分成功', color: 'orange' },
  failed: { label: '节点异常', color: 'red' },
  disabled: { label: '已跳过', color: 'default' },
};

export function formatInTimezone(
  iso: string | null | undefined,
  timezone = 'Asia/Shanghai',
  options?: { showSeconds?: boolean },
): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      ...(options?.showSeconds ? { second: '2-digit' } : {}),
      hour12: false,
    }).format(date);
  } catch {
    return date.toLocaleString('zh-CN', { hour12: false });
  }
}

export function formatShortCardTime(
  raw: string | undefined,
  timezone = 'Asia/Shanghai',
): string | undefined {
  if (!raw) return undefined;
  if (/^\d{4}-\d{2}-\d{2}/.test(raw)) {
    const ms = Date.parse(raw);
    if (!Number.isNaN(ms)) {
      try {
        const parts = new Intl.DateTimeFormat('zh-CN', {
          timeZone: timezone,
          month: 'numeric',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).formatToParts(new Date(ms));
        const map = Object.fromEntries(parts.map((p) => [p.type, p.value]));
        return `${map.month ?? ''} 月 ${map.day ?? ''} 日 ${map.hour ?? '00'}:${map.minute ?? '00'}`;
      } catch {
        return raw;
      }
    }
  }
  return raw;
}

const WEEKDAY_MAP: Record<number, string> = {
  0: '日',
  1: '一',
  2: '二',
  3: '三',
  4: '四',
  5: '五',
  6: '六',
  7: '日',
};

export function describeSchedulePlan(
  plan: TaskSchedulePlan | null | undefined,
  enabled: boolean,
): string {
  if (!enabled || !plan) return '未开启自动更新';
  if (plan.frequency === 'hours') {
    return plan.interval > 1
      ? `每 ${plan.interval} 小时（:${String(plan.minute).padStart(2, '0')}）`
      : `每小时（:${String(plan.minute).padStart(2, '0')}）`;
  }
  if (plan.frequency === 'daily') {
    return `每天 ${plan.time}`;
  }
  if (plan.frequency === 'weekly') {
    const sorted = [
      ...new Set(plan.daysOfWeek.map((d) => (d === 7 ? 0 : d))),
    ].sort((a, b) => a - b);
    if (sorted.join(',') === '1,2,3,4,5') {
      return `工作日 ${plan.time}`;
    }
    return `每周${sorted.map((d) => WEEKDAY_MAP[d] ?? d).join('、')} ${plan.time}`;
  }
  if (plan.frequency === 'monthly') {
    return `每月 ${plan.dayOfMonth} 日 ${plan.time}`;
  }
  return '已开启定时';
}

function getByPointer(root: unknown, pointer: string): unknown {
  if (!pointer || pointer === '/') return root;
  const parts = pointer
    .replace(/^\//, '')
    .split('/')
    .map((p) => p.replace(/~1/g, '/').replace(/~0/g, '~'));
  let cur: unknown = root;
  for (const seg of parts) {
    if (cur === null || cur === undefined || typeof cur !== 'object') {
      return undefined;
    }
    cur = (cur as Record<string, unknown>)[seg];
  }
  return cur;
}

function readStringField(
  obj: Record<string, unknown>,
  field?: string,
): string | undefined {
  if (!field) return undefined;
  const val = field.startsWith('/') ? getByPointer(obj, field) : obj[field];
  if (typeof val === 'string' && val.trim()) return val;
  if (typeof val === 'number' || typeof val === 'boolean') return String(val);
  return undefined;
}

/** 前端离线根据模板 `readerView` + `samplePayload` 构造真实阅读卡片，供新建页即时预览。 */
export function buildSampleReaderView(
  readerView: WorkflowReaderView | null | undefined,
  payload: unknown,
  sourceTitleMap?: ReadonlyMap<string, string>,
): WorkflowReaderViewModel | null {
  if (!readerView || payload === null || payload === undefined) return null;
  const resolveTitle = (raw?: string) =>
    raw ? (sourceTitleMap?.get(raw) ?? raw) : undefined;

  const toCard = (rawItem: unknown): WorkflowReaderCardItem | null => {
    if (!rawItem || typeof rawItem !== 'object') return null;
    const rec = rawItem as Record<string, unknown>;
    const title = readStringField(rec, readerView.title) ?? '未命名条目';
    const sourceUrl = readStringField(rec, readerView.sourceUrl) ?? '';
    return {
      title,
      summary: readStringField(rec, readerView.summary),
      publishedAt: formatShortCardTime(
        readStringField(rec, readerView.publishedAt),
      ),
      sourceUrl,
      sourceName: resolveTitle(readStringField(rec, readerView.sourceName)),
    };
  };

  if (readerView.layout === 'list') {
    const arr = readerView.items
      ? getByPointer(payload, readerView.items)
      : payload;
    if (!Array.isArray(arr)) return { layout: 'list', items: [] };
    return {
      layout: 'list',
      items: arr
        .map(toCard)
        .filter((x): x is WorkflowReaderCardItem => x !== null),
    };
  }

  const groupsArr = readerView.groups
    ? getByPointer(payload, readerView.groups)
    : payload;
  if (!Array.isArray(groupsArr)) return { layout: 'grouped', groups: [] };
  return {
    layout: 'grouped',
    groups: groupsArr
      .filter((g): g is Record<string, unknown> =>
        Boolean(g && typeof g === 'object'),
      )
      .map((g) => {
        const gTitle =
          resolveTitle(readStringField(g, readerView.groupTitle)) ?? '分组';
        const gItems = readerView.items.startsWith('/')
          ? getByPointer(g, readerView.items)
          : g[readerView.items];
        return {
          title: gTitle,
          items: Array.isArray(gItems)
            ? gItems
                .map(toCard)
                .filter((x): x is WorkflowReaderCardItem => x !== null)
            : [],
        };
      }),
  };
}

export function buildSampleEvidenceMap(
  items: WorkflowEvidenceItem[],
): Record<string, AdminWorkflowEvidenceBrief> {
  const out: Record<string, AdminWorkflowEvidenceBrief> = {};
  for (const item of items) {
    out[item.ref] = {
      ref: item.ref,
      source: item.source,
      sourceName: item.sourceName ?? null,
      canonicalUrl: item.canonicalUrl || item.url,
      title: item.title,
      excerpt: item.excerpt ?? null,
      publishedAt: item.publishedAt ?? null,
      observedAt: item.observedAt,
    };
  }
  return out;
}
