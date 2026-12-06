import { useMemo, useState } from 'react';
import {
  ApartmentOutlined,
  CheckCircleOutlined,
  CloseOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  LockOutlined,
  PlusOutlined,
} from '@ant-design/icons';
import { Button, Card, Empty, Select, Space, Tag, Typography } from 'antd';
import type {
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowNodeCapabilityInfo,
  WorkflowNodeKind,
  WorkflowValidationIssue,
} from '@contracts';
import { WORKFLOW_OUTPUT_NODE_ID } from '../../utils/workflowGraphAdapter';
import {
  type WorkflowGraphLimits,
  canConnectNodes,
  checkNodeCapacity,
  listCompatibleNodeKindsForEdgeInsert,
} from '../../utils/workflowGraphOperations';
import {
  getNodeAddDisabledReason,
  summarizeWorkflowNodeParams,
} from './workflowCanvasHelpers';

export interface WorkflowCanvasListAssistProps {
  draft: WorkflowEditorDraft;
  layout: WorkflowEditorLayout | null;
  capabilities: readonly WorkflowNodeCapabilityInfo[];
  limits?: Partial<WorkflowGraphLimits>;
  issues: readonly WorkflowValidationIssue[];
  hotSourceTitleMap: ReadonlyMap<string, string>;
  selectedNodeId: string | null;
  onSelectNode: (nodeId: string) => void;
  onAddNode: (kind: WorkflowNodeKind) => void;
  onConnectEdge: (sourceId: string, targetId: string) => void;
  onDisconnectEdge: (sourceId: string, targetId: string) => void;
  onInsertNodeOnEdge: (
    edge: { source: string; target: string },
    kind: WorkflowNodeKind,
  ) => void;
  onDeleteNode: (nodeId: string) => void;
}

export function WorkflowCanvasListAssist({
  draft,
  layout,
  capabilities,
  limits,
  issues,
  hotSourceTitleMap,
  selectedNodeId,
  onSelectNode,
  onAddNode,
  onConnectEdge,
  onDisconnectEdge,
  onInsertNodeOnEdge,
  onDeleteNode,
}: WorkflowCanvasListAssistProps) {
  const [newNodeKind, setNewNodeKind] = useState<WorkflowNodeKind>('hot.list');
  const [connectTargetBySource, setConnectTargetBySource] = useState<
    Record<string, string | undefined>
  >({});
  const [insertEdgeKey, setInsertEdgeKey] = useState<string | null>(null);

  const capByKind = useMemo(
    () => new Map(capabilities.map((cap) => [cap.kind as string, cap])),
    [capabilities],
  );

  const nodeDisplayNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const node of draft.nodes) {
      const cap = capByKind.get(node.kind);
      const custom = layout?.nodes?.[node.id]?.displayName;
      map.set(node.id, custom || cap?.label || node.kind);
    }
    map.set(
      WORKFLOW_OUTPUT_NODE_ID,
      layout?.nodes?.[WORKFLOW_OUTPUT_NODE_ID]?.displayName || '简报输出',
    );
    return map;
  }, [capByKind, draft.nodes, layout]);

  const issuesByNodeId = useMemo(() => {
    const map = new Map<string, WorkflowValidationIssue[]>();
    for (const issue of issues) {
      const id =
        issue.nodeId ??
        (issue.path.startsWith('/output')
          ? WORKFLOW_OUTPUT_NODE_ID
          : undefined);
      if (!id) continue;
      const bucket = map.get(id);
      if (bucket) bucket.push(issue);
      else map.set(id, [issue]);
    }
    return map;
  }, [issues]);

  const addDisabledReason = getNodeAddDisabledReason(
    draft,
    newNodeKind,
    capabilities,
    limits,
  );

  return (
    <div className="wf-list-assist" aria-label="结构化列表辅助视图">
      <Card size="small" className="wf-list-assist-toolbar">
        <FlexRowAdd
          capabilities={capabilities}
          draft={draft}
          limits={limits}
          newNodeKind={newNodeKind}
          onChangeKind={setNewNodeKind}
          disabledReason={addDisabledReason}
          onAdd={() => onAddNode(newNodeKind)}
        />
      </Card>

      {draft.nodes.length === 0 ? (
        <Card size="small">
          <Empty description="当前流程暂无业务节点，请在上方添加一个数据来源或处理节点。" />
        </Card>
      ) : null}

      <Space direction="vertical" size={12} style={{ width: '100%' }}>
        {draft.nodes.map((node) => {
          const cap = capByKind.get(node.kind);
          const isUnknown =
            !cap ||
            (node.version !== undefined && node.version !== cap.version);
          const displayName = nodeDisplayNameMap.get(node.id) ?? node.id;
          const nodeIssues = issuesByNodeId.get(node.id) ?? [];

          const outgoingTargets = [
            ...draft.nodes
              .filter((candidate) => candidate.id !== node.id)
              .map((candidate) => ({
                id: candidate.id,
                label: `${nodeDisplayNameMap.get(candidate.id) ?? candidate.id}（#${candidate.id}）`,
              })),
            { id: WORKFLOW_OUTPUT_NODE_ID, label: '简报输出终点' },
          ].filter(
            (candidate) =>
              canConnectNodes(draft, node.id, candidate.id, capabilities, {
                limits,
              }).ok,
          );

          const selectedTarget = connectTargetBySource[node.id];

          return (
            <Card
              key={node.id}
              size="small"
              className={`wf-list-node-card ${selectedNodeId === node.id ? 'is-selected' : ''}`}
              title={
                <Space wrap size={8}>
                  <Button
                    type="link"
                    size="small"
                    style={{ padding: 0 }}
                    onClick={() => onSelectNode(node.id)}
                  >
                    <strong>{displayName}</strong>
                  </Button>
                  <Tag bordered={false}>
                    {node.kind} #{node.id}
                  </Tag>
                  {isUnknown ? (
                    <Tag icon={<LockOutlined />} color="default">
                      只读旧节点
                    </Tag>
                  ) : nodeIssues.length > 0 ? (
                    <Tag icon={<ExclamationCircleOutlined />} color="error">
                      {nodeIssues.length} 项待修复
                    </Tag>
                  ) : (
                    <Tag icon={<CheckCircleOutlined />} color="success">
                      已就绪
                    </Tag>
                  )}
                </Space>
              }
              extra={
                <Space size={6}>
                  <Button size="small" onClick={() => onSelectNode(node.id)}>
                    编辑属性
                  </Button>
                  <Button
                    size="small"
                    danger
                    icon={<DeleteOutlined />}
                    onClick={() => onDeleteNode(node.id)}
                  >
                    删除
                  </Button>
                </Space>
              }
            >
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <Typography.Text type="secondary">
                  {summarizeWorkflowNodeParams(node, hotSourceTitleMap)}
                </Typography.Text>

                {node.inputs.length > 0 ? (
                  <div>
                    <Typography.Text strong style={{ fontSize: 12 }}>
                      上游连线：
                    </Typography.Text>
                    <Space wrap size={[6, 6]} style={{ marginTop: 4 }}>
                      {node.inputs.map((depId) => {
                        const key = `${depId}->${node.id}`;
                        const insertCandidates =
                          listCompatibleNodeKindsForEdgeInsert(
                            draft,
                            { source: depId, target: node.id },
                            capabilities,
                            limits,
                          );
                        return (
                          <span key={key} className="wf-list-edge-chip">
                            <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                              {nodeDisplayNameMap.get(depId) ?? depId} → 当前
                            </Tag>
                            {insertCandidates.length > 0 ? (
                              insertEdgeKey === key ? (
                                <Select
                                  size="small"
                                  style={{ width: 170 }}
                                  placeholder="选择要插入的节点"
                                  autoFocus
                                  onBlur={() => setInsertEdgeKey(null)}
                                  options={insertCandidates.map((c) => ({
                                    value: c.kind,
                                    label: c.label,
                                  }))}
                                  onChange={(kind) => {
                                    setInsertEdgeKey(null);
                                    onInsertNodeOnEdge(
                                      { source: depId, target: node.id },
                                      kind as WorkflowNodeKind,
                                    );
                                  }}
                                />
                              ) : (
                                <Button
                                  size="small"
                                  type="text"
                                  icon={<ApartmentOutlined />}
                                  aria-label={`在 ${depId} 到 ${node.id} 中间插入节点`}
                                  onClick={() => setInsertEdgeKey(key)}
                                >
                                  插入
                                </Button>
                              )
                            ) : null}
                            <Button
                              size="small"
                              type="text"
                              danger
                              icon={<CloseOutlined />}
                              aria-label={`断开 ${depId} 到 ${node.id}`}
                              onClick={() => onDisconnectEdge(depId, node.id)}
                            />
                          </span>
                        );
                      })}
                    </Space>
                  </div>
                ) : null}

                {!isUnknown ? (
                  <div className="wf-list-connect-row">
                    <Select
                      size="small"
                      allowClear
                      style={{ minWidth: 210, flex: '1 1 210px' }}
                      placeholder={
                        outgoingTargets.length > 0
                          ? '选择要连接到的下游节点或终点…'
                          : '当前无可连接的下游目标'
                      }
                      disabled={outgoingTargets.length === 0}
                      value={selectedTarget}
                      options={outgoingTargets.map((item) => ({
                        value: item.id,
                        label: item.label,
                      }))}
                      onChange={(value) =>
                        setConnectTargetBySource((prev) => ({
                          ...prev,
                          [node.id]: value,
                        }))
                      }
                    />
                    <Button
                      size="small"
                      icon={<PlusOutlined />}
                      disabled={!selectedTarget}
                      onClick={() => {
                        if (!selectedTarget) return;
                        onConnectEdge(node.id, selectedTarget);
                        setConnectTargetBySource((prev) => ({
                          ...prev,
                          [node.id]: undefined,
                        }));
                      }}
                    >
                      建立连线
                    </Button>
                  </div>
                ) : null}
              </Space>
            </Card>
          );
        })}

        <Card
          key={WORKFLOW_OUTPUT_NODE_ID}
          size="small"
          className={`wf-list-node-card wf-list-output-card ${selectedNodeId === WORKFLOW_OUTPUT_NODE_ID ? 'is-selected' : ''}`}
          title={
            <Space size={8}>
              <Button
                type="link"
                size="small"
                style={{ padding: 0 }}
                onClick={() => onSelectNode(WORKFLOW_OUTPUT_NODE_ID)}
              >
                <strong>
                  {nodeDisplayNameMap.get(WORKFLOW_OUTPUT_NODE_ID) ??
                    '简报输出'}
                </strong>
              </Button>
              <Tag color="cyan" bordered={false}>
                最终输出终点
              </Tag>
            </Space>
          }
          extra={
            <Button
              size="small"
              onClick={() => onSelectNode(WORKFLOW_OUTPUT_NODE_ID)}
            >
              编辑输出设置
            </Button>
          }
        >
          {draft.output.rows ? (
            <Space wrap>
              <Typography.Text>
                当前输出源：
                <strong>
                  {nodeDisplayNameMap.get(draft.output.rows) ??
                    draft.output.rows}
                </strong>
              </Typography.Text>
              <Button
                size="small"
                danger
                icon={<CloseOutlined />}
                onClick={() =>
                  onDisconnectEdge(draft.output.rows!, WORKFLOW_OUTPUT_NODE_ID)
                }
              >
                断开输出连线
              </Button>
            </Space>
          ) : (
            <Typography.Text type="warning">
              尚未连接上游输出源，请在上方任意产出节点中选择“简报输出终点”并建立连线。
            </Typography.Text>
          )}
        </Card>
      </Space>
    </div>
  );
}

function FlexRowAdd({
  capabilities,
  draft,
  limits,
  newNodeKind,
  onChangeKind,
  disabledReason,
  onAdd,
}: {
  capabilities: readonly WorkflowNodeCapabilityInfo[];
  draft: WorkflowEditorDraft;
  limits?: Partial<WorkflowGraphLimits>;
  newNodeKind: WorkflowNodeKind;
  onChangeKind: (kind: WorkflowNodeKind) => void;
  disabledReason: string | null;
  onAdd: () => void;
}) {
  return (
    <div className="wf-list-add-row">
      <Typography.Text strong>添加节点：</Typography.Text>
      <Select
        size="small"
        style={{ minWidth: 220, flex: '1 1 220px' }}
        value={newNodeKind}
        onChange={(value) => onChangeKind(value)}
        options={capabilities.map((cap) => {
          const reason = checkNodeCapacity(
            draft,
            cap.kind,
            capabilities,
            limits,
          );
          return {
            value: cap.kind,
            label: reason.ok
              ? `${cap.label}（${cap.kind}）`
              : `${cap.label}（已达上限）`,
          };
        })}
      />
      <Button
        type="primary"
        size="small"
        icon={<PlusOutlined />}
        disabled={Boolean(disabledReason)}
        title={disabledReason ?? '添加所选节点到画布'}
        onClick={onAdd}
      >
        添加到工作流
      </Button>
      {disabledReason ? (
        <Typography.Text type="danger" style={{ fontSize: 12 }}>
          {disabledReason}
        </Typography.Text>
      ) : null}
    </div>
  );
}
