import { useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Divider,
  Flex,
  Modal,
  Select,
  Switch,
  Typography,
} from 'antd';
import { ClockCircleOutlined } from '@ant-design/icons';
import type {
  AdminNotificationChannelId,
  AdminTaskSummary,
  TaskScheduleNotifications,
  TaskSchedulePlan,
} from '@contracts';
import {
  AdminApiError,
  describeAdminError,
  previewTaskSchedule,
  updateTaskSchedule,
} from '../../api/admin';
import { navigate } from '../../router';
import { formatDateTime } from '../../utils/format';
import { DELIVERY_CHANNEL_LABELS } from './customTaskHelpers';
import {
  TASK_NOTIFICATION_CHANNEL_OPTIONS,
  countConfiguredChannels,
  findUnconfiguredSelectedChannels,
  normalizeTaskNotifications,
  sameTaskNotifications,
} from './taskNotificationHelpers';
import {
  describeSchedulePlan,
  TaskSchedulePicker,
  type ScheduleFrequency,
} from './TaskSchedulePicker';

/** 时区来自存库的旧计划，格式失败时不要拖垮整个弹窗。 */
function formatInZone(iso: string | null, timeZone: string): string | null {
  if (!iso) return null;
  try {
    return formatDateTime(iso, timeZone);
  } catch {
    return null;
  }
}

type ScheduleDrafts = {
  [Frequency in ScheduleFrequency]: Extract<
    TaskSchedulePlan,
    { frequency: Frequency }
  >;
};

function initialDrafts(plan: TaskSchedulePlan | null): ScheduleDrafts {
  const time = plan && 'time' in plan ? plan.time : '09:00';
  const drafts: ScheduleDrafts = {
    minutes: { frequency: 'minutes', interval: 5 },
    hours: { frequency: 'hours', interval: 1, minute: 0 },
    daily: { frequency: 'daily', time },
    weekly: { frequency: 'weekly', daysOfWeek: [1, 2, 3, 4, 5], time },
    monthly: { frequency: 'monthly', dayOfMonth: 1, time },
  };
  return plan ? { ...drafts, [plan.frequency]: plan } : drafts;
}

function ScheduledRunPreview({
  plan,
  enabled,
  serverTimezone,
  currentNextRunAt,
}: {
  plan: TaskSchedulePlan | null;
  enabled: boolean;
  serverTimezone: string;
  currentNextRunAt: string | null;
}) {
  const missingDays =
    plan?.frequency === 'weekly' && plan.daysOfWeek.length === 0;
  const previewPlan = enabled && !missingDays ? plan : null;
  const [preview, setPreview] = useState<{
    plan: TaskSchedulePlan;
    nextRunAt: string | null;
  }>();

  useEffect(() => {
    if (!previewPlan) return;
    let active = true;
    const timer = window.setTimeout(() => {
      void previewTaskSchedule(previewPlan).then(
        ({ nextRunAt }) => {
          if (active) setPreview({ plan: previewPlan, nextRunAt });
        },
        () => {
          if (active) setPreview({ plan: previewPlan, nextRunAt: null });
        },
      );
    }, 200);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [previewPlan]);

  let nextRun = '自动执行已停用';
  if (missingDays) {
    nextRun = '至少选择一个执行日';
  } else if (enabled && plan) {
    if (preview?.plan !== plan) nextRun = '正在计算下次执行时间…';
    else if (preview.nextRunAt) {
      nextRun = `下次执行 ${formatDateTime(preview.nextRunAt, serverTimezone)}`;
    } else {
      nextRun = '暂时无法预览下次执行时间';
    }
  } else if (enabled) {
    nextRun = currentNextRunAt
      ? `下次执行 ${formatDateTime(currentNextRunAt, serverTimezone)}`
      : '暂无下次执行时间';
  }

  return (
    <Flex
      className="task-schedule-preview"
      align="flex-start"
      gap={10}
      aria-live="polite"
    >
      <ClockCircleOutlined
        aria-hidden="true"
        className="task-schedule-preview-icon"
      />
      <Flex vertical gap={2}>
        <Typography.Text strong>
          {plan ? describeSchedulePlan(plan) : '沿用现有执行计划'}
        </Typography.Text>
        <Typography.Text type="secondary">{nextRun}</Typography.Text>
      </Flex>
    </Flex>
  );
}

export function TaskScheduleEditor({
  task,
  serverTimezone,
  notificationChannels,
  onClose,
  onSaved,
  onConflict,
}: {
  task: AdminTaskSummary;
  serverTimezone: string;
  notificationChannels?: Partial<Record<AdminNotificationChannelId, boolean>>;
  onClose: () => void;
  onSaved: () => void;
  onConflict: () => void;
}) {
  const legacyTimezone =
    task.timezone && task.timezone !== serverTimezone ? task.timezone : null;
  const legacyPlan = !task.schedulePlan || Boolean(legacyTimezone);
  const [replacePlan, setReplacePlan] = useState(false);
  const [frequency, setFrequency] = useState<ScheduleFrequency>(
    task.schedulePlan?.frequency ?? 'daily',
  );
  const [drafts, setDrafts] = useState(() => initialDrafts(task.schedulePlan));
  const [enabled, setEnabled] = useState(task.scheduleEnabled);
  const [notifications, setNotifications] = useState<TaskScheduleNotifications>(
    () => normalizeTaskNotifications(task.notifications),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const [conflict, setConflict] = useState(false);
  const showPicker = !legacyPlan || replacePlan;
  // 旧计划时区与服务器不同时，点「重新选择执行时间」会把计划整体平移到
  // 服务器时区（例如 12:00 从 Asia/Shanghai 变成 UTC 12:00）。保存前必须
  // 明确告知差异，避免管理员以为只是换了个选择器。
  const timezoneShift =
    replacePlan && legacyTimezone !== null
      ? {
          legacy: legacyTimezone,
          legacyNext: formatInZone(task.nextRunAt, legacyTimezone),
          serverNext: formatInZone(task.nextRunAt, serverTimezone),
        }
      : null;
  const plan = drafts[frequency];
  const planChanged =
    showPicker &&
    (replacePlan || JSON.stringify(plan) !== JSON.stringify(task.schedulePlan));
  const notificationsChanged = !sameTaskNotifications(
    notifications,
    task.notifications,
  );
  const notificationsActive =
    notifications.onSuccess || notifications.onFailure;
  const configuredChannelCount = countConfiguredChannels(notificationChannels);
  const unconfiguredSelected = findUnconfiguredSelectedChannels(
    notifications.channels,
    notificationChannels,
  );
  const missingDays =
    showPicker && plan.frequency === 'weekly' && plan.daysOfWeek.length === 0;
  const canSave =
    !conflict &&
    !missingDays &&
    (planChanged || enabled !== task.scheduleEnabled || notificationsChanged);

  async function save() {
    if (saving || !canSave) return;
    setSaving(true);
    setError(undefined);
    try {
      await updateTaskSchedule(task.key, {
        baseRevision: task.scheduleRevision,
        enabled,
        ...(planChanged ? { plan } : {}),
        ...(notificationsChanged ? { notifications } : {}),
      });
      onSaved();
    } catch (failure) {
      if (
        failure instanceof AdminApiError &&
        failure.code === 'revision_conflict'
      ) {
        setConflict(true);
        onConflict();
      }
      setError(describeAdminError(failure));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open
      centered
      width={560}
      title={`${task.label} · 调度与消息推送`}
      okText="保存配置"
      cancelText="取消"
      confirmLoading={saving}
      closable={!saving}
      keyboard={!saving}
      mask={{ closable: !saving }}
      okButtonProps={{ disabled: !canSave }}
      cancelButtonProps={{ disabled: saving }}
      onOk={() => void save()}
      onCancel={onClose}
    >
      <Flex vertical gap={16}>
        {error && <Alert type="error" showIcon title={error} />}
        <Flex justify="space-between" align="center" gap={12}>
          <Flex vertical gap={2}>
            <Typography.Text strong>自动执行</Typography.Text>
            <Typography.Text type="secondary" className="tasks-meta">
              停用后仍可手动触发。
            </Typography.Text>
          </Flex>
          <Switch
            aria-label="自动执行"
            checkedChildren="启用"
            unCheckedChildren="停用"
            checked={enabled}
            onChange={setEnabled}
            disabled={saving || conflict}
          />
        </Flex>
        <Divider style={{ margin: 0 }} />
        {timezoneShift && (
          <Alert
            type="warning"
            showIcon
            title={`保存后改为按服务器时区执行（${timezoneShift.legacy} → ${serverTimezone}）`}
            description={
              timezoneShift.legacyNext && timezoneShift.serverNext
                ? `原计划下次执行：${timezoneShift.legacyNext}（${timezoneShift.legacy}），即 ${timezoneShift.serverNext}（服务器时间）。保存后新计划按服务器时区 ${serverTimezone} 执行；取消或「保留原计划」不会改动现有计划。`
                : `原计划按 ${timezoneShift.legacy} 保存，保存后新计划按服务器时区 ${serverTimezone} 执行；取消或「保留原计划」不会改动现有计划。`
            }
          />
        )}
        {showPicker ? (
          <TaskSchedulePicker
            plan={plan}
            disabled={saving || conflict}
            onFrequencyChange={setFrequency}
            onChange={(next) =>
              setDrafts((previous) => ({ ...previous, [next.frequency]: next }))
            }
          />
        ) : (
          <Flex vertical gap={8}>
            <Typography.Text strong>
              {task.schedulePlan
                ? describeSchedulePlan(task.schedulePlan)
                : '现有自定义计划'}
            </Typography.Text>
            {legacyTimezone && (
              <Typography.Text type="secondary">
                原计划时区 · {legacyTimezone}
              </Typography.Text>
            )}
            <div>
              <Button
                disabled={saving || conflict}
                onClick={() => setReplacePlan(true)}
              >
                重新选择执行时间
              </Button>
            </div>
          </Flex>
        )}
        <Flex align="center" justify="space-between" gap={8} wrap>
          <Typography.Text type="secondary" className="tasks-meta">
            服务器时间 · {serverTimezone}
          </Typography.Text>
          {replacePlan && (
            <Button
              type="link"
              size="small"
              disabled={saving || conflict}
              onClick={() => setReplacePlan(false)}
            >
              保留原计划
            </Button>
          )}
        </Flex>
        <ScheduledRunPreview
          plan={showPicker ? plan : null}
          enabled={enabled}
          currentNextRunAt={task.nextRunAt}
          serverTimezone={serverTimezone}
        />
        {task.key === 'x-posts-sync' && enabled && !task.enabled && (
          <Typography.Text type="secondary" className="tasks-meta">
            自动同步需启用 X 帖子模块并配置 SocialData 密钥。
          </Typography.Text>
        )}
        <Divider style={{ margin: 0 }} />
        <Flex vertical gap={12}>
          <Flex justify="space-between" align="center" gap={8}>
            <Typography.Text strong>消息推送</Typography.Text>
            <Button
              type="link"
              size="small"
              style={{ paddingInline: 0 }}
              onClick={() => {
                onClose();
                navigate('/settings?tab=notifications');
              }}
            >
              配置推送渠道
            </Button>
          </Flex>
          {notificationsActive &&
            notificationChannels !== undefined &&
            configuredChannelCount === 0 && (
              <Alert
                type="warning"
                showIcon
                title="尚未配置任何可用的推送渠道，请先前往「消息通知」配置后再接收消息。"
              />
            )}
          <Flex justify="space-between" align="center" gap={12}>
            <Flex vertical gap={2}>
              <Typography.Text>执行成功时推送</Typography.Text>
              <Typography.Text type="secondary" className="tasks-meta">
                任务正常完成后向指定渠道发送结果摘要。
              </Typography.Text>
            </Flex>
            <Switch
              aria-label="执行成功时推送"
              checkedChildren="开启"
              unCheckedChildren="关闭"
              checked={notifications.onSuccess}
              onChange={(onSuccess) =>
                setNotifications((prev) => ({ ...prev, onSuccess }))
              }
              disabled={saving || conflict}
            />
          </Flex>
          <Flex justify="space-between" align="center" gap={12}>
            <Flex vertical gap={2}>
              <Typography.Text>执行失败时推送</Typography.Text>
              <Typography.Text type="secondary" className="tasks-meta">
                默认 10 分钟内相同错误仅告警一次，避免重复刷屏。
              </Typography.Text>
            </Flex>
            <Switch
              aria-label="执行失败时推送"
              checkedChildren="开启"
              unCheckedChildren="关闭"
              checked={notifications.onFailure}
              onChange={(onFailure) =>
                setNotifications((prev) => ({ ...prev, onFailure }))
              }
              disabled={saving || conflict}
            />
          </Flex>
          <Flex justify="space-between" align="center" gap={12}>
            <Flex vertical gap={2}>
              <Typography.Text>手动触发时也推送</Typography.Text>
              <Typography.Text type="secondary" className="tasks-meta">
                关闭时仅自动调度（cron）触发推送；开启后便于手动测试验证。
              </Typography.Text>
            </Flex>
            <Switch
              aria-label="手动触发时也推送"
              checkedChildren="开启"
              unCheckedChildren="关闭"
              checked={notifications.includeManual}
              onChange={(includeManual) =>
                setNotifications((prev) => ({ ...prev, includeManual }))
              }
              disabled={saving || conflict || !notificationsActive}
            />
          </Flex>
          {notificationsActive && (
            <Flex vertical gap={6}>
              <Typography.Text>推送渠道</Typography.Text>
              <Select<AdminNotificationChannelId[]>
                mode="multiple"
                allowClear
                aria-label="推送渠道"
                placeholder="留空则推送至全部已配置渠道"
                value={notifications.channels}
                disabled={saving || conflict}
                options={TASK_NOTIFICATION_CHANNEL_OPTIONS.map((opt) => {
                  const ready = notificationChannels?.[opt.value];
                  return {
                    value: opt.value,
                    label:
                      ready === undefined
                        ? opt.label
                        : `${opt.label}（${ready ? '已配置' : '未配置'}）`,
                  };
                })}
                onChange={(channels) =>
                  setNotifications((prev) => ({ ...prev, channels }))
                }
              />
              {unconfiguredSelected.length > 0 && (
                <Typography.Text type="warning" className="tasks-meta">
                  已选渠道尚未就绪：
                  {unconfiguredSelected
                    .map((ch) => DELIVERY_CHANNEL_LABELS[ch] ?? ch)
                    .join('、')}
                  ，未配置的渠道在推送时将被跳过。
                </Typography.Text>
              )}
            </Flex>
          )}
        </Flex>
      </Flex>
    </Modal>
  );
}
