import { useEffect, useMemo, useState } from 'react';
import {
  CloseOutlined,
  ExclamationCircleOutlined,
  ScheduleOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App as AntdApp,
  Button,
  Divider,
  Drawer,
  InputNumber,
  Radio,
  Select,
  Space,
  Switch,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import type {
  AdminWorkflowDetail,
  AdminWorkflowSchedulePreviewResponse,
  TaskSchedulePlan,
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowEmptyPolicy,
  WorkflowIncompletePolicy,
  WorkflowWindowBasis,
} from '@contracts';
import {
  describeAdminError,
  previewWorkflowSchedule,
  updateWorkflowSchedule,
} from '../../../../api/admin';
import {
  TaskSchedulePicker,
  type ScheduleFrequency,
} from '../../../tasks/TaskSchedulePicker';
import { cloneJsonValue } from '../../utils/workflowGraphAdapter';
import { buildWorkflowScheduleUpdate } from '../../utils/workflowSchedule';
import {
  COMMON_TIMEZONE_OPTIONS,
  WORKFLOW_UI_HARD_LIMITS,
  formatInTimezone,
} from '../../utils/workflowLabels';

const ALLOWED_FREQUENCIES: ScheduleFrequency[] = [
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

export interface WorkflowSettingsDrawerProps {
  open: boolean;
  onClose: () => void;
  workflowId: string;
  server: AdminWorkflowDetail | null;
  draft: WorkflowEditorDraft;
  layout: WorkflowEditorLayout | null;
  onApplyDraftAndLayout: (
    nextDraft: WorkflowEditorDraft,
    nextLayout: WorkflowEditorLayout,
    opts?: { recordHistory?: boolean; mergeKey?: string },
  ) => void;
  onSyncServerDetail?: (
    detail: AdminWorkflowDetail,
    keepLocalDraft: boolean,
  ) => void;
}

export function WorkflowSettingsDrawer({
  open,
  onClose,
  workflowId,
  server,
  draft,
  layout,
  onApplyDraftAndLayout,
  onSyncServerDetail,
}: WorkflowSettingsDrawerProps) {
  const { message } = AntdApp.useApp();

  const [scheduleEnabled, setScheduleEnabled] = useState(
    server?.scheduleEnabled ?? false,
  );
  const [schedulePlan, setSchedulePlan] = useState<TaskSchedulePlan>(
    server?.schedulePlan ?? { frequency: 'daily', time: '09:00' },
  );
  const [timezone, setTimezone] = useState(server?.timezone ?? 'Asia/Shanghai');
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [schedulePreview, setSchedulePreview] =
    useState<AdminWorkflowSchedulePreviewResponse | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  useEffect(() => {
    if (!server) return;
    setScheduleEnabled(server.scheduleEnabled);
    setSchedulePlan(
      server.schedulePlan ?? { frequency: 'daily', time: '09:00' },
    );
    setTimezone(server.timezone || 'Asia/Shanghai');
  }, [server]);

  const nodeIds = useMemo(
    () => new Set(draft.nodes.map((n) => n.id)),
    [draft.nodes],
  );
  const brokenRequiredInputs = useMemo(
    () => draft.coverage.requiredInputs.filter((id) => !nodeIds.has(id)),
    [draft.coverage.requiredInputs, nodeIds],
  );

  const safeLayout: WorkflowEditorLayout = layout ?? {
    formatVersion: 1,
    nodes: {},
  };

  const updateDraft = (
    updater: (prev: WorkflowEditorDraft) => WorkflowEditorDraft,
    mergeKey?: string,
  ) => {
    const nextDraft = updater(cloneJsonValue(draft));
    onApplyDraftAndLayout(nextDraft, safeLayout, {
      ...(mergeKey ? { mergeKey } : {}),
    });
  };

  const isPreviousSlot = draft.window.mode === 'previous_slot';

  const handlePreviewSchedule = async () => {
    setPreviewLoading(true);
    try {
      const res = await previewWorkflowSchedule({
        plan: schedulePlan,
        timezone: timezone.trim() || 'Asia/Shanghai',
        window: draft.window,
      });
      setSchedulePreview(res);
    } catch (error) {
      message.error(describeAdminError(error));
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleSaveSchedule = async () => {
    if (!server) return;
    setSavingSchedule(true);
    try {
      const updated = await updateWorkflowSchedule(
        workflowId,
        buildWorkflowScheduleUpdate(server, {
          enabled: scheduleEnabled,
          plan: schedulePlan,
          timezone: timezone.trim() || 'Asia/Shanghai',
        }),
      );
      onSyncServerDetail?.(updated, true);
      message.success('执行计划已保存');
    } catch (error) {
      message.error(describeAdminError(error));
    } finally {
      setSavingSchedule(false);
    }
  };

  const timezoneOptions = useMemo(() => {
    const exists = COMMON_TIMEZONE_OPTIONS.some((o) => o.value === timezone);
    return exists
      ? COMMON_TIMEZONE_OPTIONS
      : [{ value: timezone, label: timezone }, ...COMMON_TIMEZONE_OPTIONS];
  }, [timezone]);

  return (
    <Drawer
      title="流程设置与执行计划"
      width={460}
      open={open}
      onClose={onClose}
    >
      <Tabs
        items={[
          {
            key: 'workflow-settings',
            label: (
              <Space size={4}>
                <SettingOutlined />
                <span>流程设置</span>
              </Space>
            ),
            children: (
              <Space direction="vertical" size={14} style={{ width: '100%' }}>
                <div>
                  <Typography.Text strong>采集时间窗口</Typography.Text>
                  <div style={{ marginTop: 6 }}>
                    <Radio.Group
                      size="small"
                      value={isPreviousSlot ? 'previous_slot' : 'fixed'}
                      onChange={(event) => {
                        const mode = event.target.value;
                        updateDraft((next) => ({
                          ...next,
                          window:
                            mode === 'previous_slot'
                              ? {
                                  mode: 'previous_slot',
                                  initialHours: 24,
                                  maxHours: 72,
                                  basis: next.window.basis,
                                }
                              : {
                                  mode: 'fixed',
                                  hours: 24,
                                  basis: next.window.basis,
                                },
                        }));
                      }}
                    >
                      <Radio.Button value="fixed">固定回看小时</Radio.Button>
                      <Radio.Button value="previous_slot">
                        衔接上次出刊窗口
                      </Radio.Button>
                    </Radio.Group>
                  </div>

                  {isPreviousSlot && draft.window.mode === 'previous_slot' ? (
                    <Space size={8} style={{ width: '100%', marginTop: 8 }}>
                      <InputNumber
                        size="small"
                        min={1}
                        max={WORKFLOW_UI_HARD_LIMITS.maxWindowHours}
                        addonBefore="首期"
                        addonAfter="h"
                        value={draft.window.initialHours}
                        onChange={(num) => {
                          const v = num ?? 24;
                          updateDraft((next) => {
                            if (next.window.mode === 'previous_slot') {
                              next.window.initialHours = v;
                            }
                            return next;
                          });
                        }}
                      />
                      <InputNumber
                        size="small"
                        min={1}
                        max={WORKFLOW_UI_HARD_LIMITS.maxWindowHours}
                        addonBefore="上限"
                        addonAfter="h"
                        value={draft.window.maxHours}
                        onChange={(num) => {
                          const v = num ?? 72;
                          updateDraft((next) => {
                            if (next.window.mode === 'previous_slot') {
                              next.window.maxHours = v;
                            }
                            return next;
                          });
                        }}
                      />
                    </Space>
                  ) : (
                    <div style={{ marginTop: 8 }}>
                      <InputNumber
                        size="small"
                        min={1}
                        max={WORKFLOW_UI_HARD_LIMITS.maxWindowHours}
                        style={{ width: '100%' }}
                        addonBefore="回看窗口"
                        addonAfter="小时"
                        value={
                          draft.window.mode === 'previous_slot'
                            ? draft.window.initialHours
                            : draft.window.hours
                        }
                        onChange={(num) => {
                          const v = num ?? 24;
                          updateDraft((next) => ({
                            ...next,
                            window: {
                              mode: 'fixed',
                              hours: v,
                              basis: next.window.basis,
                            },
                          }));
                        }}
                      />
                    </div>
                  )}

                  <div style={{ marginTop: 8 }}>
                    <Select
                      size="small"
                      style={{ width: '100%' }}
                      value={draft.window.basis}
                      options={[
                        {
                          value: 'publishedAt',
                          label: '时间口径：原文发布时间（publishedAt）',
                        },
                        {
                          value: 'observedAt',
                          label: '时间口径：收录 / 观测时间（observedAt）',
                        },
                      ]}
                      onChange={(basis: WorkflowWindowBasis) =>
                        updateDraft((next) => ({
                          ...next,
                          window: { ...next.window, basis },
                        }))
                      }
                    />
                  </div>
                </div>

                <Divider style={{ margin: '4px 0' }} />

                <div>
                  <Typography.Text strong>必查来源与容错策略</Typography.Text>
                  {brokenRequiredInputs.length > 0 ? (
                    <Alert
                      type="error"
                      showIcon
                      icon={<ExclamationCircleOutlined />}
                      style={{ marginTop: 6 }}
                      message="存在已被删除的必查来源节点"
                      description={
                        <Space wrap size={6} style={{ marginTop: 4 }}>
                          {brokenRequiredInputs.map((brokenId) => (
                            <Tag
                              key={brokenId}
                              color="error"
                              closable
                              closeIcon={<CloseOutlined />}
                              onClose={() =>
                                updateDraft((next) => ({
                                  ...next,
                                  coverage: {
                                    ...next.coverage,
                                    requiredInputs:
                                      next.coverage.requiredInputs.filter(
                                        (id) => id !== brokenId,
                                      ),
                                  },
                                }))
                              }
                            >
                              已删节点：{brokenId}
                            </Tag>
                          ))}
                        </Space>
                      }
                    />
                  ) : null}

                  <Select
                    mode="multiple"
                    size="small"
                    style={{ width: '100%', marginTop: 8 }}
                    placeholder="选择至少一个必须成功的采集或处理节点…"
                    value={draft.coverage.requiredInputs}
                    options={draft.nodes.map((n) => ({
                      value: n.id,
                      label: `${layout?.nodes?.[n.id]?.displayName ?? n.id}（${n.kind}）`,
                    }))}
                    onChange={(requiredInputs) =>
                      updateDraft((next) => ({
                        ...next,
                        coverage: { ...next.coverage, requiredInputs },
                      }))
                    }
                  />

                  <Space
                    direction="vertical"
                    size={8}
                    style={{ width: '100%', marginTop: 8 }}
                  >
                    <Select
                      size="small"
                      style={{ width: '100%' }}
                      value={draft.coverage.onEmpty}
                      options={[
                        {
                          value: 'publish',
                          label: '无新内容时：照常发布空期（publish）',
                        },
                        {
                          value: 'retain_previous',
                          label: '无新内容时：沿用上期（retain_previous）',
                        },
                      ]}
                      onChange={(onEmpty: WorkflowEmptyPolicy) =>
                        updateDraft((next) => ({
                          ...next,
                          coverage: { ...next.coverage, onEmpty },
                        }))
                      }
                    />
                    <Select
                      size="small"
                      style={{ width: '100%' }}
                      value={draft.coverage.onIncomplete}
                      options={[
                        {
                          value: 'publish_verified',
                          label:
                            '部分来源失败：发布已核验部分（publish_verified）',
                        },
                        {
                          value: 'retain_previous',
                          label:
                            '部分来源失败：整期沿用上期（retain_previous）',
                        },
                      ]}
                      onChange={(onIncomplete: WorkflowIncompletePolicy) =>
                        updateDraft((next) => ({
                          ...next,
                          coverage: { ...next.coverage, onIncomplete },
                        }))
                      }
                    />
                  </Space>
                </div>

                <Divider style={{ margin: '4px 0' }} />

                <div>
                  <Typography.Text strong>单次运行硬预算上限</Typography.Text>
                  <Space
                    direction="vertical"
                    size={8}
                    style={{ width: '100%', marginTop: 6 }}
                  >
                    <InputNumber
                      size="small"
                      min={0}
                      max={WORKFLOW_UI_HARD_LIMITS.searchCalls}
                      style={{ width: '100%' }}
                      addonBefore="搜索调用"
                      addonAfter={`上限 ${WORKFLOW_UI_HARD_LIMITS.searchCalls}`}
                      value={draft.limits.searchCalls}
                      onChange={(num) =>
                        updateDraft((next) => ({
                          ...next,
                          limits: { ...next.limits, searchCalls: num ?? 0 },
                        }))
                      }
                    />
                    <InputNumber
                      size="small"
                      min={0}
                      max={WORKFLOW_UI_HARD_LIMITS.articleReads}
                      style={{ width: '100%' }}
                      addonBefore="官网抓取"
                      addonAfter={`上限 ${WORKFLOW_UI_HARD_LIMITS.articleReads}`}
                      value={draft.limits.articleReads}
                      onChange={(num) =>
                        updateDraft((next) => ({
                          ...next,
                          limits: { ...next.limits, articleReads: num ?? 0 },
                        }))
                      }
                    />
                    <InputNumber
                      size="small"
                      min={0}
                      max={WORKFLOW_UI_HARD_LIMITS.modelCalls}
                      style={{ width: '100%' }}
                      addonBefore="模型调用"
                      addonAfter={`上限 ${WORKFLOW_UI_HARD_LIMITS.modelCalls}`}
                      value={draft.limits.modelCalls}
                      onChange={(num) =>
                        updateDraft((next) => ({
                          ...next,
                          limits: { ...next.limits, modelCalls: num ?? 0 },
                        }))
                      }
                    />
                    <InputNumber
                      size="small"
                      min={1}
                      max={WORKFLOW_UI_HARD_LIMITS.maxEvidence}
                      style={{ width: '100%' }}
                      addonBefore="最大证据"
                      addonAfter={`上限 ${WORKFLOW_UI_HARD_LIMITS.maxEvidence}`}
                      value={
                        draft.limits.maxEvidence ??
                        WORKFLOW_UI_HARD_LIMITS.maxEvidence
                      }
                      onChange={(num) =>
                        updateDraft((next) => ({
                          ...next,
                          limits: {
                            ...next.limits,
                            maxEvidence:
                              num ?? WORKFLOW_UI_HARD_LIMITS.maxEvidence,
                          },
                        }))
                      }
                    />
                    <InputNumber
                      size="small"
                      min={5_000}
                      max={WORKFLOW_UI_HARD_LIMITS.deadlineMs}
                      step={5_000}
                      style={{ width: '100%' }}
                      addonBefore="超时上限"
                      addonAfter="ms"
                      value={draft.limits.deadlineMs}
                      onChange={(num) =>
                        updateDraft((next) => ({
                          ...next,
                          limits: {
                            ...next.limits,
                            deadlineMs: num ?? 120_000,
                          },
                        }))
                      }
                    />
                  </Space>
                </div>
              </Space>
            ),
          },
          {
            key: 'schedule',
            label: (
              <Space size={4}>
                <ScheduleOutlined />
                <span>自动执行计划</span>
              </Space>
            ),
            children: server ? (
              <Space direction="vertical" size={14} style={{ width: '100%' }}>
                <Space
                  align="center"
                  style={{ justifyContent: 'space-between', width: '100%' }}
                >
                  <Typography.Text strong>启用定时自动出刊</Typography.Text>
                  <Switch
                    checked={scheduleEnabled}
                    onChange={setScheduleEnabled}
                  />
                </Space>

                <div>
                  <Typography.Text strong>时区（IANA）</Typography.Text>
                  <Select
                    showSearch
                    size="small"
                    style={{ width: '100%', marginTop: 4 }}
                    value={timezone}
                    options={timezoneOptions}
                    onChange={(tz) => setTimezone(tz)}
                  />
                </div>

                <TaskSchedulePicker
                  plan={schedulePlan}
                  disabled={savingSchedule}
                  allowedFrequencies={ALLOWED_FREQUENCIES}
                  onFrequencyChange={(freq) =>
                    setSchedulePlan(defaultPlanForFrequency(freq))
                  }
                  onChange={setSchedulePlan}
                />

                <Space wrap>
                  <Button
                    size="small"
                    loading={previewLoading}
                    onClick={() => void handlePreviewSchedule()}
                  >
                    预览未来触发时间
                  </Button>
                  <Button
                    type="primary"
                    size="small"
                    loading={savingSchedule}
                    onClick={() => void handleSaveSchedule()}
                  >
                    保存执行计划
                  </Button>
                </Space>

                {schedulePreview ? (
                  <Alert
                    type="info"
                    showIcon
                    message={`未来 7 天共触发 ${schedulePreview.runsInNext7Days} 次`}
                    description={
                      <ul className="wf-inspector-issue-list">
                        {schedulePreview.slots.slice(0, 5).map((slot) => (
                          <li key={slot.scheduledFor}>
                            {formatInTimezone(
                              slot.scheduledFor,
                              schedulePreview.timezone,
                            )}{' '}
                            （窗口{' '}
                            {formatInTimezone(
                              slot.windowStart,
                              schedulePreview.timezone,
                            )}{' '}
                            ~{' '}
                            {formatInTimezone(
                              slot.asOf,
                              schedulePreview.timezone,
                            )}
                            ）
                          </li>
                        ))}
                      </ul>
                    }
                  />
                ) : null}
              </Space>
            ) : (
              <Typography.Text type="secondary">
                请先创建或加载栏目后配置执行计划。
              </Typography.Text>
            ),
          },
        ]}
      />
    </Drawer>
  );
}
