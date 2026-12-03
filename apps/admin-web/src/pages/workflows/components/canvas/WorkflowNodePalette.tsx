import { useMemo } from 'react';
import {
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { Button, Collapse, Tooltip, Typography } from 'antd';
import type {
  WorkflowEditorDraft,
  WorkflowNodeCapabilityInfo,
  WorkflowNodeKind,
} from '@contracts';
import type { WorkflowGraphLimits } from '../../utils/workflowGraphOperations';
import { WorkflowKindIcon } from './WorkflowNodeCard';
import {
  WORKFLOW_PORT_LABELS,
  getNodeAddDisabledReason,
  groupCapabilitiesByCategory,
} from './workflowCanvasHelpers';

export const WORKFLOW_PALETTE_DRAG_MIME = 'application/x-workflow-node-kind';

export interface WorkflowNodePaletteProps {
  draft: WorkflowEditorDraft | null;
  capabilities: readonly WorkflowNodeCapabilityInfo[];
  limits?: Partial<WorkflowGraphLimits>;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onAddNode: (kind: WorkflowNodeKind) => void;
}

export function WorkflowNodePalette({
  draft,
  capabilities,
  limits,
  collapsed = false,
  onToggleCollapse,
  onAddNode,
}: WorkflowNodePaletteProps) {
  const maxNodes = limits?.maxNodes ?? 16;
  const nodeCount = draft?.nodes.length ?? 0;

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

      <div className="wf-palette-hint">点击添加，或拖入右侧点阵画布</div>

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

                  return (
                    <button
                      key={cap.kind}
                      type="button"
                      className={`wf-palette-item ${isDisabled ? 'is-disabled' : ''}`}
                      draggable={!isDisabled}
                      disabled={isDisabled}
                      aria-label={`添加 ${cap.label} 节点${disabledReason ? `（已禁用：${disabledReason}）` : ''}`}
                      title={disabledReason ?? `点击添加或拖拽「${cap.label}」`}
                      onDragStart={(event) => {
                        if (isDisabled) return;
                        event.dataTransfer.setData(
                          WORKFLOW_PALETTE_DRAG_MIME,
                          cap.kind,
                        );
                        event.dataTransfer.effectAllowed = 'copy';
                      }}
                      onClick={() => {
                        if (!isDisabled) {
                          onAddNode(cap.kind);
                        }
                      }}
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
                          {cap.minInputs === 0
                            ? `无输入 → ${WORKFLOW_PORT_LABELS[cap.outputPort]}`
                            : `${cap.acceptedInputPorts.map((p) => WORKFLOW_PORT_LABELS[p]).join('/')} → ${WORKFLOW_PORT_LABELS[cap.outputPort]}`}
                        </span>
                      </span>
                      <span className="wf-palette-item-add" aria-hidden="true">
                        <PlusOutlined />
                      </span>
                    </button>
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
