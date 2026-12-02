import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Descriptions,
  Flex,
  Input,
  InputNumber,
  Progress,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import {
  ArrowLeftOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import type {
  AdminWorkflowCapabilitiesResponse,
  AdminWorkflowRunItem,
  AdminWorkflowSchedulePreviewResponse,
  AdminWorkflowVersionItem,
  TaskSchedulePlan,
  WorkflowDeliveryMode,
} from '@contracts';
import {
  deleteWorkflowDraft,
  describeAdminError,
  getWorkflowCapabilities,
  listWorkflowRuns,
  previewWorkflowSchedule,
  publishWorkflowVersion,
  rollbackWorkflowVersion,
  updateWorkflowLifecycle,
  updateWorkflowSchedule,
  updateWorkflowSettings,
  updateWorkflowVisibility,
} from '../../api/admin';
import { LoadingState } from '../../components/Feedback';
import { navigate } from '../../router';
import {
  TaskSchedulePicker,
  type ScheduleFrequency,
} from '../tasks/TaskSchedulePicker';
import {
  DeleteDraftModal,
  PauseScheduleModal,
  PublishChannelModal,
  UnpublishChannelModal,
} from './components/WorkflowActionModals';
import { WorkflowReaderPreview } from './components/WorkflowReaderPreview';
import { WorkflowSpecEditor } from './components/WorkflowSpecEditor';
import { useWorkflowDraft } from './hooks/useWorkflowDraft';
import {
  useWorkflowPreviewPolling,
  useWorkflowRunPolling,
} from './hooks/useWorkflowRunPolling';
import { workflowRunDetailPath, WORKFLOWS_PATH } from './navigation';

const ALLOWED_WORKFLOW_FREQUENCIES: ScheduleFrequency[] = [
  'hours',
  'daily',
  'weekly',
  'monthly',
];

const COMMON_TIMEZONES = [
  'Asia/Shanghai',
  'UTC',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
  'Asia/Tokyo',
];

function defaultPlanForFrequency(freq: ScheduleFrequency): TaskSchedulePlan {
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

function formatIso(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { hour12: false });
}

export function WorkflowDetailEditorView({
  workflowId,
}: {
  workflowId: string;
}) {
  const { message } = AntdApp.useApp();
  const draft = useWorkflowDraft(workflowId);
  const previewPoll = useWorkflowPreviewPolling(workflowId);

  const [capabilities, setCapabilities] =
    useState<AdminWorkflowCapabilitiesResponse | null>(null);
  const [runs, setRuns] = useState<AdminWorkflowRunItem[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);

  const [actionBusy, setActionBusy] = useState(false);
  const [publishMajor, setPublishMajor] = useState<number>(1);
  const [publishChannelOpen, setPublishChannelOpen] = useState(false);
  const [unpublishOpen, setUnpublishOpen] = useState(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [deleteDraftOpen, setDeleteDraftOpen] = useState(false);

  // 基本信息编辑
  const [metaName, setMetaName] = useState('');
  const [metaPurpose, setMetaPurpose] = useState('');
  const [metaNote, setMetaNote] = useState('');

  // 定时编辑
  const [schedPlan, setSchedPlan] = useState<TaskSchedulePlan>({
    frequency: 'daily',
    time: '09:00',
  });
  const [schedTimezone, setSchedTimezone] = useState('Asia/Shanghai');
  const [schedPreview, setSchedPreview] =
    useState<AdminWorkflowSchedulePreviewResponse | null>(null);
  const [schedPreviewError, setSchedPreviewError] = useState<string | null>(
    null,
  );
  const [schedPreviewLoading, setSchedPreviewLoading] = useState(false);

  const loadRuns = useCallback(async () => {
    setRunsLoading(true);
    try {
      const res = await listWorkflowRuns(workflowId, { page: 1, limit: 30 });
      setRuns(res.items);
    } catch {
      // 列表刷新失败不阻断页面主交互
    } finally {
      setRunsLoading(false);
    }
  }, [workflowId]);

  const runPoll = useWorkflowRunPolling(workflowId, () => {
    void loadRuns();
    void draft.reload({ keepLocalDraft: true });
  });

  useEffect(() => {
    void (async () => {
      try {
        const cap = await getWorkflowCapabilities();
        setCapabilities(cap);
      } catch {
        // 能力目录加载失败不阻断页面
      }
    })();
    void loadRuns();
  }, [loadRuns]);

  const server = draft.server;

  useEffect(() => {
    if (!server) return;
    setMetaName(server.name);
    setMetaPurpose(server.purpose);
    setMetaNote(server.maintenanceNote);
    setSchedTimezone(server.timezone);
    if (server.schedulePlan && server.schedulePlan.frequency !== 'minutes') {
      setSchedPlan(server.schedulePlan);
    }
    setPublishMajor(server.activeMajor ?? 1);
  }, [server]);

  if (draft.status === 'loading') {
    return <LoadingState text="正在加载工作流栏目详情…" />;
  }

  if (draft.status === 'error' || !server || !draft.localSpec) {
    return (
      <Flex vertical gap={12}>
        <Alert
          type="error"
          showIcon
          message="加载工作流失败"
          description={draft.loadError ?? '栏目不存在或暂无权限'}
        />
        <Space>
          <Button onClick={() => navigate(WORKFLOWS_PATH)}>返回列表</Button>
          <Button type="primary" onClick={() => void draft.reload()}>
            重试
          </Button>
        </Space>
      </Flex>
    );
  }

  const archived = Boolean(server.archivedAt);
  const previewStale = Boolean(
    previewPoll.preview && previewPoll.preview.draftHash !== server.draftHash,
  );

  const handleSaveDraft = async () => {
    const updated = await draft.saveDraft();
    if (updated) {
      message.success(`草稿已保存（修订号 #${updated.editRevision}）`);
    }
  };

  const handleTriggerPreview = async (inputMode: 'live' | 'replay') => {
    if (draft.isDirty) {
      message.warning('本地草稿有未保存修改，请先保存后再试跑');
      return;
    }
    await previewPoll.start({
      draftHash: server.draftHash,
      inputMode,
      snapshotId:
        inputMode === 'replay'
          ? (previewPoll.preview?.snapshotId ?? undefined)
          : undefined,
    });
  };

  const handlePublishVersion = async () => {
    if (draft.isDirty) {
      message.warning('请先保存当前草稿再发布版本');
      return;
    }
    setActionBusy(true);
    try {
      const res = await publishWorkflowVersion(workflowId, {
        baseRevision: server.editRevision,
        draftHash: server.draftHash,
        contractMajor: publishMajor,
      });
      message.success(
        `已发布版本 #${res.releaseNo}（v${res.contractMajor}，${res.activation === 'active' ? '已自动切换为当前激活版本' : '已生成新版本，公开切换需确认首期'}）`,
      );
      await draft.reload();
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleRollback = async (targetReleaseId: string) => {
    setActionBusy(true);
    try {
      const res = await rollbackWorkflowVersion(workflowId, {
        baseRevision: server.editRevision,
        targetReleaseId,
      });
      message.success(`已基于历史版本生成新版本 #${res.releaseNo}`);
      await draft.reload();
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleTriggerFormalRun = async () => {
    if (!server.latestReleaseId) {
      message.warning('请先发布至少一个版本后再触发正式出刊');
      return;
    }
    const runId = await runPoll.triggerAndPoll({
      releaseId: server.latestReleaseId,
    });
    if (runId) {
      message.info('已触发正式出刊，正在后台执行并轮询进度…');
      await loadRuns();
    }
  };

  const handlePublishChannel = async (params: {
    issueId: string;
    deliveryMode: WorkflowDeliveryMode;
  }) => {
    setActionBusy(true);
    try {
      const updated = await updateWorkflowVisibility(workflowId, {
        baseRevision: server.editRevision,
        visible: true,
        releaseId: server.latestReleaseId ?? undefined,
        issueId: params.issueId,
        deliveryMode: params.deliveryMode,
      });
      draft.syncServerDetail(updated, draft.isDirty);
      setPublishChannelOpen(false);
      message.success('栏目已公开！对外阅读页与 JSON 接口现已生效');
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleUnpublish = async () => {
    setActionBusy(true);
    try {
      const updated = await updateWorkflowVisibility(workflowId, {
        baseRevision: server.editRevision,
        visible: false,
      });
      draft.syncServerDetail(updated, draft.isDirty);
      setUnpublishOpen(false);
      message.success('栏目已取消公开，所有公开链接现已返回 404');
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleSaveSchedule = async (enabled: boolean) => {
    setActionBusy(true);
    try {
      const updated = await updateWorkflowSchedule(workflowId, {
        baseRevision: server.scheduleRevision,
        enabled,
        plan: schedPlan,
        timezone: schedTimezone,
      });
      draft.syncServerDetail(updated, draft.isDirty);
      setPauseOpen(false);
      message.success(enabled ? '定时计划已保存并启用' : '定时计划已暂停');
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handlePreviewSchedule = async () => {
    if (!draft.localSpec) return;
    setSchedPreviewLoading(true);
    setSchedPreviewError(null);
    try {
      const res = await previewWorkflowSchedule({
        plan: schedPlan,
        timezone: schedTimezone,
        window: draft.localSpec.window,
      });
      setSchedPreview(res);
    } catch (err) {
      setSchedPreviewError(describeAdminError(err));
    } finally {
      setSchedPreviewLoading(false);
    }
  };

  const handleSaveMeta = async () => {
    setActionBusy(true);
    try {
      const updated = await updateWorkflowSettings(workflowId, {
        baseRevision: server.editRevision,
        name: metaName.trim(),
        purpose: metaPurpose.trim(),
        maintenanceNote: metaNote.trim(),
      });
      draft.syncServerDetail(updated, draft.isDirty);
      message.success('栏目基本信息已保存');
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleLifecycle = async (action: 'archive' | 'restore') => {
    setActionBusy(true);
    try {
      const updated = await updateWorkflowLifecycle(workflowId, {
        baseRevision: server.editRevision,
        action,
      });
      draft.syncServerDetail(updated, draft.isDirty);
      message.success(action === 'archive' ? '栏目已归档' : '栏目已恢复');
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handleDeleteDraft = async () => {
    setActionBusy(true);
    try {
      await deleteWorkflowDraft(workflowId, server.editRevision);
      message.success('未发布草稿已彻底删除，slug 已释放');
      navigate(WORKFLOWS_PATH);
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const usage = server.dailyUsage;

  return (
    <Flex vertical gap={16}>
      <Flex justify="space-between" align="center" gap={12} wrap>
        <Space wrap>
          <Button
            type="text"
            icon={<ArrowLeftOutlined />}
            onClick={() => navigate(WORKFLOWS_PATH)}
          >
            返回列表
          </Button>
          <Typography.Title level={4} style={{ margin: 0 }}>
            {server.name}
          </Typography.Title>
          <Typography.Text code>{server.slug}</Typography.Text>
          {server.visible ? (
            <Tag color="green">
              已公开 · v{server.activeMajor} ·{' '}
              {server.deliveryMode === 'api_only' ? '仅 API' : '阅读页 + API'}
            </Tag>
          ) : (
            <Tag>{server.everPublished ? '已取消公开' : '未公开草稿'}</Tag>
          )}
          {archived && <Tag color="default">已归档</Tag>}
          {draft.isDirty && <Tag color="orange">草稿未保存</Tag>}
        </Space>

        <Space wrap>
          <Button
            icon={<ReloadOutlined />}
            onClick={() => {
              void draft.reload();
              void loadRuns();
            }}
          >
            刷新
          </Button>
          {!archived && (
            <Button
              type="primary"
              icon={<SaveOutlined />}
              disabled={!draft.isDirty}
              loading={draft.saving}
              onClick={() => void handleSaveDraft()}
            >
              保存草稿
            </Button>
          )}
          {!archived && !server.visible && (
            <Button
              type="primary"
              ghost
              disabled={!server.latestReleaseId}
              onClick={() => setPublishChannelOpen(true)}
            >
              公开栏目
            </Button>
          )}
          {server.visible && (
            <Button danger onClick={() => setUnpublishOpen(true)}>
              取消公开
            </Button>
          )}
          {!server.everPublished && !server.visible && (
            <Button danger onClick={() => setDeleteDraftOpen(true)}>
              删除草稿
            </Button>
          )}
          {server.everPublished && !server.visible && !archived && (
            <Button
              loading={actionBusy}
              onClick={() => void handleLifecycle('archive')}
            >
              归档栏目
            </Button>
          )}
          {archived && (
            <Button
              type="primary"
              loading={actionBusy}
              onClick={() => void handleLifecycle('restore')}
            >
              恢复栏目
            </Button>
          )}
        </Space>
      </Flex>

      {draft.conflict && (
        <Alert
          type="warning"
          showIcon
          message="草稿版本冲突"
          description={draft.conflict.message}
          action={
            <Button size="small" onClick={() => void draft.reload()}>
              重新加载服务端版本
            </Button>
          }
        />
      )}
      {draft.saveError && (
        <Alert type="error" showIcon message={draft.saveError} />
      )}

      <Tabs
        defaultActiveKey="draft"
        items={[
          {
            key: 'draft',
            label: '草稿编辑与试跑',
            children: (
              <Flex vertical gap={16}>
                <WorkflowSpecEditor
                  workflowId={workflowId}
                  baseRevision={server.editRevision}
                  spec={draft.localSpec}
                  capabilities={capabilities}
                  disabled={archived}
                  onChange={draft.updateLocalSpec}
                />

                <Card
                  size="small"
                  title="试跑验证与版本发布"
                  extra={
                    <Space wrap>
                      <Button
                        icon={<PlayCircleOutlined />}
                        disabled={archived || draft.isDirty}
                        loading={previewPoll.polling}
                        onClick={() => void handleTriggerPreview('live')}
                      >
                        实时试跑当前草稿
                      </Button>
                      <Button
                        disabled={
                          archived ||
                          draft.isDirty ||
                          !previewPoll.preview?.snapshotId
                        }
                        loading={previewPoll.polling}
                        onClick={() => void handleTriggerPreview('replay')}
                      >
                        基于上次快照回放
                      </Button>
                    </Space>
                  }
                >
                  <Flex vertical gap={12}>
                    <Flex gap={12} align="center" wrap>
                      <Typography.Text strong>发布为正式版本：</Typography.Text>
                      <Space>
                        <span>契约主版本 v</span>
                        <InputNumber
                          min={1}
                          max={99}
                          disabled={archived}
                          value={publishMajor}
                          onChange={(val) => {
                            if (typeof val === 'number') setPublishMajor(val);
                          }}
                        />
                      </Space>
                      <Button
                        type="primary"
                        disabled={archived || draft.isDirty}
                        loading={actionBusy}
                        onClick={() => void handlePublishVersion()}
                      >
                        发布不可变版本
                      </Button>
                      <Button
                        disabled={archived || !server.latestReleaseId}
                        loading={runPoll.polling}
                        onClick={() => void handleTriggerFormalRun()}
                      >
                        执行一次正式出刊
                      </Button>
                    </Flex>

                    {previewPoll.error && (
                      <Alert
                        type="error"
                        showIcon
                        message={previewPoll.error}
                      />
                    )}
                    {runPoll.error && (
                      <Alert type="error" showIcon message={runPoll.error} />
                    )}

                    {previewStale && (
                      <Alert
                        type="warning"
                        showIcon
                        message="下方预览对应上一版草稿"
                        description="草稿已更新，请重新触发试跑以核验最新修改。"
                      />
                    )}

                    {previewPoll.preview && (
                      <Card
                        size="small"
                        type="inner"
                        title={`试跑结果（${previewPoll.preview.state} · ${previewPoll.preview.inputMode === 'replay' ? '回放' : '实时'}）`}
                      >
                        {previewPoll.preview.state === 'failed' ? (
                          <Alert
                            type="error"
                            showIcon
                            message={
                              previewPoll.preview.errorMessage ?? '试跑失败'
                            }
                          />
                        ) : (
                          <WorkflowReaderPreview
                            readerView={previewPoll.preview.readerPreview}
                            provenance={previewPoll.preview.provenance}
                            badges={[{ label: '草稿试跑', color: 'blue' }]}
                          />
                        )}
                      </Card>
                    )}
                  </Flex>
                </Card>
              </Flex>
            ),
          },
          {
            key: 'schedule',
            label: '定时调度与配额',
            children: (
              <Flex vertical gap={16}>
                <Card size="small" title="定时执行计划（最小粒度为小时级）">
                  <Flex vertical gap={14} style={{ maxWidth: 640 }}>
                    <TaskSchedulePicker
                      plan={schedPlan}
                      disabled={archived}
                      allowedFrequencies={ALLOWED_WORKFLOW_FREQUENCIES}
                      onFrequencyChange={(freq) =>
                        setSchedPlan(defaultPlanForFrequency(freq))
                      }
                      onChange={setSchedPlan}
                    />

                    <Flex vertical gap={6}>
                      <Typography.Text strong>调度时区（IANA）</Typography.Text>
                      <Select
                        disabled={archived}
                        value={schedTimezone}
                        onChange={setSchedTimezone}
                        options={COMMON_TIMEZONES.map((tz) => ({
                          value: tz,
                          label: tz,
                        }))}
                      />
                    </Flex>

                    <Space wrap>
                      <Button
                        loading={schedPreviewLoading}
                        onClick={() => void handlePreviewSchedule()}
                      >
                        预览未来 3 次槽位与 7 日调用上限
                      </Button>
                      <Button
                        type="primary"
                        disabled={archived || !server.visible}
                        loading={actionBusy}
                        onClick={() => void handleSaveSchedule(true)}
                      >
                        保存并启用定时
                      </Button>
                      {server.scheduleEnabled && (
                        <Button
                          danger
                          loading={actionBusy}
                          onClick={() => setPauseOpen(true)}
                        >
                          暂停定时更新
                        </Button>
                      )}
                    </Space>

                    {!server.visible && (
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                      >
                        提示：栏目需先公开首期后才可启用定时自动更新；但可随时预览定时槽位与窗口。
                      </Typography.Text>
                    )}

                    {schedPreviewError && (
                      <Alert
                        type="error"
                        showIcon
                        message={schedPreviewError}
                      />
                    )}

                    {schedPreview && (
                      <Card size="small" type="inner" title="定时预览结果">
                        <Flex vertical gap={8}>
                          <Typography.Text>
                            Cron：<code>{schedPreview.cronExpression}</code>（
                            {schedPreview.timezone}） · 未来 7 天共触发{' '}
                            <strong>{schedPreview.runsInNext7Days}</strong> 次
                          </Typography.Text>
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            7 天理论资源上限：模型{' '}
                            {schedPreview.runsInNext7Days *
                              draft.localSpec.limits.modelCalls}{' '}
                            次、搜索{' '}
                            {schedPreview.runsInNext7Days *
                              draft.localSpec.limits.searchCalls}{' '}
                            次、阅读{' '}
                            {schedPreview.runsInNext7Days *
                              draft.localSpec.limits.articleReads}{' '}
                            次。
                          </Typography.Text>
                          {schedPreview.slots.map((slot, idx) => (
                            <Typography.Text key={idx} style={{ fontSize: 12 }}>
                              第 {idx + 1} 次：{formatIso(slot.scheduledFor)}
                              （窗口 {formatIso(slot.windowStart)} ～{' '}
                              {formatIso(slot.asOf)}
                              {slot.truncatedByMaxHours ? '，已按上限截断' : ''}
                              ）
                            </Typography.Text>
                          ))}
                        </Flex>
                      </Card>
                    )}
                  </Flex>
                </Card>

                <Card
                  size="small"
                  title={`今日配额用量（UTC ${usage.dateUtc} · 本地重置时间 ${formatIso(usage.resetsAt)}）`}
                >
                  <Flex gap={24} wrap>
                    <div style={{ minWidth: 200 }}>
                      <Typography.Text>
                        模型调用：{usage.modelUsed} / {usage.modelLimit}
                      </Typography.Text>
                      <Progress
                        percent={
                          usage.modelLimit > 0
                            ? Math.min(
                                100,
                                Math.round(
                                  (usage.modelUsed / usage.modelLimit) * 100,
                                ),
                              )
                            : 0
                        }
                        size="small"
                      />
                    </div>
                    <div style={{ minWidth: 200 }}>
                      <Typography.Text>
                        搜索调用：{usage.searchUsed} / {usage.searchLimit}
                      </Typography.Text>
                      <Progress
                        percent={
                          usage.searchLimit > 0
                            ? Math.min(
                                100,
                                Math.round(
                                  (usage.searchUsed / usage.searchLimit) * 100,
                                ),
                              )
                            : 0
                        }
                        size="small"
                      />
                    </div>
                    <div style={{ minWidth: 200 }}>
                      <Typography.Text>
                        页面阅读：{usage.articleReadUsed} /{' '}
                        {usage.articleReadLimit}
                      </Typography.Text>
                      <Progress
                        percent={
                          usage.articleReadLimit > 0
                            ? Math.min(
                                100,
                                Math.round(
                                  (usage.articleReadUsed /
                                    usage.articleReadLimit) *
                                    100,
                                ),
                              )
                            : 0
                        }
                        size="small"
                      />
                    </div>
                  </Flex>
                </Card>

                <Card size="small" title="栏目基本信息">
                  <Flex vertical gap={10} style={{ maxWidth: 640 }}>
                    <Flex vertical gap={4}>
                      <Typography.Text strong>名称</Typography.Text>
                      <Input
                        disabled={archived}
                        value={metaName}
                        onChange={(e) => setMetaName(e.target.value)}
                      />
                    </Flex>
                    <Flex vertical gap={4}>
                      <Typography.Text strong>对外简介</Typography.Text>
                      <Input.TextArea
                        rows={2}
                        disabled={archived}
                        value={metaPurpose}
                        onChange={(e) => setMetaPurpose(e.target.value)}
                      />
                    </Flex>
                    <Flex vertical gap={4}>
                      <Typography.Text strong>内部维护备注</Typography.Text>
                      <Input.TextArea
                        rows={2}
                        disabled={archived}
                        value={metaNote}
                        onChange={(e) => setMetaNote(e.target.value)}
                      />
                    </Flex>
                    <div>
                      <Button
                        disabled={archived}
                        loading={actionBusy}
                        onClick={() => void handleSaveMeta()}
                      >
                        保存基本信息
                      </Button>
                    </div>
                  </Flex>
                </Card>
              </Flex>
            ),
          },
          {
            key: 'delivery',
            label: '对外交付与版本历史',
            children: (
              <Flex vertical gap={16}>
                <Card size="small" title="公开地址与下游契约说明">
                  {server.visible ? (
                    <Flex vertical gap={12}>
                      <Descriptions size="small" column={1} bordered>
                        {server.publicEndpoints.readerUrl && (
                          <Descriptions.Item label="公开阅读页">
                            <a
                              href={server.publicEndpoints.readerUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              {server.publicEndpoints.readerUrl}
                            </a>
                          </Descriptions.Item>
                        )}
                        <Descriptions.Item label="JSON Schema">
                          <code>{server.publicEndpoints.schemaUrl}</code>
                        </Descriptions.Item>
                        <Descriptions.Item label="最新一期数据">
                          <code>{server.publicEndpoints.latestUrl}</code>
                        </Descriptions.Item>
                        <Descriptions.Item label="栏目运行状态">
                          <code>{server.publicEndpoints.statusUrl}</code>
                        </Descriptions.Item>
                      </Descriptions>

                      {server.deliveryMode === 'api_only' && (
                        <Alert
                          type="info"
                          showIcon
                          message="当前为 api_only 模式（仍对外公开只读）"
                          description="该模式仅隐藏 /feeds 阅读页入口，不提供鉴权控制；/api/feeds/<slug>/v<major>/* 仍可公开访问。"
                        />
                      )}

                      <Alert
                        type="warning"
                        showIcon
                        message="下游接入非保证边界（请务必向使用方说明）"
                        description={
                          <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                            <li>
                              <code>coverage = complete</code>{' '}
                              仅表示本栏目配置的所有上游来源按规则完整返回，不代表覆盖全网所有事实。
                            </li>
                            <li>
                              <code>contentState = empty</code>{' '}
                              仅表示本次统计窗口内未提取到满足条件的新条目，不保证上游毫无动态。
                            </li>
                            <li>
                              <code>checkOutcome = no_change</code>{' '}
                              仅表示本次核查未产出新期并沿用上期，不保证外部原始页面未发生变更。
                            </li>
                          </ul>
                        }
                      />
                    </Flex>
                  ) : (
                    <Alert
                      type="info"
                      showIcon
                      message="栏目尚未公开"
                      description="请先发布版本并执行一次正式出刊，确认内容后点击右上角「公开栏目」生成公开访问地址。"
                    />
                  )}
                </Card>

                <Card
                  size="small"
                  title={`不可变版本历史（共 ${server.versions.length} 版）`}
                >
                  <Table<AdminWorkflowVersionItem>
                    rowKey="releaseId"
                    size="small"
                    dataSource={server.versions}
                    pagination={false}
                    columns={[
                      {
                        title: '版本号',
                        key: 'releaseNo',
                        render: (_, v) => (
                          <Space>
                            <Typography.Text strong>
                              #{v.releaseNo}
                            </Typography.Text>
                            <Tag>v{v.contractMajor}</Tag>
                            {v.releaseId === server.activeReleaseId && (
                              <Tag color="green">当前激活</Tag>
                            )}
                            {v.restoredFromReleaseId && (
                              <Tag color="blue">回滚生成</Tag>
                            )}
                          </Space>
                        ),
                      },
                      {
                        title: '来源依赖',
                        key: 'sources',
                        render: (_, v) =>
                          v.sourceDependencies.length > 0
                            ? v.sourceDependencies.join(', ')
                            : '—',
                      },
                      {
                        title: '发布时间',
                        key: 'createdAt',
                        render: (_, v) => formatIso(v.createdAt),
                      },
                      {
                        title: '操作',
                        key: 'actions',
                        width: 120,
                        render: (_, v) => (
                          <Button
                            size="small"
                            type="link"
                            disabled={
                              archived || v.releaseId === server.activeReleaseId
                            }
                            onClick={() => void handleRollback(v.releaseId)}
                          >
                            回滚为此版
                          </Button>
                        ),
                      },
                    ]}
                  />
                </Card>
              </Flex>
            ),
          },
          {
            key: 'runs',
            label: `正式运行记录（${runs.length}）`,
            children: (
              <Card
                size="small"
                title="正式出刊与更正记录"
                extra={
                  <Space>
                    <Button
                      icon={<ReloadOutlined />}
                      loading={runsLoading}
                      onClick={() => void loadRuns()}
                    >
                      刷新
                    </Button>
                    <Button
                      type="primary"
                      disabled={archived || !server.latestReleaseId}
                      loading={runPoll.polling}
                      onClick={() => void handleTriggerFormalRun()}
                    >
                      立即执行一次正式出刊
                    </Button>
                  </Space>
                }
              >
                <Table<AdminWorkflowRunItem>
                  rowKey="runId"
                  size="small"
                  loading={runsLoading}
                  dataSource={runs}
                  pagination={{ pageSize: 15, hideOnSinglePage: true }}
                  columns={[
                    {
                      title: '期次 ID',
                      key: 'runId',
                      render: (_, r) => (
                        <Typography.Link
                          onClick={() =>
                            navigate(workflowRunDetailPath(workflowId, r.runId))
                          }
                        >
                          <code>{r.runId.slice(0, 8)}</code>
                        </Typography.Link>
                      ),
                    },
                    {
                      title: '状态 / 结果',
                      key: 'state',
                      render: (_, r) => (
                        <Space size={4} wrap>
                          <Tag
                            color={
                              r.state === 'success'
                                ? 'green'
                                : r.state === 'failed'
                                  ? 'red'
                                  : 'blue'
                            }
                          >
                            {r.state}
                          </Tag>
                          {r.outcome && <Tag>{r.outcome}</Tag>}
                          {r.coverage === 'partial' && (
                            <Tag color="warning">部分覆盖</Tag>
                          )}
                          {r.withdrawnAt && <Tag color="default">已撤回</Tag>}
                        </Space>
                      ),
                    },
                    {
                      title: '条目数',
                      dataIndex: 'validItemCount',
                      width: 80,
                    },
                    {
                      title: '统计截止（asOf）',
                      key: 'asOf',
                      render: (_, r) => formatIso(r.asOf),
                    },
                    {
                      title: '操作',
                      key: 'actions',
                      width: 90,
                      render: (_, r) => (
                        <Button
                          type="link"
                          size="small"
                          onClick={() =>
                            navigate(workflowRunDetailPath(workflowId, r.runId))
                          }
                        >
                          详情
                        </Button>
                      ),
                    },
                  ]}
                />
              </Card>
            ),
          },
        ]}
      />

      <PublishChannelModal
        open={publishChannelOpen}
        workflow={server}
        formalRuns={runs}
        submitting={actionBusy}
        onCancel={() => setPublishChannelOpen(false)}
        onConfirm={(params) => void handlePublishChannel(params)}
      />

      <PauseScheduleModal
        open={pauseOpen}
        hasRunningTask={server.hasRunningTask}
        submitting={actionBusy}
        onCancel={() => setPauseOpen(false)}
        onConfirm={() => void handleSaveSchedule(false)}
      />

      <UnpublishChannelModal
        open={unpublishOpen}
        slug={server.slug}
        submitting={actionBusy}
        onCancel={() => setUnpublishOpen(false)}
        onConfirm={() => void handleUnpublish()}
      />

      <DeleteDraftModal
        open={deleteDraftOpen}
        slug={server.slug}
        submitting={actionBusy}
        onCancel={() => setDeleteDraftOpen(false)}
        onConfirm={() => void handleDeleteDraft()}
      />
    </Flex>
  );
}
