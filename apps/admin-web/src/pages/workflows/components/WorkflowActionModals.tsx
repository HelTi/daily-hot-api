import { useState } from 'react';
import {
  Alert,
  Checkbox,
  Flex,
  Input,
  Modal,
  Radio,
  Select,
  Typography,
} from 'antd';
import type {
  AdminWorkflowDetail,
  AdminWorkflowRunItem,
  WorkflowDeliveryMode,
} from '@contracts';

export function PublishChannelModal({
  open,
  workflow,
  formalRuns,
  submitting,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  workflow: AdminWorkflowDetail;
  formalRuns: AdminWorkflowRunItem[];
  submitting: boolean;
  onCancel: () => void;
  onConfirm: (params: {
    issueId: string;
    deliveryMode: WorkflowDeliveryMode;
  }) => void;
}) {
  const candidates = formalRuns.filter(
    (run) =>
      run.state === 'success' &&
      !run.withdrawnAt &&
      run.outcome === 'edition' &&
      run.runKind !== 'correction',
  );
  const [selectedIssueId, setSelectedIssueId] = useState<string>(
    candidates[0]?.runId ?? '',
  );
  const [deliveryMode, setDeliveryMode] = useState<WorkflowDeliveryMode>(
    workflow.deliveryMode ?? 'reader_and_api',
  );
  const [confirmEmptyReader, setConfirmEmptyReader] = useState(false);

  const effectiveIssueId =
    selectedIssueId && candidates.some((c) => c.runId === selectedIssueId)
      ? selectedIssueId
      : (candidates[0]?.runId ?? '');
  const selectedRun = candidates.find((c) => c.runId === effectiveIssueId);
  const needsEmptyDoubleConfirm =
    deliveryMode === 'reader_and_api' && selectedRun?.validItemCount === 0;

  return (
    <Modal
      open={open}
      title="公开栏目（首期审核发布）"
      okText="确认公开栏目"
      cancelText="取消"
      confirmLoading={submitting}
      okButtonProps={{
        disabled:
          !effectiveIssueId || (needsEmptyDoubleConfirm && !confirmEmptyReader),
      }}
      onCancel={onCancel}
      onOk={() => {
        if (!effectiveIssueId) return;
        onConfirm({ issueId: effectiveIssueId, deliveryMode });
      }}
    >
      <Flex vertical gap={14}>
        {candidates.length === 0 ? (
          <Alert
            type="warning"
            showIcon
            message="尚未生成可公开的正式首期"
            description="公开栏目必须先在已发布版本上执行一次正式出刊（试跑预览不能替代正式首期），确认审核后再选择该期次公开。"
          />
        ) : (
          <>
            <Flex vertical gap={6}>
              <Typography.Text strong>选择首期正式期次</Typography.Text>
              <Select
                value={effectiveIssueId}
                onChange={(value) => {
                  setSelectedIssueId(value);
                  setConfirmEmptyReader(false);
                }}
                options={candidates.map((run) => ({
                  value: run.runId,
                  label: `${run.runId.slice(0, 8)} · ${run.validItemCount === 0 ? '空期（0 条）' : `${run.validItemCount} 条`} · ${run.asOf}`,
                }))}
              />
            </Flex>

            <Flex vertical gap={6}>
              <Typography.Text strong>交付方式</Typography.Text>
              <Radio.Group
                value={deliveryMode}
                onChange={(e) => {
                  setDeliveryMode(e.target.value as WorkflowDeliveryMode);
                  setConfirmEmptyReader(false);
                }}
                options={[
                  {
                    value: 'reader_and_api',
                    label: '公开阅读页 + 公开 JSON API（/feeds 与 /api/feeds）',
                  },
                  {
                    value: 'api_only',
                    label: '仅公开 JSON API（不进入 /feeds 阅读页目录）',
                  },
                ]}
              />
            </Flex>

            {deliveryMode === 'api_only' && (
              <Alert
                type="info"
                showIcon
                message="api_only 仍为公开只读接口"
                description="关闭阅读页仅隐藏 /feeds 页面入口，/api/feeds/<slug>/v<major>/* 仍对外公开且不要求鉴权。"
              />
            )}

            {needsEmptyDoubleConfirm && (
              <Alert
                type="warning"
                showIcon
                message="所选首期为空期（0 条）"
                description={
                  <Flex vertical gap={8}>
                    <span>
                      读者访问阅读页时将看到空态文案。请确认你确实希望以空期作为公开首期。
                    </span>
                    <Checkbox
                      checked={confirmEmptyReader}
                      onChange={(e) => setConfirmEmptyReader(e.target.checked)}
                    >
                      我已确认以空期公开阅读页
                    </Checkbox>
                  </Flex>
                }
              />
            )}
          </>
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
      title="暂停定时更新"
      okText="确认暂停"
      cancelText="取消"
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={onConfirm}
    >
      <Flex vertical gap={10}>
        <Typography.Paragraph style={{ margin: 0 }}>
          暂停后，系统将停止自动按周期生成新期次；已公开发布的历史期次仍可继续访问，对外状态会标记为「已暂停更新」。
        </Typography.Paragraph>
        {hasRunningTask && (
          <Alert
            type="warning"
            showIcon
            message="当前有正在执行中的任务"
            description="暂停定时不会中断正在运行中的任务，该任务完成后仍会按原计划落地。"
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
      title="确认取消公开栏目（高风险重置）"
      okText="确认取消公开"
      cancelText="取消"
      okButtonProps={{ danger: true }}
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={onConfirm}
    >
      <Flex vertical gap={10}>
        <Alert
          type="error"
          showIcon
          message="所有公开链接与历史固定期次链接将立即返回 404"
          description={`取消公开栏目「${slug}」后：/feeds/${slug}、/feeds/${slug}?issue=... 与 /api/feeds/${slug}/v*/* 将立即返回 404；定时任务也会自动停止。后续若重新公开，不会自动恢复此前对外状态，需要重新选择正式期次公开。`}
        />
      </Flex>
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
      title="撤回已公开期次"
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
          撤回期次 <Typography.Text code>{runId}</Typography.Text>{' '}
          后，其固定期次链接将立即返回
          404；若它是最新期，公开最新接口会自动回退至上一未撤回期次（若全部撤回则返回
          204）。
        </Typography.Paragraph>
        <Flex vertical gap={6}>
          <Typography.Text strong>
            内部撤回原因（必填，仅管理端可见）
          </Typography.Text>
          <Input.TextArea
            rows={3}
            maxLength={300}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="例如：上游公告误判导致结论不准确，已安排重跑更正"
          />
        </Flex>
      </Flex>
    </Modal>
  );
}

export function DeleteDraftModal({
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
      title="彻底删除未发布草稿"
      okText="确认删除"
      cancelText="取消"
      okButtonProps={{ danger: true }}
      confirmLoading={submitting}
      onCancel={onCancel}
      onOk={onConfirm}
    >
      <Typography.Paragraph style={{ margin: 0 }}>
        栏目 <Typography.Text code>{slug}</Typography.Text>{' '}
        从未公开发布。删除后将清理其草稿与试跑记录，并释放 slug
        供新栏目重新使用。此操作不可恢复。
      </Typography.Paragraph>
    </Modal>
  );
}
