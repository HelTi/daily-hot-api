import type {
  WorkflowEditorDraft,
  WorkflowEditorNodeSpec,
  WorkflowNodeCapabilityInfo,
  WorkflowNodeCategory,
  WorkflowPortType,
  WorkflowTraceStep,
  WorkflowValidationIssue,
} from '@contracts';
import type { WorkflowCanvasEdgeData } from '../../utils/workflowGraphAdapter';
import {
  type WorkflowGraphLimits,
  checkNodeCapacity,
} from '../../utils/workflowGraphOperations';

export const WORKFLOW_CATEGORY_META: Record<
  WorkflowNodeCategory,
  { label: string; description: string }
> = {
  source: {
    label: '数据来源',
    description: '搜索线索、站内热榜或历史快照入口',
  },
  process: {
    label: '内容处理',
    description: '官网核验、证据合并去重与排序截断',
  },
  ai: {
    label: 'AI 提炼',
    description: '结构化摘要提取与要点生成',
  },
};

export const WORKFLOW_CATEGORY_ORDER: readonly WorkflowNodeCategory[] = [
  'source',
  'process',
  'ai',
];

export const WORKFLOW_PORT_LABELS: Record<WorkflowPortType, string> = {
  evidence: '内容资料',
  rows: '结构化条目',
};

export function getWorkflowEdgeTransfer(
  source: Pick<WorkflowTraceStep, 'status' | 'outputCount'> | undefined,
  target: Pick<WorkflowTraceStep, 'status' | 'inputCount'> | undefined,
  replay: boolean,
): WorkflowCanvasEdgeData['transfer'] {
  if (!source || !target?.inputCount) return undefined;
  const hasOutput =
    (source.status === 'ok' || source.status === 'partial') &&
    (source.outputCount ?? 0) > 0;
  const fromSnapshot = replay && source.status === 'skipped';
  if (!hasOutput && !fromSnapshot) return undefined;

  if (target.status === 'running') return 'active';
  if (
    target.status === 'ok' ||
    target.status === 'partial' ||
    target.status === 'empty'
  ) {
    return 'delivered';
  }
  return undefined;
}

export interface WorkflowCapabilityCategoryGroup {
  category: WorkflowNodeCategory;
  label: string;
  description: string;
  items: WorkflowNodeCapabilityInfo[];
}

export function groupCapabilitiesByCategory(
  capabilities: readonly WorkflowNodeCapabilityInfo[],
): WorkflowCapabilityCategoryGroup[] {
  return WORKFLOW_CATEGORY_ORDER.map((category) => {
    const meta = WORKFLOW_CATEGORY_META[category];
    return {
      category,
      label: meta.label,
      description: meta.description,
      items: capabilities.filter((cap) => cap.category === category),
    };
  }).filter((group) => group.items.length > 0);
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function formatSourceNames(
  names: readonly string[],
  hotSourceTitleMap?: ReadonlyMap<string, string>,
): string {
  if (names.length === 0) return '未选来源';
  const labels = names
    .slice(0, 3)
    .map((name) => hotSourceTitleMap?.get(name) ?? name);
  const suffix = names.length > 3 ? ` 等 ${names.length} 个` : '';
  return `${labels.join('、')}${suffix}`;
}

function formatDedupeBy(value: unknown): string {
  switch (value) {
    case 'canonicalUrl':
      return '按链接去重';
    case 'title':
      return '按标题去重';
    case 'none':
      return '不去重';
    default:
      return '默认去重';
  }
}

/** 为画布节点卡片生成 1–2 行可读中文参数摘要。 */
export function summarizeWorkflowNodeParams(
  node: WorkflowEditorNodeSpec,
  hotSourceTitleMap?: ReadonlyMap<string, string>,
): string {
  const params = node.params ?? {};

  switch (node.kind) {
    case 'web.search': {
      const queries = asStringArray(params.queries);
      const providers = asStringArray(params.providers);
      const followUp =
        typeof params.followUp === 'object' &&
        params.followUp !== null &&
        (params.followUp as { enabled?: unknown }).enabled === true;
      const queryText =
        queries.length > 0
          ? `${queries.length} 条关键词（${queries[0].slice(0, 14)}${queries[0].length > 14 ? '…' : ''}）`
          : '未配置搜索词';
      const providerText =
        providers.length > 0 ? providers.join(' / ') : '默认引擎';
      return followUp
        ? `${queryText} · ${providerText} · 官网补搜`
        : `${queryText} · ${providerText}`;
    }

    case 'official.read': {
      const policy =
        typeof params.sourcePolicy === 'string' && params.sourcePolicy
          ? params.sourcePolicy
          : '未指定白名单策略';
      const maxCandidates =
        typeof params.maxCandidates === 'number'
          ? `最多读 ${params.maxCandidates} 篇`
          : '默认读数';
      const requirePublished =
        params.requirePublishedAt === false ? '允许无发布时间' : '要求发布时间';
      return `策略 ${policy} · ${maxCandidates} · ${requirePublished}`;
    }

    case 'hot.list': {
      const sources = asStringArray(params.sources);
      const topPerSource =
        typeof params.topPerSource === 'number'
          ? `每榜前 ${params.topPerSource} 条`
          : '默认条数';
      const sampling = params.sampling === 'live' ? '实时榜' : '时间窗采样';
      return `${formatSourceNames(sources, hotSourceTitleMap)} · ${topPerSource}（${sampling}）`;
    }

    case 'history.read': {
      const sources = asStringArray(params.sources);
      const topPerSource =
        typeof params.topPerSource === 'number'
          ? `每来源前 ${params.topPerSource} 条`
          : '默认条数';
      const timeField =
        params.timeField === 'timestamp' ? '按上榜时刻' : '按首次收录';
      return `${formatSourceNames(sources, hotSourceTitleMap)} · ${topPerSource} · ${timeField}`;
    }

    case 'evidence.select': {
      const maxItems =
        typeof params.maxItems === 'number'
          ? `保留 ${params.maxItems} 条`
          : '默认上限';
      const sourceCount =
        node.inputs.length > 0 ? `${node.inputs.length} 路输入` : '待接上游';
      return `${sourceCount} · ${formatDedupeBy(params.dedupeBy)} · ${maxItems}`;
    }

    case 'ai.extract': {
      const fields =
        typeof params.fields === 'object' && params.fields !== null
          ? Object.keys(params.fields)
          : [];
      const maxRows =
        typeof params.maxRows === 'number' ? `最多 ${params.maxRows} 条` : null;
      const fieldSummary =
        fields.length > 0 ? `提取 ${fields.length} 个字段` : '待配置提取字段';
      return maxRows ? `${fieldSummary} · ${maxRows}` : fieldSummary;
    }

    case 'rows.select': {
      const orderBy =
        typeof params.orderBy === 'string' && params.orderBy
          ? params.orderBy
          : '默认排序';
      const take =
        typeof params.take === 'number' ? `取前 ${params.take} 条` : '不限条数';
      const distinct =
        typeof params.distinctBy === 'string' && params.distinctBy
          ? `按 ${params.distinctBy} 去重`
          : null;
      return [orderBy, take, distinct].filter(Boolean).join(' · ');
    }

    default: {
      const paramCount = Object.keys(params).length;
      return `未知或旧版本节点（${node.kind}，只读保留 ${paramCount} 项配置）`;
    }
  }
}

export interface NodeValidationSummary {
  severity: 'error' | 'ok';
  count: number;
  firstMessage: string | null;
}

export function getNodeValidationSeverity(
  issues: readonly WorkflowValidationIssue[],
): NodeValidationSummary {
  if (issues.length === 0) {
    return { severity: 'ok', count: 0, firstMessage: null };
  }
  return {
    severity: 'error',
    count: issues.length,
    firstMessage: issues[0].message,
  };
}

/** 判断节点库中的某类节点当前是否被容量或单 AI 限制禁用。 */
export function getNodeAddDisabledReason(
  draft: WorkflowEditorDraft | null,
  kind: string,
  capabilities: readonly WorkflowNodeCapabilityInfo[],
  limits?: Partial<WorkflowGraphLimits>,
): string | null {
  if (!draft) return null;
  const check = checkNodeCapacity(draft, kind, capabilities, limits);
  return check.ok ? null : check.message;
}

interface ShortcutEventTargetLike {
  tagName?: string;
  isContentEditable?: boolean;
  contentEditable?: string;
  closest?: (selector: string) => unknown;
}

const EDITABLE_ANCESTOR_SELECTOR =
  'input, textarea, select, [contenteditable="true"], .ant-input, .ant-input-affix-wrapper, .ant-input-number, .ant-select, .ant-picker';

/**
 * 判断键盘焦点是否位于文本/表单控件内。
 * 返回 true 时画布快捷键（Delete/Cmd+Z 等）应退让给控件原生行为。
 */
export function shouldIgnoreCanvasShortcut(target: unknown): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as ShortcutEventTargetLike;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
    return true;
  }
  if (el.isContentEditable === true || el.contentEditable === 'true') {
    return true;
  }
  if (typeof el.closest === 'function') {
    return Boolean(el.closest(EDITABLE_ANCESTOR_SELECTOR));
  }
  return false;
}

export type WorkflowPaletteInteractionMode = 'drag' | 'click';

/**
 * 决定节点库的交互模式：
 * 桌面端画布视图采用纯拖拽（避免点击误添加）；
 * 窄屏抽屉或列表等无法拖拽的场景保留显式「+」按钮添加。
 */
export function resolveWorkflowPaletteInteractionMode(opts: {
  viewMode: 'canvas' | 'list' | 'form' | 'json';
  isCompactViewport: boolean;
  inDrawer?: boolean;
}): WorkflowPaletteInteractionMode {
  if (opts.inDrawer || opts.isCompactViewport || opts.viewMode !== 'canvas') {
    return 'click';
  }
  return 'drag';
}
