import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Checkbox,
  Descriptions,
  Flex,
  Input,
  InputNumber,
  Modal,
  Radio,
  Result,
  Select,
  Space,
  Spin,
  Switch,
  Tag,
  Typography,
} from 'antd';
import {
  CheckCircleFilled,
  CopyOutlined,
  ExportOutlined,
  PlayCircleOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type {
  AdminWorkflowDetail,
  AdminWorkflowPreviewItem,
  AdminWorkflowRunDetail,
  AdminWorkflowRunItem,
  TaskSchedulePlan,
  WorkflowDeliveryMode,
} from '@contracts';
import {
  AdminApiError,
  describeAdminError,
  getWorkflowDetail,
  getWorkflowRunDetail,
  publishWorkflowVersion,
  triggerWorkflowRun,
  updateWorkflowVisibility,
} from '../../../api/admin';
import {
  TaskSchedulePicker,
  type ScheduleFrequency,
} from '../../tasks/TaskSchedulePicker';
import { createIdempotencyKey } from '../navigation';
import {
  COMMON_TIMEZONE_OPTIONS,
  formatInTimezone,
} from '../utils/workflowLabels';
import { WorkflowReaderPreview } from './WorkflowReaderPreview';

const ALLOWED_FREQUENCIES: ScheduleFrequency[] = [
  'hours',
  'daily',
  'weekly',
  'monthly',
];

function defaultPlan(freq: ScheduleFrequency): TaskSchedulePlan {
  switch (freq) {
    case 'hours':
      return { frequency: 'hours', interval: 6, minute: 0 };
    case 'weekly':
      return {
        frequency: 'weekly',
        daysOfWeek: [1, 2, 3, 4, 5],
        time: '09:00',
      };
    case 'monthly':
      return { frequency: 'monthly', dayOfMonth: 1, time: '09:00' };
    case 'daily':
    default:
      return { frequency: 'daily', time: '09:00' };
  }
}

export function PublishChannelModal({
  open,
  workflow,
  formalRuns,
  latestPreview,
  sourceTitleMap,
  onClose,
  onWorkflowUpdated,
  onRunsChanged,
}: {
  open: boolean;
  workflow: AdminWorkflowDetail;
  formalRuns: AdminWorkflowRunItem[];
  latestPreview: AdminWorkflowPreviewItem | null;
  sourceTitleMap?: ReadonlyMap<string, string>;
  onClose: () => void;
  onWorkflowUpdated: (detail: AdminWorkflowDetail) => void;
  onRunsChanged: () => void;
}) {
  const { message } = AntdApp.useApp();

  const [targetMajor, setTargetMajor] = useState<number>(
    workflow.activeMajor ?? 1,
  );
  const [majorUpgradeHint, setMajorUpgradeHint] = useState<string | null>(null);
  const [stepBusy, setStepBusy] = useState(false);
  const [stepError, setStepError] = useState<string | null>(null);

  const [selectedIssueId, setSelectedIssueId] = useState<string>('');
  const [selectedIssueDetail, setSelectedIssueDetail] =
    useState<AdminWorkflowRunDetail | null>(null);
  const [issuePolling, setIssuePolling] = useState(false);

  const [deliveryMode, setDeliveryMode] = useState<WorkflowDeliveryMode>(
    workflow.deliveryMode ??
      workflow.draftSpec.output.deliveryMode ??
      'reader_and_api',
  );
  const [confirmEmptyReader, setConfirmEmptyReader] = useState(false);

  const [enableSchedule, setEnableSchedule] = useState<boolean>(true);
  const [schedulePlan, setSchedulePlan] = useState<TaskSchedulePlan>({
    frequency: 'daily',
    time: '09:00',
  });
  const [scheduleTimezone, setScheduleTimezone] = useState<string>(
    workflow.timezone || 'Asia/Shanghai',
  );

  const [publishedSuccess, setPublishedSuccess] =
    useState<AdminWorkflowDetail | null>(null);

  // 打开弹窗时重置向导状态
  useEffect(() => {
    if (!open) return;
    setPublishedSuccess(null);
    setStepError(null);
    setMajorUpgradeHint(null);
    setTargetMajor(workflow.activeMajor ?? 1);
    setDeliveryMode(
      workflow.deliveryMode ??
        workflow.draftSpec.output.deliveryMode ??
        'reader_and_api',
    );
    setConfirmEmptyReader(false);
    setEnableSchedule(workflow.visible ? workflow.scheduleEnabled : true);
    setScheduleTimezone(workflow.timezone || 'Asia/Shanghai');
    if (
      workflow.schedulePlan &&
      workflow.schedulePlan.frequency !== 'minutes'
    ) {
      setSchedulePlan(workflow.schedulePlan);
    } else {
      setSchedulePlan({ frequency: 'daily', time: '09:00' });
    }
  }, [open, workflow]);

  // 查找已锁定当前草稿摘要的最新不可变版本
  const matchingRelease = useMemo(
    () =>
      workflow.versions.find((v) => v.draftHash === workflow.draftHash) ?? null,
    [workflow.draftHash, workflow.versions],
  );

  // 查找属于当前目标版本的可公开正式期次
  const candidateIssues = useMemo(() => {
    if (!matchingRelease) return [];
    return formalRuns.filter(
      (r) =>
        r.releaseId === matchingRelease.releaseId &&
        r.state === 'success' &&
        !r.withdrawnAt &&
        r.outcome === 'edition' &&
        r.runKind !== 'correction',
    );
  }, [formalRuns, matchingRelease]);

  const effectiveIssueId = useMemo(() => {
    if (
      selectedIssueId &&
      candidateIssues.some((c) => c.runId === selectedIssueId)
    ) {
      return selectedIssueId;
    }
    return candidateIssues[0]?.runId ?? '';
  }, [candidateIssues, selectedIssueId]);

  // 自动加载所选正式首期的卡片预览，让管理员真正看见要公开的内容
  useEffect(() => {
    if (!open || !effectiveIssueId) {
      setSelectedIssueDetail(null);
      return;
    }
    let cancelled = false;
    void getWorkflowRunDetail(workflow.id, effectiveIssueId)
      .then((detail) => {
        if (!cancelled) setSelectedIssueDetail(detail);
      })
      .catch(() => {
        // 忽略详情加载瞬时错误
      });
    return () => {
      cancelled = true;
    };
  }, [effectiveIssueId, open, workflow.id]);

  // 判断当前试跑是否可直接免配额晋升为首期
  const canPromotePreview = Boolean(
    latestPreview &&
    latestPreview.state === 'success' &&
    latestPreview.payload !== null &&
    latestPreview.draftHash === workflow.draftHash,
  );

  const ensureReleaseLocked = async (
    majorOverride?: number,
  ): Promise<{ releaseId: string; detail: AdminWorkflowDetail } | null> => {
    if (matchingRelease) {
      return { releaseId: matchingRelease.releaseId, detail: workflow };
    }
    const desiredMajor = majorOverride ?? targetMajor;
    try {
      const pub = await publishWorkflowVersion(workflow.id, {
        baseRevision: workflow.editRevision,
        draftHash: workflow.draftHash,
        contractMajor: desiredMajor,
      });
      const fresh = await getWorkflowDetail(workflow.id);
      onWorkflowUpdated(fresh);
      return { releaseId: pub.releaseId, detail: fresh };
    } catch (err) {
      if (
        err instanceof AdminApiError &&
        err.code === 'workflow_major_contract_mismatch'
      ) {
        const nextMajor = Math.max(desiredMajor, workflow.activeMajor ?? 1) + 1;
        setTargetMajor(nextMajor);
        setMajorUpgradeHint(
          `检测到输出字段结构或语义已改变，不能覆盖现有 v${desiredMajor} 接口契约；已自动为你切换为新主版本 v${nextMajor}，请再点一次确认升级。`,
        );
        return null;
      }
      setStepError(describeAdminError(err));
      return null;
    }
  };

  const handlePromoteFromPreview = async () => {
    if (!latestPreview) return;
    setStepBusy(true);
    setStepError(null);
    try {
      const locked = await ensureReleaseLocked();
      if (!locked) return;
      const promoted = await triggerWorkflowRun(
        workflow.id,
        {
          releaseId: locked.releaseId,
          fromPreviewId: latestPreview.previewId,
        },
        createIdempotencyKey(),
      );
      setSelectedIssueId(promoted.runId);
      const fresh = await getWorkflowDetail(workflow.id);
      onWorkflowUpdated(fresh);
      onRunsChanged();
      const runDetail = await getWorkflowRunDetail(workflow.id, promoted.runId);
      setSelectedIssueDetail(runDetail);
      message.success('已免配额将试跑结果采纳为正式首期！');
    } catch (err) {
      setStepError(describeAdminError(err));
    } finally {
      setStepBusy(false);
    }
  };

  const handleGenerateFreshFirstIssue = async () => {
    setStepBusy(true);
    setIssuePolling(true);
    setStepError(null);
    try {
      const locked = await ensureReleaseLocked();
      if (!locked) {
        setIssuePolling(false);
        return;
      }
      const accepted = await triggerWorkflowRun(
        workflow.id,
        { releaseId: locked.releaseId },
        createIdempotencyKey(),
      );
      const deadline = Date.now() + 180_000;
      while (Date.now() < deadline) {
        await new Promise((r) => setTimeout(r, 1400));
        const detail = await getWorkflowRunDetail(workflow.id, accepted.runId);
        if (detail.state === 'success') {
          if (detail.outcome !== 'edition') {
            setStepError(
              '本次运行结果为「核查无新增」，无法作为公开首期；请扩大时间窗口或调整筛选条件后再试。',
            );
          } else {
            setSelectedIssueId(detail.runId);
            setSelectedIssueDetail(detail);
            const fresh = await getWorkflowDetail(workflow.id);
            onWorkflowUpdated(fresh);
            onRunsChanged();
          }
          setIssuePolling(false);
          return;
        }
        if (detail.state === 'failed') {
          setStepError(
            detail.errorMessage ?? '首期生成失败，请返回工作台查看诊断',
          );
          setIssuePolling(false);
          return;
        }
      }
      setStepError('等待首期生成超时，请稍后在运行记录中查看');
    } catch (err) {
      setStepError(describeAdminError(err));
    } finally {
      setStepBusy(false);
      setIssuePolling(false);
    }
  };

  const selectedRunSummary = candidateIssues.find(
    (c) => c.runId === effectiveIssueId,
  );
  const selectedItemCount =
    selectedIssueDetail?.validItemCount ??
    selectedRunSummary?.validItemCount ??
    null;
  const needsEmptyDoubleConfirm =
    deliveryMode === 'reader_and_api' && selectedItemCount === 0;

  // 底部主按钮不可用的原因：明确告诉管理员还缺哪一步，避免「按钮点不动」的困惑。
  const stepOneIncomplete = !matchingRelease || !effectiveIssueId;
  const okBlockedHint = issuePolling
    ? '正在生成公开首期，请稍候…'
    : stepOneIncomplete
      ? '还差一步：请先在第 1 步选定一期待公开内容'
      : needsEmptyDoubleConfirm && !confirmEmptyReader
        ? '当前首期为 0 条内容，请先勾选确认空期'
        : null;
  const okText = issuePolling
    ? '正在生成首期…'
    : stepOneIncomplete
      ? '请先完成第 1 步'
      : needsEmptyDoubleConfirm && !confirmEmptyReader
        ? '请先确认空期'
        : '确认公开上线';

  const handleFinalGoLive = async () => {
    if (!matchingRelease || !effectiveIssueId) return;
    setStepBusy(true);
    setStepError(null);
    try {
      const updated = await updateWorkflowVisibility(workflow.id, {
        baseRevision: workflow.editRevision,
        visible: true,
        releaseId: matchingRelease.releaseId,
        issueId: effectiveIssueId,
        deliveryMode,
        schedule: enableSchedule
          ? {
              enabled: true,
              plan: schedulePlan,
              timezone: scheduleTimezone,
            }
          : undefined,
      });
      onWorkflowUpdated(updated);
      setPublishedSuccess(updated);
      message.success('栏目已成功公开上线！');
    } catch (err) {
      setStepError(describeAdminError(err));
    } finally {
      setStepBusy(false);
    }
  };

  const copyFullUrl = (pathOrUrl: string, label: string) => {
    const full = pathOrUrl.startsWith('/')
      ? `${window.location.origin}${pathOrUrl}`
      : pathOrUrl;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(full).then(() => {
        message.success(`已复制${label}`);
      });
    }
  };

  if (publishedSuccess) {
    return (
      <Modal
        open={open}
        width={680}
        title="栏目已公开上线"
        footer={[
          publishedSuccess.publicEndpoints.readerUrl ? (
            <Button
              key="open-reader"
              type="primary"
              icon={<ExportOutlined />}
              href={publishedSuccess.publicEndpoints.readerUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              打开公开阅读页
            </Button>
          ) : null,
          <Button key="done" onClick={onClose}>
            完成并返回工作台
          </Button>,
        ]}
        onCancel={onClose}
      >
        <Result
          status="success"
          title={`「${publishedSuccess.name}」已正式对外生效`}
          subTitle={
            publishedSuccess.scheduleEnabled
              ? `已同步启用定时自动更新（下次运行：${formatInTimezone(publishedSuccess.nextRunAt, publishedSuccess.timezone)}）`
              : '当前为按需手动更新模式，你可随时在设置页开启自动排期'
          }
          style={{ padding: '12px 0' }}
        />
        <Descriptions size="small" column={1} bordered>
          {publishedSuccess.publicEndpoints.readerUrl && (
            <Descriptions.Item label="公开阅读页">
              <Space wrap>
                <a
                  href={publishedSuccess.publicEndpoints.readerUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {window.location.origin}
                  {publishedSuccess.publicEndpoints.readerUrl}
                </a>
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() =>
                    copyFullUrl(
                      publishedSuccess.publicEndpoints.readerUrl!,
                      '公开阅读页链接',
                    )
                  }
                >
                  复制链接
                </Button>
              </Space>
            </Descriptions.Item>
          )}
          {publishedSuccess.publicEndpoints.latestUrl && (
            <Descriptions.Item label="最新一期 JSON API">
              <Space wrap>
                <code>
                  {window.location.origin}
                  {publishedSuccess.publicEndpoints.latestUrl}
                </code>
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() =>
                    copyFullUrl(
                      publishedSuccess.publicEndpoints.latestUrl!,
                      '最新一期 API 地址',
                    )
                  }
                >
                  复制
                </Button>
              </Space>
            </Descriptions.Item>
          )}
          {publishedSuccess.publicEndpoints.schemaUrl && (
            <Descriptions.Item label="JSON Schema">
              <Space wrap>
                <code>
                  {window.location.origin}
                  {publishedSuccess.publicEndpoints.schemaUrl}
                </code>
                <Button
                  size="small"
                  icon={<CopyOutlined />}
                  onClick={() =>
                    copyFullUrl(
                      publishedSuccess.publicEndpoints.schemaUrl!,
                      'Schema 地址',
                    )
                  }
                >
                  复制
                </Button>
              </Space>
            </Descriptions.Item>
          )}
        </Descriptions>
      </Modal>
    );
  }

  return (
    <Modal
      open={open}
      width={720}
      title={
        workflow.visible
          ? `发布新主版契约并切换上线（${workflow.name}）`
          : `一键上线公开栏目（${workflow.name}）`
      }
      okText={okText}
      cancelText="稍后再说"
      confirmLoading={stepBusy && !issuePolling}
      okButtonProps={{
        disabled:
          !matchingRelease ||
          !effectiveIssueId ||
          issuePolling ||
          (needsEmptyDoubleConfirm && !confirmEmptyReader),
      }}
      onCancel={onClose}
      onOk={() => void handleFinalGoLive()}
    >
      <Flex vertical gap={14}>
        {stepError && <Alert type="error" showIcon message={stepError} />}
        {majorUpgradeHint && (
          <Alert type="warning" showIcon message={majorUpgradeHint} />
        )}

        {/* 步骤 1：准备并核验首期内容 */}
        <Card
          size="small"
          type="inner"
          title={
            <Space>
              <Tag color={effectiveIssueId ? 'success' : 'processing'}>
                第 1 步
              </Tag>
              <span>确认公开首期内容</span>
              {matchingRelease && (
                <Tag color="blue">
                  版本 #{matchingRelease.releaseNo} · 契约 v
                  {matchingRelease.contractMajor}
                </Tag>
              )}
            </Space>
          }
          extra={
            !matchingRelease ? (
              <Space size={6}>
                <span style={{ fontSize: 12 }}>目标契约版本 v</span>
                <InputNumber
                  size="small"
                  min={1}
                  max={99}
                  value={targetMajor}
                  onChange={(v) => {
                    if (typeof v === 'number') setTargetMajor(v);
                  }}
                />
              </Space>
            ) : null
          }
        >
          {issuePolling ? (
            <Flex
              vertical
              align="center"
              gap={8}
              style={{ padding: '18px 12px' }}
            >
              <Spin />
              <Typography.Text>
                正在采集来源并生成公开首期内容，请稍候（约 5–25 秒）…
              </Typography.Text>
            </Flex>
          ) : !effectiveIssueId ? (
            <Flex vertical gap={12}>
              {canPromotePreview ? (
                <Alert
                  type="success"
                  showIcon
                  icon={<CheckCircleFilled />}
                  message="已检测到与当前配置完全一致的试跑成功结果"
                  description="可直接将该试跑成稿采纳为正式公开首期（零额外模型与搜索消耗），无需重复等待。"
                  action={
                    <Button
                      type="primary"
                      icon={<ThunderboltOutlined />}
                      loading={stepBusy}
                      onClick={() => void handlePromoteFromPreview()}
                    >
                      采纳试跑结果为首期（推荐）
                    </Button>
                  }
                />
              ) : (
                <Alert
                  type="info"
                  showIcon
                  message="尚未生成当前配置的首期正式内容"
                  description="为保证读者打开页面即有经过核验的真实内容，请点击下方按钮自动锁定版本并生成首期。"
                />
              )}

              <Space wrap>
                <Button
                  type={canPromotePreview ? 'default' : 'primary'}
                  icon={<PlayCircleOutlined />}
                  loading={stepBusy}
                  onClick={() => void handleGenerateFreshFirstIssue()}
                >
                  {canPromotePreview
                    ? '重新实时采集生成首期'
                    : '锁定版本并立即生成首期'}
                </Button>
              </Space>
            </Flex>
          ) : (
            <Flex vertical gap={10}>
              <Flex justify="space-between" align="center" gap={8} wrap>
                <Select
                  style={{ flex: 1, minWidth: 260 }}
                  value={effectiveIssueId}
                  onChange={(val) => {
                    setSelectedIssueId(val);
                    setConfirmEmptyReader(false);
                  }}
                  options={candidateIssues.map((run) => ({
                    value: run.runId,
                    label: `期次 ${formatInTimezone(run.asOf, workflow.timezone)} · 共 ${run.validItemCount} 条（ID: ${run.runId.slice(0, 8)}）`,
                  }))}
                />
                <Button
                  size="small"
                  loading={stepBusy}
                  onClick={() => void handleGenerateFreshFirstIssue()}
                >
                  重新生成一期
                </Button>
              </Flex>

              {selectedIssueDetail && (
                <div
                  style={{
                    maxHeight: 240,
                    overflow: 'auto',
                    padding: 8,
                    background: '#fafafa',
                    borderRadius: 8,
                    border: '1px solid #f0f0f0',
                  }}
                >
                  <WorkflowReaderPreview
                    readerView={selectedIssueDetail.readerPreview}
                    provenance={null}
                    payload={
                      selectedIssueDetail.readerPreview
                        ? undefined
                        : selectedIssueDetail.payload
                    }
                    timezone={workflow.timezone}
                    sourceTitleMap={sourceTitleMap}
                    badges={[{ label: '待公开首期预览', color: 'green' }]}
                  />
                </div>
              )}
            </Flex>
          )}
        </Card>

        {/* 步骤 2：交付方式与自动更新计划 */}
        <Card
          size="small"
          type="inner"
          title={
            <Space>
              <Tag color="blue">第 2 步</Tag>
              <span>确认交付方式与自动更新排期</span>
            </Space>
          }
        >
          <Flex vertical gap={12}>
            <Flex vertical gap={6}>
              <Typography.Text strong>对外交付形式</Typography.Text>
              <Radio.Group
                value={deliveryMode}
                onChange={(e) => {
                  setDeliveryMode(e.target.value as WorkflowDeliveryMode);
                  setConfirmEmptyReader(false);
                }}
                options={[
                  {
                    value: 'reader_and_api',
                    label: '公开阅读页 + 版本化 JSON API（推荐）',
                  },
                  {
                    value: 'api_only',
                    label: '仅开放 JSON API（不在 /feeds 目录展示网页）',
                  },
                ]}
              />
            </Flex>

            {needsEmptyDoubleConfirm && (
              <Alert
                type="warning"
                showIcon
                message="当前所选首期为 0 条内容（空期）"
                description={
                  <Checkbox
                    checked={confirmEmptyReader}
                    onChange={(e) => setConfirmEmptyReader(e.target.checked)}
                  >
                    我已确认首期确实无新增，同意以空期状态开启阅读页
                  </Checkbox>
                }
              />
            )}

            <Flex
              justify="space-between"
              align="center"
              style={{ paddingTop: 8, borderTop: '1px solid #f0f0f0' }}
            >
              <Flex vertical gap={2}>
                <Typography.Text strong>
                  上线后同时开启定时自动更新
                </Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  开启后系统将按下方周期自动采集并发布新期次，无需人工值守
                </Typography.Text>
              </Flex>
              <Switch checked={enableSchedule} onChange={setEnableSchedule} />
            </Flex>

            {enableSchedule && (
              <Flex
                vertical
                gap={10}
                style={{
                  padding: '10px 12px',
                  background: '#fafafa',
                  borderRadius: 8,
                }}
              >
                <TaskSchedulePicker
                  plan={schedulePlan}
                  disabled={stepBusy}
                  allowedFrequencies={ALLOWED_FREQUENCIES}
                  onFrequencyChange={(freq) =>
                    setSchedulePlan(defaultPlan(freq))
                  }
                  onChange={setSchedulePlan}
                />
                <Flex align="center" gap={8} wrap>
                  <Typography.Text style={{ fontSize: 13 }}>
                    排期时区：
                  </Typography.Text>
                  <Select
                    size="small"
                    style={{ minWidth: 240 }}
                    value={scheduleTimezone}
                    onChange={setScheduleTimezone}
                    options={COMMON_TIMEZONE_OPTIONS}
                  />
                </Flex>
              </Flex>
            )}
          </Flex>
        </Card>

        {okBlockedHint && (
          <Alert
            type={issuePolling ? 'info' : 'warning'}
            showIcon
            message={okBlockedHint}
            description={
              stepOneIncomplete && !issuePolling
                ? canPromotePreview
                  ? '检测到的成功试跑可直接采纳为首期（零额外模型与搜索消耗），采纳后底部「确认公开上线」立即可用。'
                  : '请在第 1 步生成并选定首期内容；完成后底部「确认公开上线」即可点击。'
                : undefined
            }
            action={
              canPromotePreview && stepOneIncomplete && !issuePolling ? (
                <Button
                  type="primary"
                  size="small"
                  loading={stepBusy}
                  onClick={() => void handlePromoteFromPreview()}
                >
                  采纳试跑结果为首期
                </Button>
              ) : undefined
            }
          />
        )}
      </Flex>
    </Modal>
  );
}

export function PauseScheduleModal({
  open,
  hasRunningTask,
  submitting,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  hasRunningTask: boolean;
  submitting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={open}
      title="暂停自动更新排期"
      okText="确认暂停"
      cancelText="取消"
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={onConfirm}
    >
      <Flex vertical gap={10}>
        <Typography.Paragraph style={{ margin: 0 }}>
          暂停后系统将停止按周期自动生成新期次；已公开发布的历史期次仍可正常阅读，阅读页顶部会提示「自动更新已暂停」。
        </Typography.Paragraph>
        {hasRunningTask && (
          <Alert
            type="warning"
            showIcon
            message="当前有一条正在执行中的任务"
            description="暂停排期不会中断已在运行中的本期任务。"
          />
        )}
      </Flex>
    </Modal>
  );
}

export function UnpublishChannelModal({
  open,
  slug,
  submitting,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  slug: string;
  submitting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal
      open={open}
      title="确认下线栏目（关闭对外访问）"
      okText="确认下线"
      cancelText="取消"
      okButtonProps={{ danger: true }}
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={onConfirm}
    >
      <Alert
        type="error"
        showIcon
        message="所有公开阅读页与 JSON API 链接将立即返回 404"
        description={`下线栏目「${slug}」后：/feeds/${slug} 与 /api/feeds/${slug}/v*/* 将立即停止对外访问，自动排期也会同步关闭。管理端历史记录仍会完整保留，后续可随时重新上线。`}
      />
    </Modal>
  );
}

export function WithdrawRunModal({
  open,
  runId,
  submitting,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  runId: string;
  submitting: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}) {
  const [reason, setReason] = useState('');
  const trimmed = reason.trim();

  return (
    <Modal
      open={open}
      title="撤回已发布期次"
      okText="确认撤回"
      cancelText="取消"
      okButtonProps={{ danger: true, disabled: trimmed.length === 0 }}
      confirmLoading={submitting}
      onCancel={() => {
        setReason('');
        onCancel();
      }}
      onOk={() => {
        if (!trimmed) return;
        onConfirm(trimmed);
        setReason('');
      }}
    >
      <Flex vertical gap={10}>
        <Typography.Paragraph style={{ margin: 0 }}>
          撤回期次 <Typography.Text code>{runId.slice(0, 8)}</Typography.Text>{' '}
          后，其固定期次链接将立即返回
          404，公开最新页会自动回退展示上一期正常期次。撤回完成后，你可在该期详情页基于原证据快照生成更正稿。
        </Typography.Paragraph>
        <Flex vertical gap={6}>
          <Typography.Text strong>
            内部撤回原因（必填，不会向外部读者公开）
          </Typography.Text>
          <Input.TextArea
            rows={3}
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="例如：摘要表述有歧义，撤回后基于原证据快照重新生成更正稿"
          />
        </Flex>
      </Flex>
    </Modal>
  );
}

export function DeleteDraftModal({
  open,
  slug,
  name,
  everPublished = false,
  visible = false,
  submitting,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  slug: string;
  name?: string;
  everPublished?: boolean;
  visible?: boolean;
  submitting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const [ackPublished, setAckPublished] = useState(false);
  const requiresForceAck = everPublished || visible;

  useEffect(() => {
    if (!open) setAckPublished(false);
  }, [open]);

  return (
    <Modal
      open={open}
      title={requiresForceAck ? '彻底删除简报栏目（永久清理）' : '删除简报草稿'}
      okText="确认彻底删除"
      cancelText="取消"
      okButtonProps={{
        danger: true,
        disabled: requiresForceAck && !ackPublished,
      }}
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={onConfirm}
    >
      {requiresForceAck ? (
        <Flex vertical gap={12}>
          <Alert
            type="error"
            showIcon
            message={`即将永久删除栏目「${name ?? slug}」（${slug}）`}
            description={`该栏目${visible ? '当前正在公开上线运行中' : '曾对外公开发布过'}。彻底删除将立即关闭 /feeds/${slug} 与 /api/feeds/${slug}/* 接口，永久清空全部历史期次、版本快照与试跑数据，并释放标识 ${slug}。若只需暂停对外展示但保留历史记录，建议改用「下线栏目」或「归档」。`}
          />
          <Checkbox
            checked={ackPublished}
            onChange={(e) => setAckPublished(e.target.checked)}
          >
            我确认无需保留该栏目的公开链接与历史期次，执行永久删除
          </Checkbox>
        </Flex>
      ) : (
        <Typography.Paragraph style={{ margin: 0 }}>
          确认删除简报草稿{' '}
          <Typography.Text strong>{name ?? slug}</Typography.Text>（
          <Typography.Text code>{slug}</Typography.Text>
          ）？删除后将一并清理试跑记录并释放该英文标识供新栏目使用，此操作不可恢复。
        </Typography.Paragraph>
      )}
    </Modal>
  );
}
