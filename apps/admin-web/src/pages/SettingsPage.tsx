import { useEffect, useMemo, useRef } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Divider,
  Flex,
  Skeleton,
  Space,
  Tag,
  Typography,
} from 'antd';
import { ReloadOutlined, SaveOutlined } from '@ant-design/icons';
import type {
  AdminSettingField,
  AdminSettingGroup,
  AdminSettingGroupView,
} from '@contracts';
import { ErrorState } from '../components/Feedback';
import {
  SettingField,
  type ConflictComparison,
} from '../components/SettingField';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { formatDraftValue, useSettingsDraft } from '../hooks/useSettingsDraft';
import { formatFieldValue } from '../utils/format';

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

export function SettingsPage() {
  const draft = useSettingsDraft();
  const { setGuard } = useLeaveGuard();
  const { message } = AntdApp.useApp();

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

  const dirtyKeySet = useMemo(
    () => new Set(draft.dirtyKeys),
    [draft.dirtyKeys],
  );

  const handleReload = () => {
    draft.load();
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
  if (!draft.server) {
    return (
      <ErrorState
        title="没有配置数据"
        message="没有加载到配置数据。"
        onRetry={draft.load}
      />
    );
  }

  const server = draft.server;
  const groups =
    server.groups.length > 0 ? server.groups : fallbackGroups(server.fields);
  const setCount = Object.keys(draft.changes.set).length;
  const resetCount = draft.changes.reset.length;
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
              <Tag color="gold">未保存 {draft.dirtyCount} 项</Tag>
            )}
          </Space>
          <Typography.Paragraph
            type="secondary"
            style={{ margin: '8px 0 0', maxWidth: 780 }}
          >
            共 {server.fields.length} 个可在线修改的字段。保存只写入后台覆盖项，
            各进程按「生效时机」读取新值；覆盖项与启动值分别记录，恢复继承即删除覆盖。
          </Typography.Paragraph>
        </div>
        <Space wrap>
          <Button
            onClick={handleReload}
            disabled={draft.saving || draft.dirtyCount === 0}
          >
            放弃修改
          </Button>
          <Button
            type="primary"
            icon={<SaveOutlined />}
            loading={draft.saving}
            disabled={!draft.canSave}
            onClick={() => void draft.save()}
          >
            保存修改{draft.dirtyCount > 0 ? `（${draft.dirtyCount}）` : ''}
          </Button>
        </Space>
      </Flex>

      {draft.dirtyCount > 0 && (
        <Alert
          type="info"
          showIcon
          message={`未保存修改 ${draft.dirtyCount} 项：提交设置 ${setCount} 项、恢复继承 ${resetCount} 项。`}
        />
      )}

      {draft.validationErrorCount > 0 && (
        <Alert
          type="warning"
          showIcon
          message="部分输入未通过本地校验"
          description="请先修正标红的字段，校验通过后才能保存。"
        />
      )}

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

      {groups.map((group) => (
        <Card
          key={group.group}
          title={group.label}
          extra={<Tag>{group.fields.length} 项</Tag>}
        >
          {group.fields.map((field, index) => {
            const entry = draft.entries[field.key];
            if (!entry) return null;
            const dirty = dirtyKeySet.has(field.key);
            const conflict: ConflictComparison | null =
              dirty && draft.conflict
                ? {
                    serverValue: `${formatFieldValue(
                      field,
                      field.effectiveValue,
                    )}（${
                      field.source === 'override' ? '后台覆盖' : '继承启动配置'
                    }）`,
                    draftValue: formatDraftValue(field, entry),
                  }
                : null;
            return (
              <div key={field.key}>
                {index > 0 && <Divider style={{ margin: '12px 0' }} />}
                <SettingField
                  field={field}
                  entry={entry}
                  dirty={dirty}
                  disabled={disabled}
                  error={
                    draft.fieldErrors[field.key] ??
                    draft.validationErrors[field.key]
                  }
                  conflict={conflict}
                  onModeChange={(mode) => draft.setMode(field, mode)}
                  onValueChange={(raw) => draft.setRaw(field, raw)}
                />
              </div>
            );
          })}
        </Card>
      ))}
    </Flex>
  );
}
