import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Collapse,
  Descriptions,
  Flex,
  Space,
  Tag,
  Typography,
} from 'antd';
import { ArrowLeftOutlined, ReloadOutlined } from '@ant-design/icons';
import type { AdminWorkflowRunDetail } from '@contracts';
import {
  confirmWorkflowCorrection,
  describeAdminError,
  getWorkflowRunDetail,
  retryWorkflowRun,
  triggerWorkflowRun,
  withdrawWorkflowRun,
} from '../../api/admin';
import { navigate } from '../../router';
import { WithdrawRunModal } from './components/WorkflowActionModals';
import { WorkflowReaderPreview } from './components/WorkflowReaderPreview';
import {
  createIdempotencyKey,
  workflowDetailPath,
  workflowRunDetailPath,
} from './navigation';

function formatIso(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { hour12: false });
}

export function WorkflowRunDetailView({
  workflowId,
  runId,
}: {
  workflowId: string;
  runId: string;
}) {
  const { message } = AntdApp.useApp();
  const [run, setRun] = useState<AdminWorkflowRunDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const detail = await getWorkflowRunDetail(workflowId, runId);
      setRun(detail);
    } catch (err) {
      setError(describeAdminError(err));
    } finally {
      setLoading(false);
    }
  }, [runId, workflowId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleRetry = async () => {
    if (!run) return;
    setActionBusy(true);
    try {
      await retryWorkflowRun(
        workflowId,
        run.runId,
        { expectedAttempt: run.attemptSeq },
        createIdempotencyKey(),
      );
      message.success('已重新入队重试');
      await load();
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleWithdraw = async (reason: string) => {
    if (!run) return;
    setActionBusy(true);
    try {
      await withdrawWorkflowRun(workflowId, run.runId, { reason });
      message.success('已撤回该期次');
      setWithdrawOpen(false);
      await load();
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleStartCorrection = async () => {
    if (!run) return;
    setActionBusy(true);
    try {
      const accepted = await triggerWorkflowRun(
        workflowId,
        { correctsIssueId: run.runId },
        createIdempotencyKey(),
      );
      message.success('已创建更正草稿任务，正在跳转查看');
      navigate(workflowRunDetailPath(workflowId, accepted.runId));
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleConfirmCorrection = async () => {
    if (!run || !run.payloadHash) return;
    setActionBusy(true);
    try {
      await confirmWorkflowCorrection(workflowId, run.runId, {
        payloadHash: run.payloadHash,
      });
      message.success('更正稿已确认发布');
      await load();
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const canRetry = run?.state === 'failed';
  const canWithdraw =
    run?.state === 'success' && !run.withdrawnAt && run.outcome === 'edition';
  const canCreateCorrection =
    run?.state === 'success' &&
    !run.withdrawnAt &&
    run.runKind !== 'correction' &&
    run.outcome === 'edition';
  const canConfirmCorrection =
    run?.runKind === 'correction' &&
    run.state === 'success' &&
    !run.correctionConfirmedAt &&
    Boolean(run.payloadHash);

  return (
    <Flex vertical gap={16}>
      <Flex justify="space-between" align="center" gap={8} wrap>
        <Space>
          <Button
            type="text"
            icon={<ArrowLeftOutlined />}
            onClick={() => navigate(workflowDetailPath(workflowId))}
          >
            返回栏目
          </Button>
          <Typography.Title level={4} style={{ margin: 0 }}>
            运行与期次详情
          </Typography.Title>
          {run && <Typography.Text code>{run.runId}</Typography.Text>}
        </Space>

        <Space wrap>
          <Button
            icon={<ReloadOutlined />}
            loading={loading}
            onClick={() => void load()}
          >
            刷新
          </Button>
          {canRetry && (
            <Button
              type="primary"
              loading={actionBusy}
              onClick={() => void handleRetry()}
            >
              重试本次运行
            </Button>
          )}
          {canCreateCorrection && (
            <Button
              loading={actionBusy}
              onClick={() => void handleStartCorrection()}
            >
              生成更正稿
            </Button>
          )}
          {canConfirmCorrection && (
            <Button
              type="primary"
              loading={actionBusy}
              onClick={() => void handleConfirmCorrection()}
            >
              确认发布更正稿
            </Button>
          )}
          {canWithdraw && (
            <Button
              danger
              loading={actionBusy}
              onClick={() => setWithdrawOpen(true)}
            >
              撤回该期次
            </Button>
          )}
        </Space>
      </Flex>

      {error && <Alert type="error" showIcon message={error} />}

      {run && (
        <>
          {run.withdrawnAt && (
            <Alert
              type="warning"
              showIcon
              message={`该期次已于 ${formatIso(run.withdrawnAt)} 撤回`}
              description={run.withdrawReason ?? '无撤回备注'}
            />
          )}
          {run.state === 'failed' && run.errorMessage && (
            <Alert
              type="error"
              showIcon
              message={`运行失败（${run.errorCode ?? 'unknown'}）`}
              description={run.errorMessage}
            />
          )}

          <Card size="small" title="运行元数据">
            <Descriptions size="small" column={{ xs: 1, sm: 2, md: 3 }}>
              <Descriptions.Item label="运行状态">
                <Tag
                  color={
                    run.state === 'success'
                      ? 'green'
                      : run.state === 'failed'
                        ? 'red'
                        : 'blue'
                  }
                >
                  {run.state}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="出刊结果">
                {run.outcome ?? '—'}
              </Descriptions.Item>
              <Descriptions.Item label="覆盖度">
                {run.coverage ?? '—'}
              </Descriptions.Item>
              <Descriptions.Item label="运行类型">
                {run.runKind}（{run.trigger} · 第 {run.attemptSeq} 次尝试）
              </Descriptions.Item>
              <Descriptions.Item label="契约主版本">
                v{run.contractMajor}（{run.releaseId.slice(0, 8)}）
              </Descriptions.Item>
              <Descriptions.Item label="有效条目">
                {run.validItemCount}
              </Descriptions.Item>
              <Descriptions.Item label="统计窗口起点">
                {formatIso(run.windowStart)}
              </Descriptions.Item>
              <Descriptions.Item label="统计截止（asOf）">
                {formatIso(run.asOf)}
              </Descriptions.Item>
              <Descriptions.Item label="成稿/核查时间">
                {formatIso(run.issuedAt ?? run.lastCheckedAt)}
              </Descriptions.Item>
              {run.correctsIssueId && (
                <Descriptions.Item label="更正目标期次">
                  <Typography.Text code>{run.correctsIssueId}</Typography.Text>
                  {run.correctionConfirmedAt
                    ? `（已于 ${formatIso(run.correctionConfirmedAt)} 确认）`
                    : '（待确认）'}
                </Descriptions.Item>
              )}
              {run.usage && (
                <Descriptions.Item label="资源消耗" span={2}>
                  搜索 {run.usage.searchCalls} 次 · 阅读{' '}
                  {run.usage.articleReads} 次 · 模型 {run.usage.modelCalls} 次
                  {run.usage.durationMs !== undefined
                    ? ` · 耗时 ${run.usage.durationMs} ms`
                    : ''}
                </Descriptions.Item>
              )}
            </Descriptions>
            {run.partialReasons.length > 0 && (
              <Alert
                style={{ marginTop: 12 }}
                type="warning"
                showIcon
                message="部分覆盖原因"
                description={run.partialReasons.join('；')}
              />
            )}
          </Card>

          <Card size="small" title="阅读视图与证据溯源">
            <WorkflowReaderPreview
              readerView={run.readerPreview}
              provenance={run.provenance}
              badges={[
                {
                  label:
                    run.outcome === 'no_change'
                      ? '本次无新增'
                      : run.validItemCount === 0
                        ? '空期'
                        : '正式期次',
                  color:
                    run.outcome === 'edition' && run.validItemCount > 0
                      ? 'blue'
                      : 'default',
                },
              ]}
              coverageFootnote={
                run.coverage === 'partial' ? '本期为部分覆盖结果' : null
              }
            />
          </Card>

          <Collapse
            items={[
              {
                key: 'payload-json',
                label: '原始结构化输出 JSON（payload）',
                children: (
                  <pre
                    style={{
                      margin: 0,
                      maxHeight: 420,
                      overflow: 'auto',
                      fontSize: 12,
                      background: '#fafafa',
                      padding: 12,
                      borderRadius: 6,
                    }}
                  >
                    {JSON.stringify(run.payload, null, 2)}
                  </pre>
                ),
              },
            ]}
          />

          <WithdrawRunModal
            open={withdrawOpen}
            runId={run.runId}
            submitting={actionBusy}
            onCancel={() => setWithdrawOpen(false)}
            onConfirm={(reason) => void handleWithdraw(reason)}
          />
        </>
      )}
    </Flex>
  );
}
