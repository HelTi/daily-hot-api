import type {
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowEditorNodeSpec,
  WorkflowNodeCapabilityInfo,
  WorkflowNodeKind,
  WorkflowPortType,
  WorkflowShapeNode,
} from '@contracts';
import {
  WORKFLOW_OUTPUT_NODE_ID,
  type WorkflowAutoLayoutDirection,
  clampLayoutCoord,
  cloneJsonValue,
  computeAutoLayout,
  makeWorkflowEdgeId,
  pruneEditorLayout,
  sanitizeDisplayName,
  toWorkflowEditorDraft,
} from './workflowGraphAdapter';

export interface WorkflowGraphLimits {
  maxNodes: number;
  maxAiExtractNodes: number;
  outputNodeId: string;
}

export const DEFAULT_WORKFLOW_GRAPH_LIMITS: WorkflowGraphLimits = {
  maxNodes: 16,
  maxAiExtractNodes: 1,
  outputNodeId: WORKFLOW_OUTPUT_NODE_ID,
};

export type WorkflowGraphOpErrorCode =
  | 'unknown_node_kind'
  | 'max_nodes_exceeded'
  | 'multiple_ai_extract'
  | 'node_kind_max_count_exceeded'
  | 'source_node_not_found'
  | 'target_node_not_found'
  | 'node_not_found'
  | 'output_cannot_be_source'
  | 'output_cannot_be_deleted'
  | 'self_loop'
  | 'duplicate_edge'
  | 'source_node_no_inputs'
  | 'port_mismatch'
  | 'max_inputs_exceeded'
  | 'cycle_detected'
  | 'edge_not_found'
  | 'invalid_input_reorder';

export interface WorkflowDeleteNodeImpact {
  deletedNodeId: string;
  deletedNodeKind: string;
  removedEdges: string[];
  clearedOutputRows: boolean;
  /** 仍留在 `coverage.requiredInputs` 中的已删除节点 ID，需用户显式修复。 */
  brokenRequiredInputs: string[];
  /** `output.shape` 中在删节点后失去对应上游来源的字段引用（如 `row.product`、`evidence.title`）。 */
  brokenOutputFieldBindings: string[];
}

export type WorkflowGraphOpResult<T> =
  | ({ ok: true } & T)
  | {
      ok: false;
      code: WorkflowGraphOpErrorCode;
      message: string;
    };

export interface WorkflowGraphMutationPayload {
  draft: WorkflowEditorDraft;
  layout: WorkflowEditorLayout;
}

const NODE_ID_PREFIX_BY_KIND: Record<string, string> = {
  'web.search': 'search',
  'official.read': 'official',
  'hot.list': 'hot',
  'history.read': 'history',
  'evidence.select': 'selected',
  'ai.extract': 'rows',
  'rows.select': 'final',
};

const NODE_ID_PATTERN = /^[a-zA-Z][a-zA-Z0-9_-]{0,47}$/;

function resolveLimits(
  limits?: Partial<WorkflowGraphLimits>,
): WorkflowGraphLimits {
  return {
    maxNodes: limits?.maxNodes ?? DEFAULT_WORKFLOW_GRAPH_LIMITS.maxNodes,
    maxAiExtractNodes:
      limits?.maxAiExtractNodes ??
      DEFAULT_WORKFLOW_GRAPH_LIMITS.maxAiExtractNodes,
    outputNodeId:
      limits?.outputNodeId ?? DEFAULT_WORKFLOW_GRAPH_LIMITS.outputNodeId,
  };
}

function buildCapabilityMap(
  capabilities: readonly WorkflowNodeCapabilityInfo[],
): Map<string, WorkflowNodeCapabilityInfo> {
  return new Map(capabilities.map((cap) => [cap.kind as string, cap]));
}

function normalizeNodeIdBase(kind: string): string {
  const mapped = NODE_ID_PREFIX_BY_KIND[kind];
  if (mapped) return mapped;
  const cleaned = kind
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^[^a-zA-Z]+/, '');
  return cleaned.slice(0, 40) || 'node';
}

/**
 * 为新节点生成满足 `WORKFLOW_NODE_ID_PATTERN` 的稳定唯一 ID。
 */
export function generateStableNodeId(
  kind: string,
  existingIds: Iterable<string>,
): string {
  const taken = new Set(existingIds);
  taken.add(WORKFLOW_OUTPUT_NODE_ID);
  const base = normalizeNodeIdBase(kind);
  if (!taken.has(base) && NODE_ID_PATTERN.test(base)) {
    return base;
  }
  let index = 2;
  while (index < 10_000) {
    const suffix = `_${index}`;
    const candidate = `${base.slice(0, 48 - suffix.length)}${suffix}`;
    if (!taken.has(candidate) && NODE_ID_PATTERN.test(candidate)) {
      return candidate;
    }
    index += 1;
  }
  return `node_${Date.now()}`;
}

/**
 * 使用 Kahn 拓扑排序检测节点列表中是否存在环路或自环。
 */
export function hasCycleKahn(
  nodes: readonly WorkflowEditorNodeSpec[],
): boolean {
  const nodeIds = new Set(nodes.map((node) => node.id));
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();

  for (const node of nodes) {
    inDegree.set(node.id, 0);
    adj.set(node.id, []);
  }

  for (const node of nodes) {
    const seenDeps = new Set<string>();
    for (const depId of node.inputs) {
      if (depId === node.id) {
        return true;
      }
      if (!nodeIds.has(depId) || seenDeps.has(depId)) {
        continue;
      }
      seenDeps.add(depId);
      adj.get(depId)!.push(node.id);
      inDegree.set(node.id, (inDegree.get(node.id) ?? 0) + 1);
    }
  }

  const queue: string[] = [];
  for (const [id, degree] of inDegree) {
    if (degree === 0) queue.push(id);
  }

  let visited = 0;
  let head = 0;
  while (head < queue.length) {
    const current = queue[head++];
    visited += 1;
    for (const nextId of adj.get(current) ?? []) {
      const nextDegree = (inDegree.get(nextId) ?? 0) - 1;
      inDegree.set(nextId, nextDegree);
      if (nextDegree === 0) queue.push(nextId);
    }
  }

  return visited !== nodes.length;
}

/** 判断追加 `sourceId -> targetId` 是否会构成环路。 */
export function wouldCreateCycle(
  nodes: readonly WorkflowEditorNodeSpec[],
  sourceId: string,
  targetId: string,
): boolean {
  if (
    targetId === WORKFLOW_OUTPUT_NODE_ID ||
    sourceId === WORKFLOW_OUTPUT_NODE_ID
  ) {
    return sourceId === targetId;
  }
  if (sourceId === targetId) return true;
  const targetExists = nodes.some((node) => node.id === targetId);
  const sourceExists = nodes.some((node) => node.id === sourceId);
  if (!targetExists || !sourceExists) return false;

  const simulated = nodes.map((node) =>
    node.id === targetId && !node.inputs.includes(sourceId)
      ? { ...node, inputs: [...node.inputs, sourceId] }
      : node,
  );
  return hasCycleKahn(simulated);
}

/** 校验新增指定类型节点是否满足节点总数、单 AI 与能力上限。 */
export function checkNodeCapacity(
  draft: WorkflowEditorDraft,
  kind: string,
  capabilities: readonly WorkflowNodeCapabilityInfo[],
  limits?: Partial<WorkflowGraphLimits>,
): WorkflowGraphOpResult<{ capability: WorkflowNodeCapabilityInfo }> {
  const resolvedLimits = resolveLimits(limits);
  const capMap = buildCapabilityMap(capabilities);
  const cap = capMap.get(kind);
  if (!cap) {
    return {
      ok: false,
      code: 'unknown_node_kind',
      message: `未知节点类型 "${kind}"`,
    };
  }
  if (draft.nodes.length >= resolvedLimits.maxNodes) {
    return {
      ok: false,
      code: 'max_nodes_exceeded',
      message: `一期画布最多包含 ${resolvedLimits.maxNodes} 个业务节点`,
    };
  }
  const sameKindCount = draft.nodes.filter((node) => node.kind === kind).length;
  if (
    kind === 'ai.extract' &&
    sameKindCount >= resolvedLimits.maxAiExtractNodes
  ) {
    return {
      ok: false,
      code: 'multiple_ai_extract',
      message: `一期画布最多只允许 ${resolvedLimits.maxAiExtractNodes} 个 AI 提取节点`,
    };
  }
  if (cap.maxCount !== undefined && sameKindCount >= cap.maxCount) {
    return {
      ok: false,
      code: 'node_kind_max_count_exceeded',
      message: `节点“${cap.label}”最多允许添加 ${cap.maxCount} 个`,
    };
  }
  return { ok: true, capability: cap };
}

export interface CanConnectOptions {
  limits?: Partial<WorkflowGraphLimits>;
  /** 指向 `__output__` 且已有输出源时是否允许替换现有输出连线，默认 false。 */
  replaceOutput?: boolean;
  /** 校验 `target.maxInputs` 时忽略即将被替换的输入 ID。 */
  ignoreTargetInputIds?: readonly string[];
}

/**
 * 校验直接连线 `sourceId -> targetId` 是否满足端口类型、`maxInputs`、去重与无环规则。
 */
export function canConnectNodes(
  draft: WorkflowEditorDraft,
  sourceId: string,
  targetId: string,
  capabilities: readonly WorkflowNodeCapabilityInfo[],
  options: CanConnectOptions = {},
): WorkflowGraphOpResult<{ port: WorkflowPortType }> {
  const resolvedLimits = resolveLimits(options.limits);
  const capMap = buildCapabilityMap(capabilities);

  if (sourceId === resolvedLimits.outputNodeId) {
    return {
      ok: false,
      code: 'output_cannot_be_source',
      message: '简报输出终点没有输出端口，不能连接到下游节点',
    };
  }
  if (sourceId === targetId) {
    return {
      ok: false,
      code: 'self_loop',
      message: '节点不能连接到自身',
    };
  }

  const sourceNode = draft.nodes.find((node) => node.id === sourceId);
  if (!sourceNode) {
    return {
      ok: false,
      code: 'source_node_not_found',
      message: `上游节点 "${sourceId}" 不存在`,
    };
  }
  const sourceCap = capMap.get(sourceNode.kind);
  if (!sourceCap) {
    return {
      ok: false,
      code: 'unknown_node_kind',
      message: `未知或未注册的节点 "${sourceNode.kind}" 不能新建连线`,
    };
  }

  if (targetId === resolvedLimits.outputNodeId) {
    const port: string = sourceCap.outputPort;
    if (port !== 'rows' && port !== 'evidence') {
      return {
        ok: false,
        code: 'port_mismatch',
        message: `简报输出仅接受 rows 或 evidence 端口，当前源端口为 ${port}`,
      };
    }
    if (draft.output.rows === sourceId) {
      return {
        ok: false,
        code: 'duplicate_edge',
        message: '该节点已连接到简报输出终点',
      };
    }
    if (draft.output.rows !== null && !options.replaceOutput) {
      return {
        ok: false,
        code: 'max_inputs_exceeded',
        message: '简报输出终点最多只能连接 1 个上游节点，请先断开原有连线',
      };
    }
    return { ok: true, port: sourceCap.outputPort };
  }

  const targetNode = draft.nodes.find((node) => node.id === targetId);
  if (!targetNode) {
    return {
      ok: false,
      code: 'target_node_not_found',
      message: `下游节点 "${targetId}" 不存在`,
    };
  }
  const targetCap = capMap.get(targetNode.kind);
  if (!targetCap) {
    return {
      ok: false,
      code: 'unknown_node_kind',
      message: `未知或未注册的节点 "${targetNode.kind}" 为只读节点，不能新建连线`,
    };
  }

  if (targetCap.maxInputs === 0) {
    return {
      ok: false,
      code: 'source_node_no_inputs',
      message: `数据来源节点“${targetCap.label}”没有输入端口`,
    };
  }

  if (!targetCap.acceptedInputPorts.includes(sourceCap.outputPort)) {
    return {
      ok: false,
      code: 'port_mismatch',
      message: `端口类型不匹配：节点“${targetCap.label}”不接受 ${sourceCap.outputPort} 输入`,
    };
  }

  const ignored = new Set(options.ignoreTargetInputIds ?? []);
  if (!ignored.has(sourceId) && targetNode.inputs.includes(sourceId)) {
    return {
      ok: false,
      code: 'duplicate_edge',
      message: '这两个节点之间已经存在连线',
    };
  }

  const effectiveInputs = targetNode.inputs.filter((id) => !ignored.has(id));
  if (effectiveInputs.length >= targetCap.maxInputs) {
    return {
      ok: false,
      code: 'max_inputs_exceeded',
      message: `节点“${targetCap.label}”最多支持 ${targetCap.maxInputs} 个输入`,
    };
  }

  if (wouldCreateCycle(draft.nodes, sourceId, targetId)) {
    return {
      ok: false,
      code: 'cycle_detected',
      message: '不允许建立环形依赖连线',
    };
  }

  return { ok: true, port: sourceCap.outputPort };
}

export interface AddNodeOptions {
  id?: string;
  position?: { x: number; y: number };
  displayName?: string;
  limits?: Partial<WorkflowGraphLimits>;
  direction?: WorkflowAutoLayoutDirection;
}

/**
 * 向草稿添加节点并分配初始参数与坐标，不改变已有节点与布局位置。
 */
export function addNodeToDraft(
  draft: WorkflowEditorDraft,
  layout: WorkflowEditorLayout | null | undefined,
  kind: WorkflowNodeKind | (string & {}),
  capabilities: readonly WorkflowNodeCapabilityInfo[],
  options: AddNodeOptions = {},
): WorkflowGraphOpResult<
  WorkflowGraphMutationPayload & { addedNodeId: string }
> {
  const capCheck = checkNodeCapacity(draft, kind, capabilities, options.limits);
  if (!capCheck.ok) {
    return capCheck;
  }

  const existingIds = draft.nodes.map((node) => node.id);
  const newId =
    options.id &&
    NODE_ID_PATTERN.test(options.id) &&
    options.id !== WORKFLOW_OUTPUT_NODE_ID &&
    !existingIds.includes(options.id)
      ? options.id
      : generateStableNodeId(kind, existingIds);

  const nextDraft = toWorkflowEditorDraft(draft);
  nextDraft.nodes.push({
    id: newId,
    kind: capCheck.capability.kind,
    inputs: [],
    params: cloneJsonValue(capCheck.capability.defaultParams),
  });

  const baseLayout = pruneEditorLayout(nextDraft, layout);
  const sanitizedDisplayName = sanitizeDisplayName(options.displayName);

  let nextLayout: WorkflowEditorLayout;
  if (options.position) {
    nextLayout = {
      ...baseLayout,
      nodes: {
        ...baseLayout.nodes,
        [newId]: {
          x: clampLayoutCoord(options.position.x),
          y: clampLayoutCoord(options.position.y),
          ...(sanitizedDisplayName
            ? { displayName: sanitizedDisplayName }
            : {}),
        },
      },
    };
  } else {
    nextLayout = computeAutoLayout(nextDraft, baseLayout, {
      onlyMissing: true,
      direction: options.direction,
    });
    if (sanitizedDisplayName && nextLayout.nodes[newId]) {
      nextLayout.nodes[newId] = {
        ...nextLayout.nodes[newId],
        displayName: sanitizedDisplayName,
      };
    }
  }

  return {
    ok: true,
    draft: nextDraft,
    layout: nextLayout,
    addedNodeId: newId,
  };
}

/**
 * 建立有向连线 `sourceId -> targetId`（支持连接到 `__output__`）。
 */
export function connectEdgeInDraft(
  draft: WorkflowEditorDraft,
  layout: WorkflowEditorLayout | null | undefined,
  sourceId: string,
  targetId: string,
  capabilities: readonly WorkflowNodeCapabilityInfo[],
  options: CanConnectOptions = {},
): WorkflowGraphOpResult<WorkflowGraphMutationPayload> {
  const check = canConnectNodes(
    draft,
    sourceId,
    targetId,
    capabilities,
    options,
  );
  if (!check.ok) {
    return check;
  }

  const resolvedLimits = resolveLimits(options.limits);
  const nextDraft = toWorkflowEditorDraft(draft);

  if (targetId === resolvedLimits.outputNodeId) {
    nextDraft.output = {
      ...nextDraft.output,
      rows: sourceId,
    };
  } else {
    nextDraft.nodes = nextDraft.nodes.map((node) =>
      node.id === targetId
        ? { ...node, inputs: [...node.inputs, sourceId] }
        : node,
    );
  }

  return {
    ok: true,
    draft: nextDraft,
    layout: pruneEditorLayout(nextDraft, layout),
  };
}

/** 断开一条有向连线（含输出终点入边）。 */
export function disconnectEdgeInDraft(
  draft: WorkflowEditorDraft,
  layout: WorkflowEditorLayout | null | undefined,
  sourceId: string,
  targetId: string,
  limits?: Partial<WorkflowGraphLimits>,
): WorkflowGraphOpResult<WorkflowGraphMutationPayload> {
  const resolvedLimits = resolveLimits(limits);
  const nextDraft = toWorkflowEditorDraft(draft);

  if (targetId === resolvedLimits.outputNodeId) {
    if (nextDraft.output.rows !== sourceId) {
      return {
        ok: false,
        code: 'edge_not_found',
        message: `未找到输出连线 ${makeWorkflowEdgeId(sourceId, targetId)}`,
      };
    }
    nextDraft.output = { ...nextDraft.output, rows: null };
    return {
      ok: true,
      draft: nextDraft,
      layout: pruneEditorLayout(nextDraft, layout),
    };
  }

  const targetNode = nextDraft.nodes.find((node) => node.id === targetId);
  if (!targetNode || !targetNode.inputs.includes(sourceId)) {
    return {
      ok: false,
      code: 'edge_not_found',
      message: `未找到连线 ${makeWorkflowEdgeId(sourceId, targetId)}`,
    };
  }

  targetNode.inputs = targetNode.inputs.filter((id) => id !== sourceId);
  return {
    ok: true,
    draft: nextDraft,
    layout: pruneEditorLayout(nextDraft, layout),
  };
}

export interface InsertNodeOnEdgeOptions {
  id?: string;
  displayName?: string;
  limits?: Partial<WorkflowGraphLimits>;
  direction?: WorkflowAutoLayoutDirection;
}

/**
 * 在既有连线 `A -> B` 上插入节点 `N`，一步原子完成 `A -> N -> B`：
 * - 在 `B.inputs` 中原位替换 `A` 为 `N.id`，严格保留其余兄弟输入的相对顺序；
 * - 若 `B` 为 `__output__`，同步切换 `output.rows = N.id`；
 * - 任一端口、容量或单 AI 约束不满足时整步拒绝，不留下半成品。
 */
export function insertNodeOnEdge(
  draft: WorkflowEditorDraft,
  layout: WorkflowEditorLayout | null | undefined,
  edge: { source: string; target: string },
  kind: WorkflowNodeKind | (string & {}),
  capabilities: readonly WorkflowNodeCapabilityInfo[],
  options: InsertNodeOnEdgeOptions = {},
): WorkflowGraphOpResult<
  WorkflowGraphMutationPayload & { insertedNodeId: string }
> {
  const resolvedLimits = resolveLimits(options.limits);
  const capMap = buildCapabilityMap(capabilities);

  // 1. 核验目标边真实存在
  const sourceNode = draft.nodes.find((node) => node.id === edge.source);
  if (!sourceNode) {
    return {
      ok: false,
      code: 'source_node_not_found',
      message: `源节点 "${edge.source}" 不存在`,
    };
  }
  const sourceCap = capMap.get(sourceNode.kind);
  if (!sourceCap) {
    return {
      ok: false,
      code: 'unknown_node_kind',
      message: `未知源节点类型 "${sourceNode.kind}" 无法在连线上插入节点`,
    };
  }

  const isOutputTarget = edge.target === resolvedLimits.outputNodeId;
  const targetIndex = isOutputTarget
    ? -1
    : draft.nodes.findIndex((node) => node.id === edge.target);

  if (isOutputTarget) {
    if (draft.output.rows !== edge.source) {
      return {
        ok: false,
        code: 'edge_not_found',
        message: `输出终点当前未连接到 "${edge.source}"`,
      };
    }
  } else {
    if (targetIndex < 0) {
      return {
        ok: false,
        code: 'target_node_not_found',
        message: `目标节点 "${edge.target}" 不存在`,
      };
    }
    if (!draft.nodes[targetIndex].inputs.includes(edge.source)) {
      return {
        ok: false,
        code: 'edge_not_found',
        message: `未找到连线 ${makeWorkflowEdgeId(edge.source, edge.target)}`,
      };
    }
  }

  // 2. 校验容量（16 节点上限、单 ai.extract、kind maxCount）
  const capCheck = checkNodeCapacity(draft, kind, capabilities, resolvedLimits);
  if (!capCheck.ok) {
    return capCheck;
  }
  const newCap = capCheck.capability;

  // 3. 校验 A -> N
  if (newCap.maxInputs < 1) {
    return {
      ok: false,
      code: 'source_node_no_inputs',
      message: `节点“${newCap.label}”没有输入端口，不能插入到连线中间`,
    };
  }
  if (!newCap.acceptedInputPorts.includes(sourceCap.outputPort)) {
    return {
      ok: false,
      code: 'port_mismatch',
      message: `端口不匹配：节点“${newCap.label}”不接受 ${sourceCap.outputPort} 输入`,
    };
  }

  // 4. 校验 N -> B
  if (isOutputTarget) {
    const outputPort: string = newCap.outputPort;
    if (outputPort !== 'rows' && outputPort !== 'evidence') {
      return {
        ok: false,
        code: 'port_mismatch',
        message: `简报输出不接受 ${outputPort} 输出端口`,
      };
    }
  } else {
    const targetNode = draft.nodes[targetIndex];
    const targetCap = capMap.get(targetNode.kind);
    if (!targetCap) {
      return {
        ok: false,
        code: 'unknown_node_kind',
        message: `未知目标节点类型 "${targetNode.kind}" 为只读节点，不能修改输入连线`,
      };
    }
    if (!targetCap.acceptedInputPorts.includes(newCap.outputPort)) {
      return {
        ok: false,
        code: 'port_mismatch',
        message: `端口不匹配：节点“${targetCap.label}”不接受 ${newCap.outputPort} 输入`,
      };
    }
  }

  // 5. 原子写入新节点与原位输入替换
  const existingIds = draft.nodes.map((node) => node.id);
  const newId =
    options.id &&
    NODE_ID_PATTERN.test(options.id) &&
    options.id !== resolvedLimits.outputNodeId &&
    !existingIds.includes(options.id)
      ? options.id
      : generateStableNodeId(kind, existingIds);

  const newNode: WorkflowEditorNodeSpec = {
    id: newId,
    kind: newCap.kind,
    inputs: [edge.source],
    params: cloneJsonValue(newCap.defaultParams),
  };

  const nextDraft = toWorkflowEditorDraft(draft);
  if (isOutputTarget) {
    nextDraft.nodes.push(newNode);
    nextDraft.output = {
      ...nextDraft.output,
      rows: newId,
    };
  } else {
    const rebuiltNodes: WorkflowEditorNodeSpec[] = [];
    for (let i = 0; i < nextDraft.nodes.length; i += 1) {
      const node = nextDraft.nodes[i];
      if (i === targetIndex) {
        rebuiltNodes.push(newNode);
        const slotIndex = node.inputs.indexOf(edge.source);
        const updatedInputs = [...node.inputs];
        if (slotIndex >= 0) {
          updatedInputs[slotIndex] = newId;
        }
        rebuiltNodes.push({
          ...node,
          inputs: updatedInputs,
        });
      } else {
        rebuiltNodes.push(node);
      }
    }
    nextDraft.nodes = rebuiltNodes;
  }

  // 6. 更新坐标：A/B 均已有坐标时取中点，否则补全缺失坐标
  const prunedLayout = pruneEditorLayout(nextDraft, layout);
  const posA = prunedLayout.nodes[edge.source];
  const posB = prunedLayout.nodes[edge.target];
  const sanitizedDisplayName = sanitizeDisplayName(options.displayName);

  let nextLayout: WorkflowEditorLayout;
  if (posA && posB) {
    nextLayout = {
      ...prunedLayout,
      nodes: {
        ...prunedLayout.nodes,
        [newId]: {
          x: clampLayoutCoord((posA.x + posB.x) / 2),
          y: clampLayoutCoord((posA.y + posB.y) / 2),
          ...(sanitizedDisplayName
            ? { displayName: sanitizedDisplayName }
            : {}),
        },
      },
    };
  } else {
    nextLayout = computeAutoLayout(nextDraft, prunedLayout, {
      onlyMissing: true,
      direction: options.direction,
    });
    if (sanitizedDisplayName && nextLayout.nodes[newId]) {
      nextLayout.nodes[newId] = {
        ...nextLayout.nodes[newId],
        displayName: sanitizedDisplayName,
      };
    }
  }

  return {
    ok: true,
    draft: nextDraft,
    layout: nextLayout,
    insertedNodeId: newId,
  };
}

function collectShapeFieldReferences(
  node: WorkflowShapeNode | undefined,
  bucket: Set<string>,
): void {
  if (!node || typeof node !== 'object') return;
  if ('field' in node && typeof node.field === 'string') {
    bucket.add(node.field);
    return;
  }
  if ('each' in node) {
    collectShapeFieldReferences(node.each, bucket);
    return;
  }
  if ('first' in node) {
    collectShapeFieldReferences(node.first, bucket);
    return;
  }
  if ('object' in node && node.object) {
    for (const child of Object.values(node.object)) {
      collectShapeFieldReferences(child, bucket);
    }
    return;
  }
  if ('groupBy' in node && node.groupBy) {
    if (typeof node.groupBy.by === 'string') {
      bucket.add(node.groupBy.by);
    }
    collectShapeFieldReferences(node.groupBy.item, bucket);
  }
}

function collectReachableUpstreamKinds(
  draft: WorkflowEditorDraft,
): Set<string> {
  const kinds = new Set<string>();
  if (!draft.output.rows) return kinds;

  const nodeById = new Map(draft.nodes.map((node) => [node.id, node]));
  const visited = new Set<string>();
  const stack = [draft.output.rows];

  while (stack.length > 0) {
    const id = stack.pop()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const node = nodeById.get(id);
    if (!node) continue;
    kinds.add(node.kind);
    for (const depId of node.inputs) {
      if (!visited.has(depId)) stack.push(depId);
    }
  }

  return kinds;
}

/**
 * 删除指定业务节点及入出边影响分析：
 * - 清理下游节点 `inputs` 对它的引用，若为输出源则将 `output.rows` 置空；
 * - 保留 `coverage.requiredInputs` 与 `output.shape` 失效引用，绝不暗中放宽契约或覆盖要求。
 */
export function deleteNodeFromDraft(
  draft: WorkflowEditorDraft,
  layout: WorkflowEditorLayout | null | undefined,
  nodeId: string,
  limits?: Partial<WorkflowGraphLimits>,
): WorkflowGraphOpResult<
  WorkflowGraphMutationPayload & { impact: WorkflowDeleteNodeImpact }
> {
  const resolvedLimits = resolveLimits(limits);
  if (nodeId === resolvedLimits.outputNodeId) {
    return {
      ok: false,
      code: 'output_cannot_be_deleted',
      message: '简报输出终点不可删除',
    };
  }

  const targetNode = draft.nodes.find((node) => node.id === nodeId);
  if (!targetNode) {
    return {
      ok: false,
      code: 'node_not_found',
      message: `节点 "${nodeId}" 不存在`,
    };
  }

  const nextDraft = toWorkflowEditorDraft(draft);
  const removedEdges: string[] = [];

  for (const depId of targetNode.inputs) {
    removedEdges.push(makeWorkflowEdgeId(depId, nodeId));
  }

  nextDraft.nodes = nextDraft.nodes
    .filter((node) => node.id !== nodeId)
    .map((node) => {
      if (!node.inputs.includes(nodeId)) return node;
      removedEdges.push(makeWorkflowEdgeId(nodeId, node.id));
      return {
        ...node,
        inputs: node.inputs.filter((depId) => depId !== nodeId),
      };
    });

  let clearedOutputRows = false;
  if (nextDraft.output.rows === nodeId) {
    clearedOutputRows = true;
    removedEdges.push(makeWorkflowEdgeId(nodeId, resolvedLimits.outputNodeId));
    nextDraft.output = {
      ...nextDraft.output,
      rows: null,
    };
  }

  // 检查保留在 coverage.requiredInputs 与 output.shape 中的受损引用
  const brokenRequiredInputs = nextDraft.coverage.requiredInputs.includes(
    nodeId,
  )
    ? [nodeId]
    : [];

  const referencedFields = new Set<string>();
  collectShapeFieldReferences(nextDraft.output.shape, referencedFields);
  const remainingOutputKinds = collectReachableUpstreamKinds(nextDraft);
  const hasOutputSource = remainingOutputKinds.size > 0;
  const hasAiExtractUpstream = remainingOutputKinds.has('ai.extract');

  const brokenOutputFieldBindings: string[] = [];
  for (const fieldRef of referencedFields) {
    if (fieldRef.startsWith('row.') && !hasAiExtractUpstream) {
      brokenOutputFieldBindings.push(fieldRef);
    } else if (fieldRef.startsWith('evidence.') && !hasOutputSource) {
      brokenOutputFieldBindings.push(fieldRef);
    }
  }

  return {
    ok: true,
    draft: nextDraft,
    layout: pruneEditorLayout(nextDraft, layout),
    impact: {
      deletedNodeId: nodeId,
      deletedNodeKind: targetNode.kind,
      removedEdges,
      clearedOutputRows,
      brokenRequiredInputs,
      brokenOutputFieldBindings,
    },
  };
}

/**
 * 重排指定节点的 `inputs` 顺序（如 `evidence.select` 来源优先级调整）。
 */
export function reorderNodeInputs(
  draft: WorkflowEditorDraft,
  layout: WorkflowEditorLayout | null | undefined,
  nodeId: string,
  nextInputs: readonly string[],
): WorkflowGraphOpResult<WorkflowGraphMutationPayload> {
  const target = draft.nodes.find((node) => node.id === nodeId);
  if (!target) {
    return {
      ok: false,
      code: 'node_not_found',
      message: `节点 "${nodeId}" 不存在`,
    };
  }

  if (nextInputs.length !== target.inputs.length) {
    return {
      ok: false,
      code: 'invalid_input_reorder',
      message: '重排后的输入数量必须与原输入一致',
    };
  }

  const countMap = (list: readonly string[]) => {
    const map = new Map<string, number>();
    for (const item of list) {
      map.set(item, (map.get(item) ?? 0) + 1);
    }
    return map;
  };
  const beforeCounts = countMap(target.inputs);
  const afterCounts = countMap(nextInputs);
  if (beforeCounts.size !== afterCounts.size) {
    return {
      ok: false,
      code: 'invalid_input_reorder',
      message: '重排只能调整既有输入的顺序，不能增删输入引用',
    };
  }
  for (const [id, count] of beforeCounts) {
    if (afterCounts.get(id) !== count) {
      return {
        ok: false,
        code: 'invalid_input_reorder',
        message: '重排只能调整既有输入的顺序，不能增删输入引用',
      };
    }
  }

  const nextDraft = toWorkflowEditorDraft(draft);
  nextDraft.nodes = nextDraft.nodes.map((node) =>
    node.id === nodeId ? { ...node, inputs: [...nextInputs] } : node,
  );

  return {
    ok: true,
    draft: nextDraft,
    layout: pruneEditorLayout(nextDraft, layout),
  };
}

/**
 * 列出从 `sourceId` 输出端拖出时可追加的下游节点类型（综合端口与全图约束）。
 */
export function listCompatibleNodeKindsForAppend(
  draft: WorkflowEditorDraft,
  sourceId: string,
  capabilities: readonly WorkflowNodeCapabilityInfo[],
  limits?: Partial<WorkflowGraphLimits>,
): WorkflowNodeCapabilityInfo[] {
  const capMap = buildCapabilityMap(capabilities);
  const sourceNode = draft.nodes.find((node) => node.id === sourceId);
  if (!sourceNode) return [];
  const sourceCap = capMap.get(sourceNode.kind);
  if (!sourceCap) return [];

  return capabilities.filter((candidate) => {
    if (candidate.maxInputs < 1) return false;
    if (!candidate.acceptedInputPorts.includes(sourceCap.outputPort)) {
      return false;
    }
    return checkNodeCapacity(draft, candidate.kind, capabilities, limits).ok;
  });
}

/**
 * 列出画布中可作为 `sourceId` 下游直接连线的已有节点（排除自身、已连线、已满输入、端口不兼容及会成环的节点）。
 */
export function listConnectableExistingTargetNodes(
  draft: WorkflowEditorDraft,
  sourceId: string,
  capabilities: readonly WorkflowNodeCapabilityInfo[],
  limits?: Partial<WorkflowGraphLimits>,
): WorkflowEditorNodeSpec[] {
  return draft.nodes.filter(
    (candidate) =>
      canConnectNodes(draft, sourceId, candidate.id, capabilities, { limits })
        .ok,
  );
}

/**
 * 列出在边 `edge.source -> edge.target` 上“+”插入时合法的节点类型。
 */
export function listCompatibleNodeKindsForEdgeInsert(
  draft: WorkflowEditorDraft,
  edge: { source: string; target: string },
  capabilities: readonly WorkflowNodeCapabilityInfo[],
  limits?: Partial<WorkflowGraphLimits>,
): WorkflowNodeCapabilityInfo[] {
  const resolvedLimits = resolveLimits(limits);
  const capMap = buildCapabilityMap(capabilities);
  const sourceNode = draft.nodes.find((node) => node.id === edge.source);
  if (!sourceNode) return [];
  const sourceCap = capMap.get(sourceNode.kind);
  if (!sourceCap) return [];

  const isOutputTarget = edge.target === resolvedLimits.outputNodeId;
  const targetNode = isOutputTarget
    ? null
    : draft.nodes.find((node) => node.id === edge.target);
  const targetCap = targetNode ? (capMap.get(targetNode.kind) ?? null) : null;

  if (!isOutputTarget && !targetCap) return [];

  return capabilities.filter((candidate) => {
    if (candidate.maxInputs < 1) return false;
    if (!candidate.acceptedInputPorts.includes(sourceCap.outputPort)) {
      return false;
    }
    if (isOutputTarget) {
      if (
        candidate.outputPort !== 'rows' &&
        candidate.outputPort !== 'evidence'
      ) {
        return false;
      }
    } else if (
      targetCap &&
      !targetCap.acceptedInputPorts.includes(candidate.outputPort)
    ) {
      return false;
    }
    return checkNodeCapacity(
      draft,
      candidate.kind,
      capabilities,
      resolvedLimits,
    ).ok;
  });
}

/**
 * 将自然语言编译或重置后的新草稿与现有布局合并：
 * 同名稳定 ID 保留坐标与自定义显示名，剔除已删除节点，仅为新增节点补位。
 */
export function mergeLayoutForCompiledSpec(
  nextDraft: WorkflowEditorDraft,
  prevLayout: WorkflowEditorLayout | null | undefined,
  direction: WorkflowAutoLayoutDirection = 'LR',
): WorkflowEditorLayout {
  const pruned = pruneEditorLayout(nextDraft, prevLayout);
  const missingAny =
    nextDraft.nodes.some((node) => !pruned.nodes[node.id]) ||
    !pruned.nodes[WORKFLOW_OUTPUT_NODE_ID];
  if (!missingAny) {
    return pruned;
  }
  return computeAutoLayout(nextDraft, pruned, {
    onlyMissing: true,
    direction,
  });
}
