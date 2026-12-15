import {
  Controller,
  HttpCode,
  Post,
  ServiceUnavailableException,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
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
import type { AdminNotificationTestEmailResponse } from '../contracts';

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
}
