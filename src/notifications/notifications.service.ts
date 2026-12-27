import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  Optional,
} from '@nestjs/common';
import { DingTalkNotificationChannel } from './channels/dingtalk-notification.channel';
import { EmailNotificationChannel } from './channels/email-notification.channel';
import { redactSecret } from './channels/email-smtp.config';
import { FeishuNotificationChannel } from './channels/feishu-notification.channel';
import { TelegramNotificationChannel } from './channels/telegram-notification.channel';
import { WebhookNotificationChannel } from './channels/webhook-notification.channel';
import {
  NotificationChannel,
  NotificationChannelCheck,
  NotificationChannelId,
  NotificationDispatchResult,
  NotificationMessage,
  TaskFailureNotification,
  TaskSuccessNotification,
  TestChannelResult,
  TestEmailResult,
} from './notifications.types';

export const TASK_FAILURE_COOLDOWN_MS = Symbol('TASK_FAILURE_COOLDOWN_MS');

const DEFAULT_FAILURE_COOLDOWN_MS = 10 * 60_000;
const MAX_COOLDOWN_ENTRIES = 500;
const MAX_SUMMARY_CHARS = 2000;

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly channels: NotificationChannel[];
  private readonly channelMap: Map<NotificationChannelId, NotificationChannel>;
  private readonly recentFailures = new Map<string, number>();

  constructor(
    private readonly emailChannel: EmailNotificationChannel,
    @Optional()
    @Inject(TASK_FAILURE_COOLDOWN_MS)
    private readonly failureCooldownMs: number = DEFAULT_FAILURE_COOLDOWN_MS,
    @Optional() private readonly feishuChannel?: FeishuNotificationChannel,
    @Optional() private readonly dingtalkChannel?: DingTalkNotificationChannel,
    @Optional() private readonly telegramChannel?: TelegramNotificationChannel,
    @Optional() private readonly webhookChannel?: WebhookNotificationChannel,
  ) {
    const registered: NotificationChannel[] = [this.emailChannel];
    if (this.feishuChannel) registered.push(this.feishuChannel);
    if (this.dingtalkChannel) registered.push(this.dingtalkChannel);
    if (this.telegramChannel) registered.push(this.telegramChannel);
    if (this.webhookChannel) registered.push(this.webhookChannel);
    this.channels = registered;
    this.channelMap = new Map(registered.map((ch) => [ch.id, ch]));
  }

  /** 根据可选渠道白名单解析当前已配置且可用的渠道实例。 */
  private resolveActiveChannels(
    targetChannels?: readonly NotificationChannelId[],
  ): NotificationChannel[] {
    if (targetChannels && targetChannels.length > 0) {
      const seen = new Set<NotificationChannelId>();
      const matched: NotificationChannel[] = [];
      for (const id of targetChannels) {
        if (seen.has(id)) continue;
        seen.add(id);
        const channel = this.channelMap.get(id);
        if (channel && channel.isConfigured()) {
          matched.push(channel);
        }
      }
      return matched;
    }
    return this.channels.filter((channel) => channel.isConfigured());
  }

  /** 向所有已配置（或指定子集）渠道发送通知。 */
  async notify(
    message: NotificationMessage,
    targetChannels?: readonly NotificationChannelId[],
  ): Promise<NotificationDispatchResult[]> {
    const activeChannels = this.resolveActiveChannels(targetChannels);
    if (activeChannels.length === 0) {
      return [];
    }

    const settled = await Promise.allSettled(
      activeChannels.map((channel) => channel.send(message)),
    );

    return settled.map((result, index) => {
      const channel = activeChannels[index];
      if (result.status === 'fulfilled') {
        return { channelId: channel.id, ok: true };
      }
      const errorMessage =
        result.reason instanceof Error
          ? result.reason.message
          : String(result.reason);
      return {
        channelId: channel.id,
        ok: false,
        error: errorMessage,
      };
    });
  }

  /**
   * 发送定时任务失败告警。
   *
   * 永不向上抛错，避免通知异常干扰任务状态收敛或定时调度。
   */
  async notifyTaskFailure(payload: TaskFailureNotification): Promise<void> {
    try {
      const activeChannels = this.resolveActiveChannels(payload.channels);
      if (activeChannels.length === 0) {
        if (payload.channels && payload.channels.length > 0) {
          this.logger.warn(
            `跳过定时任务失败通知（${payload.taskKey}）：所选渠道（${payload.channels.join(', ')}）均未就绪`,
          );
          return;
        }
        const emailCheck = this.emailChannel.inspectConfig();
        if (!emailCheck.ok && emailCheck.reason !== 'unconfigured') {
          this.logger.warn(
            `跳过定时任务失败邮件通知（${payload.taskKey}）：${emailCheck.message}`,
          );
        }
        return;
      }

      const dedupKey = `${payload.taskKey}\0${(payload.error ?? '').slice(0, 200)}`;
      const now = Date.now();
      const lastSentAt = this.recentFailures.get(dedupKey);
      if (
        lastSentAt !== undefined &&
        now - lastSentAt < this.failureCooldownMs
      ) {
        this.logger.debug(
          `定时任务 ${payload.taskKey} 相同错误处于冷却期，跳过重复告警`,
        );
        return;
      }

      const message = buildTaskFailureMessage(payload);
      const results = await this.notify(message, payload.channels);

      let anySucceeded = false;
      for (const result of results) {
        if (result.ok) {
          anySucceeded = true;
          this.logger.log(
            `已通过 ${result.channelId} 发送定时任务失败告警（${payload.taskKey}/${payload.runId}）`,
          );
        } else {
          this.logger.error(
            `通过 ${result.channelId} 发送定时任务失败告警失败（${payload.taskKey}/${payload.runId}）：${result.error ?? '未知错误'}`,
          );
        }
      }

      if (anySucceeded) {
        this.recordCooldown(dedupKey, now);
      }
    } catch (error) {
      this.logger.error(
        `处理定时任务失败告警异常（${payload.taskKey}）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /**
   * 发送定时任务成功通知。
   *
   * 永不向上抛错，避免通知异常干扰任务状态收敛或定时调度。
   */
  async notifyTaskSuccess(payload: TaskSuccessNotification): Promise<void> {
    try {
      const activeChannels = this.resolveActiveChannels(payload.channels);
      if (activeChannels.length === 0) {
        if (payload.channels && payload.channels.length > 0) {
          this.logger.warn(
            `跳过定时任务成功通知（${payload.taskKey}）：所选渠道（${payload.channels.join(', ')}）均未就绪`,
          );
          return;
        }
        const emailCheck = this.emailChannel.inspectConfig();
        if (!emailCheck.ok && emailCheck.reason !== 'unconfigured') {
          this.logger.warn(
            `跳过定时任务成功邮件通知（${payload.taskKey}）：${emailCheck.message}`,
          );
        }
        return;
      }

      const message = buildTaskSuccessMessage(payload);
      const results = await this.notify(message, payload.channels);

      for (const result of results) {
        if (result.ok) {
          this.logger.log(
            `已通过 ${result.channelId} 发送定时任务成功通知（${payload.taskKey}/${payload.runId}）`,
          );
        } else {
          this.logger.error(
            `通过 ${result.channelId} 发送定时任务成功通知失败（${payload.taskKey}/${payload.runId}）：${result.error ?? '未知错误'}`,
          );
        }
      }
    } catch (error) {
      this.logger.error(
        `处理定时任务成功通知异常（${payload.taskKey}）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  /** 管理后台「发送测试邮件」入口；绕过任务告警冷却期。 */
  async sendTestEmail(): Promise<TestEmailResult> {
    const inspected = this.emailChannel.inspectConfig();
    if (!inspected.ok) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: inspected.message,
      });
    }

    const { config } = inspected;
    const sentAt = formatDateTime(new Date());
    const message: NotificationMessage = {
      event: 'test',
      subject: '[Daily Hot API] 邮箱通知测试',
      text: [
        '这是一封来自 Daily Hot API 管理后台的测试邮件。',
        '',
        `发件邮箱：${config.user}`,
        `收件邮箱：${config.recipient}`,
        `SMTP 服务器：${config.host}:${config.port}（${config.secure ? 'SSL/TLS' : 'STARTTLS'}）`,
        `发送时间：${sentAt}`,
        '',
        '收到此邮件说明您的邮箱通知配置可用，定时任务失败时将向管理员收件邮箱发送告警。',
      ].join('\n'),
      html: buildTestEmailHtml({
        sender: config.user,
        recipient: config.recipient,
        smtpServer: `${config.host}:${config.port} (${config.secure ? 'SSL/TLS' : 'STARTTLS'})`,
        sentAt,
      }),
    };

    try {
      await this.emailChannel.send(message);
      this.logger.log(`测试邮件发送成功：${config.recipient}`);
      return {
        ok: true,
        recipient: config.recipient,
        message: `测试邮件已发送至 ${config.recipient}`,
      };
    } catch (error) {
      const safeError = redactSecret(error, [config.pass]);
      this.logger.warn(`测试邮件发送失败（${config.recipient}）：${safeError}`);
      return {
        ok: false,
        recipient: config.recipient,
        message: `发送失败：${safeError}`,
      };
    }
  }

  /** 发送自定义定时任务分析报告邮件（支持覆盖单任务收件人）。 */
  async sendCustomReportEmail(input: {
    subject: string;
    text: string;
    html: string;
    emailTo?: string;
  }): Promise<{
    channelId: 'email';
    ok: boolean;
    recipient?: string;
    error?: string;
  }> {
    const inspected = this.emailChannel.inspectConfig(input.emailTo);
    if (!inspected.ok) {
      return {
        channelId: 'email',
        ok: false,
        error: inspected.message,
      };
    }

    const { config } = inspected;
    try {
      await this.emailChannel.send({
        event: 'custom_task_report',
        subject: input.subject,
        text: input.text,
        html: input.html,
        emailTo: input.emailTo,
      });
      this.logger.log(`自定义任务报告邮件发送成功：${config.recipient}`);
      return {
        channelId: 'email',
        ok: true,
        recipient: config.recipient,
      };
    } catch (error) {
      const safeError = redactSecret(error, [config.pass]);
      this.logger.warn(
        `自定义任务报告邮件发送失败（${config.recipient}）：${safeError}`,
      );
      return {
        channelId: 'email',
        ok: false,
        recipient: config.recipient,
        error: safeError,
      };
    }
  }

  /** 查询各个通知渠道的当前已配置就绪状态。 */
  getChannelStatuses(): Record<NotificationChannelId, boolean> {
    return {
      email: this.emailChannel.isConfigured(),
      feishu: this.feishuChannel?.isConfigured() ?? false,
      dingtalk: this.dingtalkChannel?.isConfigured() ?? false,
      telegram: this.telegramChannel?.isConfigured() ?? false,
      webhook: this.webhookChannel?.isConfigured() ?? false,
    };
  }

  /** 检验指定渠道配置与脱敏目标展示。 */
  inspectChannel(
    channelId: NotificationChannelId,
    emailTo?: string,
  ): NotificationChannelCheck {
    switch (channelId) {
      case 'email': {
        const res = this.emailChannel.inspectConfig(emailTo);
        if (!res.ok) {
          return {
            ok: false,
            reason: res.reason === 'unconfigured' ? 'unconfigured' : 'invalid',
            message: res.message,
          };
        }
        return {
          ok: true,
          target: res.config.recipient,
          config: res.config as unknown as Record<string, unknown>,
        };
      }
      case 'feishu': {
        if (!this.feishuChannel) {
          return {
            ok: false,
            reason: 'unconfigured',
            message: '飞书推送渠道未注册',
          };
        }
        const res = this.feishuChannel.inspectConfig();
        return res.ok
          ? { ok: true, target: res.target, config: { target: res.target } }
          : res;
      }
      case 'dingtalk': {
        if (!this.dingtalkChannel) {
          return {
            ok: false,
            reason: 'unconfigured',
            message: '钉钉推送渠道未注册',
          };
        }
        const res = this.dingtalkChannel.inspectConfig();
        return res.ok
          ? { ok: true, target: res.target, config: { target: res.target } }
          : res;
      }
      case 'telegram': {
        if (!this.telegramChannel) {
          return {
            ok: false,
            reason: 'unconfigured',
            message: 'Telegram 推送渠道未注册',
          };
        }
        const res = this.telegramChannel.inspectConfig();
        return res.ok
          ? { ok: true, target: res.target, config: { target: res.target } }
          : res;
      }
      case 'webhook': {
        if (!this.webhookChannel) {
          return {
            ok: false,
            reason: 'unconfigured',
            message: '自定义 Webhook 渠道未注册',
          };
        }
        const res = this.webhookChannel.inspectConfig();
        return res.ok
          ? { ok: true, target: res.target, config: { target: res.target } }
          : res;
      }
      default:
        return {
          ok: false,
          reason: 'invalid',
          message: `不支持的通知渠道：${String(channelId)}`,
        };
    }
  }

  /** 管理后台测试指定推送渠道。 */
  async sendTestChannel(
    channelId: NotificationChannelId,
  ): Promise<TestChannelResult> {
    if (channelId === 'email') {
      const emailRes = await this.sendTestEmail();
      return {
        channelId: 'email',
        ok: emailRes.ok,
        target: emailRes.recipient,
        message: emailRes.message,
      };
    }

    const inspected = this.inspectChannel(channelId);
    if (!inspected.ok) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: inspected.message,
      });
    }

    const channel = this.channelMap.get(channelId);
    if (!channel) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: `通知渠道 ${channelId} 不可用`,
      });
    }

    const sentAt = formatDateTime(new Date());
    const message: NotificationMessage = {
      event: 'test',
      subject: '[Daily Hot API] 推送渠道测试',
      text: [
        `这是一条来自 Daily Hot API 管理后台的 ${channel.name} 测试消息。`,
        '',
        `目标标识：${inspected.target}`,
        `发送时间：${sentAt}`,
        '',
        '收到此消息说明该推送渠道配置可用，定时任务失败告警及自定义定时任务报告均可正常投递。',
      ].join('\n'),
    };

    try {
      await channel.send(message);
      this.logger.log(`${channel.name}测试消息发送成功：${inspected.target}`);
      return {
        channelId,
        ok: true,
        target: inspected.target,
        message: `测试消息已发送至 ${inspected.target}`,
      };
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `${channel.name}测试消息发送失败（${inspected.target}）：${msg}`,
      );
      return {
        channelId,
        ok: false,
        target: inspected.target,
        message: `发送失败：${msg}`,
      };
    }
  }

  /** 并行向多个选定渠道发送自定义定时任务报告。 */
  async sendCustomReportToChannels(input: {
    channels: readonly NotificationChannelId[];
    subject: string;
    text: string;
    html: string;
    emailTo?: string;
    metadata?: Record<string, unknown>;
  }): Promise<NotificationDispatchResult[]> {
    const uniqueChannels = [...new Set(input.channels)];
    return Promise.all(
      uniqueChannels.map(
        async (channelId): Promise<NotificationDispatchResult> => {
          if (channelId === 'email') {
            return this.sendCustomReportEmail({
              subject: input.subject,
              text: input.text,
              html: input.html,
              emailTo: input.emailTo,
            });
          }

          const inspected = this.inspectChannel(channelId);
          if (!inspected.ok) {
            return {
              channelId,
              ok: false,
              error: inspected.message,
            };
          }

          const channel = this.channelMap.get(channelId);
          if (!channel) {
            return {
              channelId,
              ok: false,
              error: `通知渠道 ${channelId} 不可用`,
            };
          }

          try {
            await channel.send({
              event: 'custom_task_report',
              subject: input.subject,
              text: input.text,
              metadata: input.metadata,
            });
            this.logger.log(
              `自定义任务报告已通过 ${channel.name} 发送：${inspected.target}`,
            );
            return {
              channelId,
              ok: true,
              recipient: inspected.target,
            };
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            this.logger.warn(
              `自定义任务报告通过 ${channel.name} 发送失败（${inspected.target}）：${msg}`,
            );
            return {
              channelId,
              ok: false,
              recipient: inspected.target,
              error: msg,
            };
          }
        },
      ),
    );
  }

  /** 并行向多个选定渠道发送智能监控告警 / 合并汇总。 */
  async sendMonitorAlertToChannels(input: {
    channels: readonly NotificationChannelId[];
    subject: string;
    text: string;
    html: string;
    emailTo?: string;
    metadata?: Record<string, unknown>;
  }): Promise<NotificationDispatchResult[]> {
    const uniqueChannels = [...new Set(input.channels)];
    return Promise.all(
      uniqueChannels.map(
        async (channelId): Promise<NotificationDispatchResult> => {
          if (channelId === 'email') {
            const inspected = this.emailChannel.inspectConfig(input.emailTo);
            if (!inspected.ok) {
              return {
                channelId: 'email',
                ok: false,
                error: inspected.message,
              };
            }
            const { config } = inspected;
            try {
              await this.emailChannel.send({
                event: 'monitor_alert',
                subject: input.subject,
                text: input.text,
                html: input.html,
                emailTo: input.emailTo,
                metadata: input.metadata,
              });
              this.logger.log(`智能监控告警邮件发送成功：${config.recipient}`);
              return {
                channelId: 'email',
                ok: true,
                recipient: config.recipient,
              };
            } catch (error) {
              const safeError = redactSecret(error, [config.pass]);
              this.logger.warn(
                `智能监控告警邮件发送失败（${config.recipient}）：${safeError}`,
              );
              return {
                channelId: 'email',
                ok: false,
                recipient: config.recipient,
                error: safeError,
              };
            }
          }

          const inspected = this.inspectChannel(channelId);
          if (!inspected.ok) {
            return {
              channelId,
              ok: false,
              error: inspected.message,
            };
          }

          const channel = this.channelMap.get(channelId);
          if (!channel) {
            return {
              channelId,
              ok: false,
              error: `通知渠道 ${channelId} 不可用`,
            };
          }

          try {
            await channel.send({
              event: 'monitor_alert',
              subject: input.subject,
              text: input.text,
              metadata: input.metadata,
            });
            this.logger.log(
              `智能监控告警已通过 ${channel.name} 发送：${inspected.target}`,
            );
            return {
              channelId,
              ok: true,
              recipient: inspected.target,
            };
          } catch (error) {
            const msg = error instanceof Error ? error.message : String(error);
            this.logger.warn(
              `智能监控告警通过 ${channel.name} 发送失败（${inspected.target}）：${msg}`,
            );
            return {
              channelId,
              ok: false,
              recipient: inspected.target,
              error: msg,
            };
          }
        },
      ),
    );
  }

  private recordCooldown(key: string, now: number): void {
    if (this.recentFailures.size >= MAX_COOLDOWN_ENTRIES) {
      for (const [entryKey, timestamp] of this.recentFailures) {
        if (now - timestamp >= this.failureCooldownMs) {
          this.recentFailures.delete(entryKey);
        }
      }
      while (this.recentFailures.size >= MAX_COOLDOWN_ENTRIES) {
        const oldest = this.recentFailures.keys().next().value;
        if (oldest === undefined) break;
        this.recentFailures.delete(oldest);
      }
    }
    this.recentFailures.set(key, now);
  }
}

function buildTaskFailureMessage(
  payload: TaskFailureNotification,
): NotificationMessage {
  const triggerText =
    payload.trigger === 'cron' ? '定时调度 (cron)' : '手动触发 (manual)';
  const startedAtText = formatDateTime(payload.startedAt);
  const finishedAtText = formatDateTime(payload.finishedAt);
  const durationText = formatDuration(payload.durationMs);
  const errorText = payload.error?.trim() || '未提供具体错误信息';
  const summaryText = formatSummary(payload.summary);

  const lines = [
    `定时任务执行失败：${payload.taskLabel}`,
    '',
    `任务名称：${payload.taskLabel}`,
    `任务标识：${payload.taskKey}`,
    `执行 ID：${payload.runId}`,
    `触发方式：${triggerText}`,
    `开始时间：${startedAtText}`,
    `结束时间：${finishedAtText}`,
    `执行耗时：${durationText}`,
    `失败原因：${errorText}`,
  ];
  if (summaryText) {
    lines.push('', '执行摘要：', summaryText);
  }

  const rows: Array<[string, string]> = [
    ['任务名称', payload.taskLabel],
    ['任务标识', payload.taskKey],
    ['执行 ID', payload.runId],
    ['触发方式', triggerText],
    ['开始时间', startedAtText],
    ['结束时间', finishedAtText],
    ['执行耗时', durationText],
    ['失败原因', errorText],
  ];

  const htmlRows = rows
    .map(
      ([label, value]) =>
        `<tr>` +
        `<td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;color:#666;width:110px;vertical-align:top;">${escapeHtml(label)}</td>` +
        `<td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;color:#222;word-break:break-word;">${escapeHtml(value)}</td>` +
        `</tr>`,
    )
    .join('');

  const summaryHtml = summaryText
    ? `<div style="margin-top:16px;">` +
      `<div style="font-size:13px;font-weight:600;color:#555;margin-bottom:6px;">执行摘要</div>` +
      `<pre style="margin:0;padding:12px;background:#f7f8fa;border:1px solid #e8eaed;border-radius:6px;font-size:12px;line-height:1.5;white-space:pre-wrap;word-break:break-word;">${escapeHtml(summaryText)}</pre>` +
      `</div>`
    : '';

  const html =
    `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:640px;margin:0 auto;padding:20px;color:#222;">` +
    `<div style="border:1px solid #ffccc7;background:#fff2f0;border-radius:8px;padding:16px 20px;margin-bottom:16px;">` +
    `<div style="font-size:16px;font-weight:600;color:#cf1322;">Daily Hot API 定时任务执行失败</div>` +
    `<div style="font-size:14px;color:#434343;margin-top:4px;">${escapeHtml(payload.taskLabel)}（${escapeHtml(payload.taskKey)}）</div>` +
    `</div>` +
    `<table style="width:100%;border-collapse:collapse;font-size:14px;background:#fff;border:1px solid #f0f0f0;border-radius:8px;">` +
    `<tbody>${htmlRows}</tbody>` +
    `</table>` +
    summaryHtml +
    `<p style="margin-top:20px;font-size:12px;color:#8c8c8c;">此邮件由 Daily Hot API 自动发送，请前往管理后台「定时任务」查看完整执行记录。</p>` +
    `</div>`;

  return {
    event: 'task_failed',
    subject: `[Daily Hot API] 定时任务失败：${payload.taskLabel}`,
    text: lines.join('\n'),
    html,
    metadata: {
      taskKey: payload.taskKey,
      runId: payload.runId,
      trigger: payload.trigger,
    },
  };
}

function buildTaskSuccessMessage(
  payload: TaskSuccessNotification,
): NotificationMessage {
  const triggerText =
    payload.trigger === 'cron' ? '定时调度 (cron)' : '手动触发 (manual)';
  const startedAtText = formatDateTime(payload.startedAt);
  const finishedAtText = formatDateTime(payload.finishedAt);
  const durationText = formatDuration(payload.durationMs);
  const summaryText = formatSummary(payload.summary);

  const lines = [
    `定时任务执行成功：${payload.taskLabel}`,
    '',
    `任务名称：${payload.taskLabel}`,
    `任务标识：${payload.taskKey}`,
    `执行 ID：${payload.runId}`,
    `触发方式：${triggerText}`,
    `开始时间：${startedAtText}`,
    `结束时间：${finishedAtText}`,
    `执行耗时：${durationText}`,
  ];
  if (summaryText) {
    lines.push('', '执行摘要：', summaryText);
  }

  const rows: Array<[string, string]> = [
    ['任务名称', payload.taskLabel],
    ['任务标识', payload.taskKey],
    ['执行 ID', payload.runId],
    ['触发方式', triggerText],
    ['开始时间', startedAtText],
    ['结束时间', finishedAtText],
    ['执行耗时', durationText],
  ];

  const htmlRows = rows
    .map(
      ([label, value]) =>
        `<tr>` +
        `<td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;color:#666;width:110px;vertical-align:top;">${escapeHtml(label)}</td>` +
        `<td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;color:#222;word-break:break-word;">${escapeHtml(value)}</td>` +
        `</tr>`,
    )
    .join('');

  const summaryHtml = summaryText
    ? `<div style="margin-top:16px;">` +
      `<div style="font-size:13px;font-weight:600;color:#555;margin-bottom:6px;">执行摘要</div>` +
      `<pre style="margin:0;padding:12px;background:#f7f8fa;border:1px solid #e8eaed;border-radius:6px;font-size:12px;line-height:1.5;white-space:pre-wrap;word-break:break-word;">${escapeHtml(summaryText)}</pre>` +
      `</div>`
    : '';

  const html =
    `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:640px;margin:0 auto;padding:20px;color:#222;">` +
    `<div style="border:1px solid #b7eb8f;background:#f6ffed;border-radius:8px;padding:16px 20px;margin-bottom:16px;">` +
    `<div style="font-size:16px;font-weight:600;color:#389e0d;">Daily Hot API 定时任务执行成功</div>` +
    `<div style="font-size:14px;color:#434343;margin-top:4px;">${escapeHtml(payload.taskLabel)}（${escapeHtml(payload.taskKey)}）</div>` +
    `</div>` +
    `<table style="width:100%;border-collapse:collapse;font-size:14px;background:#fff;border:1px solid #f0f0f0;border-radius:8px;">` +
    `<tbody>${htmlRows}</tbody>` +
    `</table>` +
    summaryHtml +
    `<p style="margin-top:20px;font-size:12px;color:#8c8c8c;">此邮件由 Daily Hot API 自动发送，请前往管理后台「定时任务」查看完整执行记录。</p>` +
    `</div>`;

  return {
    event: 'task_succeeded',
    subject: `[Daily Hot API] 定时任务成功：${payload.taskLabel}`,
    text: lines.join('\n'),
    html,
    metadata: {
      taskKey: payload.taskKey,
      runId: payload.runId,
      trigger: payload.trigger,
    },
  };
}

function buildTestEmailHtml(input: {
  sender: string;
  recipient: string;
  smtpServer: string;
  sentAt: string;
}): string {
  return (
    `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:600px;margin:0 auto;padding:20px;color:#222;">` +
    `<div style="border:1px solid #b7eb8f;background:#f6ffed;border-radius:8px;padding:16px 20px;margin-bottom:16px;">` +
    `<div style="font-size:16px;font-weight:600;color:#389e0d;">Daily Hot API 邮箱通知测试成功</div>` +
    `<div style="font-size:14px;color:#434343;margin-top:4px;">管理后台配置的邮箱通道已可正常发送邮件。</div>` +
    `</div>` +
    `<table style="width:100%;border-collapse:collapse;font-size:14px;background:#fff;border:1px solid #f0f0f0;">` +
    `<tbody>` +
    `<tr><td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;color:#666;width:120px;">发件邮箱</td><td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;">${escapeHtml(input.sender)}</td></tr>` +
    `<tr><td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;color:#666;width:120px;">收件邮箱</td><td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;">${escapeHtml(input.recipient)}</td></tr>` +
    `<tr><td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;color:#666;">SMTP 服务器</td><td style="padding:8px 12px;border-bottom:1px solid #f0f0f0;">${escapeHtml(input.smtpServer)}</td></tr>` +
    `<tr><td style="padding:8px 12px;color:#666;">发送时间</td><td style="padding:8px 12px;">${escapeHtml(input.sentAt)}</td></tr>` +
    `</tbody>` +
    `</table>` +
    `</div>`
  );
}

function formatSummary(summary: Record<string, unknown> | undefined): string {
  if (!summary || Object.keys(summary).length === 0) return '';
  try {
    const serialized = JSON.stringify(summary, null, 2);
    if (!serialized) return '';
    return serialized.length > MAX_SUMMARY_CHARS
      ? `${serialized.slice(0, MAX_SUMMARY_CHARS)}\n...（已截断）`
      : serialized;
  } catch {
    return '';
  }
}

function formatDateTime(date: Date): string {
  const formatted = new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).format(date);
  return `${formatted} (Asia/Shanghai)`;
}

function formatDuration(durationMs: number): string {
  if (!Number.isFinite(durationMs) || durationMs < 0) return '0 ms';
  if (durationMs < 1000) return `${Math.round(durationMs)} ms`;
  const seconds = durationMs / 1000;
  if (seconds < 60) return `${seconds.toFixed(1)} 秒`;
  const minutes = Math.floor(seconds / 60);
  const remSeconds = Math.round(seconds % 60);
  return remSeconds === 0 ? `${minutes} 分` : `${minutes} 分 ${remSeconds} 秒`;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}
