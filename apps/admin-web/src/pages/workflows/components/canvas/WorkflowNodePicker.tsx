import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CloseOutlined,
  ExportOutlined,
  SearchOutlined,
} from '@ant-design/icons';
import { Button, Empty, Input, Tag, Typography, type InputRef } from 'antd';
import type {
  WorkflowEditorDraft,
  WorkflowNodeCapabilityInfo,
  WorkflowNodeKind,
} from '@contracts';
import { WORKFLOW_OUTPUT_NODE_ID } from '../../utils/workflowGraphAdapter';
import {
  type WorkflowGraphLimits,
  canConnectNodes,
  listCompatibleNodeKindsForAppend,
  listCompatibleNodeKindsForEdgeInsert,
  listConnectableExistingTargetNodes,
} from '../../utils/workflowGraphOperations';
import { WorkflowKindIcon } from './WorkflowKindIcon';
import {
  WORKFLOW_CATEGORY_META,
  WORKFLOW_PORT_LABELS,
} from './workflowCanvasHelpers';

export interface WorkflowNodePickerProps {
  open: boolean;
  mode: 'append' | 'insert';
  draft: WorkflowEditorDraft;
  capabilities: readonly WorkflowNodeCapabilityInfo[];
  limits?: Partial<WorkflowGraphLimits>;
  sourceId: string;
  targetId?: string;
  anchorPosition?: { left: number; top: number } | null;
  nodeDisplayNameMap?: ReadonlyMap<string, string>;
  onSelectKind: (kind: WorkflowNodeKind) => void;
  onConnectExistingNode?: (targetNodeId: string) => void;
  onConnectOutput?: () => void;
  onClose: () => void;
}

export function WorkflowNodePicker({
  open,
  mode,
  draft,
  capabilities,
  limits,
  sourceId,
  targetId,
  anchorPosition,
  nodeDisplayNameMap,
  onSelectKind,
  onConnectExistingNode,
  onConnectOutput,
  onClose,
}: WorkflowNodePickerProps) {
  const [keyword, setKeyword] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const searchInputRef = useRef<InputRef>(null);

  const capByKind = useMemo(
    () => new Map(capabilities.map((cap) => [cap.kind as string, cap])),
    [capabilities],
  );

  const existingTargets = useMemo(() => {
    if (!open || mode !== 'append' || !sourceId || !onConnectExistingNode) {
      return [];
    }
    return listConnectableExistingTargetNodes(
      draft,
      sourceId,
      capabilities,
      limits,
    );
  }, [
    capabilities,
    draft,
    limits,
    mode,
    onConnectExistingNode,
    open,
    sourceId,
  ]);

  const candidates = useMemo(() => {
    if (!open || !sourceId) return [];
    if (mode === 'insert' && targetId) {
      return listCompatibleNodeKindsForEdgeInsert(
        draft,
        { source: sourceId, target: targetId },
        capabilities,
        limits,
      );
    }
    return listCompatibleNodeKindsForAppend(
      draft,
      sourceId,
      capabilities,
      limits,
    );
  }, [capabilities, draft, limits, mode, open, sourceId, targetId]);

  const canConnectToOutput = useMemo(() => {
    if (!open || mode !== 'append' || !onConnectOutput) return false;
    return canConnectNodes(
      draft,
      sourceId,
      WORKFLOW_OUTPUT_NODE_ID,
      capabilities,
      { limits },
    ).ok;
  }, [capabilities, draft, limits, mode, onConnectOutput, open, sourceId]);

  const filteredExistingTargets = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return existingTargets;
    return existingTargets.filter((node) => {
      const cap = capByKind.get(node.kind);
      const displayName =
        nodeDisplayNameMap?.get(node.id) ?? cap?.label ?? node.kind;
      return (
        displayName.toLowerCase().includes(q) ||
        node.id.toLowerCase().includes(q) ||
        node.kind.toLowerCase().includes(q) ||
        (cap?.label.toLowerCase().includes(q) ?? false) ||
        (cap?.description.toLowerCase().includes(q) ?? false)
      );
    });
  }, [capByKind, existingTargets, keyword, nodeDisplayNameMap]);

  const filtered = useMemo(() => {
    const q = keyword.trim().toLowerCase();
    if (!q) return candidates;
    return candidates.filter(
      (cap) =>
        cap.label.toLowerCase().includes(q) ||
        cap.kind.toLowerCase().includes(q) ||
        cap.description.toLowerCase().includes(q),
    );
  }, [candidates, keyword]);

  const totalActionCount =
    filteredExistingTargets.length +
    filtered.length +
    (canConnectToOutput ? 1 : 0);

  useEffect(() => {
    if (!open) return;
    setKeyword('');
    setActiveIndex(0);
    const timer = window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 10);
    return () => window.clearTimeout(timer);
  }, [open, sourceId, targetId, mode]);

  useEffect(() => {
    if (activeIndex >= totalActionCount && totalActionCount > 0) {
      setActiveIndex(0);
    }
  }, [activeIndex, totalActionCount]);

  if (!open) return null;

  const isNarrowViewport =
    typeof window !== 'undefined' ? window.innerWidth < 640 : false;
  const useAnchoredBox = Boolean(anchorPosition) && !isNarrowViewport;

  const clampedLeft =
    useAnchoredBox && anchorPosition && typeof window !== 'undefined'
      ? Math.max(12, Math.min(anchorPosition.left, window.innerWidth - 336))
      : undefined;
  const clampedTop =
    useAnchoredBox && anchorPosition && typeof window !== 'undefined'
      ? Math.max(12, Math.min(anchorPosition.top, window.innerHeight - 360))
      : undefined;

  const handleSelectAtIndex = (index: number) => {
    if (index < filteredExistingTargets.length) {
      onConnectExistingNode?.(filteredExistingTargets[index].id);
      return;
    }
    const candidateIndex = index - filteredExistingTargets.length;
    if (candidateIndex < filtered.length) {
      onSelectKind(filtered[candidateIndex].kind);
      return;
    }
    if (
      canConnectToOutput &&
      candidateIndex === filtered.length &&
      onConnectOutput
    ) {
      onConnectOutput();
    }
  };

  const title =
    mode === 'insert'
      ? '在当前连线上插入节点'
      : `从「${sourceId}」追加下游节点`;

  return (
    <div
      className="wf-picker-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className={`wf-node-picker ${useAnchoredBox ? 'is-anchored' : 'is-centered'}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={
          useAnchoredBox ? { left: clampedLeft, top: clampedTop } : undefined
        }
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.preventDefault();
            onClose();
          } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            if (totalActionCount > 0) {
              setActiveIndex((prev) => (prev + 1) % totalActionCount);
            }
          } else if (event.key === 'ArrowUp') {
            event.preventDefault();
            if (totalActionCount > 0) {
              setActiveIndex(
                (prev) => (prev - 1 + totalActionCount) % totalActionCount,
              );
            }
          } else if (event.key === 'Enter') {
            event.preventDefault();
            handleSelectAtIndex(activeIndex);
          }
        }}
      >
        <div className="wf-picker-header">
          <Typography.Text strong>{title}</Typography.Text>
          <Button
            type="text"
            size="small"
            icon={<CloseOutlined />}
            aria-label="关闭节点选择器"
            onClick={onClose}
          />
        </div>

        <div className="wf-picker-search">
          <Input
            ref={searchInputRef}
            size="small"
            prefix={<SearchOutlined />}
            placeholder="搜索节点名称或类型…"
            value={keyword}
            onChange={(event) => {
              setKeyword(event.target.value);
              setActiveIndex(0);
            }}
          />
        </div>

        <div
          className="wf-picker-list"
          role="listbox"
          aria-label="可用节点候选"
        >
          {filteredExistingTargets.length === 0 &&
          filtered.length === 0 &&
          !canConnectToOutput ? (
            <div className="wf-picker-empty">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  existingTargets.length === 0 && candidates.length === 0
                    ? '当前没有兼容且未达上限（16 节点 / 单 AI 节点）的可选节点'
                    : '没有匹配的节点'
                }
              />
            </div>
          ) : (
            <>
              {filteredExistingTargets.length > 0 ? (
                <>
                  <div className="wf-picker-section-title">
                    连接到画布已有节点
                  </div>
                  {filteredExistingTargets.map((node, index) => {
                    const cap = capByKind.get(node.kind);
                    const displayName =
                      nodeDisplayNameMap?.get(node.id) ??
                      cap?.label ??
                      node.kind;
                    const maxInputsText = cap
                      ? `（当前 ${node.inputs.length}/${cap.maxInputs} 路输入）`
                      : '';
                    return (
                      <button
                        key={node.id}
                        type="button"
                        role="option"
                        aria-selected={index === activeIndex}
                        className={`wf-picker-item ${index === activeIndex ? 'is-active' : ''}`}
                        onMouseEnter={() => setActiveIndex(index)}
                        onClick={() => onConnectExistingNode?.(node.id)}
                      >
                        <span
                          className="wf-picker-item-icon"
                          aria-hidden="true"
                        >
                          <WorkflowKindIcon kind={node.kind} />
                        </span>
                        <span className="wf-picker-item-body">
                          <span className="wf-picker-item-top">
                            <span className="wf-picker-item-title">
                              {displayName}
                            </span>
                            <Tag color="blue" bordered={false}>
                              #{node.id}
                            </Tag>
                          </span>
                          <span className="wf-picker-item-desc">
                            已有节点 · {cap?.label ?? node.kind}
                            {maxInputsText}
                          </span>
                        </span>
                      </button>
                    );
                  })}
                </>
              ) : null}

              {filtered.length > 0 && mode === 'append' ? (
                <div className="wf-picker-section-title">
                  新建并连接下游节点
                </div>
              ) : null}

              {filtered.map((cap, capIndex) => {
                const index = filteredExistingTargets.length + capIndex;
                return (
                  <button
                    key={cap.kind}
                    type="button"
                    role="option"
                    aria-selected={index === activeIndex}
                    className={`wf-picker-item ${index === activeIndex ? 'is-active' : ''}`}
                    onMouseEnter={() => setActiveIndex(index)}
                    onClick={() => onSelectKind(cap.kind)}
                  >
                    <span className="wf-picker-item-icon" aria-hidden="true">
                      <WorkflowKindIcon kind={cap.kind} />
                    </span>
                    <span className="wf-picker-item-body">
                      <span className="wf-picker-item-top">
                        <span className="wf-picker-item-title">
                          {cap.label}
                        </span>
                        <Tag bordered={false}>
                          {WORKFLOW_CATEGORY_META[cap.category].label}
                        </Tag>
                      </span>
                      <span className="wf-picker-item-desc">
                        {cap.description}
                      </span>
                      <span className="wf-picker-item-ports">
                        输出：{WORKFLOW_PORT_LABELS[cap.outputPort]}
                      </span>
                    </span>
                  </button>
                );
              })}

              {canConnectToOutput ? (
                <button
                  type="button"
                  role="option"
                  aria-selected={
                    activeIndex ===
                    filteredExistingTargets.length + filtered.length
                  }
                  className={`wf-picker-item wf-picker-item-output ${activeIndex === filteredExistingTargets.length + filtered.length ? 'is-active' : ''}`}
                  onMouseEnter={() =>
                    setActiveIndex(
                      filteredExistingTargets.length + filtered.length,
                    )
                  }
                  onClick={onConnectOutput}
                >
                  <span className="wf-picker-item-icon" aria-hidden="true">
                    <ExportOutlined />
                  </span>
                  <span className="wf-picker-item-body">
                    <span className="wf-picker-item-top">
                      <span className="wf-picker-item-title">
                        连接到「简报输出」终点
                      </span>
                      <Tag color="cyan" bordered={false}>
                        终点
                      </Tag>
                    </span>
                    <span className="wf-picker-item-desc">
                      将该节点输出直接作为最终简报数据交付
                    </span>
                  </span>
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
