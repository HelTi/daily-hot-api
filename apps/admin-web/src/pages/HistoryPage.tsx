import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Empty,
  Flex,
  Popconfirm,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { TableColumnsType } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import type { AdminHistoryItem, AdminSettingsResponse } from '@contracts';
import {
  AdminApiError,
  describeAdminError,
  getHistory,
  getSettings,
  updateSettings,
} from '../api/admin';
import { ErrorState } from '../components/Feedback';
import { formatDateTime } from '../utils/format';

const HISTORY_LIMIT = 20;

interface HistoryData {
  items: AdminHistoryItem[];
  settings: AdminSettingsResponse;
}

function sortByRevisionDesc(items: AdminHistoryItem[]): AdminHistoryItem[] {
  return [...items].sort((left, right) => right.revision - left.revision);
}

async function fetchHistoryData(): Promise<HistoryData> {
  const [history, settings] = await Promise.all([
    getHistory(HISTORY_LIMIT),
    getSettings(),
  ]);
  return { items: sortByRevisionDesc(history.items), settings };
}

export function HistoryPage() {
  const { message } = AntdApp.useApp();
  const [items, setItems] = useState<AdminHistoryItem[]>([]);
  const [settings, setSettings] = useState<AdminSettingsResponse | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const applyData = useCallback((data: HistoryData) => {
    setItems(data.items);
    setSettings(data.settings);
  }, []);

  const load = useCallback(async () => {
    setStatus('loading');
    setLoadError(null);
    try {
      applyData(await fetchHistoryData());
      setActionError(null);
      setStatus('ready');
    } catch (error) {
      setLoadError(describeAdminError(error));
      setStatus('error');
    }
  }, [applyData]);

  useEffect(() => {
    void load();
  }, [load]);

  // 恢复继承后的静默刷新：不覆盖表格主加载态，失败交给调用方提示。
  const refreshSilently = useCallback(async () => {
    applyData(await fetchHistoryData());
  }, [applyData]);

  const handleRefresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    setActionError(null);
    void (async () => {
      try {
        await refreshSilently();
      } catch (error) {
        setActionError(`刷新失败：${describeAdminError(error)}`);
      } finally {
        setRefreshing(false);
      }
    })();
  };

  const labelByKey = useMemo(
    () =>
      new Map(
        (settings?.fields ?? []).map((field) => [field.key, field.label]),
      ),
    [settings],
  );
  const labelOf = (key: string) => labelByKey.get(key) ?? key;

  // 只有当前仍处于后台覆盖的键才提供「恢复继承」；已继承的键再 reset 没有意义。
  const overriddenKeys = useMemo(
    () =>
      new Set(
        (settings?.fields ?? [])
          .filter((field) => field.source === 'override')
          .map((field) => field.key),
      ),
    [settings],
  );

  const handleRestore = (key: string) => {
    if (!settings || restoringKey !== null) return;
    const label = labelOf(key);
    setActionError(null);
    setRestoringKey(key);
    const baseRevision = settings.revision;
    void (async () => {
      try {
        const updated = await updateSettings({ baseRevision, reset: [key] });
        setSettings(updated);
        message.success(
          `已将「${label}」恢复为继承启动配置，当前版本 v${updated.revision}。`,
        );
        const history = await getHistory(HISTORY_LIMIT);
        setItems(sortByRevisionDesc(history.items));
      } catch (error) {
        if (error instanceof AdminApiError && error.status === 409) {
          const currentRevision =
            error.currentRevision === undefined
              ? '未知'
              : `v${error.currentRevision}`;
          setActionError(
            `恢复失败：配置已被其他管理员修改（您基于版本 v${baseRevision}，服务器当前版本 ${currentRevision}）。正在重新加载最新配置，请确认后重试。`,
          );
          message.warning('配置已被其他管理员修改，正在重新加载最新数据。');
          try {
            await refreshSilently();
          } catch (refreshError) {
            setActionError(
              `恢复失败：版本冲突，且重新加载最新配置失败：${describeAdminError(
                refreshError,
              )}`,
            );
          }
        } else {
          const text = describeAdminError(error);
          setActionError(`恢复失败：${text}`);
          message.error(`恢复失败：${text}`);
        }
      } finally {
        setRestoringKey(null);
      }
    })();
  };

  const columns: TableColumnsType<AdminHistoryItem> = [
    {
      title: '版本',
      dataIndex: 'revision',
      width: 100,
      render: (revision: number) => <Tag color="blue">v{revision}</Tag>,
    },
    {
      title: '时间',
      dataIndex: 'at',
      width: 190,
      render: (at: string) => formatDateTime(at),
    },
    {
      title: '操作人',
      dataIndex: 'actor',
      width: 120,
    },
    {
      title: '设置',
      dataIndex: 'setKeys',
      render: (keys: string[]) =>
        keys.length === 0 ? (
          <Typography.Text type="secondary">—</Typography.Text>
        ) : (
          <Space size={[4, 4]} wrap>
            {keys.map((key) => (
              <Tag key={key}>
                {labelOf(key)}
                <Typography.Text
                  type="secondary"
                  style={{ fontSize: 11, marginInlineStart: 4 }}
                >
                  {key}
                </Typography.Text>
              </Tag>
            ))}
          </Space>
        ),
    },
    {
      title: '恢复继承',
      dataIndex: 'resetKeys',
      render: (keys: string[]) =>
        keys.length === 0 ? (
          <Typography.Text type="secondary">—</Typography.Text>
        ) : (
          <Space size={[4, 4]} wrap>
            {keys.map((key) => (
              <Tag key={key}>
                {labelOf(key)}
                <Typography.Text
                  type="secondary"
                  style={{ fontSize: 11, marginInlineStart: 4 }}
                >
                  {key}
                </Typography.Text>
              </Tag>
            ))}
          </Space>
        ),
    },
    {
      title: '操作',
      key: 'action',
      width: 240,
      render: (_, record) => {
        const restorable = record.setKeys.filter((key) =>
          overriddenKeys.has(key),
        );
        if (restorable.length === 0) {
          return <Typography.Text type="secondary">—</Typography.Text>;
        }
        return (
          <Space size={[4, 4]} wrap>
            {restorable.map((key) => (
              <Popconfirm
                key={key}
                title="恢复继承"
                description={`确定将「${labelOf(key)}」恢复为继承启动配置吗？`}
                okText="恢复"
                cancelText="取消"
                onConfirm={() => handleRestore(key)}
              >
                <Button
                  type="link"
                  size="small"
                  disabled={restoringKey !== null}
                >
                  {restoringKey === key ? '恢复中…' : `恢复「${labelOf(key)}」`}
                </Button>
              </Popconfirm>
            ))}
          </Space>
        );
      },
    },
  ];

  if (status === 'error') {
    return (
      <ErrorState
        title="加载变更记录失败"
        message={loadError ?? '加载变更记录失败。'}
        onRetry={() => void load()}
      />
    );
  }

  return (
    <Flex vertical gap={16}>
      <Flex justify="space-between" align="flex-start" gap={16} wrap>
        <div style={{ minWidth: 280, flex: '1 1 560px' }}>
          <Space size={[8, 8]} wrap align="center">
            <Typography.Title level={4} style={{ margin: 0 }}>
              变更记录
            </Typography.Title>
            {settings && <Tag color="blue">当前版本 v{settings.revision}</Tag>}
          </Space>
          <Typography.Paragraph
            type="secondary"
            style={{ margin: '8px 0 0', maxWidth: 780 }}
          >
            最近 {HISTORY_LIMIT}{' '}
            次配置变更，按版本倒序。恢复继承会以服务器当前版本为基准提交，
            可能因他人修改而冲突。
          </Typography.Paragraph>
        </div>
        <Button
          icon={<ReloadOutlined />}
          loading={refreshing}
          onClick={handleRefresh}
        >
          刷新
        </Button>
      </Flex>

      {actionError && (
        <Alert
          type="error"
          showIcon
          closable
          message="操作失败"
          description={actionError}
          onClose={() => setActionError(null)}
          action={
            <Button size="small" onClick={() => void load()}>
              重新加载
            </Button>
          }
        />
      )}

      <Card styles={{ body: { padding: 0 } }}>
        <Table<AdminHistoryItem>
          rowKey="revision"
          columns={columns}
          dataSource={items}
          loading={status === 'loading'}
          pagination={false}
          size="middle"
          scroll={{ x: 1000 }}
          locale={{ emptyText: <Empty description="暂无变更记录" /> }}
        />
      </Card>
    </Flex>
  );
}
