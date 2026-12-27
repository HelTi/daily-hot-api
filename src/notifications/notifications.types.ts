/** 推送渠道 ID。 */
export type NotificationChannelId =
  'email' | 'feishu' | 'dingtalk' | 'telegram' | 'webhook';

/** 通知事件类型；后续新增推送事件在此扩展。 */
export type NotificationEvent =
  | 'task_failed'
  | 'task_succeeded'
  | 'test'
  | 'custom_task_report'
  | 'monitor_alert';

/** 统一的通知消息体，由各个推送渠道各自渲染或投递。 */
export interface NotificationMessage {
  event: NotificationEvent;
  subject: string;
  text: string;
  html?: string;
  /** 可选覆盖收件人（仅邮件渠道使用；留空时使用全局 EMAIL_TO）。 */
  emailTo?: string;
  metadata?: Record<string, unknown>;
}

/** 推送渠道抽象；后续新增 Webhook / 飞书 / 钉钉等只需实现此接口并注册。 */
export interface NotificationChannel {
  readonly id: NotificationChannelId;
  readonly name: string;
  isConfigured(): boolean;
  send(message: NotificationMessage): Promise<void>;
}

/** 定时任务通知公共载荷。 */
export interface TaskRunNotificationBase {
  taskKey: string;
  taskLabel: string;
  runId: string;
  trigger: 'cron' | 'manual';
  startedAt: Date;
  finishedAt: Date;
  durationMs: number;
  summary?: Record<string, unknown>;
  /** 可选指定推送渠道；为空或省略时推送至全部已配置渠道。 */
  channels?: readonly NotificationChannelId[];
}

/** 定时任务失败通知载荷。 */
export interface TaskFailureNotification extends TaskRunNotificationBase {
  error?: string;
}

/** 定时任务成功通知载荷。 */
export type TaskSuccessNotification = TaskRunNotificationBase;

/** 单个渠道的配置检查结果。 */
export type NotificationChannelCheck<T = Record<string, unknown>> =
  | { ok: true; target: string; config: T }
  | {
      ok: false;
      reason: 'unconfigured' | 'invalid';
      message: string;
    };

/** 测试单个推送渠道的返回结果。 */
export interface TestChannelResult {
  channelId: NotificationChannelId;
  ok: boolean;
  target: string;
  message: string;
}

/** 单个渠道的投递结果。 */
export interface NotificationDispatchResult {
  channelId: NotificationChannelId;
  ok: boolean;
  recipient?: string;
  error?: string;
}

/** 测试邮件发送结果。 */
export interface TestEmailResult {
  ok: boolean;
  recipient: string;
  message: string;
}
