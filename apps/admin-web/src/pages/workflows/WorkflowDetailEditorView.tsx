import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Badge,
  Button,
  Card,
  Collapse,
  Descriptions,
  Drawer,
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
  CopyOutlined,
  ExperimentOutlined,
  ExportOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
  RocketOutlined,
  SaveOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import type {
  AdminWorkflowCapabilitiesResponse,
  AdminWorkflowRunItem,
  AdminWorkflowSchedulePreviewResponse,
  AdminWorkflowVersionItem,
  TaskSchedulePlan,
  WorkflowSpecV1,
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
import { WorkflowDraftOnboardingBar } from './components/WorkflowDraftOnboardingBar';
import { WorkflowSpecEditor } from './components/WorkflowSpecEditor';
import { WorkflowOfficialSourcesPanel } from './components/WorkflowOfficialSourcesPanel';
import { LazyWorkflowCanvasWorkspace } from './components/canvas/LazyWorkflowCanvas';
import type { WorkflowCanvasFocusTarget } from './components/canvas/WorkflowCanvas';
import type { WorkflowEditorViewMode } from './components/canvas/WorkflowCanvasToolbar';
import {
  WorkflowDebugDrawer,
  type WorkflowDebugTab,
} from './components/canvas/WorkflowDebugDrawer';
import { WorkflowNodeInspector } from './components/canvas/WorkflowNodeInspector';
import { WorkflowOutputInspector } from './components/canvas/WorkflowOutputInspector';
import { DRAFT_PENDING_FORMAL_RUN_WARNING } from './components/canvas/WorkflowPreviewPanel';
import { WorkflowSettingsDrawer } from './components/canvas/WorkflowSettingsDrawer';
import { useWorkflowEditor } from './hooks/useWorkflowEditor';
import {
  useWorkflowPreviewPolling,
  useWorkflowRunPolling,
} from './hooks/useWorkflowRunPolling';
import {
  workflowRunDetailPath,
  WORKFLOWS_OFFICIAL_SOURCES_PATH,
  WORKFLOWS_PATH,
} from './navigation';
import {
  collectInstantDraftIssues,
  mergeWorkflowValidationIssues,
} from './utils/workflowFieldResolver';
import { deriveDraftOnboardingState } from './utils/workflowOnboarding';
import {
  WORKFLOW_OUTPUT_NODE_ID,
  toWorkflowEditorDraft,
} from './utils/workflowGraphAdapter';
import { deleteNodeFromDraft } from './utils/workflowGraphOperations';
import {
  draftDeleteBlockedHint,
  isDeletableDraft,
} from './utils/workflowLifecycle';
import { buildWorkflowScheduleUpdate } from './utils/workflowSchedule';
import { validateWorkflowSpecShape } from './utils/workflowSpecValidation';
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
  const { message, modal } = AntdApp.useApp();
  const editor = useWorkflowEditor(workflowId);
  const server = editor.server;
  const previewPoll = useWorkflowPreviewPolling(
    workflowId,
    server?.latestPreview ?? null,
  );

  const [activeTab, setActiveTab] = useState<string>('workbench');
  const [viewMode, setViewMode] = useState<WorkflowEditorViewMode>('canvas');
  const [debugOpen, setDebugOpen] = useState(false);
  const [debugTab, setDebugTab] = useState<WorkflowDebugTab>('validation');
  const [capabilities, setCapabilities] =
    useState<AdminWorkflowCapabilitiesResponse | null>(null);
  const [runs, setRuns] = useState<AdminWorkflowRunItem[]>([]);
  const [runsLoading, setRunsLoading] = useState(false);

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [focusTarget, setFocusTarget] =
    useState<WorkflowCanvasFocusTarget | null>(null);
  const [settingsDrawerOpen, setSettingsDrawerOpen] = useState(false);
  const [officialSourcesDrawerOpen, setOfficialSourcesDrawerOpen] =
    useState(false);

  const handleSelectNode = useCallback((nodeId: string | null) => {
    setSelectedNodeId(nodeId);
    setInspectorOpen(nodeId !== null);
    if (nodeId) setSelectedEdgeId(null);
  }, []);

  const [actionBusy, setActionBusy] = useState(false);
  const [activePreviewMode, setActivePreviewMode] = useState<
    'live' | 'replay' | null
  >(null);
  const previewStartBusyRef = useRef(false);
  const [publishWizardOpen, setPublishWizardOpen] = useState(false);
  const [unpublishOpen, setUnpublishOpen] = useState(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [deleteDraftOpen, setDeleteDraftOpen] = useState(false);
  const [onboardingDismissed, setOnboardingDismissed] = useState(false);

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
    void editor.reload({ keepLocalDraft: true });
  });

  const loadCapabilities = useCallback(async () => {
    try {
      const cap = await getWorkflowCapabilities();
      setCapabilities(cap);
    } catch {
      // 忽略能力目录瞬时异常
    }
  }, []);

  useEffect(() => {
    handleSelectNode(null);
    setSelectedEdgeId(null);
    setFocusTarget(null);
    setViewMode('canvas');
    setDebugOpen(false);
    setDebugTab('validation');
    setOnboardingDismissed(false);
    void loadCapabilities();
    void loadRuns();
  }, [handleSelectNode, loadCapabilities, loadRuns]);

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

  const knownCapabilityKinds = useMemo(
    () => new Set((capabilities?.nodes ?? []).map((n) => n.kind as string)),
    [capabilities],
  );
  const debugIssues = useMemo(
    () =>
      mergeWorkflowValidationIssues(
        editor.draft && capabilities
          ? collectInstantDraftIssues(
              editor.draft,
              editor.layout,
              capabilities.nodes,
            )
          : [],
        editor.validationIssues,
      ),
    [capabilities, editor.draft, editor.layout, editor.validationIssues],
  );

  if (editor.status === 'loading') {
    return <LoadingState text="正在加载简报工作台…" />;
  }

  if (editor.status === 'error' || !server || !editor.draft) {
    return (
      <Flex vertical gap={12}>
        <Alert
          type="error"
          showIcon
          message="加载工作流失败"
          description={editor.loadError ?? '栏目不存在或暂无权限'}
        />
        <Space>
          <Button onClick={() => navigate(WORKFLOWS_PATH)}>返回列表</Button>
          <Button type="primary" onClick={() => void editor.reload()}>
            重试
          </Button>
        </Space>
      </Flex>
    );
  }

  const archived = Boolean(server.archivedAt);
  const currentDraft = editor.draft;
  const canvasSelectedNodeId =
    selectedNodeId === WORKFLOW_OUTPUT_NODE_ID ||
    currentDraft.nodes.some((node) => node.id === selectedNodeId)
      ? selectedNodeId
      : null;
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
  const hasPendingEditorDraft = server.editorDraft !== null;
  const hasUnappliedCanvasChanges =
    hasPendingEditorDraft || editor.isDraftDirty;
  const showLayoutChangesInHeader =
    activeTab !== 'workbench' && !editor.isDraftDirty && editor.isLayoutDirty;
  const isTrackedPreview =
    currentPreview?.workflowId === workflowId &&
    currentPreview.previewId === previewPoll.trackedPreviewId;
  const canvasPreview =
    isTrackedPreview &&
    currentPreview.draftHash === server.draftHash &&
    !hasUnappliedCanvasChanges &&
    (currentPreview.state === 'success' ||
      (currentPreview.state === 'running' && previewPoll.polling))
      ? currentPreview
      : null;
  const isPreviewStale = Boolean(
    currentPreview &&
    (editor.isPreviewStale || currentPreview.draftHash !== server.draftHash),
  );
  const isSavingAny = editor.savingDraft || editor.savingLayout;
  const onboardingState = deriveDraftOnboardingState({
    server,
    isDraftDirty: editor.isDraftDirty,
    hasPendingEditorDraft,
    latestPreview: currentPreview,
    validationIssueCount: debugIssues.length,
  });
  const canPublishPreview =
    !previewPoll.polling &&
    currentPreview?.state === 'success' &&
    currentPreview.payload !== null &&
    !isPreviewStale &&
    !server.visible &&
    !archived;

  const canUseAuxiliarySpecForm =
    currentDraft.output.rows !== null &&
    !currentDraft.nodes.some(
      (n) => knownCapabilityKinds.size > 0 && !knownCapabilityKinds.has(n.kind),
    );
  const specMode = viewMode === 'form' || viewMode === 'json' ? viewMode : null;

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

  const handleSaveCanvas = async () => {
    if (
      !editor.isDraftDirty &&
      editor.isLayoutDirty &&
      !hasPendingEditorDraft
    ) {
      const layoutRes = await editor.saveLayout();
      if (layoutRes) {
        message.success('画布布局已保存');
      }
      return null;
    }

    const res = await editor.saveDraft();
    if (!res) return null;
    if (res.valid) {
      message.success(
        `草稿已保存并校验通过（修订 #${res.workflow.editRevision}）`,
      );
    } else {
      message.warning(
        `已保存为待修复草稿（${res.issues.length} 项问题待修复）`,
      );
    }
    return res;
  };

  /** 保存并通过校验后触发实时试跑 / 快照回放。 */
  const handleSaveAndPreview = async (inputMode: 'live' | 'replay') => {
    if (previewStartBusyRef.current || previewPoll.polling) return;
    previewStartBusyRef.current = true;
    setActivePreviewMode(inputMode);
    try {
      const isLive = inputMode === 'live';
      setDebugTab('preview');
      setDebugOpen(!isLive);
      if (isLive) {
        setActiveTab('workbench');
        setViewMode('canvas');
      }
      let latestWorkflow = editor.server ?? server;

      if (editor.isDraftDirty) {
        const saved = await editor.saveDraft();
        if (!saved) {
          setDebugTab('validation');
          return;
        }
        latestWorkflow = saved.workflow;
        if (!saved.valid || latestWorkflow.editorDraft !== null) {
          setDebugTab('validation');
          message.warning('当前草稿仍有待修复问题，请修复后再试跑');
          return;
        }
      } else if (hasPendingEditorDraft) {
        setDebugTab('validation');
        message.warning('存在待修复的画布编辑草稿，请先修复保存或放弃后再试跑');
        return;
      } else if (editor.isLayoutDirty) {
        await editor.saveLayout();
      }

      await previewPoll.start(
        {
          draftHash: latestWorkflow.draftHash,
          inputMode,
          snapshotId: isLive ? undefined : (effectiveSnapshotId ?? undefined),
        },
        isLive
          ? () => {
              setDebugTab('preview');
              setDebugOpen(true);
            }
          : undefined,
      );
    } finally {
      previewStartBusyRef.current = false;
    }
  };

  const handleOpenPublishWizard = async () => {
    let latestDetail = editor.server ?? server;
    if (editor.isDraftDirty) {
      const saved = await editor.saveDraft();
      if (!saved) return;
      latestDetail = saved.workflow;
      if (!saved.valid || latestDetail.editorDraft !== null) {
        message.warning('存在待修复的草稿问题，请先修复或放弃后再保存执行版本');
        return;
      }
    } else if (hasPendingEditorDraft) {
      message.warning(
        '存在待修复的画布编辑草稿，请先修复或放弃后再保存执行版本',
      );
      return;
    }

    // 已上线栏目的同契约小改动：尝试直接静默激活新版本，若跨主版则进入上线向导引导升级
    if (latestDetail.visible && latestDetail.activeMajor !== null) {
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
            contractMajor: latestDetail.activeMajor,
          });
          await editor.reload();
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

  /** 为尚未上线的新建草稿固化不可变执行版本（跳过完整发布弹窗）。 */
  const handleSaveVersionSnapshot = async () => {
    let latestDetail = editor.server ?? server;
    if (editor.isDraftDirty) {
      const saved = await editor.saveDraft();
      if (!saved) return;
      latestDetail = saved.workflow;
      if (!saved.valid || latestDetail.editorDraft !== null) {
        setDebugTab('validation');
        setDebugOpen(true);
        message.warning('存在待修复的草稿问题，请先修复后再保存执行版本');
        return;
      }
    } else if (hasPendingEditorDraft) {
      setDebugTab('validation');
      setDebugOpen(true);
      message.warning(
        '存在待修复的画布编辑草稿，请先修复或放弃后再保存执行版本',
      );
      return;
    }

    if (
      latestDetail.versions.some((v) => v.draftHash === latestDetail.draftHash)
    ) {
      message.info('当前配置已保存为最新执行版本，可直接点击一键上线公开');
      return;
    }

    setActionBusy(true);
    try {
      const res = await publishWorkflowVersion(workflowId, {
        baseRevision: latestDetail.editRevision,
        draftHash: latestDetail.draftHash,
        contractMajor: latestDetail.activeMajor ?? 1,
      });
      await editor.reload();
      message.success(
        `已保存执行版本 #${res.releaseNo}（v${res.contractMajor}），下一步可点击一键上线公开`,
      );
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const executeFormalRun = async (releaseId: string) => {
    const runId = await runPoll.triggerAndPoll({ releaseId });
    if (runId) {
      message.info('已触发正式出刊，正在后台执行并同步状态…');
      await loadRuns();
    }
  };

  const handleTriggerFormalRun = async () => {
    let releaseId = server.activeReleaseId ?? server.latestReleaseId;

    // 已有已发布版本且画布有未生效改动：明确提示本次运行仅使用已发布版本
    if (releaseId && hasUnappliedCanvasChanges) {
      const targetReleaseId = releaseId;
      modal.confirm({
        title: '确认使用已发布版本立即出刊？',
        content: DRAFT_PENDING_FORMAL_RUN_WARNING,
        okText: '继续运行已发布版本',
        cancelText: '取消',
        onOk: () => executeFormalRun(targetReleaseId),
      });
      return;
    }

    if (!releaseId) {
      let cur = editor.server ?? server;
      if (editor.isDraftDirty) {
        const saved = await editor.saveDraft();
        if (!saved) return;
        cur = saved.workflow;
        if (!saved.valid || cur.editorDraft !== null) {
          message.warning('当前画布尚有未修复问题，请修复后保存执行版本再出刊');
          return;
        }
      } else if (cur.editorDraft !== null) {
        message.warning('存在待修复草稿且尚无已发布版本，请先修复画布问题');
        return;
      }
      setActionBusy(true);
      try {
        const pub = await publishWorkflowVersion(workflowId, {
          baseRevision: cur.editRevision,
          draftHash: cur.draftHash,
          contractMajor: cur.activeMajor ?? 1,
        });
        releaseId = pub.releaseId;
        await editor.reload();
      } catch (err) {
        message.error(describeAdminError(err));
        setActionBusy(false);
        return;
      }
      setActionBusy(false);
    }

    if (!releaseId) return;
    await executeFormalRun(releaseId);
  };

  const handleResetPendingDraft = async () => {
    const detail = await editor.resetPendingDraft();
    if (detail) {
      handleSelectNode(null);
      setSelectedEdgeId(null);
      message.success('已放弃待修复草稿并恢复最近有效定义');
    }
  };

  const handleLocateIssue = (target: { nodeId?: string; edgeId?: string }) => {
    setDebugOpen(false);
    setActiveTab('workbench');
    setViewMode('canvas');
    if (target.nodeId) {
      handleSelectNode(target.nodeId);
    } else if (target.edgeId) {
      handleSelectNode(null);
      setSelectedEdgeId(target.edgeId);
    }
    setFocusTarget(target);
  };

  const handleApplyScheduleSuggestion = (
    plan: TaskSchedulePlan,
    tz: string,
  ) => {
    if (plan.frequency && plan.frequency !== 'minutes') setSchedPlan(plan);
    setSchedTimezone(tz);
    setDebugOpen(false);
    setActiveTab('settings');
    message.info('已填入推荐排期，请确认后保存');
  };

  const handleDeleteNodeFromInspector = (nodeId: string) => {
    const res = deleteNodeFromDraft(
      currentDraft,
      editor.layout,
      nodeId,
      capabilities?.graphLimits,
    );
    if (!res.ok) {
      message.warning(res.message);
      return;
    }
    editor.applyDraftChange(res.draft, { layout: res.layout });
    if (selectedNodeId === nodeId) {
      handleSelectNode(null);
    }
  };

  const performRollback = async (targetReleaseId: string) => {
    setActionBusy(true);
    try {
      const res = await rollbackWorkflowVersion(workflowId, {
        baseRevision: server.editRevision,
        targetReleaseId,
      });
      message.success(`已回滚并生成新版本 #${res.releaseNo}`);
      await editor.reload();
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  /** 回滚会立即影响对外内容，执行前必须二次确认。 */
  const handleRollback = (targetReleaseId: string) => {
    if (hasPendingEditorDraft || editor.isDraftDirty) {
      message.warning(
        '存在未保存或待修复的画布草稿，请先修复保存或放弃后再回滚',
      );
      return;
    }
    const target = server.versions.find((v) => v.releaseId === targetReleaseId);
    const targetLabel = target
      ? `版本 #${target.releaseNo}（契约 v${target.contractMajor}）`
      : '所选历史版本';
    modal.confirm({
      title: '确认回滚到该历史版本？',
      content: (
        <Flex vertical gap={8}>
          <span>
            {`将基于${targetLabel}生成新的版本快照并切换为当前生效版本；如需撤销，只能再回滚到其它版本。`}
          </span>
          <span>
            若栏目正在公开上线，公开阅读页与 JSON API
            会立即改为该版本内容；自动更新排期保持不变，下一次出刊将使用回滚后的定义。
          </span>
        </Flex>
      ),
      okText: '确认回滚',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: () => performRollback(targetReleaseId),
    });
  };

  const handleUnpublish = async () => {
    setActionBusy(true);
    try {
      const updated = await updateWorkflowVisibility(workflowId, {
        baseRevision: server.editRevision,
        visible: false,
      });
      editor.syncServerDetail(updated, editor.isDirty);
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
      const updated = await updateWorkflowSchedule(
        workflowId,
        buildWorkflowScheduleUpdate(server, {
          enabled,
          plan: schedPlan,
          timezone: schedTimezone,
        }),
      );
      editor.syncServerDetail(updated, editor.isDirty);
      setPauseOpen(false);
      message.success(enabled ? '自动更新排期已启用' : '自动更新排期已暂停');
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const handlePreviewSchedule = async () => {
    setSchedPreviewLoading(true);
    setSchedPreviewError(null);
    try {
      const res = await previewWorkflowSchedule({
        plan: schedPlan,
        timezone: schedTimezone,
        window: currentDraft.window,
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
      editor.syncServerDetail(updated, editor.isDirty);
      message.success('栏目信息与每日配额上限已保存');
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  const performLifecycle = async (action: 'archive' | 'restore') => {
    setActionBusy(true);
    try {
      const updated = await updateWorkflowLifecycle(workflowId, {
        baseRevision: server.editRevision,
        action,
      });
      editor.syncServerDetail(updated, editor.isDirty);
      message.success(action === 'archive' ? '栏目已归档' : '栏目已恢复');
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setActionBusy(false);
    }
  };

  /** 归档会停止排期并下线对外访问，执行前二次确认；恢复不改变对外状态，直接执行。 */
  const handleLifecycle = (action: 'archive' | 'restore') => {
    if (action === 'restore') {
      void performLifecycle(action);
      return;
    }
    modal.confirm({
      title: '确认归档该栏目？',
      content: (
        <Flex vertical gap={8}>
          <span>
            归档会立即停止自动更新排期，并确保栏目不再对外公开（公开阅读页与
            JSON API 停止访问）。
          </span>
          <span>
            历史期次、版本快照与运行记录都会保留，之后可随时在「已归档」中恢复。
          </span>
        </Flex>
      ),
      okText: '确认归档',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: () => performLifecycle('archive'),
    });
  };

  const deletableDraft = isDeletableDraft(server);

  const handleDeleteDraft = async () => {
    // 双保险：按钮已按同一判断隐藏，服务端也会对曾公开栏目返回 409。
    if (!isDeletableDraft(server)) {
      message.warning(
        draftDeleteBlockedHint(server) ??
          '该栏目曾公开或正在上线，只能下线或归档，不能删除',
      );
      setDeleteDraftOpen(false);
      return;
    }
    setActionBusy(true);
    try {
      await deleteWorkflowDraft(workflowId, server.editRevision);
      message.success('未上线草稿已删除，英文标识已释放');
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
          {hasPendingEditorDraft && <Tag color="warning">存在待修复草稿</Tag>}
          {editor.isDraftDirty && <Tag color="orange">业务有未保存改动</Tag>}
          {showLayoutChangesInHeader && (
            <Tag color="default">布局有未保存改动</Tag>
          )}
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
              void editor.reload();
              void loadRuns();
            }}
          >
            刷新
          </Button>
          {!archived && (editor.isDraftDirty || showLayoutChangesInHeader) && (
            <Button
              icon={<SaveOutlined />}
              loading={isSavingAny}
              onClick={() => void handleSaveCanvas()}
            >
              保存草稿
            </Button>
          )}
          {!archived && (
            <Button
              type={
                server.visible && !editor.isDraftDirty ? 'default' : 'primary'
              }
              icon={<PlayCircleOutlined />}
              loading={isSavingAny || previewPoll.polling}
              onClick={() => void handleSaveAndPreview('live')}
            >
              {editor.isDraftDirty ? '保存并试跑' : '实时试跑'}
            </Button>
          )}
          {!archived && canReplaySnapshot && (
            <Button
              disabled={previewPoll.polling}
              onClick={() => void handleSaveAndPreview('replay')}
            >
              快照回放调优
            </Button>
          )}
          {!archived && (
            <Button
              type="primary"
              icon={<RocketOutlined />}
              loading={actionBusy || isSavingAny}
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
          {deletableDraft && (
            <Button danger onClick={() => setDeleteDraftOpen(true)}>
              删除草稿
            </Button>
          )}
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

      {editor.conflict && (
        <Alert
          type="warning"
          showIcon
          message="草稿或画布布局版本冲突"
          description={editor.conflict.message}
          action={
            <Button size="small" onClick={() => void editor.reload()}>
              重新加载最新配置
            </Button>
          }
        />
      )}
      {editor.saveError && (
        <Alert type="error" showIcon message={editor.saveError} />
      )}
      {!debugOpen && previewPoll.error && (
        <Alert
          type="error"
          showIcon
          message="试跑请求未成功"
          description={previewPoll.error}
          action={
            previewPoll.canRetry ? (
              <Button
                size="small"
                onClick={() => previewPoll.retry()}
                loading={previewPoll.polling}
              >
                重试获取
              </Button>
            ) : undefined
          }
        />
      )}

      {onboardingState.shouldShow && !onboardingDismissed && (
        <WorkflowDraftOnboardingBar
          state={onboardingState}
          validationIssueCount={debugIssues.length}
          isDraftDirty={editor.isDraftDirty}
          previewRunning={isSavingAny || previewPoll.polling}
          savingVersion={actionBusy || isSavingAny}
          publishing={actionBusy}
          onOpenValidation={() => {
            setDebugTab('validation');
            setDebugOpen(true);
          }}
          onRunPreview={() => void handleSaveAndPreview('live')}
          onSaveVersion={() => void handleSaveVersionSnapshot()}
          onOpenPublishWizard={() => void handleOpenPublishWizard()}
          onDismiss={() => setOnboardingDismissed(true)}
        />
      )}

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={[
          {
            key: 'workbench',
            label: '工作台',
            children: (
              <Flex vertical style={{ minWidth: 0 }}>
                <LazyWorkflowCanvasWorkspace
                  viewMode={viewMode}
                  onChangeViewMode={setViewMode}
                  draft={currentDraft}
                  layout={editor.layout}
                  capabilities={capabilities?.nodes ?? []}
                  limits={capabilities?.graphLimits}
                  issues={editor.validationIssues}
                  hotSourceTitleMap={sourceTitleMap}
                  hasPendingEditorDraft={hasPendingEditorDraft}
                  savingDraft={editor.savingDraft}
                  savingLayout={editor.savingLayout}
                  layoutDirty={editor.isLayoutDirty}
                  canUndo={editor.canUndo}
                  canRedo={editor.canRedo}
                  selectedNodeId={canvasSelectedNodeId}
                  selectedEdgeId={selectedEdgeId}
                  focusTarget={focusTarget}
                  onSelectNode={handleSelectNode}
                  onSelectEdge={setSelectedEdgeId}
                  onApplyDraftAndLayout={(nextDraft, nextLayout, opts) =>
                    editor.applyDraftChange(nextDraft, {
                      layout: nextLayout,
                      ...opts,
                    })
                  }
                  onCommitDragEnd={editor.commitDragEnd}
                  onUndo={editor.undo}
                  onRedo={editor.redo}
                  onAutoLayout={() => editor.applyAutoLayout()}
                  onSaveDraft={() => void handleSaveCanvas()}
                  onOpenSettings={() => setSettingsDrawerOpen(true)}
                  onRunPreview={
                    archived
                      ? undefined
                      : () => void handleSaveAndPreview('live')
                  }
                  onSaveVersion={() => void handleOpenPublishWizard()}
                  onResetPendingDraft={() => void handleResetPendingDraft()}
                  previewRunning={isSavingAny || previewPoll.polling}
                  canvasPreview={canvasPreview}
                  publishing={actionBusy}
                  debugControl={
                    <Button
                      size="small"
                      icon={
                        previewPoll.polling ? (
                          <SyncOutlined spin />
                        ) : (
                          <ExperimentOutlined />
                        )
                      }
                      aria-haspopup="dialog"
                      aria-expanded={debugOpen}
                      danger={
                        !previewPoll.polling &&
                        (Boolean(previewPoll.error) ||
                          currentPreview?.state === 'failed')
                      }
                      onClick={() => setDebugOpen(true)}
                    >
                      校验与调试
                      <Badge count={debugIssues.length} size="small" />
                    </Button>
                  }
                  inspectorOpen={inspectorOpen}
                  onInspectorOpenChange={setInspectorOpen}
                  inspectorPanel={
                    canvasSelectedNodeId === WORKFLOW_OUTPUT_NODE_ID ? (
                      <WorkflowOutputInspector
                        draft={currentDraft}
                        layout={editor.layout}
                        capabilities={capabilities?.nodes ?? []}
                        issues={editor.validationIssues}
                        onApplyDraftAndLayout={(nextDraft, nextLayout, opts) =>
                          editor.applyDraftChange(nextDraft, {
                            layout: nextLayout,
                            ...opts,
                          })
                        }
                      />
                    ) : canvasSelectedNodeId ? (
                      <WorkflowNodeInspector
                        workflowId={workflowId}
                        nodeId={canvasSelectedNodeId}
                        draft={currentDraft}
                        layout={editor.layout}
                        capabilities={capabilities?.nodes ?? []}
                        hotSourceCatalog={capabilities?.hotSourceCatalog ?? []}
                        officialPolicies={capabilities?.officialPolicies ?? []}
                        providers={
                          capabilities?.providers ?? {
                            openaiConfigured: false,
                            tavilyConfigured: false,
                            deepseekSearchConfigured: false,
                          }
                        }
                        issues={editor.validationIssues}
                        onApplyDraftAndLayout={(nextDraft, nextLayout, opts) =>
                          editor.applyDraftChange(nextDraft, {
                            layout: nextLayout,
                            ...opts,
                          })
                        }
                        onDeleteNode={handleDeleteNodeFromInspector}
                        onOpenOfficialSources={() =>
                          setOfficialSourcesDrawerOpen(true)
                        }
                      />
                    ) : undefined
                  }
                  auxiliaryView={
                    canUseAuxiliarySpecForm ? (
                      <WorkflowSpecEditor
                        workflowId={workflowId}
                        baseRevision={server.editRevision}
                        mode={specMode}
                        spec={currentDraft as WorkflowSpecV1}
                        capabilities={capabilities}
                        disabled={archived}
                        onChange={(nextSpec) => {
                          // 草稿入口兜底：非法结构直接拒绝，避免渲染期解引用崩溃白屏。
                          const validation =
                            validateWorkflowSpecShape(nextSpec);
                          if (!validation.ok) {
                            message.error(
                              `无法应用该定义：${validation.message}`,
                            );
                            return;
                          }
                          editor.applyDraftChange(
                            toWorkflowEditorDraft(validation.spec),
                          );
                        }}
                        onApplyScheduleSuggestion={
                          handleApplyScheduleSuggestion
                        }
                        onOpenOfficialSources={() =>
                          setOfficialSourcesDrawerOpen(true)
                        }
                      />
                    ) : (
                      specMode && (
                        <Flex vertical gap={12}>
                          <Alert
                            type="info"
                            showIcon
                            message={
                              specMode === 'json'
                                ? 'JSON 只读'
                                : '辅助表单暂不可用'
                            }
                            description="请在画布或列表中检查输出连线和只读历史节点。"
                          />
                          {specMode === 'json' && (
                            <Input.TextArea
                              aria-label="工作流定义 JSON"
                              className="wf-spec-json"
                              rows={20}
                              readOnly
                              value={JSON.stringify(currentDraft, null, 2)}
                            />
                          )}
                        </Flex>
                      )
                    )
                  }
                />
              </Flex>
            ),
          },
          {
            key: 'runs',
            label: `期次与运行记录（${runs.length}）`,
            children: (
              <Flex vertical gap={12}>
                {runPoll.error && (
                  <Alert
                    type="error"
                    showIcon
                    message={runPoll.error}
                    action={
                      runPoll.canRetry ? (
                        <Button
                          size="small"
                          onClick={() => runPoll.retry()}
                          loading={runPoll.polling}
                        >
                          重试获取
                        </Button>
                      ) : undefined
                    }
                  />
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
                              currentDraft.limits.modelCalls}{' '}
                            次、搜索{' '}
                            {schedPreview.runsInNext7Days *
                              currentDraft.limits.searchCalls}{' '}
                            次、网页精读{' '}
                            {schedPreview.runsInNext7Days *
                              currentDraft.limits.articleReads}{' '}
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

      <WorkflowDebugDrawer
        open={debugOpen}
        activeTab={debugTab}
        onChangeTab={setDebugTab}
        onClose={() => setDebugOpen(false)}
        workflowId={workflowId}
        server={server}
        draft={currentDraft}
        layout={editor.layout}
        capabilities={capabilities?.nodes ?? []}
        hotSourceTitleMap={sourceTitleMap}
        issues={debugIssues}
        validating={editor.validating}
        validationError={
          editor.validateError ??
          editor.saveError ??
          editor.conflict?.message ??
          null
        }
        onValidateNow={() => void editor.validateNow()}
        preview={currentPreview}
        isPreviewStale={isPreviewStale}
        previewRunning={isSavingAny || previewPoll.polling}
        animateNodeStatuses={isTrackedPreview}
        previewError={previewPoll.error}
        onRetryPreview={
          previewPoll.canRetry ? () => previewPoll.retry() : undefined
        }
        onLocateIssue={handleLocateIssue}
        onTriggerLivePreview={
          archived ? undefined : () => void handleSaveAndPreview('live')
        }
        canReplaySnapshot={canReplaySnapshot}
        snapshotExpired={snapshotExpired}
        onTriggerReplayPreview={
          archived ? undefined : () => void handleSaveAndPreview('replay')
        }
        previewRunMode={activePreviewMode}
        onApplyCompiledSuggestion={editor.applyCompiledSuggestion}
        onApplyScheduleSuggestion={(plan, tz) =>
          handleApplyScheduleSuggestion(plan as TaskSchedulePlan, tz)
        }
        previewActions={
          canPublishPreview && (
            <Alert
              type="success"
              showIcon
              message="试跑通过，可免配额上线"
              description="可将本次试跑结果直接用作公开首期。"
              action={
                <Button
                  size="small"
                  type="primary"
                  icon={<RocketOutlined />}
                  onClick={() => {
                    setDebugOpen(false);
                    void handleOpenPublishWizard();
                  }}
                >
                  一键上线公开
                </Button>
              }
            />
          )
        }
      />

      <PublishChannelModal
        open={publishWizardOpen}
        workflow={server}
        formalRuns={runs}
        latestPreview={currentPreview}
        sourceTitleMap={sourceTitleMap}
        onClose={() => setPublishWizardOpen(false)}
        onWorkflowUpdated={(updated) => {
          editor.syncServerDetail(updated, editor.isDirty);
          void loadRuns();
        }}
        onRunsChanged={() => {
          void loadRuns();
          void editor.reload({ keepLocalDraft: true });
        }}
      />

      <WorkflowSettingsDrawer
        open={settingsDrawerOpen}
        onClose={() => setSettingsDrawerOpen(false)}
        workflowId={workflowId}
        server={server}
        draft={currentDraft}
        layout={editor.layout}
        onApplyDraftAndLayout={(nextDraft, nextLayout, opts) =>
          editor.applyDraftChange(nextDraft, { layout: nextLayout, ...opts })
        }
        onSyncServerDetail={(updated, keepLocal) =>
          editor.syncServerDetail(updated, keepLocal)
        }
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
        submitting={actionBusy}
        onCancel={() => setDeleteDraftOpen(false)}
        onConfirm={() => void handleDeleteDraft()}
      />

      <Drawer
        title="官网白名单策略"
        placement="right"
        size="min(760px, 100vw)"
        open={officialSourcesDrawerOpen}
        onClose={() => setOfficialSourcesDrawerOpen(false)}
        extra={
          <Button
            size="small"
            onClick={() => {
              setOfficialSourcesDrawerOpen(false);
              navigate(WORKFLOWS_OFFICIAL_SOURCES_PATH);
            }}
          >
            独立页面管理
          </Button>
        }
      >
        <WorkflowOfficialSourcesPanel
          compact
          onChanged={() => void loadCapabilities()}
          onNavigateToWorkflow={() => setOfficialSourcesDrawerOpen(false)}
        />
      </Drawer>
    </Flex>
  );
}
