/** 通知事件类型；后续新增推送事件在此扩展。 */
export type NotificationEvent = 'task_failed' | 'test' | 'custom_task_report';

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
  readonly id: string;
  readonly name: string;
  isConfigured(): boolean;
  send(message: NotificationMessage): Promise<void>;
}

/** 定时任务失败通知载荷。 */
export interface TaskFailureNotification {
  taskKey: string;
  taskLabel: string;
  runId: string;
  trigger: 'cron' | 'manual';
  startedAt: Date;
  finishedAt: Date;
  durationMs: number;
  error?: string;
  summary?: Record<string, unknown>;
}

/** 单个渠道的投递结果。 */
export interface NotificationDispatchResult {
  channelId: string;
  ok: boolean;
  error?: string;
}

/** 测试邮件发送结果。 */
export interface TestEmailResult {
  ok: boolean;
  recipient: string;
  message: string;
}
