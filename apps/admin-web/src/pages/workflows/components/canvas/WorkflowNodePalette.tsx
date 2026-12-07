import { useMemo, useState } from 'react';
import {
  HolderOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { Button, Collapse, Popover, Tooltip, Typography } from 'antd';
import type {
  WorkflowEditorDraft,
  WorkflowNodeCapabilityInfo,
  WorkflowNodeKind,
} from '@contracts';
import type { WorkflowGraphLimits } from '../../utils/workflowGraphOperations';
import { WorkflowKindIcon } from './WorkflowKindIcon';
import {
  WORKFLOW_PORT_LABELS,
  type WorkflowPaletteInteractionMode,
  getNodeAddDisabledReason,
  groupCapabilitiesByCategory,
} from './workflowCanvasHelpers';

export const WORKFLOW_PALETTE_DRAG_MIME = 'application/x-workflow-node-kind';

export interface WorkflowNodePaletteProps {
  draft: WorkflowEditorDraft | null;
  capabilities: readonly WorkflowNodeCapabilityInfo[];
  limits?: Partial<WorkflowGraphLimits>;
  collapsed?: boolean;
  interactionMode?: WorkflowPaletteInteractionMode;
  onToggleCollapse?: () => void;
  onAddNode?: (kind: WorkflowNodeKind) => void;
}

export function WorkflowNodePalette({
  draft,
  capabilities,
  limits,
  collapsed = false,
  interactionMode = 'drag',
  onToggleCollapse,
  onAddNode,
}: WorkflowNodePaletteProps) {
  const maxNodes = limits?.maxNodes ?? 16;
  const nodeCount = draft?.nodes.length ?? 0;
  const isDragMode = interactionMode === 'drag';
  const [draggingKind, setDraggingKind] = useState<string | null>(null);
  const [hoveredKind, setHoveredKind] = useState<string | null>(null);

  const groups = useMemo(
    () => groupCapabilitiesByCategory(capabilities),
    [capabilities],
  );

  if (collapsed) {
    return (
      <aside className="wf-palette is-collapsed" aria-label="节点库（已折叠）">
        <Tooltip title="展开节点库" placement="right">
          <Button
            type="text"
            icon={<MenuUnfoldOutlined />}
            aria-label="展开节点库"
            onClick={onToggleCollapse}
          />
        </Tooltip>
      </aside>
    );
  }

  return (
    <aside className="wf-palette" aria-label="可用节点库">
      <div className="wf-palette-header">
        <div>
          <Typography.Text strong>节点库</Typography.Text>
          <div className="wf-palette-quota">
            节点 {nodeCount} / {maxNodes}
          </div>
        </div>
        {onToggleCollapse ? (
          <Tooltip title="折叠节点库">
            <Button
              type="text"
              size="small"
              icon={<MenuFoldOutlined />}
              aria-label="折叠节点库"
              onClick={onToggleCollapse}
            />
          </Tooltip>
        ) : null}
      </div>

      <div className="wf-palette-hint">
        {isDragMode ? '按住节点拖入右侧画布' : '点击右侧「+」按钮添加到流程'}
      </div>

      <div className="wf-palette-body">
        <Collapse
          ghost
          size="small"
          defaultActiveKey={groups.map((g) => g.category)}
          items={groups.map((group) => ({
            key: group.category,
            label: (
              <span className="wf-palette-group-label">{group.label}</span>
            ),
            children: (
              <div className="wf-palette-items">
                {group.items.map((cap) => {
                  const disabledReason = getNodeAddDisabledReason(
                    draft,
                    cap.kind,
                    capabilities,
                    limits,
                  );
                  const isDisabled = Boolean(disabledReason);
                  const portSummary =
                    cap.minInputs === 0
                      ? `无输入 → ${WORKFLOW_PORT_LABELS[cap.outputPort]}`
                      : `${cap.acceptedInputPorts.map((p) => WORKFLOW_PORT_LABELS[p]).join('/')} → ${WORKFLOW_PORT_LABELS[cap.outputPort]}`;

                  const itemClassName = [
                    'wf-palette-item',
                    isDragMode ? 'is-draggable' : '',
                    isDisabled ? 'is-disabled' : '',
                    isDragMode && draggingKind === cap.kind
                      ? 'is-dragging'
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' ');

                  const cardNode = (
                    <div
                      key={isDragMode ? undefined : cap.kind}
                      className={itemClassName}
                      draggable={isDragMode && !isDisabled}
                      aria-disabled={isDisabled || undefined}
                      aria-label={
                        isDragMode
                          ? `拖拽「${cap.label}」节点到画布${disabledReason ? `（已禁用：${disabledReason}）` : ''}`
                          : undefined
                      }
                      title={
                        !isDragMode
                          ? (disabledReason ?? cap.description)
                          : undefined
                      }
                      onDragStart={
                        isDragMode
                          ? (event) => {
                              if (isDisabled) {
                                event.preventDefault();
                                return;
                              }
                              event.dataTransfer.setData(
                                WORKFLOW_PALETTE_DRAG_MIME,
                                cap.kind,
                              );
                              event.dataTransfer.effectAllowed = 'copy';
                              setDraggingKind(cap.kind);
                              setHoveredKind(null);
                            }
                          : undefined
                      }
                      onDragEnd={
                        isDragMode
                          ? () => {
                              setDraggingKind(null);
                            }
                          : undefined
                      }
                    >
                      <span className="wf-palette-item-icon" aria-hidden="true">
                        <WorkflowKindIcon kind={cap.kind} />
                      </span>
                      <span className="wf-palette-item-main">
                        <span className="wf-palette-item-title">
                          {cap.label}
                        </span>
                        <span className="wf-palette-item-desc">
                          {disabledReason ?? cap.description}
                        </span>
                        <span className="wf-palette-item-port">
                          {portSummary}
                        </span>
                      </span>
                      {isDragMode ? (
                        <span
                          className="wf-palette-item-drag-handle"
                          aria-hidden="true"
                        >
                          <HolderOutlined />
                        </span>
                      ) : (
                        <Button
                          type="default"
                          size="small"
                          className="wf-palette-item-add-btn"
                          icon={<PlusOutlined />}
                          disabled={isDisabled}
                          aria-label={`添加「${cap.label}」节点${disabledReason ? `（已禁用：${disabledReason}）` : ''}`}
                          title={disabledReason ?? `添加「${cap.label}」节点`}
                          onClick={() => {
                            if (!isDisabled) {
                              onAddNode?.(cap.kind);
                            }
                          }}
                        />
                      )}
                    </div>
                  );

                  if (!isDragMode) {
                    return cardNode;
                  }

                  return (
                    <Popover
                      key={cap.kind}
                      placement="right"
                      mouseEnterDelay={0.35}
                      open={hoveredKind === cap.kind && draggingKind === null}
                      onOpenChange={(nextOpen) => {
                        setHoveredKind((prev) =>
                          nextOpen ? cap.kind : prev === cap.kind ? null : prev,
                        );
                      }}
                      content={
                        <div className="wf-palette-popover">
                          <div className="wf-palette-popover-head">
                            <strong>{cap.label}</strong>
                            <code>{cap.kind}</code>
                          </div>
                          <div className="wf-palette-popover-desc">
                            {cap.description}
                          </div>
                          <div className="wf-palette-popover-meta">
                            端口：{portSummary}
                          </div>
                          <div
                            className={`wf-palette-popover-tip${isDisabled ? ' is-disabled' : ''}`}
                          >
                            {disabledReason ?? '按住拖入右侧画布'}
                          </div>
                        </div>
                      }
                    >
                      {cardNode}
                    </Popover>
                  );
                })}
              </div>
            ),
          }))}
        />
      </div>
    </aside>
  );
}
