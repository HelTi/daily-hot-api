import {
  countConfiguredChannels,
  describeTaskNotifications,
  findUnconfiguredSelectedChannels,
  normalizeTaskNotifications,
  sameTaskNotifications,
} from '../src/pages/tasks/taskNotificationHelpers';

describe('taskNotificationHelpers', () => {
  it('normalizes missing or partial notification policies safely', () => {
    expect(normalizeTaskNotifications(undefined)).toEqual({
      onSuccess: false,
      onFailure: true,
      channels: [],
      includeManual: false,
    });
    expect(
      normalizeTaskNotifications({
        onSuccess: true,
        channels: ['feishu', 'feishu', 'unknown' as never, 'email'],
      }),
    ).toEqual({
      onSuccess: true,
      onFailure: true,
      channels: ['feishu', 'email'],
      includeManual: false,
    });
  });

  it('compares policies accurately', () => {
    expect(
      sameTaskNotifications(undefined, {
        onSuccess: false,
        onFailure: true,
        channels: [],
        includeManual: false,
      }),
    ).toBe(true);
    expect(
      sameTaskNotifications(
        { onSuccess: false, onFailure: true, channels: ['email'] },
        { onSuccess: true, onFailure: true, channels: ['email'] },
      ),
    ).toBe(false);
    expect(
      sameTaskNotifications(
        { onSuccess: true, onFailure: true, channels: ['email', 'feishu'] },
        { onSuccess: true, onFailure: true, channels: ['feishu', 'email'] },
      ),
    ).toBe(false);
  });

  it('describes enabled events, channels, and detects unconfigured channels', () => {
    expect(
      describeTaskNotifications({
        onSuccess: false,
        onFailure: false,
        channels: [],
        includeManual: false,
      }),
    ).toEqual({
      eventsText: '不推送',
      channelsText: '',
      enabled: false,
    });

    expect(
      describeTaskNotifications({
        onSuccess: false,
        onFailure: true,
        channels: [],
        includeManual: false,
      }),
    ).toEqual({
      eventsText: '失败时告警',
      channelsText: '全部已配置渠道',
      enabled: true,
    });

    expect(
      describeTaskNotifications({
        onSuccess: true,
        onFailure: true,
        channels: [],
        includeManual: false,
      }),
    ).toEqual({
      eventsText: '成功/失败均推送',
      channelsText: '全部已配置渠道',
      enabled: true,
    });

    expect(
      describeTaskNotifications({
        onSuccess: true,
        onFailure: true,
        channels: ['email'],
        includeManual: true,
      }),
    ).toEqual({
      eventsText: '成功/失败均推送 · 含手动',
      channelsText: '邮箱',
      enabled: true,
    });

    expect(
      describeTaskNotifications({
        onSuccess: true,
        onFailure: false,
        channels: ['feishu', 'webhook'],
        includeManual: true,
      }),
    ).toEqual({
      eventsText: '成功时推送 · 含手动',
      channelsText: '飞书、Webhook',
      enabled: true,
    });

    const statuses = {
      email: true,
      feishu: false,
      dingtalk: false,
      telegram: false,
      webhook: true,
    };
    expect(countConfiguredChannels(statuses)).toBe(2);
    expect(
      findUnconfiguredSelectedChannels(['email', 'feishu', 'webhook'], statuses),
    ).toEqual(['feishu']);
  });
});
