import { memo } from 'react';
import { CloseOutlined, PlusOutlined } from '@ant-design/icons';
import {
  BaseEdge,
  EdgeLabelRenderer,
  getBezierPath,
  type EdgeProps,
} from '@xyflow/react';
import type { WorkflowCanvasEdge } from '../../utils/workflowGraphAdapter';
import { useWorkflowCanvasInteraction } from './WorkflowCanvasContext';

export const WorkflowEdge = memo(function WorkflowEdge({
  id,
  source,
  target,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  data,
  selected,
  markerEnd,
}: EdgeProps<WorkflowCanvasEdge>) {
  const { onRequestInsertOnEdge, onDisconnectEdge } =
    useWorkflowCanvasInteraction();

  const [edgePath, labelX, labelY] = getBezierPath({
    sourceX,
    sourceY,
    sourcePosition,
    targetX,
    targetY,
    targetPosition,
  });

  const hasIssue = (data?.issues?.length ?? 0) > 0;
  const transfer = hasIssue ? undefined : data?.transfer;
  const stroke = hasIssue
    ? '#dc2626'
    : selected
      ? '#2563eb'
      : transfer === 'active'
        ? '#93c5fd'
        : data?.isOutputEdge
          ? '#0f766e'
          : '#94a3b8';

  const labelContainerClass = [
    'wf-edge-label-wrap',
    'nodrag',
    'nopan',
    selected ? 'is-selected' : '',
    hasIssue ? 'is-error' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <>
      <BaseEdge
        id={id}
        path={edgePath}
        markerEnd={markerEnd}
        interactionWidth={22}
        style={{
          stroke,
          strokeWidth: selected || hasIssue ? 2.5 : 1.75,
        }}
      />
      {transfer && (
        <path
          className={`wf-edge-flow is-${transfer}`}
          d={edgePath}
          pathLength={100}
          aria-hidden="true"
        />
      )}
      <EdgeLabelRenderer>
        <div
          className={labelContainerClass}
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px,${labelY}px)`,
          }}
        >
          <button
            type="button"
            className="wf-edge-btn wf-edge-insert-btn"
            aria-label={`在连线 ${source} 到 ${target} 中间插入节点`}
            title="在此连线上插入节点"
            onClick={(event) => {
              event.stopPropagation();
              onRequestInsertOnEdge(
                { id, source, target },
                event.currentTarget,
              );
            }}
          >
            <PlusOutlined />
          </button>
          <button
            type="button"
            className="wf-edge-btn wf-edge-delete-btn"
            aria-label={`断开连线 ${source} 到 ${target}`}
            title="断开此连线"
            onClick={(event) => {
              event.stopPropagation();
              onDisconnectEdge(source, target);
            }}
          >
            <CloseOutlined />
          </button>
        </div>
      </EdgeLabelRenderer>
    </>
  );
});
