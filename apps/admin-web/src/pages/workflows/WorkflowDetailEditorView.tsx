import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Col,
  Collapse,
  Descriptions,
  Empty,
  Flex,
  Input,
  InputNumber,
  Progress,
  Row,
  Select,
  Space,
  Spin,
  Table,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import {
  ArrowLeftOutlined,
  CopyOutlined,
  ExportOutlined,
  HistoryOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  RocketOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import type {
  AdminWorkflowCapabilitiesResponse,
  AdminWorkflowRunItem,
  AdminWorkflowSchedulePreviewResponse,
  AdminWorkflowVersionItem,
  TaskSchedulePlan,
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
import {
  COMMON_TIMEZONE_OPTIONS,
  describeSchedulePlan,
  formatCoverage,
  formatInTimezone,
  formatRunKind,
  formatRunOutcome,
  formatRunState,
  runStateColor,
} from './utils/workflowLabels';

const ALLOWED_WORKFLOW_FREQUENCIES: ScheduleFrequency[] = [
  'hours',
  'daily',
  'weekly',
  'monthly',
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

export function WorkflowDetailEditorView({
  workflowId,
}: {
  workflowId: string;
}) {
  const { message } = AntdApp.useApp();
  const draft = useWorkflowDraft(workflowId);
  const server = draft.server;
  const previewPoll = useWorkflowPreviewPolling(
    workflowId,
    server?.latestPreview ?? null,
  );

  const [activeTab, setActiveTab] = useState<string>('workbench');
  const [capabilities, setCapabilities] =
    useState<AdminWorkflowCapabilitiesResponse | null>(null);
  const [runs, setRuns] = useState<AdminWorkflowRunItem[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);

  const [actionBusy, setActionBusy] = useState(false);
  const [publishWizardOpen, setPublishWizardOpen] = useState(false);
  const [unpublishOpen, setUnpublishOpen] = useState(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [deleteDraftOpen, setDeleteDraftOpen] = useState(false);

  // 基本信息与每日配额编辑
  const [metaName, setMetaName] = useState('');
  const [metaPurpose, setMetaPurpose] = useState('');
  const [metaNote, setMetaNote] = useState('');
  const [dailyModelLimit, setDailyModelLimit] = useState<number>(20);
  const [dailySearchLimit, setDailySearchLimit] = useState<number>(30);
  const [dailyArticleLimit, setDailyArticleLimit] = useState<number>(60);

  // 定时排期编辑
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
      // 不阻断主界面交互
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
        // 忽略能力目录瞬时异常
      }
    })();
    void loadRuns();
  }, [loadRuns]);

  useEffect(() => {
    if (!server) return;
    setMetaName(server.name);
    setMetaPurpose(server.purpose);
    setMetaNote(server.maintenanceNote);
    setDailyModelLimit(server.dailyUsage.modelLimit);
    setDailySearchLimit(server.dailyUsage.searchLimit);
    setDailyArticleLimit(server.dailyUsage.articleReadLimit);
    setSchedTimezone(server.timezone);
    if (server.schedulePlan && server.schedulePlan.frequency !== 'minutes') {
      setSchedPlan(server.schedulePlan);
    }
  }, [server]);

  const sourceTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of capabilities?.hotSourceCatalog ?? []) {
      map.set(item.name, item.title);
    }
    return map;
  }, [capabilities]);

  if (draft.status === 'loading') {
    return <LoadingState text="正在加载简报工作台…" />;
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
  const currentPreview = previewPoll.preview;
  const snapshotExpired = Boolean(
    currentPreview?.snapshotExpiresAt &&
    new Date(currentPreview.snapshotExpiresAt).getTime() <= Date.now(),
  );
  const effectiveSnapshotId =
    currentPreview?.snapshotId ?? currentPreview?.sourceSnapshotId ?? null;
  const canReplaySnapshot = Boolean(
    !archived && effectiveSnapshotId && !snapshotExpired,
  );

  const previewStale = Boolean(
    currentPreview &&
    (draft.isDirty || currentPreview.draftHash !== server.draftHash),
  );

  const copyText = (text: string, label: string) => {
    const full = text.startsWith('/')
      ? `${window.location.origin}${text}`
      : text;
    if (navigator.clipboard?.writeText) {
      void navigator.clipboard.writeText(full).then(() => {
        message.success(`已复制${label}`);
      });
    }
  };

  const handleSaveDraft = async () => {
    const updated = await draft.saveDraft();
    if (updated) {
      message.success(`草稿已保存（修订 #${updated.editRevision}）`);
    }
    return updated;
  };

  /** 一键保存并试跑：若草稿有未保存修改则先自动保存，再启动试跑/回放。 */
  const handleSaveAndPreview = async (inputMode: 'live' | 'replay') => {
    let targetDraftHash = server.draftHash;
    if (draft.isDirty) {
      const saved = await draft.saveDraft();
      if (!saved) return;
      targetDraftHash = saved.draftHash;
    }
    await previewPoll.start({
      draftHash: targetDraftHash,
      inputMode,
      snapshotId:
        inputMode === 'replay' ? (effectiveSnapshotId ?? undefined) : undefined,
    });
  };

  const handleOpenPublishWizard = async () => {
    if (draft.isDirty) {
      const saved = await draft.saveDraft();
      if (!saved) return;
    }
    // 已上线栏目的同契约小改动：尝试直接静默激活新版本，若跨主版则进入上线向导引导升级
    if (server.visible && server.activeMajor !== null) {
      const latestDetail = draft.server ?? server;
      const alreadyReleased = latestDetail.versions.find(
        (v) =>
          v.draftHash === latestDetail.draftHash &&
          v.releaseId === latestDetail.activeReleaseId,
      );
      if (!alreadyReleased) {
        setActionBusy(true);
        try {
          const res = await publishWorkflowVersion(workflowId, {
            baseRevision: latestDetail.editRevision,
            draftHash: latestDetail.draftHash,
            contractMajor: latestDetail.activeMajor ?? server.activeMajor,
          });
          await draft.reload();
          if (res.activation === 'active') {
            message.success(
              `已发布并激活版本 #${res.releaseNo}（v${res.contractMajor}），后续定时与手动出刊将立即采用新配置`,
            );
            return;
          }
        } catch {
          // 若命中 major_contract_mismatch 等需要升主版的情形，交由向导引导处理
        } finally {
          setActionBusy(false);
        }
      }
    }
    setPublishWizardOpen(true);
  };

  const handleTriggerFormalRun = async () => {
    let releaseId = server.activeReleaseId ?? server.latestReleaseId;
    if (!releaseId || draft.isDirty) {
      if (draft.isDirty) {
        const saved = await draft.saveDraft();
        if (!saved) return;
      }
      const cur = draft.server ?? server;
      if (!cur.latestReleaseId) {
        setActionBusy(true);
        try {
          const pub = await publishWorkflowVersion(workflowId, {
            baseRevision: cur.editRevision,
            draftHash: cur.draftHash,
            contractMajor: cur.activeMajor ?? 1,
          });
          releaseId = pub.releaseId;
          await draft.reload();
        } catch (err) {
          message.error(describeAdminError(err));
          setActionBusy(false);
          return;
        }
        setActionBusy(false);
      }
    }
    if (!releaseId) return;
    const runId = await runPoll.triggerAndPoll({ releaseId });
    if (runId) {
      message.info('已触发正式出刊，正在后台执行并同步状态…');
      await loadRuns();
    }
  };

  const handleRollback = async (targetReleaseId: string) => {
    setActionBusy(true);
    try {
      const res = await rollbackWorkflowVersion(workflowId, {
        baseRevision: server.editRevision,
        targetReleaseId,
      });
      message.success(`已回滚并生成新版本 #${res.releaseNo}`);
      await draft.reload();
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
      message.success('栏目已下线，公开链接现已关闭');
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
      message.success(enabled ? '自动更新排期已启用' : '自动更新排期已暂停');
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

  const handleSaveSettingsAndLimits = async () => {
    setActionBusy(true);
    try {
      const updated = await updateWorkflowSettings(workflowId, {
        baseRevision: server.editRevision,
        name: metaName.trim(),
        purpose: metaPurpose.trim(),
        maintenanceNote: metaNote.trim(),
        dailyLimits: {
          modelCalls: dailyModelLimit,
          searchCalls: dailySearchLimit,
          articleReads: dailyArticleLimit,
        },
      });
      draft.syncServerDetail(updated, draft.isDirty);
      message.success('栏目信息与每日配额上限已保存');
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
      const needForce = server.everPublished || server.visible;
      await deleteWorkflowDraft(workflowId, server.editRevision, needForce);
      message.success('简报栏目已彻底删除，标识名已释放');
      navigate(WORKFLOWS_PATH);
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const usage = server.dailyUsage;

  return (
    <Flex vertical gap={14}>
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
              已上线 · v{server.activeMajor} ·{' '}
              {server.deliveryMode === 'api_only'
                ? '仅 JSON API'
                : '阅读页 + API'}
            </Tag>
          ) : (
            <Tag>{server.everPublished ? '已下线' : '草稿调试中'}</Tag>
          )}
          <Tag color={server.scheduleEnabled ? 'processing' : 'default'}>
            {describeSchedulePlan(server.schedulePlan, server.scheduleEnabled)}
          </Tag>
          {archived && <Tag color="default">已归档</Tag>}
          {draft.isDirty && <Tag color="orange">有未保存改动</Tag>}
        </Space>

        <Space wrap>
          {server.publicEndpoints.readerUrl && (
            <Button
              icon={<ExportOutlined />}
              href={server.publicEndpoints.readerUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              打开阅读页
            </Button>
          )}
          <Button
            icon={<ReloadOutlined />}
            onClick={() => {
              void draft.reload();
              void loadRuns();
            }}
          >
            刷新
          </Button>
          {!archived && draft.isDirty && (
            <Button
              icon={<SaveOutlined />}
              loading={draft.saving}
              onClick={() => void handleSaveDraft()}
            >
              仅保存草稿
            </Button>
          )}
          {!archived && (
            <Button
              type={server.visible && !draft.isDirty ? 'default' : 'primary'}
              icon={<PlayCircleOutlined />}
              loading={draft.saving || previewPoll.polling}
              onClick={() => void handleSaveAndPreview('live')}
            >
              {draft.isDirty ? '保存并试跑' : '实时试跑'}
            </Button>
          )}
          {!archived && (
            <Button
              type="primary"
              icon={<RocketOutlined />}
              loading={actionBusy || draft.saving}
              onClick={() => void handleOpenPublishWizard()}
            >
              {server.visible ? '发布改动 / 升版' : '一键上线公开'}
            </Button>
          )}
          {server.visible && (
            <Button danger onClick={() => setUnpublishOpen(true)}>
              下线栏目
            </Button>
          )}
          {server.everPublished && !server.visible && !archived && (
            <Button
              loading={actionBusy}
              onClick={() => void handleLifecycle('archive')}
            >
              归档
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
          <Button danger onClick={() => setDeleteDraftOpen(true)}>
            删除栏目
          </Button>
        </Space>
      </Flex>

      {server.attentionLevel === 'blocking' && server.attentionReason && (
        <Alert
          type="error"
          showIcon
          message="当前栏目存在运行异常"
          description={server.attentionReason}
        />
      )}

      {draft.conflict && (
        <Alert
          type="warning"
          showIcon
          message="草稿版本冲突"
          description={draft.conflict.message}
          action={
            <Button size="small" onClick={() => void draft.reload()}>
              重新加载最新配置
            </Button>
          }
        />
      )}
      {draft.saveError && (
        <Alert type="error" showIcon message={draft.saveError} />
      )}

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'workbench',
            label: '编排与试跑工作台',
            children: (
              <Row gutter={[16, 16]}>
                <Col xs={24} xl={13}>
                  <WorkflowSpecEditor
                    workflowId={workflowId}
                    baseRevision={server.editRevision}
                    spec={draft.localSpec}
                    capabilities={capabilities}
                    disabled={archived}
                    onChange={draft.updateLocalSpec}
                    onApplyScheduleSuggestion={(plan, tz) => {
                      if (plan.frequency !== 'minutes') {
                        setSchedPlan(plan);
                      }
                      setSchedTimezone(tz);
                      setActiveTab('settings');
                      message.info(
                        '已填入推荐排期，确认无误后点击「保存并启用排期」即可',
                      );
                    }}
                  />
                </Col>

                <Col xs={24} xl={11}>
                  <Card
                    size="small"
                    style={{ position: 'sticky', top: 16 }}
                    title={
                      <Space wrap>
                        <span>试跑预览与溯源核验</span>
                        {currentPreview && (
                          <Tag color={runStateColor(currentPreview.state)}>
                            {formatRunState(currentPreview.state)} ·{' '}
                            {currentPreview.inputMode === 'replay'
                              ? '快照回放'
                              : '实时采集'}
                          </Tag>
                        )}
                      </Space>
                    }
                    extra={
                      <Space size={6} wrap>
                        <Button
                          size="small"
                          type="primary"
                          icon={<PlayCircleOutlined />}
                          disabled={archived}
                          loading={draft.saving || previewPoll.polling}
                          onClick={() => void handleSaveAndPreview('live')}
                        >
                          {draft.isDirty ? '保存并试跑' : '实时试跑'}
                        </Button>
                        <Button
                          size="small"
                          icon={<HistoryOutlined />}
                          disabled={!canReplaySnapshot || previewPoll.polling}
                          onClick={() => void handleSaveAndPreview('replay')}
                          title="复用上次采集快照直接测试新提示词或排序，不消耗搜索与网页抓取配额"
                        >
                          快照回放调优
                        </Button>
                      </Space>
                    }
                  >
                    <Flex vertical gap={12}>
                      {previewPoll.error && (
                        <Alert
                          type="error"
                          showIcon
                          message="试跑请求未成功"
                          description={previewPoll.error}
                        />
                      )}

                      {previewStale && !previewPoll.polling && (
                        <Alert
                          type="warning"
                          showIcon
                          message="左侧配置已修改，下方展示的是上一版试跑结果"
                          action={
                            <Button
                              size="small"
                              type="primary"
                              onClick={() => void handleSaveAndPreview('live')}
                            >
                              保存并重跑
                            </Button>
                          }
                        />
                      )}

                      {previewPoll.polling && (
                        <Card
                          size="small"
                          style={{ textAlign: 'center', padding: 18 }}
                        >
                          <Flex vertical align="center" gap={8}>
                            <Spin />
                            <Typography.Text>
                              正在执行数据采集、去重与结构化提炼，通常需要 5–25
                              秒…
                            </Typography.Text>
                          </Flex>
                        </Card>
                      )}

                      {!currentPreview && !previewPoll.polling && (
                        <Empty
                          image={Empty.PRESENTED_IMAGE_SIMPLE}
                          description={
                            <Flex vertical gap={4} align="center">
                              <Typography.Text>
                                尚未运行过试跑预览
                              </Typography.Text>
                              <Typography.Text
                                type="secondary"
                                style={{ fontSize: 12 }}
                              >
                                点击右上角「实时试跑」即可在不影响公开读者的情况下预览本期成稿与原始摘录。
                              </Typography.Text>
                            </Flex>
                          }
                        >
                          {!archived && (
                            <Button
                              type="primary"
                              icon={<PlayCircleOutlined />}
                              onClick={() => void handleSaveAndPreview('live')}
                            >
                              立即试跑当前配置
                            </Button>
                          )}
                        </Empty>
                      )}

                      {currentPreview && !previewPoll.polling && (
                        <>
                          {currentPreview.usage && (
                            <Flex
                              justify="space-between"
                              align="center"
                              wrap
                              style={{
                                fontSize: 12,
                                color: '#8c8c8c',
                                background: '#fafafa',
                                padding: '6px 10px',
                                borderRadius: 6,
                              }}
                            >
                              <span>
                                消耗：模型 {currentPreview.usage.modelCalls} 次
                                · 搜索 {currentPreview.usage.searchCalls} 次 ·
                                精读 {currentPreview.usage.articleReads} 篇
                              </span>
                              <span>
                                {currentPreview.usage.durationMs !== undefined
                                  ? `耗时 ${(currentPreview.usage.durationMs / 1000).toFixed(1)}s · `
                                  : ''}
                                {formatInTimezone(
                                  currentPreview.finishedAt ??
                                    currentPreview.createdAt,
                                  server.timezone,
                                )}
                              </span>
                            </Flex>
                          )}

                          {currentPreview.state === 'failed' ? (
                            <Flex vertical gap={10}>
                              <Alert
                                type="error"
                                showIcon
                                message="本次试跑未通过"
                                description={
                                  currentPreview.errorMessage ??
                                  '请检查下方节点执行漏斗定位失败原因'
                                }
                              />
                              <WorkflowReaderPreview
                                readerView={null}
                                provenance={null}
                                diagnostics={currentPreview.diagnostics}
                                timezone={server.timezone}
                                sourceTitleMap={sourceTitleMap}
                              />
                            </Flex>
                          ) : (
                            <WorkflowReaderPreview
                              readerView={currentPreview.readerPreview}
                              provenance={currentPreview.provenance}
                              evidenceMap={currentPreview.evidenceMap}
                              diagnostics={currentPreview.diagnostics}
                              diff={currentPreview.diff}
                              payload={currentPreview.payload}
                              timezone={server.timezone}
                              sourceTitleMap={sourceTitleMap}
                              badges={[
                                {
                                  label:
                                    currentPreview.inputMode === 'replay'
                                      ? '快照回放验证'
                                      : '实时试跑通过',
                                  color: 'green',
                                },
                              ]}
                            />
                          )}

                          {currentPreview.state === 'success' &&
                            currentPreview.payload !== null &&
                            !previewStale &&
                            !server.visible &&
                            !archived && (
                              <Alert
                                type="success"
                                showIcon
                                message="试跑结果核验通过！可直接免配额上线"
                                description="上线向导支持直接将本次试跑结果晋升为公开首期，无需重复调用 AI 模型。"
                                action={
                                  <Button
                                    size="small"
                                    type="primary"
                                    icon={<RocketOutlined />}
                                    onClick={() =>
                                      void handleOpenPublishWizard()
                                    }
                                  >
                                    一键上线公开
                                  </Button>
                                }
                              />
                            )}
                        </>
                      )}
                    </Flex>
                  </Card>
                </Col>
              </Row>
            ),
          },
          {
            key: 'runs',
            label: `期次与运行记录（${runs.length}）`,
            children: (
              <Flex vertical gap={12}>
                {runPoll.error && (
                  <Alert type="error" showIcon message={runPoll.error} />
                )}
                {runPoll.polling && (
                  <Alert
                    type="info"
                    showIcon
                    message="正在后台生成新的正式期次，完成后将自动刷新列表…"
                  />
                )}
                <Card
                  size="small"
                  title={`正式期次与运行历史（时区：${server.timezone}）`}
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
                        disabled={archived}
                        loading={runPoll.polling || actionBusy}
                        onClick={() => void handleTriggerFormalRun()}
                      >
                        立即手动出刊一期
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
                        title: '期次截止时间',
                        key: 'asOf',
                        render: (_, r) => (
                          <Flex vertical gap={2}>
                            <Typography.Link
                              strong
                              onClick={() =>
                                navigate(
                                  workflowRunDetailPath(workflowId, r.runId),
                                )
                              }
                            >
                              {formatInTimezone(r.asOf, server.timezone)}
                            </Typography.Link>
                            <Typography.Text
                              type="secondary"
                              style={{ fontSize: 11 }}
                            >
                              ID: {r.runId.slice(0, 8)} · v{r.contractMajor}
                            </Typography.Text>
                          </Flex>
                        ),
                      },
                      {
                        title: '运行状态 / 结果',
                        key: 'state',
                        render: (_, r) => (
                          <Space size={4} wrap>
                            <Tag color={runStateColor(r.state)}>
                              {formatRunState(r.state)}
                            </Tag>
                            {r.outcome && (
                              <Tag
                                color={
                                  r.outcome === 'edition' ? 'blue' : 'default'
                                }
                              >
                                {formatRunOutcome(r.outcome)}
                              </Tag>
                            )}
                            {r.coverage && (
                              <Tag
                                color={
                                  r.coverage === 'partial'
                                    ? 'warning'
                                    : 'default'
                                }
                              >
                                {formatCoverage(r.coverage)}
                              </Tag>
                            )}
                            {r.withdrawnAt && <Tag color="error">已撤回</Tag>}
                            {r.correctionConfirmedAt && (
                              <Tag color="purple">已确认更正</Tag>
                            )}
                          </Space>
                        ),
                      },
                      {
                        title: '触发类型',
                        key: 'runKind',
                        width: 140,
                        render: (_, r) => formatRunKind(r.runKind),
                      },
                      {
                        title: '条目数',
                        dataIndex: 'validItemCount',
                        width: 80,
                        render: (count: number) => `${count} 条`,
                      },
                      {
                        title: '消耗 / 耗时',
                        key: 'usage',
                        width: 170,
                        render: (_, r) =>
                          r.usage ? (
                            <Typography.Text
                              type="secondary"
                              style={{ fontSize: 12 }}
                            >
                              模型 {r.usage.modelCalls} · 搜索{' '}
                              {r.usage.searchCalls}
                              {r.usage.durationMs !== undefined
                                ? ` · ${(r.usage.durationMs / 1000).toFixed(1)}s`
                                : ''}
                            </Typography.Text>
                          ) : (
                            '—'
                          ),
                      },
                      {
                        title: '操作',
                        key: 'actions',
                        width: 110,
                        render: (_, r) => (
                          <Button
                            type="link"
                            size="small"
                            onClick={() =>
                              navigate(
                                workflowRunDetailPath(workflowId, r.runId),
                              )
                            }
                          >
                            查看 / 管理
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
            key: 'settings',
            label: '排期、配额与接入设置',
            children: (
              <Flex vertical gap={16}>
                <Card size="small" title="公开访问地址与下游接入">
                  {server.visible ? (
                    <Flex vertical gap={12}>
                      <Descriptions size="small" column={1} bordered>
                        {server.publicEndpoints.readerUrl && (
                          <Descriptions.Item label="公开阅读页">
                            <Space wrap>
                              <a
                                href={server.publicEndpoints.readerUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                              >
                                {window.location.origin}
                                {server.publicEndpoints.readerUrl}
                              </a>
                              <Button
                                size="small"
                                icon={<CopyOutlined />}
                                onClick={() =>
                                  copyText(
                                    server.publicEndpoints.readerUrl!,
                                    '公开阅读页链接',
                                  )
                                }
                              >
                                复制
                              </Button>
                            </Space>
                          </Descriptions.Item>
                        )}
                        {server.publicEndpoints.latestUrl && (
                          <Descriptions.Item label="最新一期 JSON">
                            <Space wrap>
                              <code>
                                {window.location.origin}
                                {server.publicEndpoints.latestUrl}
                              </code>
                              <Button
                                size="small"
                                icon={<CopyOutlined />}
                                onClick={() =>
                                  copyText(
                                    server.publicEndpoints.latestUrl!,
                                    '最新一期 API 地址',
                                  )
                                }
                              >
                                复制
                              </Button>
                            </Space>
                          </Descriptions.Item>
                        )}
                        {server.publicEndpoints.schemaUrl && (
                          <Descriptions.Item label="JSON Schema">
                            <Space wrap>
                              <code>
                                {window.location.origin}
                                {server.publicEndpoints.schemaUrl}
                              </code>
                              <Button
                                size="small"
                                icon={<CopyOutlined />}
                                onClick={() =>
                                  copyText(
                                    server.publicEndpoints.schemaUrl!,
                                    'Schema 地址',
                                  )
                                }
                              >
                                复制
                              </Button>
                            </Space>
                          </Descriptions.Item>
                        )}
                        {server.publicEndpoints.statusUrl && (
                          <Descriptions.Item label="栏目运行状态 API">
                            <Space wrap>
                              <code>
                                {window.location.origin}
                                {server.publicEndpoints.statusUrl}
                              </code>
                              <Button
                                size="small"
                                icon={<CopyOutlined />}
                                onClick={() =>
                                  copyText(
                                    server.publicEndpoints.statusUrl!,
                                    '状态接口地址',
                                  )
                                }
                              >
                                复制
                              </Button>
                            </Space>
                          </Descriptions.Item>
                        )}
                      </Descriptions>

                      <Collapse
                        size="small"
                        items={[
                          {
                            key: 'api-contract-notes',
                            label: '下游 API 接入状态字段说明',
                            children: (
                              <ul
                                style={{
                                  margin: 0,
                                  paddingLeft: 18,
                                  fontSize: 12,
                                }}
                              >
                                <li>
                                  <code>coverage = complete</code>{' '}
                                  表示本栏目配置的全部来源均按规则正常返回。
                                </li>
                                <li>
                                  <code>contentState = empty</code>{' '}
                                  表示当前窗口内未筛出符合条件的新增内容。
                                </li>
                                <li>
                                  <code>checkOutcome = no_change</code>{' '}
                                  表示最近一次计划检查无新增，继续展示上一期有效内容。
                                </li>
                              </ul>
                            ),
                          },
                        ]}
                      />
                    </Flex>
                  ) : (
                    <Alert
                      type="info"
                      showIcon
                      message="栏目当前尚未对外公开"
                      description="完成试跑后点击右上角「一键上线公开」，即可同时生成公开阅读页与版本化 JSON API 地址。"
                    />
                  )}
                </Card>

                <Card size="small" title="自动更新排期（最小粒度：每小时）">
                  <Flex vertical gap={14} style={{ maxWidth: 680 }}>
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
                      <Typography.Text strong>排期基准时区</Typography.Text>
                      <Select
                        disabled={archived}
                        value={schedTimezone}
                        onChange={setSchedTimezone}
                        options={COMMON_TIMEZONE_OPTIONS}
                      />
                    </Flex>

                    <Space wrap>
                      <Button
                        loading={schedPreviewLoading}
                        onClick={() => void handlePreviewSchedule()}
                      >
                        预览未来 3 次运行时间与 7 日配额估算
                      </Button>
                      <Button
                        type="primary"
                        disabled={archived || !server.visible}
                        loading={actionBusy}
                        onClick={() => void handleSaveSchedule(true)}
                      >
                        保存并启用排期
                      </Button>
                      {server.scheduleEnabled && (
                        <Button
                          danger
                          loading={actionBusy}
                          onClick={() => setPauseOpen(true)}
                        >
                          暂停自动更新
                        </Button>
                      )}
                    </Space>

                    {!server.visible && (
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                      >
                        提示：首次上线时可在「一键上线公开」弹窗中直接同步开启自动排期。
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
                      <Card size="small" type="inner" title="排期与窗口预览">
                        <Flex vertical gap={6}>
                          <Typography.Text>
                            Cron 表达式：
                            <code>{schedPreview.cronExpression}</code>（
                            {schedPreview.timezone}） · 未来 7 天共运行{' '}
                            <strong>{schedPreview.runsInNext7Days}</strong> 次
                          </Typography.Text>
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            未来 7 天最大资源消耗估算：模型{' '}
                            {schedPreview.runsInNext7Days *
                              draft.localSpec.limits.modelCalls}{' '}
                            次、搜索{' '}
                            {schedPreview.runsInNext7Days *
                              draft.localSpec.limits.searchCalls}{' '}
                            次、网页精读{' '}
                            {schedPreview.runsInNext7Days *
                              draft.localSpec.limits.articleReads}{' '}
                            篇。
                          </Typography.Text>
                          {schedPreview.slots.map((slot, idx) => (
                            <Typography.Text key={idx} style={{ fontSize: 12 }}>
                              第 {idx + 1} 次：
                              {formatInTimezone(
                                slot.scheduledFor,
                                schedPreview.timezone,
                              )}
                              （覆盖窗口{' '}
                              {formatInTimezone(
                                slot.windowStart,
                                schedPreview.timezone,
                              )}{' '}
                              ～{' '}
                              {formatInTimezone(
                                slot.asOf,
                                schedPreview.timezone,
                              )}
                              {slot.truncatedByMaxHours
                                ? '，按最大衔接时长截断'
                                : ''}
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
                  title={`栏目基本信息与每日配额上限（今日重置时间：${formatInTimezone(usage.resetsAt, server.timezone)}）`}
                >
                  <Flex vertical gap={16} style={{ maxWidth: 680 }}>
                    <Flex gap={20} wrap>
                      <Flex vertical gap={6} style={{ minWidth: 190 }}>
                        <Typography.Text strong>
                          每日模型调用（已用 {usage.modelUsed} / 上限）
                        </Typography.Text>
                        <InputNumber
                          disabled={archived}
                          min={0}
                          max={500}
                          value={dailyModelLimit}
                          onChange={(v) => {
                            if (typeof v === 'number') setDailyModelLimit(v);
                          }}
                        />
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
                      </Flex>

                      <Flex vertical gap={6} style={{ minWidth: 190 }}>
                        <Typography.Text strong>
                          每日搜索调用（已用 {usage.searchUsed} / 上限）
                        </Typography.Text>
                        <InputNumber
                          disabled={archived}
                          min={0}
                          max={500}
                          value={dailySearchLimit}
                          onChange={(v) => {
                            if (typeof v === 'number') setDailySearchLimit(v);
                          }}
                        />
                        <Progress
                          percent={
                            usage.searchLimit > 0
                              ? Math.min(
                                  100,
                                  Math.round(
                                    (usage.searchUsed / usage.searchLimit) *
                                      100,
                                  ),
                                )
                              : 0
                          }
                          size="small"
                        />
                      </Flex>

                      <Flex vertical gap={6} style={{ minWidth: 190 }}>
                        <Typography.Text strong>
                          每日网页精读（已用 {usage.articleReadUsed} / 上限）
                        </Typography.Text>
                        <InputNumber
                          disabled={archived}
                          min={0}
                          max={500}
                          value={dailyArticleLimit}
                          onChange={(v) => {
                            if (typeof v === 'number') setDailyArticleLimit(v);
                          }}
                        />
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
                      </Flex>
                    </Flex>

                    <Flex vertical gap={4}>
                      <Typography.Text strong>栏目名称</Typography.Text>
                      <Input
                        disabled={archived}
                        value={metaName}
                        maxLength={64}
                        onChange={(e) => setMetaName(e.target.value)}
                      />
                    </Flex>
                    <Flex vertical gap={4}>
                      <Typography.Text strong>读者简介</Typography.Text>
                      <Input.TextArea
                        rows={2}
                        disabled={archived}
                        value={metaPurpose}
                        maxLength={240}
                        onChange={(e) => setMetaPurpose(e.target.value)}
                      />
                    </Flex>
                    <Flex vertical gap={4}>
                      <Typography.Text strong>
                        内部维护备注（仅管理端可见）
                      </Typography.Text>
                      <Input.TextArea
                        rows={2}
                        disabled={archived}
                        value={metaNote}
                        maxLength={500}
                        onChange={(e) => setMetaNote(e.target.value)}
                      />
                    </Flex>
                    <div>
                      <Button
                        type="primary"
                        ghost
                        disabled={archived || !metaName.trim()}
                        loading={actionBusy}
                        onClick={() => void handleSaveSettingsAndLimits()}
                      >
                        保存信息与配额上限
                      </Button>
                    </div>
                  </Flex>
                </Card>

                <Card
                  size="small"
                  title={`已发布版本历史（共 ${server.versions.length} 个不可变快照）`}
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
                          <Space wrap>
                            <Typography.Text strong>
                              版本 #{v.releaseNo}
                            </Typography.Text>
                            <Tag color="blue">契约 v{v.contractMajor}</Tag>
                            {v.releaseId === server.activeReleaseId && (
                              <Tag color="green">当前生效</Tag>
                            )}
                            {v.restoredFromReleaseId && <Tag>回滚生成</Tag>}
                          </Space>
                        ),
                      },
                      {
                        title: '引用数据源',
                        key: 'sources',
                        render: (_, v) =>
                          v.sourceDependencies.length > 0
                            ? v.sourceDependencies
                                .map((s) => sourceTitleMap.get(s) ?? s)
                                .join('、')
                            : '—',
                      },
                      {
                        title: '保存时间',
                        key: 'createdAt',
                        render: (_, v) =>
                          formatInTimezone(v.createdAt, server.timezone),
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
                            回滚至此版
                          </Button>
                        ),
                      },
                    ]}
                  />
                </Card>
              </Flex>
            ),
          },
        ]}
      />

      <PublishChannelModal
        open={publishWizardOpen}
        workflow={server}
        formalRuns={runs}
        latestPreview={currentPreview}
        sourceTitleMap={sourceTitleMap}
        onClose={() => setPublishWizardOpen(false)}
        onWorkflowUpdated={(updated) => {
          draft.syncServerDetail(updated, draft.isDirty);
          void loadRuns();
        }}
        onRunsChanged={() => {
          void loadRuns();
          void draft.reload({ keepLocalDraft: true });
        }}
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
        name={server.name}
        everPublished={server.everPublished}
        visible={server.visible}
        submitting={actionBusy}
        onCancel={() => setDeleteDraftOpen(false)}
        onConfirm={() => void handleDeleteDraft()}
      />
    </Flex>
  );
}
