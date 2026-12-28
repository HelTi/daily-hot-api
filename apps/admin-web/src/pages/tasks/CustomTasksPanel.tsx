import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Dropdown,
  Empty,
  Flex,
  Space,
  Switch,
  Table,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { MenuProps, TableColumnsType } from 'antd';
import {
  DeleteOutlined,
  EllipsisOutlined,
  ExperimentOutlined,
  PlusOutlined,
  SyncOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type {
  AdminCustomTasksCapabilitiesResponse,
  CustomTaskSummary,
} from '@contracts';
import {
  AdminApiError,
  deleteCustomTask,
  describeAdminError,
  getCustomTasksCapabilities,
  listCustomTasks,
  previewCustomTask,
  runCustomTask,
  updateCustomTask,
} from '../../api/admin';
import { navigate } from '../../router';
import { formatDateTime, formatRelativeToNow } from '../../utils/format';
import { CustomTaskFormDrawer } from './CustomTaskFormDrawer';
import { CustomTaskRunsDrawer } from './CustomTaskRunsDrawer';
import { PortfolioTradeModal } from './PortfolioTradeModal';
import { describeSchedulePlan } from './TaskSchedulePicker';
import { payloadFromSummary } from './customTaskHelpers';

export interface CustomTasksPanelProps {
  refreshSignal: number;
}

export function CustomTasksPanel({ refreshSignal }: CustomTasksPanelProps) {
  const { message, modal } = AntdApp.useApp();
  const [capabilities, setCapabilities] =
    useState<AdminCustomTasksCapabilitiesResponse | null>(null);
  const [tasks, setTasks] = useState<CustomTaskSummary[]>([]);
  const [serverTimezone, setServerTimezone] = useState<string>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<CustomTaskSummary | null>(
    null,
  );
  const [runsTarget, setRunsTarget] = useState<{
    task: CustomTaskSummary;
    runId?: string;
  } | null>(null);
  const [tradeTarget, setTradeTarget] = useState<CustomTaskSummary | null>(
    null,
  );
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const loadAll = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [caps, list] = await Promise.all([
        getCustomTasksCapabilities(),
        listCustomTasks(),
      ]);
      setCapabilities(caps);
      setTasks(list.items);
      setServerTimezone(list.serverTimezone);
      setError(null);
    } catch (err) {
      if (!silent) setError(describeAdminError(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll, refreshSignal]);

  const hasRunning = tasks.some((t) => t.running);
  useEffect(() => {
    if (!hasRunning) return;
    const timer = window.setInterval(() => {
      void loadAll(true);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [hasRunning, loadAll]);

  const handleToggleEnabled = async (
    task: CustomTaskSummary,
    enabled: boolean,
  ) => {
    setBusyTaskId(task.id);
    try {
      const payload = payloadFromSummary(task);
      payload.enabled = enabled;
      await updateCustomTask(task.id, {
        ...payload,
        baseRevision: task.revision,
      });
      message.success(
        enabled ? `已启用「${task.name}」` : `已暂停「${task.name}」`,
      );
      await loadAll(true);
    } catch (err) {
      message.error(describeAdminError(err));
      await loadAll(true);
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleDelete = async (task: CustomTaskSummary) => {
    setBusyTaskId(task.id);
    try {
      await deleteCustomTask(task.id);
      message.success(`已删除「${task.name}」`);
      await loadAll(true);
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleTrigger = async (
    task: CustomTaskSummary,
    mode: 'preview' | 'run',
  ) => {
    setBusyTaskId(task.id);
    try {
      const res =
        mode === 'preview'
          ? await previewCustomTask(task.id)
          : await runCustomTask(task.id);
      message.success(
        mode === 'preview'
          ? `已启动「${task.name}」试跑预览（不发送推送）`
          : `已启动「${task.name}」正式执行，完成后将自动推送`,
      );
      setRunsTarget({ task, runId: res.runId });
      await loadAll(true);
    } catch (err) {
      if (err instanceof AdminApiError && err.status === 409) {
        message.warning('该任务正在执行中，请稍候');
      } else {
        message.error(describeAdminError(err));
      }
      await loadAll(true);
    } finally {
      setBusyTaskId(null);
    }
  };

  const columns: TableColumnsType<CustomTaskSummary> = [
    {
      title: '任务名称',
      key: 'name',
      width: 240,
      render: (_value, task) => (
        <Flex vertical gap={4}>
          <Typography.Text strong>{task.name}</Typography.Text>
          {task.description && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {task.description}
            </Typography.Text>
          )}
          <Space size={4} wrap>
            {task.inputs.portfolio?.enabled && (
              <Tag color="purple">
                A 股持仓 ×{task.inputs.portfolio.holdings.length}
              </Tag>
            )}
            {task.inputs.privateContext && <Tag color="blue">私有上下文</Tag>}
            {task.inputs.hotSources.enabled && (
              <Tag>热榜 ×{task.inputs.hotSources.sources.length}</Tag>
            )}
            {task.inputs.webSearch.enabled && (
              <Tag color="cyan">
                {task.inputs.webSearch.mode === 'ai_planned'
                  ? 'AI 拆词搜索'
                  : '固定搜索'}
              </Tag>
            )}
            {task.ai.avoidRecentDuplicates && (
              <Tag color="gold">近 {task.ai.recentHistoryDays} 天去重</Tag>
            )}
          </Space>
        </Flex>
      ),
    },
    {
      title: '状态',
      key: 'enabled',
      width: 84,
      render: (_value, task) => (
        <Switch
          size="small"
          checked={task.enabled}
          loading={busyTaskId === task.id}
          checkedChildren="启用"
          unCheckedChildren="暂停"
          onChange={(checked) => void handleToggleEnabled(task, checked)}
        />
      ),
    },
    {
      title: '执行计划与下次执行',
      key: 'schedule',
      width: 210,
      render: (_value, task) => (
        <Flex vertical gap={2}>
          <Typography.Text>
            {describeSchedulePlan(task.schedule.plan)}（{task.schedule.timezone}
            ）
          </Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {task.enabled && task.schedule.nextRunAt
              ? `${formatDateTime(task.schedule.nextRunAt, task.schedule.timezone)} · ${formatRelativeToNow(task.schedule.nextRunAt)}`
              : '已暂停'}
          </Typography.Text>
        </Flex>
      ),
    },
    {
      title: '最近执行',
      key: 'lastRun',
      width: 220,
      render: (_value, task) => {
        if (task.running) {
          return (
            <Tag color="processing" icon={<SyncOutlined spin />}>
              执行中…
            </Tag>
          );
        }
        if (!task.lastRunAt || !task.lastRunStatus) {
          return <Typography.Text type="secondary">尚未执行</Typography.Text>;
        }
        return (
          <Flex vertical gap={2}>
            <Space size={6}>
              <Tag
                color={task.lastRunStatus === 'success' ? 'success' : 'error'}
              >
                {task.lastRunStatus === 'success' ? '成功' : '失败'}
              </Tag>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {formatDateTime(task.lastRunAt, serverTimezone)}
              </Typography.Text>
            </Space>
            {task.lastReportTitle && (
              <Typography.Text ellipsis style={{ fontSize: 12, maxWidth: 200 }}>
                {task.lastReportTitle}
              </Typography.Text>
            )}
          </Flex>
        );
      },
    },
    {
      title: '操作',
      key: 'actions',
      width: 196,
      align: 'right',
      fixed: 'right',
      render: (_value, task) => {
        const disabled = task.running || busyTaskId === task.id;
        const menuItems: MenuProps['items'] = [
          {
            key: 'run',
            icon: <ThunderboltOutlined />,
            label: '立即执行并推送',
            disabled,
          },
          {
            key: 'preview',
            icon: <ExperimentOutlined />,
            label: '试跑预览（不发推送）',
            disabled,
          },
          { type: 'divider' },
          {
            key: 'delete',
            icon: <DeleteOutlined />,
            label: '删除任务',
            danger: true,
            disabled: busyTaskId === task.id,
          },
        ];

        const handleMenuClick: MenuProps['onClick'] = ({ key }) => {
          if (key === 'preview') {
            void handleTrigger(task, 'preview');
            return;
          }
          if (key === 'run') {
            modal.confirm({
              title: `立即执行「${task.name}」并发送推送？`,
              okText: '立即执行',
              cancelText: '取消',
              onOk: () => handleTrigger(task, 'run'),
            });
            return;
          }
          if (key === 'delete') {
            modal.confirm({
              title: `确定删除「${task.name}」及其历史报告？`,
              content: '删除后无法恢复，历史执行记录与净值趋势将一并清除。',
              okText: '删除',
              cancelText: '取消',
              okButtonProps: { danger: true },
              onOk: () => handleDelete(task),
            });
          }
        };

        return (
          <Space size={2} wrap={false}>
            <Button
              type="link"
              size="small"
              style={{ paddingInline: 6 }}
              onClick={() => setRunsTarget({ task })}
            >
              报告
            </Button>
            {task.inputs.portfolio?.enabled && (
              <Tooltip title="记一笔买入/卖出/分红并自动保存重算持仓">
                <Button
                  type="link"
                  size="small"
                  style={{ paddingInline: 6 }}
                  disabled={busyTaskId === task.id}
                  onClick={() => setTradeTarget(task)}
                >
                  调仓
                </Button>
              </Tooltip>
            )}
            <Button
              type="link"
              size="small"
              style={{ paddingInline: 6 }}
              disabled={busyTaskId === task.id}
              onClick={() => {
                setEditingTask(task);
                setFormOpen(true);
              }}
            >
              编辑
            </Button>
            <Dropdown
              trigger={['click']}
              placement="bottomRight"
              menu={{ items: menuItems, onClick: handleMenuClick }}
            >
              <Button
                size="small"
                type="text"
                icon={<EllipsisOutlined />}
                aria-label={`更多操作 ${task.name}`}
              />
            </Dropdown>
          </Space>
        );
      },
    },
  ];

  const aiReady = capabilities?.providers.aiConfigured ?? true;
  const anyChannelReady = capabilities
    ? Object.values(capabilities.providers.channels ?? {}).some(Boolean) ||
      capabilities.providers.emailConfigured
    : true;

  return (
    <Flex vertical gap={12}>
      <Flex justify="space-between" align="center" wrap gap={8}>
        <Typography.Text type="secondary">
          面向个人的私有 AI 定时助手：支持结合私密上下文、A
          股持仓行情、热榜与联网搜索自动生成分析报告并推送到选定渠道。
        </Typography.Text>
        <Button
          type="primary"
          icon={<PlusOutlined />}
          onClick={() => {
            setEditingTask(null);
            setFormOpen(true);
          }}
        >
          新建自定义任务
        </Button>
      </Flex>

      {(!aiReady || !anyChannelReady) && (
        <Alert
          type="warning"
          showIcon
          title="部分能力尚未配置完成"
          description={
            <Space wrap>
              {!aiReady && (
                <span>
                  未配置 <Typography.Text code>OPENAI_API_KEY</Typography.Text>
                  ，
                  <a onClick={() => navigate('/settings?tab=model')}>
                    去配置模型
                  </a>
                </span>
              )}
              {!anyChannelReady && (
                <span>
                  尚未配置任何推送渠道（邮箱 / 飞书 / 钉钉 / Telegram /
                  Webhook），
                  <a onClick={() => navigate('/settings?tab=notifications')}>
                    去配置消息通知
                  </a>
                </span>
              )}
            </Space>
          }
        />
      )}

      {error && (
        <Alert
          type="error"
          showIcon
          title="自定义任务加载失败"
          description={error}
          action={
            <Button size="small" onClick={() => void loadAll()}>
              重试
            </Button>
          }
        />
      )}

      <Card styles={{ body: { padding: 0 } }}>
        <Table<CustomTaskSummary>
          rowKey="id"
          columns={columns}
          dataSource={tasks}
          loading={loading}
          size="middle"
          scroll={{ x: 920 }}
          pagination={false}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="还没有自定义定时任务，点击右上角「新建自定义任务」开始创建"
              />
            ),
          }}
        />
      </Card>

      <CustomTaskFormDrawer
        open={formOpen}
        editingTask={editingTask}
        capabilities={capabilities}
        onClose={() => {
          setFormOpen(false);
          setEditingTask(null);
        }}
        onSaved={(saved, isCreate) => {
          setFormOpen(false);
          setEditingTask(null);
          message.success(
            isCreate ? `已创建「${saved.name}」` : `已更新「${saved.name}」`,
          );
          void loadAll(true);
        }}
      />

      <CustomTaskRunsDrawer
        task={runsTarget?.task ?? null}
        initialRunId={runsTarget?.runId}
        serverTimezone={serverTimezone}
        onClose={() => {
          setRunsTarget(null);
          void loadAll(true);
        }}
      />

      {tradeTarget && (
        <PortfolioTradeModal
          open
          portfolio={
            tradeTarget.inputs.portfolio ?? { enabled: true, holdings: [] }
          }
          aiConfigured={aiReady}
          modelOverride={tradeTarget.ai.model}
          confirmText="保存调仓"
          onClose={() => setTradeTarget(null)}
          onApply={(nextPortfolio, summary) => {
            const target = tradeTarget;
            void (async () => {
              setBusyTaskId(target.id);
              try {
                const payload = payloadFromSummary(target);
                payload.inputs.portfolio = {
                  ...nextPortfolio,
                  enabled: true,
                };
                await updateCustomTask(target.id, {
                  ...payload,
                  baseRevision: target.revision,
                });
                message.success(`已记录调仓：${summary}`);
                await loadAll(true);
              } catch (err) {
                message.error(describeAdminError(err));
              } finally {
                setBusyTaskId(null);
              }
            })();
          }}
        />
      )}
    </Flex>
  );
}
