import { useMemo, useState, type ReactNode } from 'react';
import {
  Alert,
  Badge,
  Button,
  Divider,
  Flex,
  Space,
  Tag,
  Typography,
} from 'antd';
import {
  ApiOutlined,
  BellOutlined,
  MailOutlined,
  MessageOutlined,
  SaveOutlined,
  SendOutlined,
  SettingOutlined,
} from '@ant-design/icons';
import type {
  AdminNotificationChannelId,
  AdminNotificationTestChannelResponse,
  AdminSettingField,
  AdminSettingGroupView,
} from '@contracts';
import { SettingField } from '../../components/SettingField';
import type {
  ConflictState,
  DraftEntry,
  DraftMode,
  DraftRaw,
} from '../../hooks/useSettingsDraft';
import { buildSettingConflictComparison } from './SettingsGroupPanel';
import {
  groupNotificationFieldsByPlatform,
  type NotificationPlatformId,
} from './notificationPlatforms';

export interface NotificationsSettingsPanelProps {
  group: AdminSettingGroupView;
  entries: Record<string, DraftEntry>;
  dirtyKeys: Set<string>;
  validationErrors: Record<string, string>;
  fieldErrors: Record<string, string>;
  conflict: ConflictState | null;
  disabled: boolean;
  saving: boolean;
  activePlatformId?: string | null;
  onPlatformChange?: (platformId: NotificationPlatformId) => void;
  testingChannel: AdminNotificationChannelId | null;
  testChannelResult:
    | AdminNotificationTestChannelResponse
    | { channelId: AdminNotificationChannelId; ok: false; message: string }
    | null;
  onTestChannel: (channelId: AdminNotificationChannelId) => void;
  onClearTestResult: () => void;
  onSave: () => void;
  onDiscard: () => void;
  onModeChange: (field: AdminSettingField, mode: DraftMode) => void;
  onValueChange: (field: AdminSettingField, raw: DraftRaw) => void;
}

const PLATFORM_ICONS: Record<NotificationPlatformId, ReactNode> = {
  email: <MailOutlined />,
  feishu: <MessageOutlined />,
  dingtalk: <BellOutlined />,
  telegram: <SendOutlined />,
  webhook: <ApiOutlined />,
  other: <SettingOutlined />,
};

/**
 * 「消息通知」专用分组面板：按推送平台（邮箱 / 飞书 / 钉钉 / Telegram / Webhook）
 * 分类切换，并在每个平台卡片头部内聚该平台的状态标签、测试按钮与测试结果。
 */
export function NotificationsSettingsPanel({
  group,
  entries,
  dirtyKeys,
  validationErrors,
  fieldErrors,
  conflict,
  disabled,
  saving,
  activePlatformId,
  onPlatformChange,
  testingChannel,
  testChannelResult,
  onTestChannel,
  onClearTestResult,
  onSave,
  onDiscard,
  onModeChange,
  onValueChange,
}: NotificationsSettingsPanelProps) {
  const [localPlatformId, setLocalPlatformId] =
    useState<NotificationPlatformId>('email');

  const platforms = useMemo(
    () => groupNotificationFieldsByPlatform(group.fields),
    [group.fields],
  );

  const requestedPlatformId = activePlatformId ?? localPlatformId;
  const currentPlatform =
    platforms.find((platform) => platform.id === requestedPlatformId) ??
    platforms[0];

  const dirtyCount = group.fields.filter((field) =>
    dirtyKeys.has(field.key),
  ).length;
  const errorCount = group.fields.filter(
    (field) => validationErrors[field.key],
  ).length;
  const canSave = dirtyCount > 0 && errorCount === 0 && !disabled && !saving;

  const dirtyPlatformLabels = platforms
    .filter((platform) =>
      platform.fields.some((field) => dirtyKeys.has(field.key)),
    )
    .map((platform) => platform.shortLabel);

  const errorPlatformSummary = platforms
    .map((platform) => ({
      label: platform.shortLabel,
      errors: platform.fields.filter((field) => validationErrors[field.key])
        .length,
    }))
    .filter((item) => item.errors > 0);

  const handleSelectPlatform = (platformId: NotificationPlatformId) => {
    setLocalPlatformId(platformId);
    onPlatformChange?.(platformId);
  };

  if (!currentPlatform) {
    return null;
  }

  const currentPlatformDirty = currentPlatform.fields.filter((field) =>
    dirtyKeys.has(field.key),
  ).length;
  const currentChannelId = currentPlatform.channelId;
  const currentTestResult =
    testChannelResult &&
    currentChannelId &&
    testChannelResult.channelId === currentChannelId
      ? testChannelResult
      : null;

  const testDisabledHint =
    currentChannelId === null
      ? null
      : currentPlatformDirty > 0
        ? '当前平台有未保存的修改，请先点击下方「保存本页修改」后再发送测试消息。'
        : !currentPlatform.configured
          ? '请先完整填写并保存当前平台参数后再发送测试消息。'
          : null;

  return (
    <div className="settings-group-panel">
      <div className="settings-group-body">
        {group.description && (
          <Typography.Paragraph
            type="secondary"
            className="settings-group-description"
          >
            {group.description}
          </Typography.Paragraph>
        )}

        <div
          className="notification-platform-bar"
          role="tablist"
          aria-label="消息通知平台分类"
        >
          {platforms.map((platform) => {
            const platformDirty = platform.fields.filter((field) =>
              dirtyKeys.has(field.key),
            ).length;
            const platformErrors = platform.fields.filter(
              (field) => validationErrors[field.key],
            ).length;
            const active = platform.id === currentPlatform.id;

            return (
              <button
                key={platform.id}
                type="button"
                role="tab"
                aria-selected={active}
                className={`notification-platform-tab${active ? ' is-active' : ''}`}
                onClick={() => handleSelectPlatform(platform.id)}
              >
                <span className="notification-platform-tab-icon">
                  {PLATFORM_ICONS[platform.id]}
                </span>
                <span>{platform.shortLabel}</span>
                {platform.channelId !== null && (
                  <span
                    className={`notification-platform-status-dot${
                      platform.configured ? ' is-configured' : ''
                    }`}
                    title={platform.configured ? '已配置' : '未配置'}
                  />
                )}
                {platformDirty > 0 && (
                  <Badge
                    count={platformDirty}
                    size="small"
                    color={platformErrors > 0 ? '#ff4d4f' : '#faad14'}
                    title={`${platform.shortLabel}：${platformDirty} 项未保存${
                      platformErrors > 0
                        ? `，${platformErrors} 项输入未通过校验`
                        : ''
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>

        <div className="notification-platform-panel" role="tabpanel">
          <div className="notification-platform-header">
            <Flex vertical gap={4} style={{ flex: '1 1 320px', minWidth: 0 }}>
              <Space size={[8, 4]} wrap align="center">
                <Typography.Text strong style={{ fontSize: 15 }}>
                  {currentPlatform.label}
                </Typography.Text>
                {currentChannelId !== null && (
                  <Tag
                    color={currentPlatform.configured ? 'success' : 'default'}
                    style={{ marginInlineEnd: 0 }}
                  >
                    {currentPlatform.configured ? '已配置' : '未配置'}
                  </Tag>
                )}
              </Space>
              <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                {currentPlatform.description}
              </Typography.Text>
              {testDisabledHint && (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {testDisabledHint}
                </Typography.Text>
              )}
            </Flex>

            {currentChannelId !== null && (
              <Button
                icon={PLATFORM_ICONS[currentPlatform.id]}
                loading={testingChannel === currentChannelId}
                disabled={
                  disabled ||
                  saving ||
                  testingChannel !== null ||
                  !currentPlatform.configured ||
                  currentPlatformDirty > 0
                }
                onClick={() => onTestChannel(currentChannelId)}
              >
                {currentPlatform.testButtonLabel}
              </Button>
            )}
          </div>

          <div className="notification-platform-fields">
            {currentTestResult && (
              <Alert
                type={currentTestResult.ok ? 'success' : 'error'}
                showIcon
                closable
                onClose={onClearTestResult}
                title={currentTestResult.message}
                style={{ marginBottom: 16 }}
              />
            )}

            {currentPlatform.fields.map((field, index) => {
              const entry = entries[field.key];
              if (!entry) return null;
              const dirty = dirtyKeys.has(field.key);
              const comparison = buildSettingConflictComparison(
                field,
                entry,
                dirty,
                conflict,
              );

              return (
                <div key={field.key} className="settings-field-row">
                  {index > 0 && <Divider className="settings-field-divider" />}
                  <SettingField
                    field={field}
                    entry={entry}
                    dirty={dirty}
                    disabled={disabled || saving}
                    error={
                      fieldErrors[field.key] ?? validationErrors[field.key]
                    }
                    conflict={comparison}
                    onModeChange={(mode) => onModeChange(field, mode)}
                    onValueChange={(raw) => onValueChange(field, raw)}
                  />
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="settings-group-footer">
        <Space size={[16, 4]} wrap align="center">
          <Typography.Text type={dirtyCount > 0 ? undefined : 'secondary'}>
            {dirtyCount > 0
              ? `本页有 ${dirtyCount} 项未保存修改（${dirtyPlatformLabels.join('、')}）`
              : '本页没有未保存的修改'}
          </Typography.Text>
          {errorCount > 0 && (
            <Typography.Text type="danger">
              {errorPlatformSummary
                .map((item) => `${item.label} ${item.errors} 项`)
                .join('、')}{' '}
              输入未通过校验，修正后才能保存
            </Typography.Text>
          )}
          {!saving && errorCount === 0 && dirtyCount > 0 && (
            <Typography.Text type="secondary">
              保存只提交本页字段，其他分组未保存的草稿会保留
            </Typography.Text>
          )}
        </Space>
        <Space wrap>
          <Button onClick={onDiscard} disabled={disabled || dirtyCount === 0}>
            放弃本页修改
          </Button>
          <Button
            type="primary"
            icon={<SaveOutlined />}
            loading={saving}
            disabled={!canSave}
            onClick={onSave}
          >
            保存本页修改{dirtyCount > 0 ? `（${dirtyCount}）` : ''}
          </Button>
        </Space>
      </div>
    </div>
  );
}
