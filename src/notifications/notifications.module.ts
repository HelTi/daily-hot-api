import { Module } from '@nestjs/common';
import { RuntimeSettingsModule } from '../runtime-settings/runtime-settings.module';
import { EmailNotificationChannel } from './channels/email-notification.channel';
import { NotificationsService } from './notifications.service';

/**
 * 消息通知模块。
 *
 * 只依赖 `RuntimeSettingsModule`：供 `TaskRunsModule` 与 `AdminModule` 导入，
 * 避免与任务调度或管理模块形成循环依赖。
 */
@Module({
  imports: [RuntimeSettingsModule],
  providers: [EmailNotificationChannel, NotificationsService],
  exports: [EmailNotificationChannel, NotificationsService],
})
export class NotificationsModule {}
