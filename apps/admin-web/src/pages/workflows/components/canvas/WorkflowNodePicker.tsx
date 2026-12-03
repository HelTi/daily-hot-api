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
  onSelectKind: (kind: WorkflowNodeKind) => void;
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
  onSelectKind,
  onConnectOutput,
  onClose,
}: WorkflowNodePickerProps) {
  const [keyword, setKeyword] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const searchInputRef = useRef<InputRef>(null);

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

  const totalActionCount = filtered.length + (canConnectToOutput ? 1 : 0);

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
    if (index < filtered.length) {
      onSelectKind(filtered[index].kind);
      return;
    }
    if (canConnectToOutput && index === filtered.length && onConnectOutput) {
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
          {filtered.length === 0 && !canConnectToOutput ? (
            <div className="wf-picker-empty">
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  candidates.length === 0
                    ? '当前没有兼容且未达上限（16 节点 / 单 AI 节点）的可选节点'
                    : '没有匹配的节点类型'
                }
              />
            </div>
          ) : (
            <>
              {filtered.map((cap, index) => (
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
                      <span className="wf-picker-item-title">{cap.label}</span>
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
              ))}

              {canConnectToOutput ? (
                <button
                  type="button"
                  role="option"
                  aria-selected={activeIndex === filtered.length}
                  className={`wf-picker-item wf-picker-item-output ${activeIndex === filtered.length ? 'is-active' : ''}`}
                  onMouseEnter={() => setActiveIndex(filtered.length)}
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
