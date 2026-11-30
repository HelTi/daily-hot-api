import { useEffect, useMemo, useRef, useState } from 'react';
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
import { ApiOutlined, SaveOutlined } from '@ant-design/icons';
import type {
  AdminDeploymentField,
  AdminDeploymentGroup,
  AdminDeploymentTestResponse,
} from '@contracts';
import {
  AdminApiError,
  describeAdminError,
  testDeploymentSettings,
} from '../api/admin';
import { DeploymentField } from '../components/DeploymentField';
import { ErrorState } from '../components/Feedback';
import {
  useDeploymentDraft,
  type DeploymentMode,
} from '../hooks/useDeploymentDraft';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { formatDateTime } from '../utils/format';

/**
 * 部署配置页（MongoDB / Redis 连接参数）。
 *
 * 这些参数不写 MongoDB 运行时配置，而是启动层文件（deployment-settings.json）：
 * 保存只改文件，必须重启进程才生效，所以页面对「文件覆盖」与「当前进程生效值」
 * 分开展示，并在顶部常驻重启提示。草稿逻辑在 useDeploymentDraft 里，这里负责
 * 页面组织、试连与保存确认。
 */

interface DeploymentGroupView {
  group: AdminDeploymentGroup;
  label: string;
  fields: AdminDeploymentField[];
}

/** 按服务端字段顺序切分卡片（MongoDB 一张、Redis 一张）。 */
function groupFields(fields: AdminDeploymentField[]): DeploymentGroupView[] {
  const groups = new Map<AdminDeploymentGroup, DeploymentGroupView>();
  for (const field of fields) {
    const existing = groups.get(field.group);
    if (existing) {
      existing.fields.push(field);
      continue;
    }
    groups.set(field.group, {
      group: field.group,
      label: field.groupLabel,
      fields: [field],
    });
  }
  return [...groups.values()];
}

const TARGET_LABELS: Record<AdminDeploymentGroup, string> = {
  mongodb: 'MongoDB',
  redis: 'Redis',
};

function testResultType(
  result: AdminDeploymentTestResponse,
): 'error' | 'warning' | 'success' {
  if (!result.mongodb.ok) return 'error';
  if (!result.redis.ok) return 'warning';
  return 'success';
}

/** 试连结果：MongoDB 失败用 error，只有 Redis 失败用 warning。 */
function DeploymentTestAlert({
  result,
  onClose,
}: {
  result: AdminDeploymentTestResponse;
  onClose: () => void;
}) {
  const failed = !result.mongodb.ok || !result.redis.ok;
  return (
    <Alert
      type={testResultType(result)}
      showIcon
      closable
      onClose={onClose}
      message={failed ? '连接测试未全部通过' : '连接测试通过'}
      description={
        <Flex vertical gap={6}>
          {[result.mongodb, result.redis].map((item) => (
            <Space key={item.target} size={8} wrap align="start">
              <Tag color={item.ok ? 'success' : 'error'}>
                {TARGET_LABELS[item.target]}：
                {item.ok ? '连接成功' : '连接失败'}
              </Tag>
              <Typography.Text style={{ fontSize: 13 }}>
                {item.message}
              </Typography.Text>
            </Space>
          ))}
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            测试只建立临时连接，不会修改配置文件，也不影响当前进程已建立的连接。
          </Typography.Text>
        </Flex>
      }
    />
  );
}

export function DeploymentPage() {
  const draft = useDeploymentDraft();
  const { setGuard } = useLeaveGuard();
  const { message, modal } = AntdApp.useApp();

  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] =
    useState<AdminDeploymentTestResponse | null>(null);
  const [testError, setTestError] = useState<string | null>(null);

  // guard 只注册一次，用 ref 读取最新草稿状态，避免每次编辑都重新登记。
  const dirtyRef = useRef(false);
  dirtyRef.current = draft.dirtyCount > 0;

  useEffect(() => {
    setGuard(() => dirtyRef.current);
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

  const groups = useMemo(() => groupFields(draft.fields), [draft.fields]);
  const dirtyKeySet = useMemo(
    () => new Set(draft.dirtyKeys),
    [draft.dirtyKeys],
  );
  const errorCount = Object.keys(draft.validationErrors).length;
  const hasChanges =
    Object.keys(draft.changes.set).length > 0 || draft.changes.reset.length > 0;
  const busy = draft.saving || draft.reloading || testing;
  const canSave =
    draft.status === 'ready' && hasChanges && errorCount === 0 && !busy;
  const errorCountText =
    errorCount > 0 ? `有 ${errorCount} 项输入未通过校验` : null;

  const resetTestFeedback = () => {
    setTestResult(null);
    setTestError(null);
  };

  const handleModeChange = (
    field: AdminDeploymentField,
    mode: DeploymentMode,
  ) => {
    resetTestFeedback();
    draft.setMode(field, mode);
  };

  const handleValueChange = (field: AdminDeploymentField, raw: string) => {
    resetTestFeedback();
    draft.setValue(field, raw);
  };

  const handleTest = async () => {
    setTesting(true);
    setTestError(null);
    try {
      const { set, reset } = draft.changes;
      setTestResult(
        await testDeploymentSettings({
          ...(Object.keys(set).length > 0 ? { set } : {}),
          ...(reset.length > 0 ? { reset } : {}),
        }),
      );
    } catch (error) {
      setTestResult(null);
      const fieldMessages =
        error instanceof AdminApiError
          ? error.fieldErrors?.map(({ message }) => message).join(' · ')
          : undefined;
      setTestError(fieldMessages || describeAdminError(error));
    } finally {
      setTesting(false);
    }
  };

  const handleDiscard = () => {
    if (draft.dirtyCount === 0) return;
    modal.confirm({
      title: '放弃修改',
      content:
        '将丢弃全部未保存的部署配置草稿，并从服务器重新读取文件里的最新值。确定继续吗？',
      okText: '放弃并重新加载',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: () => {
        resetTestFeedback();
        draft.discard();
        void (async () => {
          const error = await draft.reload();
          if (error) message.error(`重新加载部署配置失败：${error}`);
        })();
      },
    });
  };

  const runSave = async () => {
    const result = await draft.save();
    if (result === 'saved') {
      resetTestFeedback();
      message.success('部署配置已保存，重启进程后生效');
    } else if (result === 'conflict') {
      // 冲突后已拉取最新值，之前的试连结果不再对应当前文件状态。
      resetTestFeedback();
      message.warning(
        '部署配置已被其他管理员修改，已重新加载最新值；你的草稿已保留，请核对后重新保存。',
      );
    }
  };

  const handleSave = () => {
    const server = draft.server;
    if (!server || !canSave) return;
    modal.confirm({
      title: '确认保存部署配置？',
      width: 560,
      content: (
        <Flex vertical gap={8}>
          <Typography.Text>将把草稿写入启动层配置文件：</Typography.Text>
          <Typography.Text code className="deployment-file-path">
            {server.file}
          </Typography.Text>
          <Typography.Text>
            写入后<strong>需要重启进程</strong>
            才会生效；连接参数错误可能导致下次启动失败。旧文件会备份为{' '}
            <Typography.Text code>.bak</Typography.Text> 文件。
          </Typography.Text>
        </Flex>
      ),
      okText: '写入配置文件',
      cancelText: '取消',
      okButtonProps: { danger: true },
      onOk: () => {
        void runSave();
      },
    });
  };

  if (draft.status === 'loading') {
    return (
      <Flex vertical gap={16}>
        <Card>
          <Skeleton active paragraph={{ rows: 2 }} />
        </Card>
        <Card>
          <Skeleton active paragraph={{ rows: 6 }} />
        </Card>
      </Flex>
    );
  }
  if (draft.status === 'error') {
    return (
      <ErrorState
        title="加载部署配置失败"
        message={draft.loadError ?? '加载部署配置失败。'}
        onRetry={draft.load}
      />
    );
  }
  const server = draft.server;
  if (!server || draft.fields.length === 0) {
    return (
      <ErrorState
        title="没有部署配置数据"
        message="服务器没有返回部署配置字段。"
        onRetry={draft.load}
      />
    );
  }

  return (
    <Flex vertical gap={16} className="deployment-page">
      <Flex justify="space-between" align="flex-start" gap={16} wrap>
        <div style={{ minWidth: 280, flex: '1 1 560px' }}>
          <Space size={[8, 8]} wrap align="center">
            <Typography.Title level={4} style={{ margin: 0 }}>
              部署配置
            </Typography.Title>
            <Tag color="blue">当前版本 v{server.revision}</Tag>
            {server.requiresRestart && <Tag color="gold">重启后生效</Tag>}
            {draft.dirtyCount > 0 && (
              <Tag color="gold">未保存 {draft.dirtyCount} 项</Tag>
            )}
          </Space>
          <Typography.Paragraph
            type="secondary"
            style={{ margin: '8px 0 0', maxWidth: 780 }}
          >
            MongoDB / Redis
            连接参数保存在启动层文件里，不写入运行时配置库；保存只修改文件，重启进程后才会真正使用新连接。修改前请确认新地址可连接，配置错误可能导致下次启动失败。
          </Typography.Paragraph>
          <Flex vertical gap={4} style={{ marginTop: 8 }}>
            <Space size={4} wrap>
              <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                配置文件：
              </Typography.Text>
              <Typography.Text
                className="deployment-file-path"
                copyable={{ text: server.file }}
              >
                {server.file}
              </Typography.Text>
            </Space>
            <Typography.Text type="secondary" style={{ fontSize: 13 }}>
              最近保存：
              {server.updatedAt
                ? `${formatDateTime(server.updatedAt)}${
                    server.updatedBy ? `（${server.updatedBy}）` : ''
                  }`
                : '尚未写入文件覆盖'}
            </Typography.Text>
          </Flex>
        </div>
      </Flex>

      {server.requiresRestart && (
        <Alert
          type="warning"
          showIcon
          message="已保存的配置需要重启进程后生效（当前进程仍在使用启动时的连接参数）"
          description={
            <Flex vertical gap={4}>
              <span>
                MongoDB / Redis
                的实际连接不会因为保存而变化，重启进程后才会使用文件里的覆盖值。
              </span>
              <Space size={4} wrap>
                <Typography.Text type="secondary">配置文件：</Typography.Text>
                <Typography.Text
                  className="deployment-file-path"
                  copyable={{ text: server.file }}
                >
                  {server.file}
                </Typography.Text>
              </Space>
            </Flex>
          }
        />
      )}

      {draft.conflict && (
        <Alert
          type="warning"
          showIcon
          message="部署配置已被其他管理员修改（409 版本冲突）"
          description={
            <Flex vertical gap={2}>
              <span>
                您基于版本 v{draft.conflict.expectedRevision}{' '}
                提交，服务器当前版本{' '}
                {draft.conflict.currentRevision === null
                  ? '未知'
                  : `v${draft.conflict.currentRevision}`}
                。
              </span>
              <span>
                服务器最新值已重新加载，草稿已保留；请核对后重新保存。
              </span>
              {draft.conflict.refreshError && (
                <Typography.Text type="danger">
                  重新加载服务器最新值失败：{draft.conflict.refreshError}
                </Typography.Text>
              )}
            </Flex>
          }
        />
      )}

      {draft.saveError && (
        <Alert
          type="error"
          showIcon
          closable
          onClose={draft.clearSaveError}
          message="保存部署配置失败"
          description={draft.saveError}
        />
      )}

      {groups.map((group) => (
        <Card
          key={group.group}
          className="deployment-card"
          title={
            <Space size={8} wrap>
              <Typography.Text strong>{group.label}</Typography.Text>
              <Tag className="deployment-key-tag">{group.group}</Tag>
            </Space>
          }
          styles={{ body: { padding: 0 } }}
        >
          <div className="deployment-card-body">
            {group.fields.map((field, index) => {
              const entry = draft.entries[field.key];
              if (!entry) return null;
              return (
                <div key={field.key} className="deployment-field">
                  {index > 0 && (
                    <Divider className="deployment-field-divider" />
                  )}
                  <DeploymentField
                    field={field}
                    entry={entry}
                    dirty={dirtyKeySet.has(field.key)}
                    disabled={draft.saving || draft.reloading || testing}
                    pendingRestart={server.requiresRestart}
                    error={
                      draft.fieldErrors[field.key] ??
                      draft.validationErrors[field.key]
                    }
                    onModeChange={(mode) => handleModeChange(field, mode)}
                    onValueChange={(raw) => handleValueChange(field, raw)}
                  />
                </div>
              );
            })}
          </div>
        </Card>
      ))}

      {testError && (
        <Alert
          type="error"
          showIcon
          closable
          onClose={() => setTestError(null)}
          message="测试连接失败"
          description={testError}
        />
      )}

      {testResult && (
        <DeploymentTestAlert
          result={testResult}
          onClose={() => setTestResult(null)}
        />
      )}

      <div className="deployment-actions">
        <Space size={[12, 8]} wrap align="center">
          <Button
            icon={<ApiOutlined />}
            loading={testing}
            disabled={draft.saving || draft.reloading || errorCount > 0}
            onClick={() => void handleTest()}
          >
            测试连接
          </Button>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            使用「文件覆盖 + 当前草稿」合并后的连接试连，不会修改配置
          </Typography.Text>
        </Space>
        <Space size={[12, 8]} wrap align="center">
          <Space size={[12, 4]} wrap align="center">
            <Typography.Text
              type={draft.dirtyCount > 0 ? undefined : 'secondary'}
            >
              {draft.dirtyCount > 0
                ? `${draft.dirtyCount} 项未保存修改`
                : '没有未保存的修改'}
            </Typography.Text>
            {errorCountText && (
              <Typography.Text type="danger">
                {errorCountText}，修正后才能保存
              </Typography.Text>
            )}
          </Space>
          <Button
            disabled={busy || draft.dirtyCount === 0}
            onClick={handleDiscard}
          >
            放弃修改
          </Button>
          <Button
            type="primary"
            icon={<SaveOutlined />}
            loading={draft.saving}
            disabled={!canSave}
            onClick={handleSave}
          >
            保存配置
          </Button>
        </Space>
      </div>
    </Flex>
  );
}
