import { BadRequestException } from '@nestjs/common';
import type {
  AdminNotificationChannelId,
  TaskScheduleNotifications,
} from '../admin/contracts';

export const VALID_TASK_NOTIFICATION_CHANNELS: readonly AdminNotificationChannelId[] =
  ['email', 'feishu', 'dingtalk', 'telegram', 'webhook'];

const VALID_CHANNEL_SET = new Set<string>(VALID_TASK_NOTIFICATION_CHANNELS);

export const DEFAULT_TASK_SCHEDULE_NOTIFICATIONS: Readonly<TaskScheduleNotifications> =
  Object.freeze({
    onSuccess: false,
    onFailure: true,
    channels: [],
    includeManual: false,
  });

export function cloneDefaultTaskNotifications(): TaskScheduleNotifications {
  return {
    onSuccess: DEFAULT_TASK_SCHEDULE_NOTIFICATIONS.onSuccess,
    onFailure: DEFAULT_TASK_SCHEDULE_NOTIFICATIONS.onFailure,
    channels: [],
    includeManual: DEFAULT_TASK_SCHEDULE_NOTIFICATIONS.includeManual,
  };
}

export function normalizeTaskNotifications(
  raw?: Partial<TaskScheduleNotifications> | null,
): TaskScheduleNotifications {
  if (!raw || typeof raw !== 'object') {
    return cloneDefaultTaskNotifications();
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
        : DEFAULT_TASK_SCHEDULE_NOTIFICATIONS.onSuccess,
    onFailure:
      typeof raw.onFailure === 'boolean'
        ? raw.onFailure
        : DEFAULT_TASK_SCHEDULE_NOTIFICATIONS.onFailure,
    channels,
    includeManual:
      typeof raw.includeManual === 'boolean'
        ? raw.includeManual
        : DEFAULT_TASK_SCHEDULE_NOTIFICATIONS.includeManual,
  };
}

function parseStrictTaskNotifications(raw: unknown): TaskScheduleNotifications {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error('消息通知策略必须是对象');
  }
  const record = raw as Record<string, unknown>;
  if (typeof record.onSuccess !== 'boolean') {
    throw new Error('onSuccess 必须是布尔值');
  }
  if (typeof record.onFailure !== 'boolean') {
    throw new Error('onFailure 必须是布尔值');
  }
  if (
    record.includeManual !== undefined &&
    typeof record.includeManual !== 'boolean'
  ) {
    throw new Error('includeManual 必须是布尔值');
  }
  if (!Array.isArray(record.channels)) {
    throw new Error('channels 必须是渠道数组');
  }

  const channels: AdminNotificationChannelId[] = [];
  for (const item of record.channels) {
    if (typeof item !== 'string' || !VALID_CHANNEL_SET.has(item)) {
      throw new Error(`不支持的通知渠道：${String(item)}`);
    }
    const channelId = item as AdminNotificationChannelId;
    if (!channels.includes(channelId)) {
      channels.push(channelId);
    }
  }

  return {
    onSuccess: record.onSuccess,
    onFailure: record.onFailure,
    channels,
    includeManual: record.includeManual ?? false,
  };
}

export function validateTaskNotifications(
  raw: unknown,
): TaskScheduleNotifications {
  try {
    return parseStrictTaskNotifications(raw);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new BadRequestException({
      code: 'invalid_request',
      message,
      fieldErrors: [{ field: 'notifications', message }],
    });
  }
}

export function validateStoredTaskNotifications(
  raw: unknown,
): TaskScheduleNotifications {
  if (raw === undefined || raw === null) {
    return cloneDefaultTaskNotifications();
  }
  return parseStrictTaskNotifications(raw);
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
