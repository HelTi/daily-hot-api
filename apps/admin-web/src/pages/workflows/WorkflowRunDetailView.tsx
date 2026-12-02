import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Collapse,
  Descriptions,
  Flex,
  Space,
  Spin,
  Tag,
  Typography,
} from 'antd';
import {
  ArrowLeftOutlined,
  CheckOutlined,
  EditOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import type {
  AdminWorkflowCapabilitiesResponse,
  AdminWorkflowRunDetail,
} from '@contracts';
import {
  confirmWorkflowCorrection,
  describeAdminError,
  getWorkflowCapabilities,
  getWorkflowDetail,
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
import {
  formatCoverage,
  formatInTimezone,
  formatPartialReason,
  formatRunKind,
  formatRunOutcome,
  formatRunState,
  formatTrigger,
  runStateColor,
} from './utils/workflowLabels';

export function WorkflowRunDetailView({
  workflowId,
  runId,
}: {
  workflowId: string;
  runId: string;
}) {
  const { message } = AntdApp.useApp();
  const [run, setRun] = useState<AdminWorkflowRunDetail | null>(null);
  const [workflowTimezone, setWorkflowTimezone] =
    useState<string>('Asia/Shanghai');
  const [workflowName, setWorkflowName] = useState<string>('');
  const [capabilities, setCapabilities] =
    useState<AdminWorkflowCapabilitiesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [withdrawOpen, setWithdrawOpen] = useState(false);

  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      setError(null);
      try {
        const detail = await getWorkflowRunDetail(workflowId, runId);
        setRun(detail);
      } catch (err) {
        setError(describeAdminError(err));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [runId, workflowId],
  );

  useEffect(() => {
    void load();
    void getWorkflowDetail(workflowId)
      .then((wf) => {
        setWorkflowTimezone(wf.timezone || 'Asia/Shanghai');
        setWorkflowName(wf.name);
      })
      .catch(() => {});
    void getWorkflowCapabilities()
      .then(setCapabilities)
      .catch(() => {});
  }, [load, workflowId]);

  // 当任务处于排队/执行/等待重试状态时自动轮询，无需管理员手动狂点刷新
  useEffect(() => {
    if (
      !run ||
      (run.state !== 'queued' &&
        run.state !== 'running' &&
        run.state !== 'retry_wait')
    ) {
      return;
    }
    const timer = setTimeout(() => {
      void load(true);
    }, 1500);
    return () => clearTimeout(timer);
  }, [load, run]);

  const sourceTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of capabilities?.hotSourceCatalog ?? []) {
      map.set(item.name, item.title);
    }
    return map;
  }, [capabilities]);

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
      message.success('已重新入队执行，正在自动同步最新状态…');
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
      message.success(
        '已撤回该期次；如需修正内容可点击「基于原快照生成更正稿」',
      );
      setWithdrawOpen(false);
      await load();
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleStartCorrection = async () => {
    if (!run || !run.snapshotId) return;
    setActionBusy(true);
    try {
      const accepted = await triggerWorkflowRun(
        workflowId,
        {
          correctsIssueId: run.runId,
          snapshotId: run.snapshotId,
        },
        createIdempotencyKey(),
      );
      message.success('已基于原证据快照创建更正稿任务，正在自动生成供审阅…');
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
      message.success('更正稿已确认并正式对外生效！');
      await load();
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const snapshotExpired = Boolean(
    run?.snapshotExpiresAt &&
    new Date(run.snapshotExpiresAt).getTime() <= Date.now(),
  );

  const canRetry = run?.state === 'failed';
  const canWithdraw =
    run?.state === 'success' && !run.withdrawnAt && run.outcome === 'edition';

  // 更正稿闭环：仅在原期已撤回、具备有效未过期快照且自身不是更正稿时展示
  const canCreateCorrection = Boolean(
    run?.state === 'success' &&
    run.withdrawnAt &&
    run.runKind !== 'correction' &&
    run.outcome === 'edition' &&
    run.snapshotId &&
    !snapshotExpired,
  );

  const canConfirmCorrection = Boolean(
    run?.runKind === 'correction' &&
    run.state === 'success' &&
    !run.correctionConfirmedAt &&
    run.payloadHash,
  );

  const isRunning =
    run?.state === 'queued' ||
    run?.state === 'running' ||
    run?.state === 'retry_wait';

  return (
    <Flex vertical gap={16}>
      <Flex justify="space-between" align="center" gap={8} wrap>
        <Space wrap>
          <Button
            type="text"
            icon={<ArrowLeftOutlined />}
            onClick={() => navigate(workflowDetailPath(workflowId))}
          >
            返回{workflowName ? `「${workflowName}」` : '栏目工作台'}
          </Button>
          <Typography.Title level={4} style={{ margin: 0 }}>
            期次与运行详情
          </Typography.Title>
          {run && (
            <Typography.Text code>{run.runId.slice(0, 12)}</Typography.Text>
          )}
          {run && (
            <Tag color={runStateColor(run.state)}>
              {formatRunState(run.state)}
            </Tag>
          )}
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
              type="primary"
              icon={<EditOutlined />}
              loading={actionBusy}
              onClick={() => void handleStartCorrection()}
            >
              基于原快照生成更正稿
            </Button>
          )}
          {canConfirmCorrection && (
            <Button
              type="primary"
              icon={<CheckOutlined />}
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
          {isRunning && (
            <Card size="small" style={{ textAlign: 'center', padding: 16 }}>
              <Flex vertical align="center" gap={8}>
                <Spin />
                <Typography.Text>
                  当前任务处于「{formatRunState(run.state)}
                  」状态，页面正在自动轮询最新进度…
                </Typography.Text>
              </Flex>
            </Card>
          )}

          {run.withdrawnAt && (
            <Alert
              type="warning"
              showIcon
              message={`该期次已于 ${formatInTimezone(run.withdrawnAt, workflowTimezone)} 撤回，对外链接已关闭`}
              description={
                <Flex vertical gap={6}>
                  <div>内部撤回原因：{run.withdrawReason ?? '未填写'}</div>
                  {canCreateCorrection ? (
                    <div>
                      如需使用当前激活版本的提示词在原证据快照上重新生成准确内容，请点击右上角「基于原快照生成更正稿」（零重复采集，审阅确认后才会对外生效）。
                    </div>
                  ) : snapshotExpired ? (
                    <div>
                      原期证据快照已超过 30 天保留期，无法再生成快照更正稿。
                    </div>
                  ) : null}
                </Flex>
              }
            />
          )}

          {canConfirmCorrection && (
            <Alert
              type="info"
              showIcon
              message="更正草稿已生成，等待人工审阅确认"
              description="请核对下方卡片与原始证据摘录无误后，点击右上角「确认发布更正稿」使其正式上线。"
              action={
                <Button
                  type="primary"
                  size="small"
                  loading={actionBusy}
                  onClick={() => void handleConfirmCorrection()}
                >
                  确认发布更正稿
                </Button>
              }
            />
          )}

          {run.state === 'failed' && run.errorMessage && (
            <Alert
              type="error"
              showIcon
              message={`本次运行未成功${run.errorCode ? `（错误码：${run.errorCode}）` : ''}`}
              description={run.errorMessage}
            />
          )}

          <Card size="small" title={`运行信息（时区：${workflowTimezone}）`}>
            <Descriptions size="small" column={{ xs: 1, sm: 2, md: 3 }}>
              <Descriptions.Item label="运行状态">
                <Tag color={runStateColor(run.state)}>
                  {formatRunState(run.state)}
                </Tag>
              </Descriptions.Item>
              <Descriptions.Item label="出刊结果">
                {formatRunOutcome(run.outcome)}
              </Descriptions.Item>
              <Descriptions.Item label="来源覆盖状态">
                {formatCoverage(run.coverage)}
              </Descriptions.Item>
              <Descriptions.Item label="运行性质">
                {formatRunKind(run.runKind)}（{formatTrigger(run.trigger)} · 第{' '}
                {run.attemptSeq} 次执行）
              </Descriptions.Item>
              <Descriptions.Item label="契约版本">
                契约 v{run.contractMajor}（版本 ID: {run.releaseId.slice(0, 8)}
                ）
              </Descriptions.Item>
              <Descriptions.Item label="有效条目数">
                {run.validItemCount} 条
              </Descriptions.Item>
              <Descriptions.Item label="统计窗口起点">
                {formatInTimezone(run.windowStart, workflowTimezone)}
              </Descriptions.Item>
              <Descriptions.Item label="统计截止（asOf）">
                {formatInTimezone(run.asOf, workflowTimezone)}
              </Descriptions.Item>
              <Descriptions.Item label="成稿 / 核查完成时间">
                {formatInTimezone(
                  run.issuedAt ?? run.lastCheckedAt ?? run.finishedAt,
                  workflowTimezone,
                )}
              </Descriptions.Item>
              {run.correctsIssueId && (
                <Descriptions.Item label="更正原期 ID" span={2}>
                  <Space wrap>
                    <Typography.Link
                      onClick={() =>
                        navigate(
                          workflowRunDetailPath(
                            workflowId,
                            run.correctsIssueId!,
                          ),
                        )
                      }
                    >
                      <code>{run.correctsIssueId}</code>
                    </Typography.Link>
                    <Tag color={run.correctionConfirmedAt ? 'green' : 'orange'}>
                      {run.correctionConfirmedAt
                        ? `已于 ${formatInTimezone(run.correctionConfirmedAt, workflowTimezone)} 确认生效`
                        : '待审阅确认'}
                    </Tag>
                  </Space>
                </Descriptions.Item>
              )}
              {run.usage && (
                <Descriptions.Item label="资源消耗" span={2}>
                  模型 {run.usage.modelCalls} 次 · 搜索 {run.usage.searchCalls}{' '}
                  次 · 网页精读 {run.usage.articleReads} 篇
                  {run.usage.durationMs !== undefined
                    ? ` · 耗时 ${(run.usage.durationMs / 1000).toFixed(1)}s`
                    : ''}
                </Descriptions.Item>
              )}
            </Descriptions>

            {run.partialReasons.length > 0 && (
              <Alert
                style={{ marginTop: 12 }}
                type="warning"
                showIcon
                message="部分覆盖原因说明"
                description={run.partialReasons
                  .map(formatPartialReason)
                  .join('；')}
              />
            )}
          </Card>

          <Card size="small" title="期次内容预览、节点漏斗与原始证据核验">
            <WorkflowReaderPreview
              readerView={run.readerPreview}
              provenance={run.provenance}
              evidenceMap={run.evidenceMap}
              diagnostics={run.diagnostics}
              payload={run.payload}
              timezone={workflowTimezone}
              sourceTitleMap={sourceTitleMap}
              badges={[
                {
                  label:
                    run.outcome === 'no_change'
                      ? '核查无新增'
                      : run.validItemCount === 0
                        ? '空期（0 条）'
                        : run.runKind === 'correction'
                          ? '更正稿内容'
                          : '正式期次内容',
                  color:
                    run.outcome === 'edition' && run.validItemCount > 0
                      ? 'blue'
                      : 'default',
                },
              ]}
              coverageFootnote={
                run.coverage === 'partial'
                  ? '本期存在部分来源覆盖缺口，仅展示已核实条目'
                  : null
              }
            />
          </Card>

          <Collapse
            size="small"
            items={[
              {
                key: 'payload-json',
                label: '开发者视图：查看本期完整 JSON 输出（payload）',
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
