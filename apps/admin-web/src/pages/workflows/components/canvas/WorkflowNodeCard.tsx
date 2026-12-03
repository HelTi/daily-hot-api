import { memo, type ReactNode } from 'react';
import {
  CheckCircleOutlined,
  DeleteOutlined,
  ExclamationCircleOutlined,
  ExportOutlined,
  FilterOutlined,
  FireOutlined,
  GlobalOutlined,
  HistoryOutlined,
  LockOutlined,
  PlusOutlined,
  QuestionCircleOutlined,
  RobotOutlined,
  SearchOutlined,
  SortAscendingOutlined,
  WarningOutlined,
} from '@ant-design/icons';
import { Handle, Position, type NodeProps } from '@xyflow/react';
import type {
  WorkflowCanvasBusinessNode,
  WorkflowCanvasOutputNode,
} from '../../utils/workflowGraphAdapter';
import {
  resolveNodeIconKey,
  useWorkflowCanvasInteraction,
} from './WorkflowCanvasContext';
import {
  WORKFLOW_PORT_LABELS,
  getNodeValidationSeverity,
  summarizeWorkflowNodeParams,
} from './workflowCanvasHelpers';

export function WorkflowKindIcon({ kind }: { kind: string }) {
  switch (resolveNodeIconKey(kind)) {
    case 'web.search':
      return <SearchOutlined />;
    case 'hot.list':
      return <FireOutlined />;
    case 'history.read':
      return <HistoryOutlined />;
    case 'official.read':
      return <GlobalOutlined />;
    case 'evidence.select':
      return <FilterOutlined />;
    case 'ai.extract':
      return <RobotOutlined />;
    case 'rows.select':
      return <SortAscendingOutlined />;
    default:
      return <QuestionCircleOutlined />;
  }
}

export const WorkflowBusinessNodeCard = memo(function WorkflowBusinessNodeCard({
  id,
  data,
  selected,
}: NodeProps<WorkflowCanvasBusinessNode>) {
  const { hotSourceTitleMap, onQuickAppendFromNode, onDeleteNode } =
    useWorkflowCanvasInteraction();

  const summary = summarizeWorkflowNodeParams(data.node, hotSourceTitleMap);
  const validation = getNodeValidationSeverity(data.issues);
  const missingInputs =
    data.minInputs > 0 && data.node.inputs.length < data.minInputs;

  let statusTone: 'error' | 'warning' | 'locked' | 'ok' = 'ok';
  let statusIcon: ReactNode = <CheckCircleOutlined />;
  let statusText = '已就绪';

  if (data.isUnknownOrLegacy) {
    statusTone = 'locked';
    statusIcon = <LockOutlined />;
    statusText = `只读旧节点${data.node.version ? ` v${data.node.version}` : ''}`;
  } else if (validation.severity === 'error') {
    statusTone = 'error';
    statusIcon = <ExclamationCircleOutlined />;
    statusText = `${validation.count} 项待修复`;
  } else if (missingInputs) {
    statusTone = 'warning';
    statusIcon = <WarningOutlined />;
    statusText = '待连接输入';
  }

  const cardClass = [
    'wf-node-card',
    `wf-node-category-${data.category}`,
    selected ? 'is-selected' : '',
    statusTone === 'error' ? 'is-error' : '',
    data.isUnknownOrLegacy ? 'is-locked' : '',
  ]
    .filter(Boolean)
    .join(' ');

  const canHaveInputs = data.maxInputs > 0;
  const outputLabel = data.outputPort
    ? WORKFLOW_PORT_LABELS[data.outputPort]
    : '只读输出';

  return (
    <div
      className={cardClass}
      role="group"
      aria-label={`${data.displayName}（${id}），状态：${statusText}`}
    >
      {canHaveInputs ? (
        <Handle
          type="target"
          position={Position.Left}
          className="wf-node-handle wf-node-handle-target"
          aria-label={`${data.displayName} 输入端口`}
        />
      ) : null}

      <div className="wf-node-header">
        <span className="wf-node-icon" aria-hidden="true">
          <WorkflowKindIcon kind={data.node.kind} />
        </span>
        <div className="wf-node-titles">
          <div className="wf-node-title" title={data.displayName}>
            {data.displayName}
          </div>
          <div className="wf-node-meta">
            <span>{data.node.kind}</span>
            <span className="wf-node-id">#{id}</span>
          </div>
        </div>
        {data.isUnknownOrLegacy ? (
          <span
            className="wf-node-lock-pill"
            title="该节点来自旧版本或未登记能力，仅可原样保留或整节点删除"
          >
            <LockOutlined />
            <span>锁定</span>
          </span>
        ) : null}
      </div>

      <div className="wf-node-summary" title={summary}>
        {summary}
      </div>

      {validation.firstMessage ? (
        <div className="wf-node-issue-hint" title={validation.firstMessage}>
          <ExclamationCircleOutlined />
          <span>{validation.firstMessage}</span>
        </div>
      ) : null}

      <div className="wf-node-footer">
        <span className={`wf-node-status wf-node-status-${statusTone}`}>
          {statusIcon}
          <span>{statusText}</span>
        </span>
        <span className="wf-node-port-badge">{outputLabel}</span>
      </div>

      <div className="wf-node-actions nodrag nopan">
        {!data.isUnknownOrLegacy ? (
          <button
            type="button"
            className="wf-node-action-btn"
            aria-label={`从 ${data.displayName} 追加下游节点`}
            title="追加下游节点"
            onClick={(event) => {
              event.stopPropagation();
              onQuickAppendFromNode(id, event.currentTarget);
            }}
          >
            <PlusOutlined />
            <span>追加下游</span>
          </button>
        ) : null}
        <button
          type="button"
          className="wf-node-action-btn wf-node-action-danger"
          aria-label={`删除节点 ${data.displayName}`}
          title="删除此节点"
          onClick={(event) => {
            event.stopPropagation();
            onDeleteNode(id);
          }}
        >
          <DeleteOutlined />
          <span>删除</span>
        </button>
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="wf-node-handle wf-node-handle-source"
        aria-label={`${data.displayName} 输出端口（${outputLabel}）`}
      />
    </div>
  );
});

export const WorkflowOutputNodeCard = memo(function WorkflowOutputNodeCard({
  data,
  selected,
}: NodeProps<WorkflowCanvasOutputNode>) {
  const { nodeDisplayNameMap } = useWorkflowCanvasInteraction();
  const validation = getNodeValidationSeverity(data.issues);

  let statusTone: 'error' | 'warning' | 'ok' = 'ok';
  let statusIcon: ReactNode = <CheckCircleOutlined />;
  let statusText = '输出契约就绪';

  if (validation.severity === 'error') {
    statusTone = 'error';
    statusIcon = <ExclamationCircleOutlined />;
    statusText = `${validation.count} 项待修复`;
  } else if (!data.rows) {
    statusTone = 'warning';
    statusIcon = <WarningOutlined />;
    statusText = '未连接输出源';
  }

  const sourceLabel = data.rows
    ? (nodeDisplayNameMap.get(data.rows) ?? data.rows)
    : null;
  const deliveryText =
    data.deliveryMode === 'api_only' ? '仅 API 输出' : '阅读页 + API';

  const cardClass = [
    'wf-node-card',
    'wf-node-output',
    selected ? 'is-selected' : '',
    statusTone === 'error' ? 'is-error' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={cardClass}
      role="group"
      aria-label={`${data.displayName}（最终输出终点），状态：${statusText}`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="wf-node-handle wf-node-handle-target"
        aria-label="简报输出终点输入端口（接受 1 路 rows 或 evidence）"
      />

      <div className="wf-node-header">
        <span className="wf-node-icon wf-node-icon-output" aria-hidden="true">
          <ExportOutlined />
        </span>
        <div className="wf-node-titles">
          <div className="wf-node-title">{data.displayName}</div>
          <div className="wf-node-meta">
            <span>{deliveryText}</span>
            <span className="wf-node-id">终点</span>
          </div>
        </div>
      </div>

      <div className="wf-node-summary">
        {sourceLabel
          ? `输出数据来自「${sourceLabel}」`
          : '请从上游处理节点拖线或连接至此处'}
      </div>

      {validation.firstMessage ? (
        <div className="wf-node-issue-hint" title={validation.firstMessage}>
          <ExclamationCircleOutlined />
          <span>{validation.firstMessage}</span>
        </div>
      ) : null}

      <div className="wf-node-footer">
        <span className={`wf-node-status wf-node-status-${statusTone}`}>
          {statusIcon}
          <span>{statusText}</span>
        </span>
        <span className="wf-node-port-badge">最终 JSON</span>
      </div>
    </div>
  );
});
