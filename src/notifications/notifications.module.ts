import { Module } from '@nestjs/common';
import { RuntimeSettingsModule } from '../runtime-settings/runtime-settings.module';
import { DingTalkNotificationChannel } from './channels/dingtalk-notification.channel';
import { EmailNotificationChannel } from './channels/email-notification.channel';
import { FeishuNotificationChannel } from './channels/feishu-notification.channel';
import { TelegramNotificationChannel } from './channels/telegram-notification.channel';
import { WebhookNotificationChannel } from './channels/webhook-notification.channel';
import { NotificationsService } from './notifications.service';

/**
 * 消息通知模块。
 *
 * 只依赖 `RuntimeSettingsModule`：供 `TaskRunsModule` 与 `AdminModule` 导入，
 * 避免与任务调度或管理模块形成循环依赖。
 */
@Module({
  imports: [RuntimeSettingsModule],
  providers: [
    EmailNotificationChannel,
    FeishuNotificationChannel,
    DingTalkNotificationChannel,
    TelegramNotificationChannel,
    WebhookNotificationChannel,
    NotificationsService,
  ],
  exports: [
    EmailNotificationChannel,
    FeishuNotificationChannel,
    DingTalkNotificationChannel,
    TelegramNotificationChannel,
    WebhookNotificationChannel,
    NotificationsService,
  ],
})
export class NotificationsModule {}
