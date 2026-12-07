import {
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type ReactNode,
} from 'react';
import { CloseOutlined, SlidersOutlined } from '@ant-design/icons';
import { App as AntdApp, Button, Drawer } from 'antd';
import {
  Background,
  BackgroundVariant,
  Controls,
  MiniMap,
  ReactFlow,
  ReactFlowProvider,
  type Connection,
  type EdgeTypes,
  type NodeChangeset,
  type NodeTypes,
  type OnConnectEnd,
  type OnConnectStart,
  useReactFlow,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type {
  AdminWorkflowPreviewItem,
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowNodeCapabilityInfo,
  WorkflowNodeKind,
  WorkflowValidationIssue,
} from '@contracts';
import {
  WORKFLOW_OUTPUT_NODE_ID,
  type WorkflowCanvasBusinessNode,
  type WorkflowCanvasEdge,
  type WorkflowCanvasNode,
  clampLayoutCoord,
  draftToGraph,
  reconcileWorkflowCanvasNodes,
} from '../../utils/workflowGraphAdapter';
import {
  type WorkflowGraphLimits,
  addNodeToDraft,
  canConnectNodes,
  connectEdgeInDraft,
  deleteNodeFromDraft,
  disconnectEdgeInDraft,
  insertNodeOnEdge,
} from '../../utils/workflowGraphOperations';
import { WorkflowCanvasInteractionContext } from './WorkflowCanvasContext';
import { WorkflowCanvasListAssist } from './WorkflowCanvasListAssist';
import {
  WorkflowCanvasToolbar,
  type WorkflowEditorViewMode,
} from './WorkflowCanvasToolbar';
import { WorkflowEdge } from './WorkflowEdge';
import {
  WorkflowBusinessNodeCard,
  WorkflowOutputNodeCard,
} from './WorkflowNodeCard';
import {
  WORKFLOW_PALETTE_DRAG_MIME,
  WorkflowNodePalette,
} from './WorkflowNodePalette';
import { WorkflowNodePicker } from './WorkflowNodePicker';
import {
  getWorkflowEdgeTransfer,
  resolveWorkflowPaletteInteractionMode,
  shouldIgnoreCanvasShortcut,
} from './workflowCanvasHelpers';
import './workflowCanvas.css';

const NODE_TYPES = {
  workflowNode: WorkflowBusinessNodeCard,
  outputNode: WorkflowOutputNodeCard,
} as unknown as NodeTypes;

const EDGE_TYPES = {
  workflowEdge: WorkflowEdge,
} as unknown as EdgeTypes;

export interface WorkflowCanvasFocusTarget {
  nodeId?: string;
  edgeId?: string;
}

export interface WorkflowCanvasProps {
  draft: WorkflowEditorDraft;
  layout: WorkflowEditorLayout | null;
  capabilities: readonly WorkflowNodeCapabilityInfo[];
  limits?: Partial<WorkflowGraphLimits>;
  issues: readonly WorkflowValidationIssue[];
  hotSourceTitleMap: ReadonlyMap<string, string>;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  canvasPreview?: Pick<
    AdminWorkflowPreviewItem,
    'inputMode' | 'nodeSteps'
  > | null;
  inspectorDocked?: boolean;
  focusTarget?: WorkflowCanvasFocusTarget | null;
  onSelectNode: (nodeId: string | null) => void;
  onSelectEdge: (edgeId: string | null) => void;
  onApplyDraftAndLayout: (
    nextDraft: WorkflowEditorDraft,
    nextLayout: WorkflowEditorLayout,
    opts?: { recordHistory?: boolean; mergeKey?: string },
  ) => void;
  onCommitDragEnd: (
    nextLayout: WorkflowEditorLayout,
    snapshotBeforeDrag?: WorkflowEditorLayout,
  ) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  onSaveDraft?: () => void;
  quickAppendRequest?: { sourceNodeId: string; nonce: number } | null;
}

interface PickerState {
  open: boolean;
  mode: 'append' | 'insert';
  sourceId: string;
  targetId?: string;
  anchorPosition: { left: number; top: number } | null;
  flowPosition?: { x: number; y: number };
}

const CLOSED_PICKER: PickerState = {
  open: false,
  mode: 'append',
  sourceId: '',
  anchorPosition: null,
};

function getClientPointFromEvent(event: MouseEvent | TouchEvent): {
  x: number;
  y: number;
} {
  if ('changedTouches' in event && event.changedTouches.length > 0) {
    return {
      x: event.changedTouches[0].clientX,
      y: event.changedTouches[0].clientY,
    };
  }
  const mouseEvent = event as MouseEvent;
  return { x: mouseEvent.clientX, y: mouseEvent.clientY };
}

function WorkflowCanvasInner({
  draft,
  layout,
  capabilities,
  limits,
  issues,
  hotSourceTitleMap,
  selectedNodeId,
  selectedEdgeId,
  canvasPreview,
  inspectorDocked,
  focusTarget,
  onSelectNode,
  onSelectEdge,
  onApplyDraftAndLayout,
  onCommitDragEnd,
  onUndo,
  onRedo,
  onSaveDraft,
  quickAppendRequest,
}: WorkflowCanvasProps) {
  const { message } = AntdApp.useApp();
  const reactFlow = useReactFlow<WorkflowCanvasNode, WorkflowCanvasEdge>();
  const stageRef = useRef<HTMLDivElement>(null);

  const dragStartLayoutRef = useRef<WorkflowEditorLayout | null>(null);
  const [picker, setPicker] = useState<PickerState>(CLOSED_PICKER);
  const [isPaletteDragOver, setIsPaletteDragOver] = useState(false);
  const [connectingFrom, setConnectingFrom] = useState<{
    nodeId: string;
    handleType: 'source' | 'target';
  } | null>(null);

  const derived = useMemo(
    () => draftToGraph(draft, layout, capabilities, { issues }),
    [capabilities, draft, issues, layout],
  );

  const displayNodes = useMemo(
    () =>
      derived.nodes.map((node) => ({
        ...node,
        selected: node.id === selectedNodeId,
      })),
    [derived.nodes, selectedNodeId],
  );
  const [initialNodes] = useState(displayNodes);

  // React Flow 管理每一帧的坐标与测量，编辑器只在模型变化时同步。
  const syncCanvasNodes = useEffectEvent((nodes: WorkflowCanvasNode[]) => {
    reactFlow.setNodes((current) =>
      reconcileWorkflowCanvasNodes(nodes, current),
    );
  });

  useLayoutEffect(() => {
    if (displayNodes !== initialNodes) syncCanvasNodes(displayNodes);
  }, [displayNodes, initialNodes]);

  const displayEdges = useMemo(() => {
    const steps = new Map(
      canvasPreview?.nodeSteps?.map((step) => [step.nodeId, step]),
    );
    return derived.edges.map((edge) => {
      const transfer = getWorkflowEdgeTransfer(
        steps.get(edge.source),
        steps.get(edge.target),
        canvasPreview?.inputMode === 'replay',
      );
      return {
        ...edge,
        selected:
          edge.id === selectedEdgeId ||
          edge.data?.canonicalEdgeId === selectedEdgeId,
        data: edge.data && transfer ? { ...edge.data, transfer } : edge.data,
      };
    });
  }, [canvasPreview, derived.edges, selectedEdgeId]);

  const nodeDisplayNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of derived.nodes) {
      map.set(node.id, node.data.displayName);
    }
    return map;
  }, [derived.nodes]);

  const handleDeleteNode = useCallback(
    (nodeId: string) => {
      const result = deleteNodeFromDraft(draft, derived.layout, nodeId, limits);
      if (!result.ok) {
        message.warning(result.message);
        return;
      }
      onApplyDraftAndLayout(result.draft, result.layout);
      if (selectedNodeId === nodeId) {
        onSelectNode(null);
      }
      const notes: string[] = [];
      if (result.impact.clearedOutputRows) {
        notes.push('输出终点连线已断开');
      }
      if (result.impact.brokenRequiredInputs.length > 0) {
        notes.push(
          `必查来源「${result.impact.brokenRequiredInputs.join('、')}」保留在待修复问题中`,
        );
      }
      if (result.impact.brokenOutputFieldBindings.length > 0) {
        notes.push(
          `${result.impact.brokenOutputFieldBindings.length} 处输出字段绑定待重新连接`,
        );
      }
      if (notes.length > 0) {
        message.info(`已删除节点：${notes.join('；')}`);
      }
    },
    [
      derived.layout,
      draft,
      limits,
      message,
      onApplyDraftAndLayout,
      onSelectNode,
      selectedNodeId,
    ],
  );

  const handleDisconnectEdge = useCallback(
    (sourceId: string, targetId: string) => {
      const result = disconnectEdgeInDraft(
        draft,
        derived.layout,
        sourceId,
        targetId,
        limits,
      );
      if (!result.ok) {
        message.warning(result.message);
        return;
      }
      onApplyDraftAndLayout(result.draft, result.layout);
      onSelectEdge(null);
    },
    [
      derived.layout,
      draft,
      limits,
      message,
      onApplyDraftAndLayout,
      onSelectEdge,
    ],
  );

  const openQuickAppendPicker = useCallback(
    (sourceNodeId: string, anchorElement?: HTMLElement | null) => {
      const rect = anchorElement?.getBoundingClientRect();
      const sourceLayoutPos = derived.layout.nodes[sourceNodeId];
      setPicker({
        open: true,
        mode: 'append',
        sourceId: sourceNodeId,
        anchorPosition: rect ? { left: rect.right + 8, top: rect.top } : null,
        flowPosition: sourceLayoutPos
          ? { x: sourceLayoutPos.x + 320, y: sourceLayoutPos.y }
          : undefined,
      });
    },
    [derived.layout.nodes],
  );

  const openInsertEdgePicker = useCallback(
    (
      edge: { id: string; source: string; target: string },
      anchorElement?: HTMLElement | null,
    ) => {
      const rect = anchorElement?.getBoundingClientRect();
      setPicker({
        open: true,
        mode: 'insert',
        sourceId: edge.source,
        targetId: edge.target,
        anchorPosition: rect
          ? { left: rect.left + 12, top: rect.bottom + 8 }
          : null,
      });
    },
    [],
  );

  useEffect(() => {
    if (!quickAppendRequest) return;
    openQuickAppendPicker(quickAppendRequest.sourceNodeId, null);
  }, [openQuickAppendPicker, quickAppendRequest]);

  const keepNodeVisible = useEffectEvent(
    (nodeId: string, stageWidth: number) => {
      const node = reactFlow.getNodesBounds([nodeId]);
      if (!node.width || !stageWidth) return;

      const viewport = reactFlow.getViewport();
      const left = node.x * viewport.zoom + viewport.x;
      const minLeft = 16;
      const maxLeft = Math.max(
        minLeft,
        stageWidth - node.width * viewport.zoom - minLeft,
      );
      const nextLeft = Math.min(maxLeft, Math.max(minLeft, left));
      if (nextLeft !== left) {
        void reactFlow.setViewport({
          ...viewport,
          x: viewport.x + nextLeft - left,
        });
      }
    },
  );

  // 右侧面板缩窄画布时，平移出界的选中节点。
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (!inspectorDocked || !selectedNodeId || !stage) return;

    const keepSelectedNodeVisible = () =>
      keepNodeVisible(selectedNodeId, stage.clientWidth);
    keepSelectedNodeVisible();
    const observer = new ResizeObserver(keepSelectedNodeVisible);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [inspectorDocked, selectedNodeId]);

  const focusCanvasTarget = useEffectEvent(
    (target: WorkflowCanvasFocusTarget) => {
      let targetNodeId = target.nodeId;
      if (!targetNodeId && target.edgeId) {
        const edge = derived.edges.find(
          (e) =>
            e.id === target.edgeId || e.data?.canonicalEdgeId === target.edgeId,
        );
        targetNodeId = edge?.target;
      }
      if (!targetNodeId) return;

      const stage = stageRef.current;
      const node = derived.nodes.find((n) => n.id === targetNodeId);
      if (!node || !stage?.clientWidth || !stage.clientHeight) return;

      const zoom = Math.max(reactFlow.getZoom(), 0.9);
      void reactFlow.setViewport({
        x: stage.clientWidth / 2 - (node.position.x + 120) * zoom,
        y: stage.clientHeight / 2 - (node.position.y + 48) * zoom,
        zoom,
      });
    },
  );

  // 从其他页签切回时，等画布恢复尺寸再定位。
  useEffect(() => {
    if (!focusTarget) return;
    const frame = requestAnimationFrame(() => focusCanvasTarget(focusTarget));
    return () => cancelAnimationFrame(frame);
  }, [focusTarget]);

  // 画布键盘快捷键（输入框聚焦时自动退让）
  useEffect(() => {
    const container = stageRef.current;
    if (!container) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (shouldIgnoreCanvasShortcut(event.target)) {
        return;
      }
      const mod = event.metaKey || event.ctrlKey;
      const lower = event.key.toLowerCase();

      if (mod && lower === 's') {
        if (onSaveDraft) {
          event.preventDefault();
          onSaveDraft();
        }
        return;
      }
      if (mod && lower === 'z' && !event.shiftKey) {
        if (onUndo) {
          event.preventDefault();
          onUndo();
        }
        return;
      }
      if ((mod && lower === 'z' && event.shiftKey) || (mod && lower === 'y')) {
        if (onRedo) {
          event.preventDefault();
          onRedo();
        }
        return;
      }
      if (event.key === 'Delete' || event.key === 'Backspace') {
        if (selectedNodeId && selectedNodeId !== WORKFLOW_OUTPUT_NODE_ID) {
          event.preventDefault();
          handleDeleteNode(selectedNodeId);
          return;
        }
        if (selectedEdgeId) {
          const edge = derived.edges.find(
            (e) =>
              e.id === selectedEdgeId ||
              e.data?.canonicalEdgeId === selectedEdgeId,
          );
          if (edge) {
            event.preventDefault();
            handleDisconnectEdge(edge.source, edge.target);
          }
        }
      }
    };

    container.addEventListener('keydown', handleKeyDown);
    return () => container.removeEventListener('keydown', handleKeyDown);
  }, [
    derived.edges,
    handleDeleteNode,
    handleDisconnectEdge,
    onRedo,
    onSaveDraft,
    onUndo,
    selectedEdgeId,
    selectedNodeId,
  ]);

  const handleNodesChange = useCallback(
    (changes: NodeChangeset<WorkflowCanvasNode>) => {
      let nextSelection: string | null | undefined;
      let nextLayoutNodes: WorkflowEditorLayout['nodes'] | undefined;

      for (const change of changes) {
        if (change.type === 'position' && change.position && !change.dragging) {
          nextLayoutNodes ??= { ...derived.layout.nodes };
          nextLayoutNodes[change.id] = {
            ...nextLayoutNodes[change.id],
            x: clampLayoutCoord(change.position.x),
            y: clampLayoutCoord(change.position.y),
          };
        } else if (change.type === 'select' && change.selected) {
          nextSelection = change.id;
        } else if (
          change.type === 'select' &&
          change.id === selectedNodeId &&
          nextSelection === undefined
        ) {
          nextSelection = null;
        }
      }

      if (nextLayoutNodes) {
        const before = dragStartLayoutRef.current ?? derived.layout;
        dragStartLayoutRef.current = null;
        onCommitDragEnd({ ...derived.layout, nodes: nextLayoutNodes }, before);
      }

      if (nextSelection === null) {
        // React Flow 在通知拖动开始前先清除选中，等本次事件结束再判断。
        queueMicrotask(() => {
          if (!dragStartLayoutRef.current) onSelectNode(null);
        });
      } else if (nextSelection !== undefined) {
        onSelectNode(nextSelection);
      }
    },
    [derived.layout, onCommitDragEnd, onSelectNode, selectedNodeId],
  );

  const handleNodeDragStart = useCallback(() => {
    dragStartLayoutRef.current = derived.layout;
    if (
      selectedNodeId &&
      reactFlow.getNode(selectedNodeId)?.selected === false
    ) {
      reactFlow.updateNode(selectedNodeId, { selected: true });
    }
  }, [derived.layout, reactFlow, selectedNodeId]);

  const handleNodeDragStop = useCallback(() => {
    dragStartLayoutRef.current = null;
  }, []);

  const checkValidConnection = useCallback(
    (connection: Connection | WorkflowCanvasEdge): boolean => {
      if (!connection.source || !connection.target) return false;
      return canConnectNodes(
        draft,
        connection.source,
        connection.target,
        capabilities,
        { limits },
      ).ok;
    },
    [capabilities, draft, limits],
  );

  const handleConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      const res = connectEdgeInDraft(
        draft,
        derived.layout,
        connection.source,
        connection.target,
        capabilities,
        { limits },
      );
      if (!res.ok) {
        message.warning(res.message);
        return;
      }
      onApplyDraftAndLayout(res.draft, res.layout);
    },
    [
      capabilities,
      derived.layout,
      draft,
      limits,
      message,
      onApplyDraftAndLayout,
    ],
  );

  const { connectableTargetIds, connectableSourceIds } = useMemo(() => {
    const targetIds = new Set<string>();
    const sourceIds = new Set<string>();
    if (!connectingFrom) {
      return {
        connectableTargetIds: targetIds,
        connectableSourceIds: sourceIds,
      };
    }
    if (connectingFrom.handleType === 'source') {
      for (const node of draft.nodes) {
        if (
          canConnectNodes(draft, connectingFrom.nodeId, node.id, capabilities, {
            limits,
          }).ok
        ) {
          targetIds.add(node.id);
        }
      }
      if (
        canConnectNodes(
          draft,
          connectingFrom.nodeId,
          WORKFLOW_OUTPUT_NODE_ID,
          capabilities,
          { limits },
        ).ok
      ) {
        targetIds.add(WORKFLOW_OUTPUT_NODE_ID);
      }
    } else {
      for (const node of draft.nodes) {
        if (
          canConnectNodes(draft, node.id, connectingFrom.nodeId, capabilities, {
            limits,
          }).ok
        ) {
          sourceIds.add(node.id);
        }
      }
    }
    return {
      connectableTargetIds: targetIds,
      connectableSourceIds: sourceIds,
    };
  }, [capabilities, connectingFrom, draft, limits]);

  const handleConnectStart: OnConnectStart = useCallback((_event, params) => {
    if (params.nodeId && params.handleType) {
      setConnectingFrom({
        nodeId: params.nodeId,
        handleType: params.handleType,
      });
    }
  }, []);

  const handleConnectEnd: OnConnectEnd = useCallback(
    (event, connectionState) => {
      setConnectingFrom(null);
      if (connectionState.isValid) return;

      const fromNodeId = connectionState.fromNode?.id;
      const fromHandleType = connectionState.fromHandle?.type;
      if (!fromNodeId || !fromHandleType) return;

      const clientPoint = getClientPointFromEvent(event);
      let targetNodeId = connectionState.toNode?.id ?? null;
      if (!targetNodeId) {
        const eventEl =
          event.target instanceof Element
            ? event.target.closest<HTMLElement>('.react-flow__node')
            : null;
        const pointEl =
          typeof document !== 'undefined'
            ? document
                .elementFromPoint(clientPoint.x, clientPoint.y)
                ?.closest<HTMLElement>('.react-flow__node')
            : null;
        targetNodeId = (pointEl ?? eventEl)?.getAttribute('data-id') ?? null;
      }

      if (targetNodeId && targetNodeId !== fromNodeId) {
        const [sourceId, targetId] =
          fromHandleType === 'target'
            ? [targetNodeId, fromNodeId]
            : [fromNodeId, targetNodeId];
        const check = canConnectNodes(draft, sourceId, targetId, capabilities, {
          limits,
        });
        if (check.ok) {
          handleConnect({
            source: sourceId,
            target: targetId,
            sourceHandle: null,
            targetHandle: null,
          });
        } else {
          message.warning(check.message);
        }
        return;
      }

      if (
        fromHandleType !== 'source' ||
        fromNodeId === WORKFLOW_OUTPUT_NODE_ID
      ) {
        return;
      }

      const flowPosition = reactFlow.screenToFlowPosition(clientPoint);

      setPicker({
        open: true,
        mode: 'append',
        sourceId: fromNodeId,
        anchorPosition: { left: clientPoint.x + 8, top: clientPoint.y + 8 },
        flowPosition,
      });
    },
    [capabilities, draft, handleConnect, limits, message, reactFlow],
  );

  const handleDragOver = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (event.dataTransfer.types.includes(WORKFLOW_PALETTE_DRAG_MIME)) {
      event.preventDefault();
      event.dataTransfer.dropEffect = 'copy';
      setIsPaletteDragOver(true);
    }
  }, []);

  const handleDragLeave = useCallback((event: DragEvent<HTMLDivElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsPaletteDragOver(false);
    }
  }, []);

  const handleDrop = useCallback(
    (event: DragEvent<HTMLDivElement>) => {
      setIsPaletteDragOver(false);
      const kind = event.dataTransfer.getData(WORKFLOW_PALETTE_DRAG_MIME);
      if (!kind) return;
      event.preventDefault();

      const rawPosition = reactFlow.screenToFlowPosition({
        x: event.clientX,
        y: event.clientY,
      });
      const position = {
        x: rawPosition.x - 120,
        y: rawPosition.y - 36,
      };
      const res = addNodeToDraft(draft, derived.layout, kind, capabilities, {
        position,
        limits,
      });
      if (!res.ok) {
        message.warning(res.message);
        return;
      }
      onApplyDraftAndLayout(res.draft, res.layout);
      onSelectNode(res.addedNodeId);
    },
    [
      capabilities,
      derived.layout,
      draft,
      limits,
      message,
      onApplyDraftAndLayout,
      onSelectNode,
      reactFlow,
    ],
  );

  const handlePickerSelectKind = useCallback(
    (kind: WorkflowNodeKind) => {
      if (picker.mode === 'insert' && picker.targetId) {
        const res = insertNodeOnEdge(
          draft,
          derived.layout,
          { source: picker.sourceId, target: picker.targetId },
          kind,
          capabilities,
          { limits },
        );
        setPicker(CLOSED_PICKER);
        if (!res.ok) {
          message.warning(res.message);
          return;
        }
        onApplyDraftAndLayout(res.draft, res.layout);
        onSelectNode(res.insertedNodeId);
        return;
      }

      // 从端口追加下游：在同一编辑事务里原子创建节点 + 连线，保证一次撤销全部回退
      const addRes = addNodeToDraft(draft, derived.layout, kind, capabilities, {
        position: picker.flowPosition,
        limits,
      });
      if (!addRes.ok) {
        setPicker(CLOSED_PICKER);
        message.warning(addRes.message);
        return;
      }
      const connectRes = connectEdgeInDraft(
        addRes.draft,
        addRes.layout,
        picker.sourceId,
        addRes.addedNodeId,
        capabilities,
        { limits },
      );
      setPicker(CLOSED_PICKER);
      if (!connectRes.ok) {
        message.warning(connectRes.message);
        return;
      }
      onApplyDraftAndLayout(connectRes.draft, connectRes.layout);
      onSelectNode(addRes.addedNodeId);
    },
    [
      capabilities,
      derived.layout,
      draft,
      limits,
      message,
      onApplyDraftAndLayout,
      onSelectNode,
      picker,
    ],
  );

  const handlePickerConnectExistingNode = useCallback(
    (targetNodeId: string) => {
      if (!picker.sourceId) return;
      const connectRes = connectEdgeInDraft(
        draft,
        derived.layout,
        picker.sourceId,
        targetNodeId,
        capabilities,
        { limits },
      );
      setPicker(CLOSED_PICKER);
      if (!connectRes.ok) {
        message.warning(connectRes.message);
        return;
      }
      onApplyDraftAndLayout(connectRes.draft, connectRes.layout);
      onSelectNode(targetNodeId);
    },
    [
      capabilities,
      derived.layout,
      draft,
      limits,
      message,
      onApplyDraftAndLayout,
      onSelectNode,
      picker.sourceId,
    ],
  );

  const handlePickerConnectOutput = useCallback(() => {
    if (!picker.sourceId) return;
    const connectRes = connectEdgeInDraft(
      draft,
      derived.layout,
      picker.sourceId,
      WORKFLOW_OUTPUT_NODE_ID,
      capabilities,
      { limits },
    );
    setPicker(CLOSED_PICKER);
    if (!connectRes.ok) {
      message.warning(connectRes.message);
      return;
    }
    onApplyDraftAndLayout(connectRes.draft, connectRes.layout);
    onSelectNode(WORKFLOW_OUTPUT_NODE_ID);
  }, [
    capabilities,
    derived.layout,
    draft,
    limits,
    message,
    onApplyDraftAndLayout,
    onSelectNode,
    picker.sourceId,
  ]);

  const interactionValue = useMemo(
    () => ({
      hotSourceTitleMap,
      nodeDisplayNameMap,
      connectableTargetIds,
      connectableSourceIds,
      onQuickAppendFromNode: openQuickAppendPicker,
      onDeleteNode: handleDeleteNode,
      onRequestInsertOnEdge: openInsertEdgePicker,
      onDisconnectEdge: handleDisconnectEdge,
    }),
    [
      connectableSourceIds,
      connectableTargetIds,
      handleDeleteNode,
      handleDisconnectEdge,
      hotSourceTitleMap,
      nodeDisplayNameMap,
      openInsertEdgePicker,
      openQuickAppendPicker,
    ],
  );

  return (
    <WorkflowCanvasInteractionContext.Provider value={interactionValue}>
      <div
        ref={stageRef}
        className={`wf-canvas-stage${isPaletteDragOver ? ' is-drop-active' : ''}`}
        tabIndex={0}
        aria-label="工作流可视化画布"
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
      >
        <ReactFlow<WorkflowCanvasNode, WorkflowCanvasEdge>
          defaultNodes={initialNodes}
          edges={displayEdges}
          nodeTypes={NODE_TYPES}
          edgeTypes={EDGE_TYPES}
          fitView={!layout}
          minZoom={0.25}
          maxZoom={2}
          deleteKeyCode={null}
          selectNodesOnDrag={false}
          connectionRadius={32}
          isValidConnection={checkValidConnection}
          onNodesChange={handleNodesChange}
          onNodeDragStart={handleNodeDragStart}
          onNodeDragStop={handleNodeDragStop}
          onNodeClick={(_event, node) => {
            onSelectEdge(null);
            onSelectNode(node.id);
          }}
          onEdgeClick={(_event, edge) => {
            onSelectNode(null);
            onSelectEdge(edge.data?.canonicalEdgeId ?? edge.id);
          }}
          onPaneClick={() => {
            onSelectNode(null);
            onSelectEdge(null);
          }}
          onConnectStart={handleConnectStart}
          onConnect={handleConnect}
          onConnectEnd={handleConnectEnd}
        >
          <Background variant={BackgroundVariant.Dots} gap={18} size={1.2} />
          <Controls showInteractive={false} />
          <MiniMap
            pannable
            zoomable
            nodeColor={(node) => {
              if (node.id === WORKFLOW_OUTPUT_NODE_ID) return '#0f766e';
              const data = (node as WorkflowCanvasBusinessNode).data;
              if (data?.issues?.length) return '#dc2626';
              if (data?.category === 'ai') return '#7c3aed';
              return '#2563eb';
            }}
          />
        </ReactFlow>

        {isPaletteDragOver ? (
          <div className="wf-canvas-drop-hint" aria-hidden="true">
            松开鼠标添加到此处
          </div>
        ) : null}

        <WorkflowNodePicker
          open={picker.open}
          mode={picker.mode}
          draft={draft}
          capabilities={capabilities}
          limits={limits}
          sourceId={picker.sourceId}
          targetId={picker.targetId}
          anchorPosition={picker.anchorPosition}
          nodeDisplayNameMap={nodeDisplayNameMap}
          onSelectKind={handlePickerSelectKind}
          onConnectExistingNode={handlePickerConnectExistingNode}
          onConnectOutput={handlePickerConnectOutput}
          onClose={() => setPicker(CLOSED_PICKER)}
        />
      </div>
    </WorkflowCanvasInteractionContext.Provider>
  );
}

export function WorkflowCanvas(props: WorkflowCanvasProps) {
  return (
    <ReactFlowProvider>
      <WorkflowCanvasInner {...props} />
    </ReactFlowProvider>
  );
}

export interface WorkflowCanvasWorkspaceProps {
  viewMode: WorkflowEditorViewMode;
  onChangeViewMode: (mode: WorkflowEditorViewMode) => void;
  draft: WorkflowEditorDraft;
  layout: WorkflowEditorLayout | null;
  capabilities: readonly WorkflowNodeCapabilityInfo[];
  limits?: Partial<WorkflowGraphLimits>;
  issues: readonly WorkflowValidationIssue[];
  hotSourceTitleMap: ReadonlyMap<string, string>;
  hasPendingEditorDraft: boolean;
  savingDraft: boolean;
  savingLayout: boolean;
  layoutDirty: boolean;
  canUndo: boolean;
  canRedo: boolean;
  selectedNodeId: string | null;
  selectedEdgeId: string | null;
  focusTarget?: WorkflowCanvasFocusTarget | null;
  onSelectNode: (nodeId: string | null) => void;
  onSelectEdge: (edgeId: string | null) => void;
  onApplyDraftAndLayout: (
    nextDraft: WorkflowEditorDraft,
    nextLayout: WorkflowEditorLayout,
    opts?: { recordHistory?: boolean; mergeKey?: string },
  ) => void;
  onCommitDragEnd: (
    nextLayout: WorkflowEditorLayout,
    snapshotBeforeDrag?: WorkflowEditorLayout,
  ) => void;
  onUndo: () => void;
  onRedo: () => void;
  onAutoLayout: () => void;
  onSaveDraft: () => void;
  onRunPreview?: () => void;
  onSaveVersion?: () => void;
  onResetPendingDraft?: () => void;
  onOpenSettings?: () => void;
  previewRunning?: boolean;
  canvasPreview?: WorkflowCanvasProps['canvasPreview'];
  publishing?: boolean;
  inspectorOpen: boolean;
  onInspectorOpenChange: (open: boolean) => void;
  inspectorPanel?: ReactNode;
  auxiliaryView: ReactNode;
  debugControl: ReactNode;
}

export function WorkflowCanvasWorkspace({
  viewMode,
  onChangeViewMode,
  draft,
  layout,
  capabilities,
  limits,
  issues,
  hotSourceTitleMap,
  hasPendingEditorDraft,
  savingDraft,
  savingLayout,
  layoutDirty,
  canUndo,
  canRedo,
  selectedNodeId,
  selectedEdgeId,
  focusTarget,
  onSelectNode,
  onSelectEdge,
  onApplyDraftAndLayout,
  onCommitDragEnd,
  onUndo,
  onRedo,
  onAutoLayout,
  onSaveDraft,
  onRunPreview,
  onSaveVersion,
  onResetPendingDraft,
  onOpenSettings,
  previewRunning,
  canvasPreview,
  publishing,
  inspectorOpen,
  onInspectorOpenChange,
  inspectorPanel,
  auxiliaryView,
  debugControl,
}: WorkflowCanvasWorkspaceProps) {
  const { message } = AntdApp.useApp();
  const [paletteCollapsed, setPaletteCollapsed] = useState(false);
  const [paletteDrawerOpen, setPaletteDrawerOpen] = useState(false);
  const [isCompactViewport, setIsCompactViewport] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false,
  );
  const inspectorId = useId();
  const inspectorButtonRef = useRef<HTMLButtonElement>(null);
  const isGraphView = viewMode === 'canvas' || viewMode === 'list';
  const hasInspector = Boolean(selectedNodeId && inspectorPanel);
  const inspectorVisible = isGraphView && hasInspector && inspectorOpen;
  const inspectorTitle =
    selectedNodeId === WORKFLOW_OUTPUT_NODE_ID ? '输出属性' : '节点属性';
  const sidebarPaletteMode = resolveWorkflowPaletteInteractionMode({
    viewMode,
    isCompactViewport,
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onResize = () => setIsCompactViewport(window.innerWidth < 1024);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const handleAddNode = useCallback(
    (kind: WorkflowNodeKind) => {
      const res = addNodeToDraft(draft, layout, kind, capabilities, { limits });
      if (!res.ok) {
        message.warning(res.message);
        return;
      }
      onApplyDraftAndLayout(res.draft, res.layout);
      onSelectNode(res.addedNodeId);
      setPaletteDrawerOpen(false);
    },
    [
      capabilities,
      draft,
      layout,
      limits,
      message,
      onApplyDraftAndLayout,
      onSelectNode,
    ],
  );

  const handleListConnectEdge = useCallback(
    (sourceId: string, targetId: string) => {
      const res = connectEdgeInDraft(
        draft,
        layout,
        sourceId,
        targetId,
        capabilities,
        { limits },
      );
      if (!res.ok) {
        message.warning(res.message);
        return;
      }
      onApplyDraftAndLayout(res.draft, res.layout);
    },
    [capabilities, draft, layout, limits, message, onApplyDraftAndLayout],
  );

  const handleListDisconnectEdge = useCallback(
    (sourceId: string, targetId: string) => {
      const res = disconnectEdgeInDraft(
        draft,
        layout,
        sourceId,
        targetId,
        limits,
      );
      if (!res.ok) {
        message.warning(res.message);
        return;
      }
      onApplyDraftAndLayout(res.draft, res.layout);
    },
    [draft, layout, limits, message, onApplyDraftAndLayout],
  );

  const handleListInsertNodeOnEdge = useCallback(
    (edge: { source: string; target: string }, kind: WorkflowNodeKind) => {
      const res = insertNodeOnEdge(draft, layout, edge, kind, capabilities, {
        limits,
      });
      if (!res.ok) {
        message.warning(res.message);
        return;
      }
      onApplyDraftAndLayout(res.draft, res.layout);
      onSelectNode(res.insertedNodeId);
    },
    [
      capabilities,
      draft,
      layout,
      limits,
      message,
      onApplyDraftAndLayout,
      onSelectNode,
    ],
  );

  const handleListDeleteNode = useCallback(
    (nodeId: string) => {
      const res = deleteNodeFromDraft(draft, layout, nodeId, limits);
      if (!res.ok) {
        message.warning(res.message);
        return;
      }
      onApplyDraftAndLayout(res.draft, res.layout);
      if (selectedNodeId === nodeId) {
        onSelectNode(null);
      }
    },
    [
      draft,
      layout,
      limits,
      message,
      onApplyDraftAndLayout,
      onSelectNode,
      selectedNodeId,
    ],
  );

  return (
    <section className="wf-workspace" aria-label="工作流可视化编排工作台">
      <WorkflowCanvasToolbar
        hasPendingEditorDraft={hasPendingEditorDraft}
        savingDraft={savingDraft}
        savingLayout={savingLayout}
        layoutDirty={layoutDirty}
        canUndo={canUndo}
        canRedo={canRedo}
        viewMode={viewMode}
        onChangeViewMode={onChangeViewMode}
        onOpenPaletteDrawer={
          isCompactViewport && isGraphView
            ? () => setPaletteDrawerOpen(true)
            : undefined
        }
        inspectorToggle={
          isGraphView &&
          hasInspector && (
            <Button
              ref={inspectorButtonRef}
              size="small"
              icon={<SlidersOutlined />}
              aria-expanded={inspectorVisible}
              aria-controls={inspectorId}
              onClick={() => onInspectorOpenChange(!inspectorVisible)}
            >
              {inspectorVisible ? '收起属性' : '展开属性'}
            </Button>
          )
        }
        onOpenSettings={onOpenSettings}
        onUndo={onUndo}
        onRedo={onRedo}
        onAutoLayout={isGraphView ? onAutoLayout : undefined}
        onSaveDraft={onSaveDraft}
        debugControl={debugControl}
        onRunPreview={onRunPreview}
        onSaveVersion={onSaveVersion}
        onResetPendingDraft={onResetPendingDraft}
        previewRunning={previewRunning}
        publishing={publishing}
      />

      <div className="wf-workspace-body">
        <div className="wf-workspace-main" inert={!isGraphView}>
          <WorkflowNodePalette
            draft={draft}
            capabilities={capabilities}
            limits={limits}
            collapsed={paletteCollapsed}
            interactionMode={sidebarPaletteMode}
            onToggleCollapse={() => setPaletteCollapsed((prev) => !prev)}
            onAddNode={
              sidebarPaletteMode === 'click' ? handleAddNode : undefined
            }
          />

          <div className="wf-canvas-views">
            <div className="wf-canvas-view" inert={viewMode !== 'canvas'}>
              <WorkflowCanvas
                draft={draft}
                layout={layout}
                capabilities={capabilities}
                limits={limits}
                issues={issues}
                hotSourceTitleMap={hotSourceTitleMap}
                selectedNodeId={selectedNodeId}
                selectedEdgeId={selectedEdgeId}
                canvasPreview={canvasPreview}
                inspectorDocked={
                  viewMode === 'canvas' &&
                  inspectorVisible &&
                  !isCompactViewport
                }
                focusTarget={focusTarget}
                onSelectNode={onSelectNode}
                onSelectEdge={onSelectEdge}
                onApplyDraftAndLayout={onApplyDraftAndLayout}
                onCommitDragEnd={onCommitDragEnd}
                onUndo={onUndo}
                onRedo={onRedo}
                onSaveDraft={onSaveDraft}
              />
            </div>

            {viewMode === 'list' && (
              <WorkflowCanvasListAssist
                draft={draft}
                layout={layout}
                capabilities={capabilities}
                limits={limits}
                issues={issues}
                hotSourceTitleMap={hotSourceTitleMap}
                selectedNodeId={selectedNodeId}
                onSelectNode={onSelectNode}
                onAddNode={handleAddNode}
                onConnectEdge={handleListConnectEdge}
                onDisconnectEdge={handleListDisconnectEdge}
                onInsertNodeOnEdge={handleListInsertNodeOnEdge}
                onDeleteNode={handleListDeleteNode}
              />
            )}
          </div>

          {hasInspector && !isCompactViewport && (
            <aside
              id={inspectorId}
              className="wf-inspector-slot"
              aria-label={inspectorTitle}
              hidden={!inspectorVisible}
            >
              <header className="wf-inspector-bar">
                <strong>{inspectorTitle}</strong>
                <Button
                  type="text"
                  size="small"
                  icon={<CloseOutlined />}
                  aria-label="收起属性面板"
                  title="收起属性面板"
                  onClick={() => {
                    onInspectorOpenChange(false);
                    inspectorButtonRef.current?.focus();
                  }}
                />
              </header>
              <div className="wf-inspector-scroll" key={selectedNodeId}>
                {inspectorPanel}
              </div>
            </aside>
          )}
        </div>

        <section
          className="wf-workspace-spec"
          aria-label={viewMode === 'json' ? 'JSON 定义' : '辅助表单'}
          hidden={isGraphView}
        >
          {auxiliaryView}
        </section>
      </div>

      <Drawer
        title="节点库"
        placement="left"
        size="min(280px, 100vw)"
        open={isCompactViewport && isGraphView && paletteDrawerOpen}
        onClose={() => setPaletteDrawerOpen(false)}
        styles={{ body: { padding: 0 } }}
        classNames={{ body: 'wf-palette-drawer' }}
      >
        <WorkflowNodePalette
          draft={draft}
          capabilities={capabilities}
          limits={limits}
          interactionMode="click"
          onAddNode={handleAddNode}
        />
      </Drawer>

      {hasInspector && isCompactViewport && (
        <Drawer
          title={inspectorTitle}
          placement="right"
          size="min(384px, 100vw)"
          open={inspectorVisible}
          closable={{ placement: 'end', 'aria-label': '收起属性面板' }}
          onClose={() => onInspectorOpenChange(false)}
          styles={{ body: { padding: 0 } }}
        >
          <div id={inspectorId} key={selectedNodeId}>
            {inspectorPanel}
          </div>
        </Drawer>
      )}
    </section>
  );
}
