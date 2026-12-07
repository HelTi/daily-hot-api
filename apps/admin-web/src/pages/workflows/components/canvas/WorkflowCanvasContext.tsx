import { createContext, useContext } from 'react';
import type { WorkflowNodeKind } from '@contracts';

export interface WorkflowCanvasInteractionContextValue {
  hotSourceTitleMap: ReadonlyMap<string, string>;
  nodeDisplayNameMap: ReadonlyMap<string, string>;
  connectableTargetIds: ReadonlySet<string>;
  connectableSourceIds: ReadonlySet<string>;
  onQuickAppendFromNode: (
    sourceNodeId: string,
    anchorElement?: HTMLElement | null,
  ) => void;
  onDeleteNode: (nodeId: string) => void;
  onRequestInsertOnEdge: (
    edge: { id: string; source: string; target: string },
    anchorElement?: HTMLElement | null,
  ) => void;
  onDisconnectEdge: (sourceId: string, targetId: string) => void;
}

const DEFAULT_CONTEXT_VALUE: WorkflowCanvasInteractionContextValue = {
  hotSourceTitleMap: new Map(),
  nodeDisplayNameMap: new Map(),
  connectableTargetIds: new Set(),
  connectableSourceIds: new Set(),
  onQuickAppendFromNode: () => undefined,
  onDeleteNode: () => undefined,
  onRequestInsertOnEdge: () => undefined,
  onDisconnectEdge: () => undefined,
};

export const WorkflowCanvasInteractionContext =
  createContext<WorkflowCanvasInteractionContextValue>(DEFAULT_CONTEXT_VALUE);

export function useWorkflowCanvasInteraction(): WorkflowCanvasInteractionContextValue {
  return useContext(WorkflowCanvasInteractionContext);
}

/** 根据节点类型或分类返回简洁文本图标标识或语义键，供卡片与面板共用。 */
export function resolveNodeIconKey(
  kind: WorkflowNodeKind | (string & {}),
): WorkflowNodeKind | 'unknown' {
  switch (kind) {
    case 'web.search':
    case 'official.read':
    case 'hot.list':
    case 'history.read':
    case 'evidence.select':
    case 'ai.extract':
    case 'rows.select':
      return kind as WorkflowNodeKind;
    default:
      return 'unknown';
  }
}
