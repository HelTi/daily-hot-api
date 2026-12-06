import { useEffect, useState } from 'react';
import {
  AimOutlined,
  CheckCircleOutlined,
  ClockCircleOutlined,
  CloseCircleOutlined,
  CopyOutlined,
  ExclamationCircleOutlined,
  MinusCircleOutlined,
  StepForwardOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App as AntdApp,
  Button,
  Collapse,
  Empty,
  Flex,
  Segmented,
  Select,
  Spin,
  Tag,
  Typography,
} from 'antd';
import type {
  AdminWorkflowPreviewItem,
  WorkflowTraceDetails,
  WorkflowTraceSample,
  WorkflowTraceStatus,
  WorkflowTraceStep,
} from '@contracts';
import {
  describeAdminError,
  getWorkflowPreviewNode,
} from '../../../../api/admin';
import { formatNodeKind } from '../../utils/workflowLabels';
import { WORKFLOW_PORT_LABELS } from './workflowCanvasHelpers';

const STEP_STATUS: Record<
  WorkflowTraceStatus,
  { label: string; color: string; icon: typeof AimOutlined }
> = {
  pending: { label: '等待', color: 'default', icon: ClockCircleOutlined },
  running: { label: '执行中', color: 'processing', icon: SyncOutlined },
  ok: { label: '完成', color: 'success', icon: CheckCircleOutlined },
  empty: { label: '空结果', color: 'default', icon: MinusCircleOutlined },
  partial: {
    label: '部分完成',
    color: 'warning',
    icon: ExclamationCircleOutlined,
  },
  failed: { label: '失败', color: 'error', icon: CloseCircleOutlined },
  skipped: { label: '跳过', color: 'default', icon: StepForwardOutlined },
};

function TraceStatusTag({
  status,
  animate,
  announce = false,
}: {
  status: WorkflowTraceStatus;
  animate: boolean;
  announce?: boolean;
}) {
  const { label, color, icon: Icon } = STEP_STATUS[status];
  return (
    <Tag
      className="wf-trace-status"
      color={color}
      data-motion={animate ? status : undefined}
      icon={<Icon aria-hidden="true" className="wf-trace-status-icon" />}
      role={announce ? 'status' : undefined}
    >
      {label}
    </Tag>
  );
}

function TraceJson({ sample }: { sample: WorkflowTraceSample }) {
  const { message } = AntdApp.useApp();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(sample.json);
      message.success('已复制 JSON');
    } catch {
      message.error('复制失败');
    }
  };

  return (
    <Flex vertical gap={4}>
      {sample.truncated ? (
        <Typography.Text type="secondary" className="wf-trace-note">
          数据较长，已截断显示
        </Typography.Text>
      ) : (
        <Flex justify="end">
          <Button
            type="text"
            size="small"
            icon={<CopyOutlined />}
            onClick={() => void copy()}
          >
            复制 JSON
          </Button>
        </Flex>
      )}
      <pre className="wf-preview-json-pre wf-trace-json">{sample.json}</pre>
    </Flex>
  );
}

export function WorkflowPreviewNodeData({
  workflowId,
  preview,
  previewRunning,
  animateNodeStatuses,
  nodeDisplayNames,
  onLocateNode,
}: {
  workflowId: string;
  preview: AdminWorkflowPreviewItem | null;
  previewRunning: boolean;
  animateNodeStatuses: boolean;
  nodeDisplayNames: ReadonlyMap<string, string>;
  onLocateNode?: (nodeId: string) => void;
}) {
  const [selectedId, setSelectedId] = useState<string>();
  const [view, setView] = useState<'input' | 'output'>('input');
  const [retry, setRetry] = useState(0);
  const [loaded, setLoaded] = useState<{
    key: string;
    data?: WorkflowTraceDetails;
    error?: string;
  }>();

  const steps = preview?.nodeSteps ?? [];
  const activeStep =
    steps.find((step) => step.nodeId === selectedId) ??
    steps.find((step) => step.status === 'running') ??
    steps.find((step) => step.status === 'failed') ??
    steps
      .slice()
      .reverse()
      .find((step) => step.attempt > 0) ??
    steps[0];
  const nodeId = activeStep?.nodeId;
  const previewId = preview?.previewId;
  const requestKey =
    activeStep && activeStep.attempt > 0
      ? `${previewId}/${activeStep.nodeId}/${activeStep.attempt}/${activeStep.status}/${retry}`
      : null;

  useEffect(() => {
    if (!previewId || !nodeId || !requestKey) return;
    const controller = new AbortController();
    void getWorkflowPreviewNode(
      workflowId,
      previewId,
      nodeId,
      controller.signal,
    )
      .then((data) => {
        if (!controller.signal.aborted) setLoaded({ key: requestKey, data });
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          setLoaded({ key: requestKey, error: describeAdminError(error) });
        }
      });
    return () => controller.abort();
  }, [nodeId, previewId, requestKey, workflowId]);

  if (!activeStep) {
    let description = '测试运行后可查看各节点的入参和出参';
    if (previewRunning) description = '等待节点开始执行';
    else if (preview?.nodeSteps) description = '本次试跑在节点执行前结束';
    else if (preview) description = '这次试跑没有记录节点数据，请重新试跑';
    return (
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={description} />
    );
  }

  const displayName = (step: WorkflowTraceStep) =>
    step.kind === 'output'
      ? '简报输出终点'
      : (nodeDisplayNames.get(step.nodeId) ?? formatNodeKind(step.kind));
  const details = requestKey && loaded?.key === requestKey ? loaded : null;
  const isRunning =
    animateNodeStatuses && previewRunning && preview?.state === 'running';
  const shouldAnimateStatus = (status: WorkflowTraceStatus) =>
    status === 'running' ? isRunning : status === 'ok' && animateNodeStatuses;

  return (
    <div className="wf-trace-panel">
      <div className="wf-trace-layout">
        <div className="wf-trace-node-list" aria-label="试跑节点">
          {steps.map((step, index) => (
            <button
              key={step.nodeId}
              type="button"
              className="wf-trace-node"
              aria-pressed={step.nodeId === nodeId}
              aria-current={
                isRunning && step.status === 'running' ? 'step' : undefined
              }
              onClick={() => setSelectedId(step.nodeId)}
            >
              <span className="wf-trace-node-name">
                {index + 1}. {displayName(step)}
              </span>
              <span className="wf-trace-node-meta">
                <code>#{step.nodeId}</code>
                <TraceStatusTag
                  status={step.status}
                  animate={shouldAnimateStatus(step.status)}
                />
              </span>
            </button>
          ))}
        </div>
        <Select
          className="wf-trace-node-select"
          aria-label="选择试跑节点"
          virtual={false}
          value={nodeId}
          onChange={setSelectedId}
          options={steps.map((step, index) => ({
            value: step.nodeId,
            label: (
              <span className="wf-trace-select-option">
                <span className="wf-trace-select-name">
                  {index + 1}. {displayName(step)}
                </span>
                <TraceStatusTag
                  status={step.status}
                  animate={shouldAnimateStatus(step.status)}
                />
              </span>
            ),
          }))}
        />

        <section className="wf-trace-details" aria-label="节点入参与出参">
          <Flex vertical gap={10}>
            <Flex justify="space-between" align="center" wrap gap={4}>
              <Typography.Text strong>
                {displayName(activeStep)}
              </Typography.Text>
              {onLocateNode &&
                (activeStep.kind === 'output' ||
                  nodeDisplayNames.has(activeStep.nodeId)) && (
                  <Button
                    type="link"
                    size="small"
                    icon={<AimOutlined />}
                    onClick={() => onLocateNode(activeStep.nodeId)}
                  >
                    定位节点
                  </Button>
                )}
            </Flex>
            <Flex align="center" wrap gap={6} className="wf-trace-node-meta">
              <code>#{activeStep.nodeId}</code>
              <TraceStatusTag
                status={activeStep.status}
                animate={shouldAnimateStatus(activeStep.status)}
                announce
              />
              {activeStep.durationMs !== null && (
                <span>{activeStep.durationMs} ms</span>
              )}
              {activeStep.attempt > 1 && (
                <span>第 {activeStep.attempt} 次尝试</span>
              )}
            </Flex>
            {activeStep.message && (
              <Alert
                type={activeStep.status === 'failed' ? 'error' : 'info'}
                showIcon
                title={activeStep.message}
              />
            )}
            {requestKey && (
              <>
                <Segmented<'input' | 'output'>
                  aria-label="节点数据类型"
                  size="small"
                  value={view}
                  onChange={(next) => {
                    setSelectedId(activeStep.nodeId);
                    setView(next);
                  }}
                  options={[
                    {
                      value: 'input',
                      label: `入参${activeStep.inputCount ? ` (${activeStep.inputCount})` : ''}`,
                    },
                    {
                      value: 'output',
                      label: `出参${activeStep.outputCount !== null ? ` (${activeStep.outputCount})` : ''}`,
                    },
                  ]}
                />
                {!details && (
                  <Spin size="small" tip="正在加载节点数据">
                    <div className="wf-trace-loading" />
                  </Spin>
                )}
                {details?.error && (
                  <Alert
                    type="error"
                    showIcon
                    title={details.error}
                    action={
                      <Button
                        size="small"
                        onClick={() => setRetry((value) => value + 1)}
                      >
                        重试
                      </Button>
                    }
                  />
                )}
                {details?.data && view === 'input' && (
                  <>
                    <Typography.Text strong>节点参数</Typography.Text>
                    <TraceJson sample={details.data.input.params} />
                    {details.data.input.upstream.length > 0 && (
                      <Collapse
                        key={activeStep.nodeId}
                        size="small"
                        defaultActiveKey={[
                          details.data.input.upstream[0].nodeId,
                        ]}
                        items={details.data.input.upstream.map((source) => ({
                          key: source.nodeId,
                          label: `上游 #${source.nodeId} · ${WORKFLOW_PORT_LABELS[source.port]} ${source.count} 条`,
                          children: <TraceJson sample={source.sample} />,
                        }))}
                      />
                    )}
                  </>
                )}
                {details?.data &&
                  view === 'output' &&
                  (details.data.output ? (
                    <TraceJson sample={details.data.output} />
                  ) : (
                    <Typography.Text type="secondary">
                      {activeStep.status === 'running'
                        ? '等待节点输出'
                        : '本次执行没有输出数据'}
                    </Typography.Text>
                  ))}
              </>
            )}
          </Flex>
        </section>
      </div>
    </div>
  );
}
