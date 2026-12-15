import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Badge,
  Button,
  Card,
  Divider,
  Flex,
  Skeleton,
  Space,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import { MailOutlined, ReloadOutlined } from '@ant-design/icons';
import type {
  AdminNotificationTestEmailResponse,
  AdminSettingField,
  AdminSettingGroup,
  AdminSettingGroupView,
} from '@contracts';
import { describeAdminError, sendTestEmail } from '../../api/admin';
import { ErrorState } from '../../components/Feedback';
import { useLeaveGuard } from '../../hooks/useLeaveGuard';
import { useSettingsDraft } from '../../hooks/useSettingsDraft';
import { navigate, routeQuery, useRouteLocation } from '../../router';
import { SettingsGroupPanel } from './SettingsGroupPanel';

/** 服务端没给 groups 时的兜底：按 groupLabel 首次出现顺序切分字段。 */
function fallbackGroups(fields: AdminSettingField[]): AdminSettingGroupView[] {
  const byGroup = new Map<AdminSettingGroup, AdminSettingGroupView>();
  for (const field of fields) {
    const existing = byGroup.get(field.group);
    if (existing) {
      existing.fields.push(field);
      continue;
    }
    byGroup.set(field.group, {
      group: field.group,
      label: field.groupLabel,
      fields: [field],
    });
  }
  return [...byGroup.values()];
}

/**
 * 运行时配置页。
 *
 * 交互约定：
 * - 按 `SETTING_GROUPS` 分标签页展示，每页独立「保存本页修改」，只提交本页
 *   字段；切换标签页不会丢弃其他页的草稿（标签页徽标提示未保存数量）。
 * - 保存必须显式提交当前页，避免管理员改了一个模块却顺手提交其他模块的
 *   半成品草稿；版本冲突以整份配置 revision 为准，冲突后自动拉取最新值。
 * - 页面级「重新加载」会丢弃全部草稿，有草稿时先二次确认。
 */
export function SettingsPage() {
  const draft = useSettingsDraft();
  const { setGuard } = useLeaveGuard();
  const { message, modal } = AntdApp.useApp();
  const location = useRouteLocation();
  const [savingGroup, setSavingGroup] = useState<string | null>(null);
  const [testingEmail, setTestingEmail] = useState(false);
  const [testEmailResult, setTestEmailResult] = useState<
    AdminNotificationTestEmailResponse | { ok: false; message: string } | null
  >(null);

  // guard 只注册一次，用 ref 读取最新草稿状态，避免每次编辑都重新登记。
  const dirtyCountRef = useRef(draft.dirtyCount);
  dirtyCountRef.current = draft.dirtyCount;

  useEffect(() => {
    setGuard(() => dirtyCountRef.current > 0);
    return () => setGuard(null);
  }, [setGuard]);

  // 刷新/关页仍用浏览器原生确认；站内跳转由布局层用 antd Modal.confirm 处理。
  useEffect(() => {
    if (draft.dirtyCount === 0) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [draft.dirtyCount]);

  // 保存结果用 antd message 反馈；用 ref 去重，避免同一结果重复弹提示。
  const lastNoticeRef = useRef<string | null>(null);
  useEffect(() => {
    if (draft.saveNotice && draft.saveNotice !== lastNoticeRef.current) {
      lastNoticeRef.current = draft.saveNotice;
      message.success(draft.saveNotice);
    }
  }, [draft.saveNotice, message]);

  const lastErrorRef = useRef<string | null>(null);
  useEffect(() => {
    if (draft.saveError && draft.saveError !== lastErrorRef.current) {
      lastErrorRef.current = draft.saveError;
      message.error(draft.saveError);
    }
    if (!draft.saveError) lastErrorRef.current = null;
  }, [draft.saveError, message]);

  const groups = useMemo(() => {
    if (!draft.server) return [];
    return draft.server.groups.length > 0
      ? draft.server.groups
      : fallbackGroups(draft.server.fields);
  }, [draft.server]);

  const dirtyKeySet = useMemo(
    () => new Set(draft.dirtyKeys),
    [draft.dirtyKeys],
  );

  const dirtyGroups = useMemo(
    () =>
      groups.filter((group) =>
        group.fields.some((field) => dirtyKeySet.has(field.key)),
      ),
    [groups, dirtyKeySet],
  );

  const emailConfigured = useMemo(() => {
    const byKey = new Map(draft.fields.map((field) => [field.key, field]));
    const host = byKey.get('EMAIL_SMTP_HOST')?.effectiveValue;
    const user = byKey.get('EMAIL_USER')?.effectiveValue;
    const passConfigured = byKey.get('EMAIL_PASS')?.configured === true;
    const to = byKey.get('EMAIL_TO')?.effectiveValue;
    return (
      typeof host === 'string' &&
      host.length > 0 &&
      typeof user === 'string' &&
      user.length > 0 &&
      passConfigured &&
      typeof to === 'string' &&
      to.length > 0
    );
  }, [draft.fields]);

  // 当前标签页记在 hash 查询串里，刷新或从其他页面返回时保持原来的分组。
  const tabParam = routeQuery(location).get('tab');
  const defaultGroup = groups[0]?.group;
  const activeGroup = groups.some((group) => group.group === tabParam)
    ? (tabParam as string)
    : defaultGroup;

  const handleTabChange = (key: string) => {
    const params = routeQuery(location);
    if (key === defaultGroup) params.delete('tab');
    else params.set('tab', key);
    const base = location.split('?', 1)[0] || '/settings';
    const query = params.toString();
    navigate(query ? `${base}?${query}` : base);
  };

  const handleReload = () => {
    if (draft.dirtyCount === 0) {
      setTestEmailResult(null);
      draft.load();
      return;
    }
    modal.confirm({
      title: '重新加载配置',
      content: `将丢弃全部 ${draft.dirtyCount} 项未保存修改，并从服务器重新读取配置。确定继续吗？`,
      okText: '丢弃并重新加载',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: () => {
        setTestEmailResult(null);
        draft.load();
      },
    });
  };

  const handleSaveGroup = async (group: AdminSettingGroupView) => {
    setSavingGroup(group.group);
    if (group.group === 'notifications') setTestEmailResult(null);
    try {
      await draft.save({
        keys: group.fields.map((field) => field.key),
        label: group.label,
      });
    } finally {
      setSavingGroup(null);
    }
  };

  const handleSendTestEmail = async () => {
    setTestingEmail(true);
    setTestEmailResult(null);
    try {
      const result = await sendTestEmail();
      setTestEmailResult(result);
    } catch (error) {
      setTestEmailResult({
        ok: false,
        message: describeAdminError(error),
      });
    } finally {
      setTestingEmail(false);
    }
  };

  if (draft.status === 'loading') {
    return (
      <Flex vertical gap={16}>
        <Card>
          <Skeleton active paragraph={{ rows: 2 }} />
        </Card>
        <Card>
          <Skeleton active paragraph={{ rows: 8 }} />
        </Card>
      </Flex>
    );
  }
  if (draft.status === 'error') {
    return (
      <ErrorState
        title="加载运行时配置失败"
        message={draft.loadError ?? '加载运行时配置失败。'}
        onRetry={draft.load}
      />
    );
  }
  if (!draft.server || groups.length === 0) {
    return (
      <ErrorState
        title="没有配置数据"
        message="没有加载到配置数据。"
        onRetry={draft.load}
      />
    );
  }

  const server = draft.server;
  const disabled = draft.saving || (draft.conflict?.refreshing ?? false);

  return (
    <Flex vertical gap={16}>
      <Flex justify="space-between" align="flex-start" gap={16} wrap>
        <div style={{ minWidth: 280, flex: '1 1 560px' }}>
          <Space size={[8, 8]} wrap align="center">
            <Typography.Title level={4} style={{ margin: 0 }}>
              运行时配置
            </Typography.Title>
            <Tag color="blue">当前版本 v{server.revision}</Tag>
            {draft.dirtyCount > 0 && (
              <Tag
                color="gold"
                title={`未保存分组：${dirtyGroups
                  .map((group) => group.label)
                  .join('、')}`}
              >
                未保存 {draft.dirtyCount} 项 · {dirtyGroups.length} 个分组
              </Tag>
            )}
          </Space>
          <Typography.Paragraph
            type="secondary"
            style={{ margin: '8px 0 0', maxWidth: 780 }}
          >
            {`共 ${server.fields.length} 个可在线修改的字段，按模块分为 ${groups.length} 个标签页。每个标签页独立保存，只提交本页的修改；切换标签页不会丢弃其他页面的草稿。保存只写入后台覆盖项，各进程按「生效时机」读取新值。`}
          </Typography.Paragraph>
        </div>
        <Button icon={<ReloadOutlined />} onClick={handleReload}>
          重新加载
        </Button>
      </Flex>

      {draft.conflict && (
        <Alert
          type="warning"
          showIcon
          message="配置已被其他管理员修改（409 版本冲突）"
          description={
            <Flex vertical gap={4}>
              <span>
                您基于版本 v{draft.conflict.expectedRevision}{' '}
                编辑，服务器当前版本{' '}
                {draft.conflict.currentRevision === null
                  ? '未知'
                  : `v${draft.conflict.currentRevision}`}
                。
              </span>
              <span>
                {draft.conflict.refreshing
                  ? '正在获取服务器最新值…'
                  : draft.dirtyCount === 0
                    ? '服务器最新配置已包含您的修改，无需再次保存。'
                    : '草稿已保留，请核对标出的差异后重新保存（会使用最新 revision）。'}
              </span>
              {draft.conflict.refreshError && (
                <Typography.Text type="danger">
                  获取服务器最新值失败：{draft.conflict.refreshError}
                </Typography.Text>
              )}
            </Flex>
          }
          action={
            <Button
              size="small"
              icon={<ReloadOutlined />}
              loading={draft.conflict.refreshing}
              onClick={() => void draft.refreshServer()}
            >
              重新加载服务器值
            </Button>
          }
        />
      )}

      {draft.saveError && (
        <Alert
          type="error"
          showIcon
          message="保存失败"
          description={draft.saveError}
          action={
            <Button size="small" onClick={handleReload}>
              重新加载配置
            </Button>
          }
        />
      )}

      <Card className="settings-card" styles={{ body: { padding: 0 } }}>
        <Tabs
          activeKey={activeGroup ?? defaultGroup}
          onChange={handleTabChange}
          className="settings-tabs"
          classNames={{ header: 'settings-tabs-header' }}
          styles={{ header: { margin: 0 } }}
          items={groups.map((group) => {
            const groupDirty = group.fields.filter((field) =>
              dirtyKeySet.has(field.key),
            ).length;
            const groupErrors = group.fields.filter(
              (field) => draft.validationErrors[field.key],
            ).length;
            const notificationsExtra =
              group.group === 'notifications' ? (
                <>
                  <Divider className="settings-field-divider" />
                  <Flex vertical gap={12}>
                    <Flex justify="space-between" align="center" gap={12} wrap>
                      <div>
                        <Typography.Text strong style={{ fontSize: 14 }}>
                          测试邮件推送
                        </Typography.Text>
                        <div>
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 13 }}
                          >
                            {groupDirty > 0
                              ? '本页有未保存的修改，请先保存后再发送测试邮件。'
                              : emailConfigured
                                ? '使用当前已保存的配置向管理员收件邮箱发送一封测试邮件，验证 SMTP 连通性与授权码是否有效。'
                                : '请先完整配置并保存 SMTP 服务器地址、发件邮箱账号、邮箱密码 / 授权码与管理员收件邮箱。'}
                          </Typography.Text>
                        </div>
                      </div>
                      <Button
                        icon={<MailOutlined />}
                        loading={testingEmail}
                        disabled={
                          disabled ||
                          savingGroup !== null ||
                          groupDirty > 0 ||
                          !emailConfigured
                        }
                        onClick={() => void handleSendTestEmail()}
                      >
                        发送测试邮件
                      </Button>
                    </Flex>
                    {testEmailResult && (
                      <Alert
                        type={testEmailResult.ok ? 'success' : 'error'}
                        showIcon
                        closable
                        onClose={() => setTestEmailResult(null)}
                        message={testEmailResult.message}
                      />
                    )}
                  </Flex>
                </>
              ) : undefined;
            return {
              key: group.group,
              label: (
                <span className="settings-tab-label">
                  <span>{group.label}</span>
                  {groupDirty > 0 && (
                    <Badge
                      count={groupDirty}
                      size="small"
                      color={groupErrors > 0 ? '#ff4d4f' : '#faad14'}
                      title={`${group.label}：${groupDirty} 项未保存${
                        groupErrors > 0
                          ? `，${groupErrors} 项输入未通过校验`
                          : ''
                      }`}
                    />
                  )}
                </span>
              ),
              children: (
                <SettingsGroupPanel
                  group={group}
                  entries={draft.entries}
                  dirtyKeys={dirtyKeySet}
                  validationErrors={draft.validationErrors}
                  fieldErrors={draft.fieldErrors}
                  conflict={draft.conflict}
                  disabled={disabled}
                  saving={savingGroup === group.group}
                  bodyExtra={notificationsExtra}
                  onSave={() => void handleSaveGroup(group)}
                  onDiscard={() =>
                    draft.discard(group.fields.map((field) => field.key))
                  }
                  onModeChange={draft.setMode}
                  onValueChange={draft.setRaw}
                />
              ),
            };
          })}
        />
      </Card>
    </Flex>
  );
}
