import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Descriptions,
  Empty,
  Flex,
  Modal,
  Popconfirm,
  Select,
  Space,
  Table,
  Tabs,
  Tag,
  Tooltip,
  Typography,
} from 'antd';
import type { TableColumnsType } from 'antd';
import {
  ReloadOutlined,
  SettingOutlined,
  SyncOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type {
  AdminNotificationChannelId,
  AdminTaskKey,
  AdminTaskRun,
  AdminTaskRunStatus,
  AdminTaskRunTrigger,
  AdminTaskSummary,
} from '@contracts';
import {
  AdminApiError,
  describeAdminError,
  getTaskRuns,
  getTasks,
  triggerTask,
} from '../api/admin';
import { navigate, routeQuery, useRouteLocation } from '../router';
import {
  formatDateTime,
  formatDuration,
  formatRelativeToNow,
} from '../utils/format';
import { TaskScheduleEditor } from './tasks/TaskScheduleEditor';
import { describeTaskNotifications } from './tasks/taskNotificationHelpers';
import { describeSchedulePlan } from './tasks/TaskSchedulePicker';
import { CustomTasksPanel } from './tasks/CustomTasksPanel';

/**
 * 定时任务中心。
 *
 * 任务概览来自各调度器的实时状态 + 最近一次执行记录；执行记录按服务端分页
 * 查询。手动触发只负责提交（202），真正的执行结果通过每 5 秒轮询概览与记录
 * 得到，因此页面只在有 running 任务时保持轮询，全部结束后自动停止。
 */

/** 执行记录分页大小选项，与服务端 limit 上限（100）一致。 */
const PAGE_SIZE_OPTIONS = [10, 20, 50];

const STATUS_OPTIONS: { value: AdminTaskRunStatus; label: string }[] = [
  { value: 'running', label: '执行中' },
  { value: 'success', label: '成功' },
  { value: 'failed', label: '失败' },
];

const TRIGGER_OPTIONS: { value: AdminTaskRunTrigger; label: string }[] = [
  { value: 'cron', label: '自动' },
  { value: 'manual', label: '手动' },
];

/** 任务列表接口未返回前先用注册表兜底，保证筛选框可用。 */
const FALLBACK_TASK_OPTIONS: { value: AdminTaskKey; label: string }[] = [
  { value: 'hot-data-fetch', label: '热榜抓取' },
  { value: 'daily-brief', label: '每日简报' },
  { value: 'news-brief', label: '新闻简报' },
  { value: 'x-posts-sync', label: 'X 帖子同步' },
];

const RUN_STATUS_META: Record<
  AdminTaskRunStatus,
  { color: 'processing' | 'success' | 'error'; label: string }
> = {
  running: { color: 'processing', label: '执行中' },
  success: { color: 'success', label: '成功' },
  failed: { color: 'error', label: '失败' },
};

const PRE_STYLE: CSSProperties = {
  margin: '8px 0 0',
  padding: 12,
  maxHeight: 320,
  overflow: 'auto',
  background: 'rgba(0, 0, 0, 0.04)',
  borderRadius: 8,
  fontSize: 12,
  lineHeight: 1.7,
  whiteSpace: 'pre-wrap',
  wordBreak: 'break-word',
};

interface RunsQueryState {
  page: number;
  limit: number;
  taskKey?: AdminTaskKey;
  status?: AdminTaskRunStatus;
  trigger?: AdminTaskRunTrigger;
}

function RunStatusTag({ status }: { status: AdminTaskRunStatus }) {
  const meta = RUN_STATUS_META[status];
  return (
    <Tag
      color={meta.color}
      icon={status === 'running' ? <SyncOutlined spin /> : undefined}
    >
      {meta.label}
    </Tag>
  );
}

function TriggerTag({ trigger }: { trigger: AdminTaskRun['trigger'] }) {
  return trigger === 'manual' ? (
    <Tag color="geekblue">手动</Tag>
  ) : (
    <Tag>自动</Tag>
  );
}

/** 单次执行的详情：summary 用格式化 JSON 展示，失败时同时展示 error。 */
function RunDetail({
  run,
  serverTimezone,
}: {
  run: AdminTaskRun;
  serverTimezone?: string;
}) {
  return (
    <Flex vertical gap={16}>
      <Descriptions
        size="small"
        column={2}
        bordered
        items={[
          {
            key: 'task',
            label: '任务',
            children: `${run.taskLabel}（${run.taskKey}）`,
          },
          {
            key: 'status',
            label: '状态',
            children: <RunStatusTag status={run.status} />,
          },
          {
            key: 'trigger',
            label: '触发方式',
            children: <TriggerTag trigger={run.trigger} />,
          },
          {
            key: 'actor',
            label: '触发人',
            children: run.actor ?? '—',
          },
          {
            key: 'startedAt',
            label: '开始时间',
            children: formatDateTime(run.startedAt, serverTimezone),
          },
          {
            key: 'finishedAt',
            label: '结束时间',
            children: run.finishedAt
              ? formatDateTime(run.finishedAt, serverTimezone)
              : '—',
          },
          {
            key: 'duration',
            label: '耗时',
            children: formatDuration(run.durationMs),
          },
          {
            key: 'id',
            label: '记录 ID',
            children: (
              <Typography.Text copyable style={{ fontSize: 12 }}>
                {run.id}
              </Typography.Text>
            ),
          },
        ]}
      />
      {run.error && (
        <Alert
          type="error"
          showIcon
          message="执行失败"
          description={<pre style={PRE_STYLE}>{run.error}</pre>}
        />
      )}
      <div>
        <Typography.Text strong>summary</Typography.Text>
        {run.summary ? (
          <pre style={PRE_STYLE}>{JSON.stringify(run.summary, null, 2)}</pre>
        ) : (
          <Typography.Paragraph type="secondary" style={{ margin: '8px 0 0' }}>
            本次执行没有 summary。
          </Typography.Paragraph>
        )}
      </div>
    </Flex>
  );
}

function NextRunText({
  task,
  serverTimezone,
}: {
  task: AdminTaskSummary;
  serverTimezone?: string;
}) {
  if (!task.enabled || !task.nextRunAt) return <>—</>;
  const relative = formatRelativeToNow(task.nextRunAt);
  return (
    <Flex vertical gap={2}>
      <Typography.Text
        title={serverTimezone && `服务器时间 · ${serverTimezone}`}
      >
        {formatDateTime(task.nextRunAt, serverTimezone)}
      </Typography.Text>
      {relative && (
        <Typography.Text type="secondary" className="tasks-meta">
          {relative}
        </Typography.Text>
      )}
    </Flex>
  );
}

function TaskTrigger({
  task,
  submitting,
  disabled,
  onTrigger,
}: {
  task: AdminTaskSummary;
  submitting: boolean;
  disabled: boolean;
  onTrigger: () => void;
}) {
  const running = task.running || submitting;

  return (
    <Popconfirm
      title={`立即执行「${task.label}」？`}
      description={<div style={{ maxWidth: 280 }}>{task.description}</div>}
      okText="立即执行"
      cancelText="取消"
      disabled={running || disabled}
      onConfirm={onTrigger}
    >
      <Button
        color="primary"
        variant="outlined"
        size="small"
        icon={running ? undefined : <ThunderboltOutlined />}
        loading={running}
        disabled={running || disabled}
        aria-label={`${running ? '正在执行' : '手动触发'} ${task.label}`}
      >
        {task.running ? '执行中…' : submitting ? '提交中…' : '手动触发'}
      </Button>
    </Popconfirm>
  );
}

export function TasksPage({
  initialTaskKey,
}: {
  initialTaskKey?: AdminTaskKey;
}) {
  const { message } = AntdApp.useApp();
  const location = useRouteLocation();
  const tab = routeQuery(location).get('tab');
  const activeTab =
    tab === 'custom'
      ? 'custom'
      : tab === 'runs' || (tab !== 'overview' && initialTaskKey)
        ? 'runs'
        : 'overview';
  const [customRefreshSignal, setCustomRefreshSignal] = useState(0);

  const [tasks, setTasks] = useState<AdminTaskSummary[]>([]);
  const [notificationChannels, setNotificationChannels] = useState<
    Partial<Record<AdminNotificationChannelId, boolean>> | undefined
  >(undefined);
  const [serverTimezone, setServerTimezone] = useState<string>();
  const [tasksLoading, setTasksLoading] = useState(true);
  const [tasksError, setTasksError] = useState<string | null>(null);

  const [runs, setRuns] = useState<AdminTaskRun[]>([]);
  const [runsTotal, setRunsTotal] = useState(0);
  const [runsLoading, setRunsLoading] = useState(true);
  const [runsError, setRunsError] = useState<string | null>(null);

  const [query, setQuery] = useState<RunsQueryState>({
    page: 1,
    limit: 20,
    taskKey: initialTaskKey,
  });
  const queryRef = useRef(query);
  queryRef.current = query;

  const [triggeringKey, setTriggeringKey] = useState<AdminTaskKey | null>(null);
  const [detailRun, setDetailRun] = useState<AdminTaskRun | null>(null);
  const [editingSchedule, setEditingSchedule] =
    useState<AdminTaskSummary | null>(null);

  const loadTasks = useCallback(async (silent = false) => {
    if (!silent) setTasksLoading(true);
    try {
      const response = await getTasks();
      setTasks(response.tasks);
      setNotificationChannels(response.notificationChannels);
      setServerTimezone(response.serverTimezone);
      setTasksError(null);
    } catch (error) {
      // 轮询失败保持旧数据，避免把一次网络抖动放大成整页错误。
      if (!silent) setTasksError(describeAdminError(error));
    } finally {
      if (!silent) setTasksLoading(false);
    }
  }, []);

  const loadRuns = useCallback(
    async (nextQuery: RunsQueryState, silent = false) => {
      if (!silent) setRunsLoading(true);
      try {
        const response = await getTaskRuns(nextQuery);
        if (nextQuery !== queryRef.current) return;
        setRuns(response.items);
        setRunsTotal(response.total);
        setRunsError(null);
      } catch (error) {
        if (!silent && nextQuery === queryRef.current)
          setRunsError(describeAdminError(error));
      } finally {
        if (!silent && nextQuery === queryRef.current) setRunsLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadTasks();
  }, [activeTab, loadTasks]);

  useEffect(() => {
    if (activeTab === 'runs') void loadRuns(query);
  }, [activeTab, loadRuns, query]);

  /** 任一任务 running、或当前页记录里有 running 时保持轮询。 */
  const hasRunning =
    triggeringKey !== null ||
    tasks.some((task) => task.running) ||
    runs.some((run) => run.status === 'running');

  const refreshSilently = useCallback(async () => {
    await Promise.all([loadTasks(true), loadRuns(queryRef.current, true)]);
  }, [loadTasks, loadRuns]);

  useEffect(() => {
    if (!hasRunning) return;
    const timer = window.setInterval(() => {
      void refreshSilently();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [hasRunning, refreshSilently]);

  const handleRefresh = () => {
    if (activeTab === 'overview') void loadTasks();
    else if (activeTab === 'custom') setCustomRefreshSignal((n) => n + 1);
    else void loadRuns(query);
  };

  const handleTabChange = (key: string) => {
    const params = routeQuery(location);
    if (key === 'overview' && !initialTaskKey) params.delete('tab');
    else params.set('tab', key);
    const search = params.toString();
    navigate(search ? `/tasks?${search}` : '/tasks');
  };

  const handleTrigger = (task: AdminTaskSummary) => {
    if (triggeringKey !== null || task.running) return;
    setTriggeringKey(task.key);
    void (async () => {
      try {
        await triggerTask(task.key);
        message.success(
          `已提交「${task.label}」手动执行，正在后台运行，可稍后查看执行记录。`,
        );
        // 触发后立即刷新一次，让概览的「执行中」和最新记录马上可见。
        await refreshSilently();
      } catch (error) {
        if (error instanceof AdminApiError && error.status === 409) {
          message.warning('任务正在执行中，请等待本次结束');
        } else {
          message.error(describeAdminError(error));
        }
        // 409 时刷新一次，把「执行中」状态同步到按钮上。
        await refreshSilently();
      } finally {
        setTriggeringKey(null);
      }
    })();
  };

  const taskOptions = useMemo(() => {
    const labels = new Map(
      FALLBACK_TASK_OPTIONS.map(({ value, label }) => [value, label]),
    );
    for (const task of tasks) labels.set(task.key, task.label);
    return Array.from(labels, ([value, label]) => ({ value, label }));
  }, [tasks]);

  const taskColumns: TableColumnsType<AdminTaskSummary> = [
    {
      title: '任务',
      key: 'task',
      width: '14%',
      render: (_, task) => (
        <Flex vertical gap={2}>
          <Typography.Text strong title={task.description}>
            {task.label}
          </Typography.Text>
          <Typography.Text type="secondary" className="tasks-meta">
            {task.key}
          </Typography.Text>
        </Flex>
      ),
    },
    {
      title: '自动调度',
      key: 'enabled',
      width: '9%',
      render: (_, task) => {
        if (task.enabled) return <Tag color="success">启用</Tag>;
        if (task.scheduleEnabled) return <Tag color="warning">未就绪</Tag>;
        return <Tag>停用</Tag>;
      },
    },
    {
      title: '执行计划',
      key: 'schedule',
      width: '16%',
      render: (_, task) => (
        <Flex vertical gap={2}>
          <Typography.Text>
            {task.schedulePlan
              ? describeSchedulePlan(task.schedulePlan)
              : '自定义计划'}
          </Typography.Text>
          {task.timezone && task.timezone !== serverTimezone && (
            <Typography.Text type="secondary" className="tasks-meta">
              原计划时区 · {task.timezone}
            </Typography.Text>
          )}
        </Flex>
      ),
    },
    {
      title: '下次自动执行',
      key: 'nextRun',
      width: '15%',
      render: (_, task) => (
        <NextRunText task={task} serverTimezone={serverTimezone} />
      ),
    },
    {
      title: '消息推送',
      key: 'notifications',
      width: '14%',
      render: (_, task) => {
        const desc = describeTaskNotifications(task.notifications);
        if (!desc.enabled) {
          return <Typography.Text type="secondary">不推送</Typography.Text>;
        }
        return (
          <Flex vertical gap={2}>
            <Space size={4} wrap>
              {task.notifications?.onSuccess && (
                <Tag color="success" style={{ marginInlineEnd: 0 }}>
                  成功
                </Tag>
              )}
              {task.notifications?.onFailure && (
                <Tag color="error" style={{ marginInlineEnd: 0 }}>
                  失败
                </Tag>
              )}
              {task.notifications?.includeManual && (
                <Tag color="geekblue" style={{ marginInlineEnd: 0 }}>
                  含手动
                </Tag>
              )}
            </Space>
            <Typography.Text type="secondary" className="tasks-meta">
              {desc.channelsText}
            </Typography.Text>
          </Flex>
        );
      },
    },
    {
      title: '最近执行',
      dataIndex: 'lastRun',
      width: '17%',
      render: (run: AdminTaskSummary['lastRun']) =>
        run ? (
          <Flex vertical gap={2}>
            <Space size={4} wrap>
              <RunStatusTag status={run.status} />
              <TriggerTag trigger={run.trigger} />
              {run.durationMs !== undefined && (
                <Typography.Text type="secondary" className="tasks-meta">
                  {formatDuration(run.durationMs)}
                </Typography.Text>
              )}
            </Space>
            <Typography.Text type="secondary" className="tasks-meta">
              {formatDateTime(run.startedAt, serverTimezone)}
            </Typography.Text>
          </Flex>
        ) : (
          <Typography.Text type="secondary">暂无记录</Typography.Text>
        ),
    },
    {
      title: '操作',
      key: 'action',
      width: '15%',
      align: 'right',
      fixed: 'end',
      render: (_, task) => (
        <Space size={6}>
          <Tooltip title="设置执行计划与消息推送">
            <Button
              type="text"
              size="small"
              icon={<SettingOutlined />}
              aria-label={`配置${task.label}调度`}
              onClick={() => setEditingSchedule(task)}
            />
          </Tooltip>
          <TaskTrigger
            task={task}
            submitting={triggeringKey === task.key}
            disabled={triggeringKey !== null && triggeringKey !== task.key}
            onTrigger={() => handleTrigger(task)}
          />
        </Space>
      ),
    },
  ];

  const runsColumns: TableColumnsType<AdminTaskRun> = [
    {
      title: '任务',
      dataIndex: 'taskLabel',
      render: (label: string, run) => (
        <Space size={6} wrap>
          <Typography.Text strong>{label}</Typography.Text>
          <Typography.Text type="secondary" style={{ fontSize: 11 }}>
            {run.taskKey}
          </Typography.Text>
        </Space>
      ),
    },
    {
      title: '触发方式',
      dataIndex: 'trigger',
      width: 110,
      render: (trigger: AdminTaskRun['trigger']) => (
        <TriggerTag trigger={trigger} />
      ),
    },
    {
      title: '状态',
      dataIndex: 'status',
      width: 110,
      render: (status: AdminTaskRunStatus) => <RunStatusTag status={status} />,
    },
    {
      title: '开始时间',
      dataIndex: 'startedAt',
      width: 190,
      render: (startedAt: string) => formatDateTime(startedAt, serverTimezone),
    },
    {
      title: '耗时',
      dataIndex: 'durationMs',
      width: 120,
      render: (durationMs: number | undefined) => formatDuration(durationMs),
    },
    {
      title: '触发人',
      dataIndex: 'actor',
      width: 120,
      render: (actor: string | undefined) => actor ?? '—',
    },
    {
      title: '操作',
      key: 'action',
      width: 90,
      render: (_, run) => (
        <Button type="link" size="small" onClick={() => setDetailRun(run)}>
          详情
        </Button>
      ),
    },
  ];

  const handlePaginationChange = (page: number, pageSize: number) => {
    setQuery((previous) => ({
      ...previous,
      page: pageSize !== previous.limit ? 1 : page,
      limit: pageSize,
    }));
  };

  const overview = (
    <Flex vertical gap={12}>
      {tasksError && (
        <Alert
          type="error"
          showIcon
          title="任务概览加载失败"
          description={tasksError}
          action={
            <Button size="small" onClick={() => void loadTasks()}>
              重试
            </Button>
          }
        />
      )}
      <Card styles={{ body: { padding: 0 } }}>
        <Table<AdminTaskSummary>
          rowKey="key"
          columns={taskColumns}
          dataSource={tasks}
          loading={tasksLoading}
          size="small"
          scroll={{ x: 900 }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="暂无任务"
              />
            ),
          }}
          pagination={false}
        />
      </Card>
    </Flex>
  );

  const history = (
    <Flex vertical gap={12}>
      <Flex align="center" justify="space-between" gap={8} wrap>
        <Flex gap={8} wrap>
          <Select<AdminTaskKey>
            aria-label="按任务筛选记录"
            allowClear
            placeholder="全部任务"
            style={{ width: 152 }}
            value={query.taskKey}
            options={taskOptions}
            onChange={(taskKey) =>
              setQuery((previous) => ({ ...previous, page: 1, taskKey }))
            }
          />
          <Select<AdminTaskRunStatus>
            aria-label="按状态筛选记录"
            allowClear
            placeholder="全部状态"
            style={{ width: 120 }}
            value={query.status}
            options={STATUS_OPTIONS}
            onChange={(status) =>
              setQuery((previous) => ({ ...previous, page: 1, status }))
            }
          />
          <Select<AdminTaskRunTrigger>
            aria-label="按触发方式筛选记录"
            allowClear
            placeholder="全部触发方式"
            style={{ width: 152 }}
            value={query.trigger}
            options={TRIGGER_OPTIONS}
            onChange={(trigger) =>
              setQuery((previous) => ({ ...previous, page: 1, trigger }))
            }
          />
        </Flex>
        <Typography.Text type="secondary" className="tasks-meta">
          保留最近 30 天
        </Typography.Text>
      </Flex>
      {runsError && (
        <Alert
          type="error"
          showIcon
          title="执行记录加载失败"
          description={runsError}
          action={
            <Button size="small" onClick={() => void loadRuns(query)}>
              重试
            </Button>
          }
        />
      )}
      <Card styles={{ body: { padding: 0 } }}>
        <Table<AdminTaskRun>
          rowKey="id"
          columns={runsColumns}
          dataSource={runs}
          loading={runsLoading}
          size="small"
          scroll={{ x: 900 }}
          styles={{ pagination: { root: { paddingInline: 12 } } }}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  query.trigger === 'cron' ? '暂无自动执行记录' : '暂无执行记录'
                }
              />
            ),
          }}
          pagination={{
            current: query.page,
            pageSize: query.limit,
            total: runsTotal,
            showSizeChanger: true,
            pageSizeOptions: PAGE_SIZE_OPTIONS,
            showTotal: (total) => `共 ${total} 条`,
            onChange: handlePaginationChange,
          }}
        />
      </Card>
    </Flex>
  );

  return (
    <Flex vertical gap={8} className="tasks-page">
      <Flex align="center" gap={12} wrap>
        <Typography.Title level={4} style={{ margin: 0 }}>
          定时任务
        </Typography.Title>
        {serverTimezone && (
          <Typography.Text type="secondary" className="tasks-meta">
            服务器时间 · {serverTimezone}
          </Typography.Text>
        )}
        {hasRunning && (
          <Tag color="processing" icon={<SyncOutlined spin />}>
            自动刷新中
          </Tag>
        )}
      </Flex>
      <Tabs
        activeKey={activeTab}
        onChange={handleTabChange}
        destroyOnHidden
        styles={{ header: { marginBottom: 12 } }}
        tabBarExtraContent={
          <Button
            size="small"
            icon={<ReloadOutlined />}
            loading={
              activeTab === 'overview'
                ? tasksLoading
                : activeTab === 'runs'
                  ? runsLoading
                  : false
            }
            onClick={handleRefresh}
          >
            刷新
          </Button>
        }
        items={[
          { key: 'overview', label: '系统任务', children: overview },
          {
            key: 'custom',
            label: '自定义任务',
            children: <CustomTasksPanel refreshSignal={customRefreshSignal} />,
          },
          { key: 'runs', label: '执行记录', children: history },
        ]}
      />

      {editingSchedule && serverTimezone && (
        <TaskScheduleEditor
          task={editingSchedule}
          serverTimezone={serverTimezone}
          notificationChannels={notificationChannels}
          onClose={() => setEditingSchedule(null)}
          onSaved={() => {
            setEditingSchedule(null);
            message.success('调度与消息推送配置已保存');
            void loadTasks();
          }}
          onConflict={() => void loadTasks()}
        />
      )}

      <Modal
        title={detailRun ? `执行详情 · ${detailRun.taskLabel}` : '执行详情'}
        open={detailRun !== null}
        width={760}
        onCancel={() => setDetailRun(null)}
        footer={<Button onClick={() => setDetailRun(null)}>关闭</Button>}
      >
        {detailRun && (
          <RunDetail run={detailRun} serverTimezone={serverTimezone} />
        )}
      </Modal>
    </Flex>
  );
}
