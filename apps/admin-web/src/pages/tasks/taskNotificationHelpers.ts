import type {
  AdminNotificationChannelId,
  TaskScheduleNotifications,
} from '@contracts';
import {
  DELIVERY_CHANNEL_LABELS,
  DELIVERY_CHANNEL_OPTIONS,
} from './customTaskHelpers';

export const TASK_NOTIFICATION_CHANNEL_OPTIONS = DELIVERY_CHANNEL_OPTIONS;

export const DEFAULT_TASK_NOTIFICATIONS: Readonly<TaskScheduleNotifications> =
  Object.freeze({
    onSuccess: false,
    onFailure: true,
    channels: [],
    includeManual: false,
  });

const VALID_CHANNEL_SET = new Set<string>(
  DELIVERY_CHANNEL_OPTIONS.map((opt) => opt.value),
);

export function normalizeTaskNotifications(
  raw?: Partial<TaskScheduleNotifications> | null,
): TaskScheduleNotifications {
  if (!raw || typeof raw !== 'object') {
    return {
      onSuccess: DEFAULT_TASK_NOTIFICATIONS.onSuccess,
      onFailure: DEFAULT_TASK_NOTIFICATIONS.onFailure,
      channels: [],
      includeManual: DEFAULT_TASK_NOTIFICATIONS.includeManual,
    };
  }
  const channels: AdminNotificationChannelId[] = [];
  if (Array.isArray(raw.channels)) {
    for (const item of raw.channels) {
      if (
        typeof item === 'string' &&
        VALID_CHANNEL_SET.has(item) &&
        !channels.includes(item)
      ) {
        channels.push(item);
      }
    }
  }
  return {
    onSuccess:
      typeof raw.onSuccess === 'boolean'
        ? raw.onSuccess
        : DEFAULT_TASK_NOTIFICATIONS.onSuccess,
    onFailure:
      typeof raw.onFailure === 'boolean'
        ? raw.onFailure
        : DEFAULT_TASK_NOTIFICATIONS.onFailure,
    channels,
    includeManual:
      typeof raw.includeManual === 'boolean'
        ? raw.includeManual
        : DEFAULT_TASK_NOTIFICATIONS.includeManual,
  };
}

export function sameTaskNotifications(
  a?: Partial<TaskScheduleNotifications> | null,
  b?: Partial<TaskScheduleNotifications> | null,
): boolean {
  const normA = normalizeTaskNotifications(a);
  const normB = normalizeTaskNotifications(b);
  return (
    normA.onSuccess === normB.onSuccess &&
    normA.onFailure === normB.onFailure &&
    normA.includeManual === normB.includeManual &&
    normA.channels.length === normB.channels.length &&
    normA.channels.every((ch, idx) => ch === normB.channels[idx])
  );
}

export function countConfiguredChannels(
  statuses?: Partial<Record<AdminNotificationChannelId, boolean>>,
): number {
  if (!statuses) return 0;
  return DELIVERY_CHANNEL_OPTIONS.filter((opt) => statuses[opt.value] === true)
    .length;
}

export function findUnconfiguredSelectedChannels(
  channels: readonly AdminNotificationChannelId[],
  statuses?: Partial<Record<AdminNotificationChannelId, boolean>>,
): AdminNotificationChannelId[] {
  if (!statuses) return [];
  return channels.filter((ch) => statuses[ch] === false);
}

export function describeTaskNotifications(
  raw?: Partial<TaskScheduleNotifications> | null,
): {
  eventsText: string;
  channelsText: string;
  enabled: boolean;
} {
  const policy = normalizeTaskNotifications(raw);
  if (!policy.onSuccess && !policy.onFailure) {
    return {
      eventsText: '不推送',
      channelsText: '',
      enabled: false,
    };
  }

  const baseEventsText =
    policy.onSuccess && policy.onFailure
      ? '成功/失败均推送'
      : policy.onSuccess
        ? '成功时推送'
        : '失败时告警';
  const eventsText = policy.includeManual
    ? `${baseEventsText} · 含手动`
    : baseEventsText;

  const channelsText =
    policy.channels.length > 0
      ? policy.channels
          .map((ch) => DELIVERY_CHANNEL_LABELS[ch] ?? ch)
          .join('、')
      : '全部已配置渠道';

  return {
    eventsText,
    channelsText,
    enabled: true,
  };
}
