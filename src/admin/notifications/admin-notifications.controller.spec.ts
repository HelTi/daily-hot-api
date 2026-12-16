import {
  BadRequestException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AdminNotificationsController } from './admin-notifications.controller';

describe('AdminNotificationsController', () => {
  it('refreshes runtime settings and delegates sendTestEmail', async () => {
    const runtimeSettings = {
      refresh: jest.fn().mockResolvedValue(undefined),
      assertWritable: jest.fn(),
      isReady: jest.fn(() => true),
    };
    const notifications = {
      sendTestEmail: jest.fn().mockResolvedValue({
        ok: true,
        recipient: 'admin@example.com',
        message: '测试邮件已发送至 admin@example.com',
      }),
    };
    const controller = new AdminNotificationsController(
      runtimeSettings as never,
      notifications as never,
    );

    await expect(controller.sendTestEmail()).resolves.toEqual({
      ok: true,
      recipient: 'admin@example.com',
      message: '测试邮件已发送至 admin@example.com',
    });
    expect(runtimeSettings.refresh).toHaveBeenCalledTimes(1);
    expect(runtimeSettings.assertWritable).toHaveBeenCalledTimes(1);
    expect(notifications.sendTestEmail).toHaveBeenCalledTimes(1);
  });

  it('throws 503 when runtime settings are not ready', async () => {
    const runtimeSettings = {
      refresh: jest.fn().mockResolvedValue(undefined),
      assertWritable: jest.fn(),
      isReady: jest.fn(() => false),
    };
    const notifications = { sendTestEmail: jest.fn() };
    const controller = new AdminNotificationsController(
      runtimeSettings as never,
      notifications as never,
    );

    await expect(controller.sendTestEmail()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(notifications.sendTestEmail).not.toHaveBeenCalled();
  });

  it('validates channelId and delegates sendTestChannel for POST test', async () => {
    const runtimeSettings = {
      refresh: jest.fn().mockResolvedValue(undefined),
      assertWritable: jest.fn(),
      isReady: jest.fn(() => true),
    };
    const notifications = {
      sendTestChannel: jest.fn().mockResolvedValue({
        channelId: 'feishu',
        ok: true,
        target: 'https://open.feishu.cn/…',
        message: '已发送',
      }),
    };
    const controller = new AdminNotificationsController(
      runtimeSettings as never,
      notifications as never,
    );

    await expect(
      controller.sendTestChannel({ channelId: 'sms' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      controller.sendTestChannel({ channelId: 'feishu' }),
    ).resolves.toEqual({
      channelId: 'feishu',
      ok: true,
      target: 'https://open.feishu.cn/…',
      message: '已发送',
    });
    expect(notifications.sendTestChannel).toHaveBeenCalledWith('feishu');
  });
});
