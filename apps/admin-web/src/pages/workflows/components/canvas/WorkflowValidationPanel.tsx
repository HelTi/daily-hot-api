import { useMemo } from 'react';
import {
  AimOutlined,
  CheckCircleOutlined,
  ExclamationCircleOutlined,
} from '@ant-design/icons';
import { Alert, Button, Tag, Typography } from 'antd';
import type {
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowNodeCapabilityInfo,
  WorkflowValidationIssue,
} from '@contracts';
import { collectInstantDraftIssues } from '../../utils/workflowFieldResolver';
import { WORKFLOW_OUTPUT_NODE_ID } from '../../utils/workflowGraphAdapter';

export interface WorkflowValidationPanelProps {
  draft: WorkflowEditorDraft;
  layout: WorkflowEditorLayout | null;
  capabilities: readonly WorkflowNodeCapabilityInfo[];
  serverIssues: readonly WorkflowValidationIssue[];
  onLocateIssue?: (target: { nodeId?: string; edgeId?: string }) => void;
}

export function WorkflowValidationPanel({
  draft,
  layout,
  capabilities,
  serverIssues,
  onLocateIssue,
}: WorkflowValidationPanelProps) {
  const nodeLabelMap = useMemo(() => {
    const capMap = new Map(
      capabilities.map((cap) => [cap.kind as string, cap.label]),
    );
    const map = new Map<string, string>();
    for (const node of draft.nodes) {
      map.set(
        node.id,
        layout?.nodes?.[node.id]?.displayName ||
          capMap.get(node.kind) ||
          node.kind,
      );
    }
    map.set(
      WORKFLOW_OUTPUT_NODE_ID,
      layout?.nodes?.[WORKFLOW_OUTPUT_NODE_ID]?.displayName || '简报输出',
    );
    return map;
  }, [capabilities, draft.nodes, layout]);

  const mergedIssues = useMemo(() => {
    const instant = collectInstantDraftIssues(draft, layout, capabilities);
    const seen = new Set<string>();
    const combined: Array<
      WorkflowValidationIssue & { origin: 'local' | 'server' }
    > = [];

    for (const issue of instant) {
      const key = `${issue.code}::${issue.path}::${issue.nodeId ?? ''}::${issue.edgeId ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      combined.push({ ...issue, origin: 'local' });
    }

    for (const issue of serverIssues) {
      const key = `${issue.code}::${issue.path}::${issue.nodeId ?? ''}::${issue.edgeId ?? ''}`;
      if (seen.has(key)) continue;
      seen.add(key);
      combined.push({ ...issue, origin: 'server' });
    }

    return combined;
  }, [capabilities, draft, layout, serverIssues]);

  if (mergedIssues.length === 0) {
    return (
      <Alert
        type="success"
        showIcon
        icon={<CheckCircleOutlined />}
        message="当前草稿未发现结构或绑定问题"
        description="所有节点输入、上游字段引用与输出终点连接均就绪。"
      />
    );
  }

  return (
    <div
      className="wf-validation-list"
      role="list"
      aria-label="工作流校验问题列表"
    >
      {mergedIssues.map((issue, index) => {
        const targetLabel = issue.nodeId
          ? (nodeLabelMap.get(issue.nodeId) ?? issue.nodeId)
          : issue.edgeId
            ? `连线 ${issue.edgeId}`
            : '全局配置';
        const canLocate = Boolean(
          (issue.nodeId || issue.edgeId) && onLocateIssue,
        );

        return (
          <div
            key={`${issue.code}-${issue.path}-${index}`}
            role="listitem"
            className="wf-validation-item"
          >
            <div className="wf-validation-item-main">
              <div className="wf-validation-item-top">
                <ExclamationCircleOutlined style={{ color: '#dc2626' }} />
                <Tag color="red" bordered={false}>
                  {targetLabel}
                </Tag>
                <Typography.Text code style={{ fontSize: 11 }}>
                  {issue.path}
                </Typography.Text>
                <Tag bordered={false} style={{ fontSize: 11 }}>
                  {issue.origin === 'local' ? '即时校验' : '服务端校验'}
                </Tag>
              </div>
              <Typography.Text style={{ fontSize: 13 }}>
                {issue.message}
              </Typography.Text>
            </div>
            {canLocate ? (
              <Button
                size="small"
                type="link"
                icon={<AimOutlined />}
                onClick={() =>
                  onLocateIssue?.({
                    nodeId: issue.nodeId,
                    edgeId: issue.edgeId,
                  })
                }
              >
                定位节点
              </Button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
