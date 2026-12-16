import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Post,
  ServiceUnavailableException,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { NotificationChannelId } from '../../notifications/notifications.types';
import { NotificationsService } from '../../notifications/notifications.service';
import { RuntimeSettingsService } from '../../runtime-settings/runtime-settings.service';
import {
  AdminExceptionFilter,
  AdminNoStoreInterceptor,
} from '../admin-exception.filter';
import {
  AdminCsrfGuard,
  AdminModeGuard,
  AdminOriginGuard,
  AdminSessionGuard,
} from '../auth/admin.guards';
import type {
  AdminNotificationTestChannelResponse,
  AdminNotificationTestEmailResponse,
} from '../contracts';

const VALID_CHANNELS = new Set<NotificationChannelId>([
  'email',
  'feishu',
  'dingtalk',
  'telegram',
  'webhook',
]);

/** 消息通知测试接口。 */
@Controller('api/admin/notifications')
@UseFilters(AdminExceptionFilter)
@UseInterceptors(AdminNoStoreInterceptor)
export class AdminNotificationsController {
  constructor(
    private readonly runtimeSettings: RuntimeSettingsService,
    private readonly notifications: NotificationsService,
  ) {}

  @Post('test-email')
  @HttpCode(200)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  async sendTestEmail(): Promise<AdminNotificationTestEmailResponse> {
    await this.runtimeSettings.refresh();
    this.runtimeSettings.assertWritable();
    if (!this.runtimeSettings.isReady()) {
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message: '配置存储暂不可用，请稍后重试',
      });
    }
    return this.notifications.sendTestEmail();
  }

  @Post('test')
  @HttpCode(200)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  async sendTestChannel(
    @Body() body: Record<string, unknown>,
  ): Promise<AdminNotificationTestChannelResponse> {
    const channelId = body?.channelId;
    if (
      typeof channelId !== 'string' ||
      !VALID_CHANNELS.has(channelId as NotificationChannelId)
    ) {
      throw new BadRequestException({
        code: 'invalid_request',
        message:
          '请指定有效的通知渠道（email / feishu / dingtalk / telegram / webhook）',
      });
    }

    await this.runtimeSettings.refresh();
    this.runtimeSettings.assertWritable();
    if (!this.runtimeSettings.isReady()) {
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message: '配置存储暂不可用，请稍后重试',
      });
    }
    return this.notifications.sendTestChannel(
      channelId as NotificationChannelId,
    );
  }
}
