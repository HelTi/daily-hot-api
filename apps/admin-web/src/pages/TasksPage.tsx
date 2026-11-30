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
  Col,
  Descriptions,
  Empty,
  Flex,
  Modal,
  Popconfirm,
  Row,
  Select,
  Skeleton,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { TableColumnsType } from 'antd';
import {
  ReloadOutlined,
  SyncOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type {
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
import {
  formatDateTime,
  formatDuration,
  formatRelativeToNow,
} from '../utils/format';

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
  { value: 'cron', label: 'Cron 自动' },
  { value: 'manual', label: '手动' },
];

/** 任务列表接口未返回前先用注册表兜底，保证筛选框可用。 */
const FALLBACK_TASK_OPTIONS: { value: AdminTaskKey; label: string }[] = [
  { value: 'hot-data-fetch', label: '热榜抓取' },
  { value: 'daily-brief', label: '每日简报' },
  { value: 'news-brief', label: '新闻简报' },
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
    <Tag>Cron</Tag>
  );
}

/** 单次执行的详情：summary 用格式化 JSON 展示，失败时同时展示 error。 */
function RunDetail({ run }: { run: AdminTaskRun }) {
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
            children: formatDateTime(run.startedAt),
          },
          {
            key: 'finishedAt',
            label: '结束时间',
            children: run.finishedAt ? formatDateTime(run.finishedAt) : '—',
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

/**
 * 「下次自动执行」的展示：
 * - 任务停用：明确说明不会自动执行（不再显示可能引起误解的时间）；
 * - 表达式非法/暂无计划：显示 —
 * - 正常：绝对时间 + 相对剩余时间。
 */
function NextRunText({ task }: { task: AdminTaskSummary }) {
  if (!task.enabled) {
    return (
      <Typography.Text type="secondary">已停用，不会自动执行</Typography.Text>
    );
  }
  if (!task.nextRunAt) return <>—</>;
  const relative = formatRelativeToNow(task.nextRunAt);
  return (
    <>
      {formatDateTime(task.nextRunAt)}
      {relative ? `（${relative}）` : ''}
    </>
  );
}

interface TaskCardProps {
  task: AdminTaskSummary;
  /** 当前任务的手动触发请求正在提交。 */
  submitting: boolean;
  /** 其他任务正在提交时，避免重复点按。 */
  triggerDisabled: boolean;
  onTrigger: () => void;
}

function TaskCard({
  task,
  submitting,
  triggerDisabled,
  onTrigger,
}: TaskCardProps) {
  const running = task.running || submitting;

  return (
    <Card
      style={{ height: '100%' }}
      title={
        <Space size={8} wrap>
          <Typography.Text strong>{task.label}</Typography.Text>
          <Tag style={{ fontFamily: 'ui-monospace, monospace' }}>
            {task.key}
          </Tag>
        </Space>
      }
      extra={
        <Space size={4} wrap>
          {task.running && (
            <Tag color="processing" icon={<SyncOutlined spin />}>
              执行中
            </Tag>
          )}
          <Tag color={task.enabled ? 'green' : 'default'}>
            {task.enabled ? '启用' : '停用'}
          </Tag>
        </Space>
      }
    >
      <Flex vertical gap={12} style={{ height: '100%' }}>
        <Typography.Paragraph
          type="secondary"
          style={{ margin: 0, minHeight: 44 }}
        >
          {task.description}
        </Typography.Paragraph>

        <Flex vertical gap={2}>
          <Typography.Text type="secondary">
            Cron 表达式：
            <Typography.Text code>{task.cronExpression ?? '—'}</Typography.Text>
          </Typography.Text>
          <Typography.Text type="secondary">
            时区：{task.timezone ?? '进程时区'}
          </Typography.Text>
          <Typography.Text type="secondary">
            下次自动执行：
            <NextRunText task={task} />
          </Typography.Text>
        </Flex>

        <Flex vertical gap={4}>
          <Typography.Text type="secondary">上次执行</Typography.Text>
          {task.lastRun ? (
            <Space size={8} wrap>
              <RunStatusTag status={task.lastRun.status} />
              <TriggerTag trigger={task.lastRun.trigger} />
              <Typography.Text>
                {formatDateTime(task.lastRun.startedAt)}
              </Typography.Text>
              <Typography.Text type="secondary">
                耗时 {formatDuration(task.lastRun.durationMs)}
              </Typography.Text>
            </Space>
          ) : (
            <Typography.Text type="secondary">暂无执行记录</Typography.Text>
          )}
        </Flex>

        <Flex justify="flex-end" style={{ marginTop: 'auto' }}>
          <Popconfirm
            title={`触发「${task.label}」`}
            description="会立即真实执行该任务，与 Cron 自动调度共用同一把执行锁；执行期间无法再次触发。确定现在执行吗？"
            okText="立即执行"
            cancelText="取消"
            disabled={running || triggerDisabled}
            onConfirm={onTrigger}
          >
            <Button
              type="primary"
              ghost
              icon={running ? undefined : <ThunderboltOutlined />}
              loading={running}
              disabled={running || triggerDisabled}
            >
              {task.running ? '执行中…' : submitting ? '提交中…' : '手动触发'}
            </Button>
          </Popconfirm>
        </Flex>
      </Flex>
    </Card>
  );
}

export function TasksPage({
  initialTaskKey,
}: {
  initialTaskKey?: AdminTaskKey;
}) {
  const { message } = AntdApp.useApp();

  const [tasks, setTasks] = useState<AdminTaskSummary[]>([]);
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
  const [refreshing, setRefreshing] = useState(false);
  const [detailRun, setDetailRun] = useState<AdminTaskRun | null>(null);

  const loadTasks = useCallback(async (silent = false) => {
    if (!silent) setTasksLoading(true);
    try {
      const response = await getTasks();
      setTasks(response.tasks);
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
        const response = await getTaskRuns({
          page: nextQuery.page,
          limit: nextQuery.limit,
          ...(nextQuery.taskKey ? { taskKey: nextQuery.taskKey } : {}),
          ...(nextQuery.status ? { status: nextQuery.status } : {}),
          ...(nextQuery.trigger ? { trigger: nextQuery.trigger } : {}),
        });
        setRuns(response.items);
        setRunsTotal(response.total);
        setRunsError(null);
      } catch (error) {
        if (!silent) setRunsError(describeAdminError(error));
      } finally {
        if (!silent) setRunsLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  useEffect(() => {
    void loadRuns(query);
  }, [loadRuns, query]);

  /** 任一任务 running、或当前页记录里有 running 时保持轮询。 */
  const hasRunning =
    triggeringKey !== null ||
    tasks.some((task) => task.running) ||
    runs.some((run) => run.status === 'running');

  const refreshSilently = useCallback(async () => {
    const [tasksResult, runsResult] = await Promise.allSettled([
      getTasks(),
      getTaskRuns(queryRef.current),
    ]);
    if (tasksResult.status === 'fulfilled') {
      setTasks(tasksResult.value.tasks);
      setTasksError(null);
    }
    if (runsResult.status === 'fulfilled') {
      setRuns(runsResult.value.items);
      setRunsTotal(runsResult.value.total);
      setRunsError(null);
    }
  }, []);

  useEffect(() => {
    if (!hasRunning) return;
    const timer = window.setInterval(() => {
      void refreshSilently();
    }, 5000);
    return () => window.clearInterval(timer);
  }, [hasRunning, refreshSilently]);

  const handleRefresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    void (async () => {
      await Promise.all([loadTasks(), loadRuns(queryRef.current)]);
      setRefreshing(false);
    })();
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
        await Promise.all([loadTasks(true), loadRuns(queryRef.current, true)]);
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

  const taskOptions = useMemo(
    () =>
      tasks.length > 0
        ? tasks.map((task) => ({ value: task.key, label: task.label }))
        : FALLBACK_TASK_OPTIONS,
    [tasks],
  );

  const columns: TableColumnsType<AdminTaskRun> = [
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
      render: (startedAt: string) => formatDateTime(startedAt),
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

  /**
   * 自动执行记录从任务中心上线后才开始产生，筛选 cron 且为空时容易误以为功能坏了，
   * 这里换成解释性文案，而不是通用的「暂无执行记录」。
   */
  const emptyText =
    query.trigger === 'cron' ? (
      <Empty
        description={
          <Flex vertical gap={4} align="center">
            <Typography.Text strong>没有自动执行记录</Typography.Text>
            <Typography.Text
              type="secondary"
              style={{ maxWidth: 480, textAlign: 'center' }}
            >
              自动执行记录从本功能上线后开始产生；任务停用或还没到「下次自动执行」时间时不会出现自动记录。
            </Typography.Text>
          </Flex>
        }
      />
    ) : (
      <Empty description="暂无执行记录" />
    );

  return (
    <Flex vertical gap={16}>
      <Flex justify="space-between" align="flex-start" gap={16} wrap>
        <div style={{ minWidth: 280, flex: '1 1 560px' }}>
          <Space size={[8, 8]} wrap align="center">
            <Typography.Title level={4} style={{ margin: 0 }}>
              定时任务
            </Typography.Title>
            <Tag color="blue">{tasks.length > 0 ? tasks.length : 3} 个任务</Tag>
            {hasRunning && (
              <Tag color="processing" icon={<SyncOutlined spin />}>
                自动刷新中
              </Tag>
            )}
          </Space>
          <Typography.Paragraph
            type="secondary"
            style={{ margin: '8px 0 0', maxWidth: 860 }}
          >
            {
              '热榜抓取、每日简报、新闻简报共三个任务。Cron 自动调度与手动触发共用同一把执行锁，执行记录保留 30 天。'
            }
            {
              '自动执行记录从本功能上线后开始产生；任务停用或未到下次执行时间时不会出现自动记录。'
            }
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

      {tasksError && (
        <Alert
          type="error"
          showIcon
          message="任务概览加载失败"
          description={tasksError}
          action={
            <Button size="small" onClick={() => void loadTasks()}>
              重试
            </Button>
          }
        />
      )}

      {tasksLoading && tasks.length === 0 ? (
        <Row gutter={[16, 16]}>
          {[0, 1, 2].map((index) => (
            <Col xs={24} md={12} xl={8} key={index}>
              <Card>
                <Skeleton active paragraph={{ rows: 4 }} />
              </Card>
            </Col>
          ))}
        </Row>
      ) : tasks.length === 0 ? (
        <Card>
          <Empty description="暂无任务" />
        </Card>
      ) : (
        <Row gutter={[16, 16]}>
          {tasks.map((task) => (
            <Col xs={24} md={12} xl={8} key={task.key}>
              <TaskCard
                task={task}
                submitting={triggeringKey === task.key}
                triggerDisabled={
                  triggeringKey !== null && triggeringKey !== task.key
                }
                onTrigger={() => handleTrigger(task)}
              />
            </Col>
          ))}
        </Row>
      )}

      <Card
        title="执行记录"
        extra={
          <Space wrap>
            <Select<AdminTaskKey>
              allowClear
              placeholder="全部任务"
              style={{ width: 160 }}
              value={query.taskKey}
              options={taskOptions}
              onChange={(value) =>
                setQuery((previous) => ({
                  ...previous,
                  page: 1,
                  taskKey: value,
                }))
              }
            />
            <Select<AdminTaskRunStatus>
              allowClear
              placeholder="全部状态"
              style={{ width: 140 }}
              value={query.status}
              options={STATUS_OPTIONS}
              onChange={(value) =>
                setQuery((previous) => ({
                  ...previous,
                  page: 1,
                  status: value,
                }))
              }
            />
            <Select<AdminTaskRunTrigger>
              allowClear
              placeholder="全部触发方式"
              style={{ width: 160 }}
              value={query.trigger}
              options={TRIGGER_OPTIONS}
              onChange={(value) =>
                setQuery((previous) => ({
                  ...previous,
                  page: 1,
                  trigger: value,
                }))
              }
            />
            <Button
              icon={<ReloadOutlined />}
              disabled={runsLoading}
              onClick={() => void loadRuns(query)}
            >
              刷新记录
            </Button>
          </Space>
        }
      >
        {runsError && (
          <Alert
            type="error"
            showIcon
            message="执行记录加载失败"
            description={runsError}
            style={{ marginBottom: 16 }}
            action={
              <Button size="small" onClick={() => void loadRuns(query)}>
                重试
              </Button>
            }
          />
        )}
        <Table<AdminTaskRun>
          rowKey="id"
          columns={columns}
          dataSource={runs}
          loading={runsLoading}
          size="middle"
          scroll={{ x: 900 }}
          locale={{ emptyText }}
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

      <Modal
        title={detailRun ? `执行详情 · ${detailRun.taskLabel}` : '执行详情'}
        open={detailRun !== null}
        width={760}
        onCancel={() => setDetailRun(null)}
        footer={<Button onClick={() => setDetailRun(null)}>关闭</Button>}
      >
        {detailRun && <RunDetail run={detailRun} />}
      </Modal>
    </Flex>
  );
}
