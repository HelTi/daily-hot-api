import { Graph, layout as dagreLayout } from '@dagrejs/dagre';
import type { Edge, Node } from '@xyflow/react';
import type {
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowEditorNodeLayout,
  WorkflowEditorNodeSpec,
  WorkflowNodeCapabilityInfo,
  WorkflowNodeCategory,
  WorkflowPortType,
  WorkflowSpecV1,
  WorkflowValidationIssue,
} from '@contracts';

/** 画布保留的简报输出终点节点 ID（不写入 `draft.nodes`）。 */
export const WORKFLOW_OUTPUT_NODE_ID = '__output__';

/** 布局边界常量，与 `src/workflows/definition/limits.ts` 对齐。 */
export const WORKFLOW_LAYOUT_COORD_MIN = -100_000;
export const WORKFLOW_LAYOUT_COORD_MAX = 100_000;
export const WORKFLOW_LAYOUT_ZOOM_MIN = 0.1;
export const WORKFLOW_LAYOUT_ZOOM_MAX = 4;
export const WORKFLOW_LAYOUT_DISPLAY_NAME_MAX_LENGTH = 64;

export const DEFAULT_WORKFLOW_NODE_WIDTH = 240;
export const DEFAULT_WORKFLOW_NODE_HEIGHT = 96;
export const DEFAULT_OUTPUT_NODE_WIDTH = 240;
export const DEFAULT_OUTPUT_NODE_HEIGHT = 88;

export type WorkflowAutoLayoutDirection = 'LR' | 'TB';

export type WorkflowCanvasBusinessNodeData = {
  node: WorkflowEditorNodeSpec;
  capability: WorkflowNodeCapabilityInfo | null;
  category: WorkflowNodeCategory | 'unknown';
  displayName: string;
  isUnknownOrLegacy: boolean;
  outputPort: WorkflowPortType | null;
  acceptedInputPorts: WorkflowPortType[];
  minInputs: number;
  maxInputs: number;
  issues: WorkflowValidationIssue[];
};

export type WorkflowCanvasOutputNodeData = {
  displayName: string;
  rows: string | null;
  deliveryMode: WorkflowEditorDraft['output']['deliveryMode'];
  readerLayout:
    NonNullable<WorkflowEditorDraft['output']['readerView']>['layout'] | null;
  issues: WorkflowValidationIssue[];
};

export type WorkflowCanvasBusinessNode = Node<
  WorkflowCanvasBusinessNodeData,
  'workflowNode'
>;

export type WorkflowCanvasOutputNode = Node<
  WorkflowCanvasOutputNodeData,
  'outputNode'
>;

export type WorkflowCanvasNode =
  WorkflowCanvasBusinessNode | WorkflowCanvasOutputNode;

export type WorkflowCanvasEdgeData = {
  /** 与 `compiler.ts` / `editor-draft.ts` 对齐的标准边标识 `${source}->${target}`。 */
  canonicalEdgeId: string;
  sourceNodeId: string;
  targetNodeId: string;
  port: WorkflowPortType | null;
  inputIndex: number;
  isOutputEdge: boolean;
  issues: WorkflowValidationIssue[];
  transfer?: 'active' | 'delivered';
};

export type WorkflowCanvasEdge = Edge<WorkflowCanvasEdgeData, 'workflowEdge'>;

export interface DraftToGraphOptions {
  issues?: readonly WorkflowValidationIssue[];
  direction?: WorkflowAutoLayoutDirection;
}

export interface DraftToGraphResult {
  nodes: WorkflowCanvasNode[];
  edges: WorkflowCanvasEdge[];
  /** 解析后的干净布局；若为缺少坐标的节点自动补位则 `autoLayoutFilled` 为 true。 */
  layout: WorkflowEditorLayout;
  autoLayoutFilled: boolean;
}

export interface GraphToDraftResult {
  draft: WorkflowEditorDraft;
  layout: WorkflowEditorLayout;
}

export interface AutoLayoutOptions {
  /** 默认 true：仅补充缺失坐标的节点，保留已有节点坐标。 */
  onlyMissing?: boolean;
  direction?: WorkflowAutoLayoutDirection;
  nodesep?: number;
  ranksep?: number;
}

/** 构造与后端校验错误定位一致的规范边 ID。 */
export function makeWorkflowEdgeId(sourceId: string, targetId: string): string {
  return `${sourceId}->${targetId}`;
}

export function cloneJsonValue<T>(value: T): T {
  if (typeof globalThis.structuredClone === 'function') {
    return globalThis.structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 将 `WorkflowSpecV1` 或 `WorkflowEditorDraft` 规范深拷贝为独立编辑草稿。 */
export function toWorkflowEditorDraft(
  source: WorkflowSpecV1 | WorkflowEditorDraft,
): WorkflowEditorDraft {
  const copy = cloneJsonValue(source);
  return {
    formatVersion: 1,
    window: copy.window,
    coverage: copy.coverage,
    limits: copy.limits,
    nodes: copy.nodes.map((node) => ({
      ...node,
      inputs: [...node.inputs],
      params: { ...node.params },
    })),
    output: {
      ...copy.output,
      rows:
        typeof copy.output.rows === 'string' && copy.output.rows.length > 0
          ? copy.output.rows
          : null,
    },
  };
}

export function clampLayoutCoord(value: number): number {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value * 100) / 100;
  if (rounded < WORKFLOW_LAYOUT_COORD_MIN) return WORKFLOW_LAYOUT_COORD_MIN;
  if (rounded > WORKFLOW_LAYOUT_COORD_MAX) return WORKFLOW_LAYOUT_COORD_MAX;
  return Object.is(rounded, -0) ? 0 : rounded;
}

export function clampLayoutZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  const rounded = Math.round(value * 1000) / 1000;
  if (rounded < WORKFLOW_LAYOUT_ZOOM_MIN) return WORKFLOW_LAYOUT_ZOOM_MIN;
  if (rounded > WORKFLOW_LAYOUT_ZOOM_MAX) return WORKFLOW_LAYOUT_ZOOM_MAX;
  return rounded;
}

export function sanitizeDisplayName(
  displayName: string | undefined,
): string | undefined {
  if (typeof displayName !== 'string') return undefined;
  const trimmed = displayName.trim();
  if (!trimmed) return undefined;
  return trimmed.slice(0, WORKFLOW_LAYOUT_DISPLAY_NAME_MAX_LENGTH);
}

export function sanitizeViewport(
  viewport: WorkflowEditorLayout['viewport'] | null | undefined,
): WorkflowEditorLayout['viewport'] | undefined {
  if (!viewport || typeof viewport !== 'object') return undefined;
  if (
    !Number.isFinite(viewport.x) ||
    !Number.isFinite(viewport.y) ||
    !Number.isFinite(viewport.zoom)
  ) {
    return undefined;
  }
  return {
    x: clampLayoutCoord(viewport.x),
    y: clampLayoutCoord(viewport.y),
    zoom: clampLayoutZoom(viewport.zoom),
  };
}

function isValidNodeLayoutEntry(
  entry: WorkflowEditorNodeLayout | undefined,
): entry is WorkflowEditorNodeLayout {
  return (
    Boolean(entry) &&
    typeof entry === 'object' &&
    Number.isFinite(entry.x) &&
    Number.isFinite(entry.y)
  );
}

/**
 * 裁剪孤立布局键并归一化数值，仅保留当前草稿节点和 `__output__`。
 */
export function pruneEditorLayout(
  draft: WorkflowEditorDraft,
  layout: WorkflowEditorLayout | null | undefined,
  viewportOverride?: WorkflowEditorLayout['viewport'],
): WorkflowEditorLayout {
  const allowedIds = new Set<string>(draft.nodes.map((node) => node.id));
  allowedIds.add(WORKFLOW_OUTPUT_NODE_ID);

  const nextNodes: Record<string, WorkflowEditorNodeLayout> = {};
  if (layout && typeof layout === 'object' && layout.nodes) {
    for (const [id, entry] of Object.entries(layout.nodes)) {
      if (!allowedIds.has(id) || !isValidNodeLayoutEntry(entry)) continue;
      const displayName = sanitizeDisplayName(entry.displayName);
      nextNodes[id] = {
        x: clampLayoutCoord(entry.x),
        y: clampLayoutCoord(entry.y),
        ...(displayName ? { displayName } : {}),
      };
    }
  }

  const nextViewport = sanitizeViewport(viewportOverride ?? layout?.viewport);
  return {
    formatVersion: 1,
    nodes: nextNodes,
    ...(nextViewport ? { viewport: nextViewport } : {}),
  };
}

/**
 * 基于 `@dagrejs/dagre` 计算工作流坐标。
 * 绝不重排 `draft.nodes` 或任何节点的 `inputs` 顺序。
 */
export function computeAutoLayout(
  draft: WorkflowEditorDraft,
  currentLayout?: WorkflowEditorLayout | null,
  options: AutoLayoutOptions = {},
): WorkflowEditorLayout {
  const onlyMissing = options.onlyMissing ?? true;
  const direction: WorkflowAutoLayoutDirection = options.direction ?? 'LR';
  const nodesep = options.nodesep ?? 56;
  const ranksep = options.ranksep ?? 96;

  const prunedExisting = pruneEditorLayout(draft, currentLayout);
  const existingIds = new Set(draft.nodes.map((node) => node.id));

  const g = new Graph({ directed: true, multigraph: false, compound: false });
  g.setGraph({
    rankdir: direction,
    nodesep,
    ranksep,
    marginx: 32,
    marginy: 32,
  });
  g.setDefaultEdgeLabel(() => ({}));

  for (const node of draft.nodes) {
    g.setNode(node.id, {
      width: DEFAULT_WORKFLOW_NODE_WIDTH,
      height: DEFAULT_WORKFLOW_NODE_HEIGHT,
    });
  }
  g.setNode(WORKFLOW_OUTPUT_NODE_ID, {
    width: DEFAULT_OUTPUT_NODE_WIDTH,
    height: DEFAULT_OUTPUT_NODE_HEIGHT,
  });

  const seenEdges = new Set<string>();
  for (const node of draft.nodes) {
    for (const depId of node.inputs) {
      if (!existingIds.has(depId) || depId === node.id) continue;
      const key = makeWorkflowEdgeId(depId, node.id);
      if (seenEdges.has(key)) continue;
      seenEdges.add(key);
      g.setEdge(depId, node.id);
    }
  }
  if (draft.output.rows && existingIds.has(draft.output.rows)) {
    g.setEdge(draft.output.rows, WORKFLOW_OUTPUT_NODE_ID);
  }

  dagreLayout(g);

  const computedNodes: Record<string, WorkflowEditorNodeLayout> = {};
  const orderedIds = [
    ...draft.nodes.map((node) => node.id),
    WORKFLOW_OUTPUT_NODE_ID,
  ];

  for (const id of orderedIds) {
    const prevEntry = prunedExisting.nodes[id];
    const dagreNode = g.node(id);
    const width =
      id === WORKFLOW_OUTPUT_NODE_ID
        ? DEFAULT_OUTPUT_NODE_WIDTH
        : DEFAULT_WORKFLOW_NODE_WIDTH;
    const height =
      id === WORKFLOW_OUTPUT_NODE_ID
        ? DEFAULT_OUTPUT_NODE_HEIGHT
        : DEFAULT_WORKFLOW_NODE_HEIGHT;

    const computedX = dagreNode ? clampLayoutCoord(dagreNode.x - width / 2) : 0;
    const computedY = dagreNode
      ? clampLayoutCoord(dagreNode.y - height / 2)
      : 0;

    if (onlyMissing && prevEntry) {
      computedNodes[id] = { ...prevEntry };
    } else {
      const displayName = sanitizeDisplayName(prevEntry?.displayName);
      computedNodes[id] = {
        x: computedX,
        y: computedY,
        ...(displayName ? { displayName } : {}),
      };
    }
  }

  return {
    formatVersion: 1,
    nodes: computedNodes,
    ...(prunedExisting.viewport ? { viewport: prunedExisting.viewport } : {}),
  };
}

function findCapabilityForNode(
  node: WorkflowEditorNodeSpec,
  capabilitiesByKind: ReadonlyMap<string, WorkflowNodeCapabilityInfo>,
): {
  capability: WorkflowNodeCapabilityInfo | null;
  isUnknownOrLegacy: boolean;
} {
  const cap = capabilitiesByKind.get(node.kind) ?? null;
  if (!cap) {
    return { capability: null, isUnknownOrLegacy: true };
  }
  if (node.version !== undefined && node.version !== cap.version) {
    return { capability: cap, isUnknownOrLegacy: true };
  }
  return { capability: cap, isUnknownOrLegacy: false };
}

function bucketIssues(
  issues: readonly WorkflowValidationIssue[],
  existingNodeIds: ReadonlySet<string>,
): {
  byNodeId: Map<string, WorkflowValidationIssue[]>;
  byEdgeId: Map<string, WorkflowValidationIssue[]>;
} {
  const byNodeId = new Map<string, WorkflowValidationIssue[]>();
  const byEdgeId = new Map<string, WorkflowValidationIssue[]>();

  const pushTo = (
    map: Map<string, WorkflowValidationIssue[]>,
    key: string,
    issue: WorkflowValidationIssue,
  ) => {
    const list = map.get(key);
    if (list) list.push(issue);
    else map.set(key, [issue]);
  };

  for (const issue of issues) {
    if (issue.edgeId) {
      pushTo(byEdgeId, issue.edgeId, issue);
    }
    if (issue.nodeId) {
      pushTo(byNodeId, issue.nodeId, issue);
      continue;
    }
    if (issue.path === '/output' || issue.path.startsWith('/output/')) {
      pushTo(byNodeId, WORKFLOW_OUTPUT_NODE_ID, issue);
      continue;
    }
    const match = /^\/nodes\/([^/]+)/.exec(issue.path);
    if (match && existingNodeIds.has(match[1])) {
      pushTo(byNodeId, match[1], issue);
    }
  }

  return { byNodeId, byEdgeId };
}

/**
 * 将 `WorkflowEditorDraft + WorkflowEditorLayout` 无损映射为 React Flow 节点与边。
 */
export function draftToGraph(
  draft: WorkflowEditorDraft,
  layout: WorkflowEditorLayout | null | undefined,
  capabilities: readonly WorkflowNodeCapabilityInfo[],
  options: DraftToGraphOptions = {},
): DraftToGraphResult {
  const prunedLayout = pruneEditorLayout(draft, layout);
  const missingAnyPosition =
    draft.nodes.some((node) => !prunedLayout.nodes[node.id]) ||
    !prunedLayout.nodes[WORKFLOW_OUTPUT_NODE_ID];

  const resolvedLayout = missingAnyPosition
    ? computeAutoLayout(draft, prunedLayout, {
        onlyMissing: true,
        direction: options.direction,
      })
    : prunedLayout;

  const capabilitiesByKind = new Map(
    capabilities.map((cap) => [cap.kind as string, cap]),
  );
  const existingNodeIds = new Set(draft.nodes.map((node) => node.id));
  const { byNodeId, byEdgeId } = bucketIssues(
    options.issues ?? [],
    existingNodeIds,
  );

  const nodes: WorkflowCanvasNode[] = draft.nodes.map((node) => {
    const { capability, isUnknownOrLegacy } = findCapabilityForNode(
      node,
      capabilitiesByKind,
    );
    const nodeLayout = resolvedLayout.nodes[node.id] ?? { x: 0, y: 0 };
    const displayName =
      sanitizeDisplayName(nodeLayout.displayName) ??
      capability?.label ??
      node.kind;

    return {
      id: node.id,
      type: 'workflowNode',
      position: { x: nodeLayout.x, y: nodeLayout.y },
      data: {
        node: {
          ...node,
          inputs: [...node.inputs],
          params: cloneJsonValue(node.params),
        },
        capability,
        category: capability?.category ?? 'unknown',
        displayName,
        isUnknownOrLegacy,
        outputPort: capability?.outputPort ?? null,
        acceptedInputPorts: capability
          ? [...capability.acceptedInputPorts]
          : [],
        minInputs: capability?.minInputs ?? 0,
        maxInputs: capability?.maxInputs ?? 0,
        issues: byNodeId.get(node.id) ?? [],
      },
    };
  });

  const outputLayout = resolvedLayout.nodes[WORKFLOW_OUTPUT_NODE_ID] ?? {
    x: 0,
    y: 0,
  };
  nodes.push({
    id: WORKFLOW_OUTPUT_NODE_ID,
    type: 'outputNode',
    position: { x: outputLayout.x, y: outputLayout.y },
    deletable: false,
    data: {
      displayName: sanitizeDisplayName(outputLayout.displayName) ?? '简报输出',
      rows: draft.output.rows,
      deliveryMode: draft.output.deliveryMode,
      readerLayout: draft.output.readerView?.layout ?? null,
      issues: byNodeId.get(WORKFLOW_OUTPUT_NODE_ID) ?? [],
    },
  });

  const edges: WorkflowCanvasEdge[] = [];
  const usedEdgeIds = new Set<string>();
  const nodeMap = new Map(draft.nodes.map((node) => [node.id, node]));

  for (const node of draft.nodes) {
    node.inputs.forEach((depId, inputIndex) => {
      if (!existingNodeIds.has(depId)) return;
      const sourceNode = nodeMap.get(depId);
      const sourceCap = sourceNode
        ? (capabilitiesByKind.get(sourceNode.kind) ?? null)
        : null;
      const canonicalEdgeId = makeWorkflowEdgeId(depId, node.id);
      const edgeId = usedEdgeIds.has(canonicalEdgeId)
        ? `${canonicalEdgeId}#${inputIndex}`
        : canonicalEdgeId;
      usedEdgeIds.add(edgeId);

      edges.push({
        id: edgeId,
        type: 'workflowEdge',
        source: depId,
        target: node.id,
        data: {
          canonicalEdgeId,
          sourceNodeId: depId,
          targetNodeId: node.id,
          port: sourceCap?.outputPort ?? null,
          inputIndex,
          isOutputEdge: false,
          issues: byEdgeId.get(canonicalEdgeId) ?? [],
        },
      });
    });
  }

  if (draft.output.rows && existingNodeIds.has(draft.output.rows)) {
    const sourceId = draft.output.rows;
    const sourceNode = nodeMap.get(sourceId);
    const sourceCap = sourceNode
      ? (capabilitiesByKind.get(sourceNode.kind) ?? null)
      : null;
    const canonicalEdgeId = makeWorkflowEdgeId(
      sourceId,
      WORKFLOW_OUTPUT_NODE_ID,
    );
    edges.push({
      id: canonicalEdgeId,
      type: 'workflowEdge',
      source: sourceId,
      target: WORKFLOW_OUTPUT_NODE_ID,
      data: {
        canonicalEdgeId,
        sourceNodeId: sourceId,
        targetNodeId: WORKFLOW_OUTPUT_NODE_ID,
        port: sourceCap?.outputPort ?? null,
        inputIndex: 0,
        isOutputEdge: true,
        issues: byEdgeId.get(canonicalEdgeId) ?? [],
      },
    });
  }

  return {
    nodes,
    edges,
    layout: resolvedLayout,
    autoLayoutFilled: missingAnyPosition,
  };
}

function isBusinessCanvasNode(
  node: WorkflowCanvasNode,
): node is WorkflowCanvasBusinessNode {
  return (
    node.type === 'workflowNode' ||
    (node.id !== WORKFLOW_OUTPUT_NODE_ID && 'node' in node.data)
  );
}

/** 同步草稿时保留 React Flow 对现有节点的测量和拖动进度。 */
export function reconcileWorkflowCanvasNodes(
  nodes: readonly WorkflowCanvasNode[],
  currentNodes: readonly WorkflowCanvasNode[],
): WorkflowCanvasNode[] {
  const currentById = new Map(currentNodes.map((node) => [node.id, node]));
  return nodes.map((node) => {
    const current = currentById.get(node.id);
    if (!current) return node;

    const hadTarget =
      !isBusinessCanvasNode(current) || current.data.maxInputs > 0;
    const hasTarget = !isBusinessCanvasNode(node) || node.data.maxInputs > 0;
    const sameHandles = current.type === node.type && hadTarget === hasTarget;
    return {
      ...node,
      measured: sameHandles ? current.measured : undefined,
      ...(current.dragging
        ? { position: current.position, dragging: true }
        : {}),
    };
  });
}

/**
 * 从画布节点与边无损导出 `WorkflowEditorDraft` 和干净的 `WorkflowEditorLayout`。
 *
 * - 严格剥离 React Flow 瞬态字段（`selected`、`dragging`、`measured`、高亮样式等）。
 * - 保持 `baseDraft.nodes` 与各节点 `inputs` 的原有数组顺序，新节点/新连线追加在末尾。
 */
export function graphToDraftAndLayout(
  nodes: readonly WorkflowCanvasNode[],
  edges: readonly WorkflowCanvasEdge[],
  baseDraft: WorkflowEditorDraft,
  prevLayout?: WorkflowEditorLayout | null,
  viewport?: WorkflowEditorLayout['viewport'],
): GraphToDraftResult {
  const nextDraft = toWorkflowEditorDraft(baseDraft);
  const prevNodeIds = new Set(baseDraft.nodes.map((node) => node.id));
  const prevNodeById = new Map(baseDraft.nodes.map((node) => [node.id, node]));

  const canvasBusinessNodes: WorkflowCanvasBusinessNode[] = [];
  const canvasBusinessById = new Map<string, WorkflowCanvasBusinessNode>();
  let canvasOutputNode: WorkflowCanvasOutputNode | undefined;

  for (const canvasNode of nodes) {
    if (canvasNode.id === WORKFLOW_OUTPUT_NODE_ID) {
      if (canvasNode.type === 'outputNode') {
        canvasOutputNode = canvasNode;
      }
      continue;
    }
    if (isBusinessCanvasNode(canvasNode)) {
      canvasBusinessNodes.push(canvasNode);
      canvasBusinessById.set(canvasNode.id, canvasNode);
    }
  }

  const orderedBusinessNodes: WorkflowCanvasBusinessNode[] = [];
  const seenBusinessIds = new Set<string>();
  for (const oldNode of baseDraft.nodes) {
    const match = canvasBusinessById.get(oldNode.id);
    if (match && !seenBusinessIds.has(match.id)) {
      orderedBusinessNodes.push(match);
      seenBusinessIds.add(match.id);
    }
  }
  for (const canvasNode of canvasBusinessNodes) {
    if (!seenBusinessIds.has(canvasNode.id)) {
      orderedBusinessNodes.push(canvasNode);
      seenBusinessIds.add(canvasNode.id);
    }
  }

  const incomingByTarget = new Map<string, string[]>();
  for (const edge of edges) {
    const bucket = incomingByTarget.get(edge.target);
    if (bucket) bucket.push(edge.source);
    else incomingByTarget.set(edge.target, [edge.source]);
  }

  const rebuiltNodes: WorkflowEditorNodeSpec[] = orderedBusinessNodes.map(
    (canvasNode) => {
      const sourceSpec = canvasNode.data.node;
      const baseNode = prevNodeById.get(canvasNode.id);
      const originalInputs = baseNode ? baseNode.inputs : sourceSpec.inputs;

      const incomingSources = (
        incomingByTarget.get(canvasNode.id) ?? []
      ).filter((srcId) => seenBusinessIds.has(srcId));
      const remainingIncomingCounts = new Map<string, number>();
      for (const srcId of incomingSources) {
        remainingIncomingCounts.set(
          srcId,
          (remainingIncomingCounts.get(srcId) ?? 0) + 1,
        );
      }

      const nextInputs: string[] = [];
      for (const oldDepId of originalInputs) {
        const count = remainingIncomingCounts.get(oldDepId) ?? 0;
        if (count > 0) {
          nextInputs.push(oldDepId);
          remainingIncomingCounts.set(oldDepId, count - 1);
        } else if (
          !prevNodeIds.has(oldDepId) &&
          !seenBusinessIds.has(oldDepId)
        ) {
          // 保留原本即存在且无法在画布连线表示的悬空引用，待管理员显式修复。
          nextInputs.push(oldDepId);
        }
      }

      for (const srcId of incomingSources) {
        const remaining = remainingIncomingCounts.get(srcId) ?? 0;
        if (remaining > 0) {
          nextInputs.push(srcId);
          remainingIncomingCounts.set(srcId, remaining - 1);
        }
      }

      return {
        id: canvasNode.id,
        kind: sourceSpec.kind,
        ...(sourceSpec.version !== undefined
          ? { version: sourceSpec.version }
          : {}),
        inputs: nextInputs,
        params: cloneJsonValue(sourceSpec.params),
      };
    },
  );

  const outputIncoming = (
    incomingByTarget.get(WORKFLOW_OUTPUT_NODE_ID) ?? []
  ).filter((srcId) => seenBusinessIds.has(srcId));

  let nextOutputRows: string | null = null;
  if (outputIncoming.length > 0) {
    nextOutputRows = outputIncoming[outputIncoming.length - 1];
  } else if (
    baseDraft.output.rows &&
    !prevNodeIds.has(baseDraft.output.rows) &&
    !seenBusinessIds.has(baseDraft.output.rows)
  ) {
    nextOutputRows = baseDraft.output.rows;
  }

  nextDraft.nodes = rebuiltNodes;
  nextDraft.output = {
    ...nextDraft.output,
    rows: nextOutputRows,
  };

  const layoutNodes: Record<string, WorkflowEditorNodeLayout> = {};
  for (const canvasNode of orderedBusinessNodes) {
    const prevEntry = prevLayout?.nodes?.[canvasNode.id];
    const defaultLabel =
      canvasNode.data.capability?.label ?? canvasNode.data.node.kind;
    const rawDisplayName =
      canvasNode.data.displayName &&
      canvasNode.data.displayName !== defaultLabel
        ? canvasNode.data.displayName
        : prevEntry?.displayName;
    const displayName = sanitizeDisplayName(rawDisplayName);
    layoutNodes[canvasNode.id] = {
      x: clampLayoutCoord(canvasNode.position.x),
      y: clampLayoutCoord(canvasNode.position.y),
      ...(displayName ? { displayName } : {}),
    };
  }

  const prevOut = prevLayout?.nodes?.[WORKFLOW_OUTPUT_NODE_ID];
  if (canvasOutputNode) {
    const outDisplayName =
      canvasOutputNode.data.displayName &&
      canvasOutputNode.data.displayName !== '简报输出'
        ? canvasOutputNode.data.displayName
        : prevOut?.displayName;
    const sanitizedOutName = sanitizeDisplayName(outDisplayName);
    layoutNodes[WORKFLOW_OUTPUT_NODE_ID] = {
      x: clampLayoutCoord(canvasOutputNode.position.x),
      y: clampLayoutCoord(canvasOutputNode.position.y),
      ...(sanitizedOutName ? { displayName: sanitizedOutName } : {}),
    };
  } else if (isValidNodeLayoutEntry(prevOut)) {
    const sanitizedOutName = sanitizeDisplayName(prevOut.displayName);
    layoutNodes[WORKFLOW_OUTPUT_NODE_ID] = {
      x: clampLayoutCoord(prevOut.x),
      y: clampLayoutCoord(prevOut.y),
      ...(sanitizedOutName ? { displayName: sanitizedOutName } : {}),
    };
  }

  const nextViewport = sanitizeViewport(viewport ?? prevLayout?.viewport);
  const cleanLayout: WorkflowEditorLayout = {
    formatVersion: 1,
    nodes: layoutNodes,
    ...(nextViewport ? { viewport: nextViewport } : {}),
  };

  return {
    draft: nextDraft,
    layout: cleanLayout,
  };
}
