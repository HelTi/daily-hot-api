import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import {
  Alert,
  Button,
  Card,
  Dropdown,
  Flex,
  Popover,
  Segmented,
  Skeleton,
  Space,
  Spin,
  Tag,
  Tooltip,
  Typography,
  type MenuProps,
} from 'antd';
import {
  ArrowRightOutlined,
  CheckCircleFilled,
  CloseCircleOutlined,
  CompassOutlined,
  DownOutlined,
  ExportOutlined,
  HistoryOutlined,
  ReloadOutlined,
  SyncOutlined,
  ThunderboltOutlined,
  WarningFilled,
} from '@ant-design/icons';
import type {
  AdminDashboardResponse,
  DashboardAttentionItem,
  DashboardDailyBriefSnapshot,
  DashboardIngestionRange,
  DashboardIngestionResponse,
  DashboardNewsBriefCategorySnapshot,
  DashboardWorkflowItemSnapshot,
} from '@contracts';
import {
  describeAdminError,
  getDashboard,
  getDashboardIngestion,
} from '../../api/admin';
import { ErrorState } from '../../components/Feedback';
import { useSession } from '../../hooks/useSession';
import { navigate } from '../../router';
import {
  formatDateTime,
  formatDuration,
  formatRelativeToNow,
} from '../../utils/format';
import { describeSchedulePlan } from '../tasks/TaskSchedulePicker';
import {
  workflowDetailPath,
  WORKFLOWS_NEW_PATH,
  WORKFLOWS_PATH,
} from '../workflows/navigation';
import { HairlineMeter } from './components/HairlineMeter';
import { HeartbeatStrip } from './components/HeartbeatStrip';
import { IngestionPulseChart } from './components/IngestionPulseChart';
import { Sparkline } from './components/Sparkline';
import {
  formatCompactCount,
  formatDeltaPercent,
  formatIntegerCount,
  formatMegabytes,
  formatPastRelative,
  formatUptime,
  formatUsd,
} from './dashboardHelpers';

const POLL_RUNNING_MS = 10_000;
const POLL_IDLE_MS = 60_000;
const VISIBILITY_REFETCH_THRESHOLD_MS = 15_000;
const DEFAULT_ATTENTION_VISIBLE = 4;

const BRIEF_STATUS_META: Record<
  DashboardDailyBriefSnapshot['status'],
  { color: 'success' | 'processing' | 'error' | 'default'; label: string }
> = {
  success: { color: 'success', label: '已出刊' },
  generating: { color: 'processing', label: '生成中' },
  failed: { color: 'error', label: '失败' },
  missing: { color: 'default', label: '待调度' },
};

const WORKFLOW_RUN_META: Record<
  string,
  {
    color: 'success' | 'processing' | 'error' | 'warning' | 'default';
    label: string;
  }
> = {
  published: { color: 'success', label: '已出刊' },
  empty: { color: 'default', label: '无新增' },
  no_change: { color: 'default', label: '无变化' },
  running: { color: 'processing', label: '执行中' },
  queued: { color: 'processing', label: '排队中' },
  failed: { color: 'error', label: '失败' },
  budget_exhausted: { color: 'error', label: '额度耗尽' },
  retry_wait: { color: 'warning', label: '等待重试' },
};

function onCardActivate(
  action: () => void,
  event: KeyboardEvent<HTMLElement>,
): void {
  if (event.key === 'Enter' || event.key === ' ') {
    event.preventDefault();
    action();
  }
}

function formatClockTime(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone,
  }).format(date);
}

function DashboardSkeleton() {
  return (
    <Flex vertical gap={16} className="dashboard-page">
      <Flex justify="space-between" align="center" gap={12} wrap>
        <Skeleton.Input active style={{ width: 320, height: 28 }} />
        <Skeleton.Input active style={{ width: 200, height: 28 }} />
      </Flex>
      <div className="dashboard-kpi-grid">
        {[0, 1, 2, 3].map((idx) => (
          <Card key={idx} className="dashboard-card">
            <Skeleton active paragraph={{ rows: 2 }} title={{ width: '50%' }} />
          </Card>
        ))}
      </div>
      <div className="dashboard-main-grid">
        <Flex vertical gap={16} className="dashboard-main-primary">
          <Card className="dashboard-card">
            <Skeleton active paragraph={{ rows: 4 }} />
          </Card>
          <Card className="dashboard-card">
            <Skeleton active paragraph={{ rows: 4 }} />
          </Card>
        </Flex>
        <Flex vertical gap={16} className="dashboard-main-secondary">
          <Card className="dashboard-card">
            <Skeleton active paragraph={{ rows: 6 }} />
          </Card>
        </Flex>
      </div>
    </Flex>
  );
}

function AttentionPanel({
  items,
}: {
  items: readonly DashboardAttentionItem[];
}) {
  const [expanded, setExpanded] = useState(false);

  if (items.length === 0) return null;

  const hasOverflow = items.length > DEFAULT_ATTENTION_VISIBLE;
  const visibleItems = expanded
    ? items
    : items.slice(0, DEFAULT_ATTENTION_VISIBLE);

  return (
    <Card
      size="small"
      className="dashboard-card dashboard-attention-card"
      title={
        <Flex align="center" justify="space-between" gap={8}>
          <Space size={8}>
            <WarningFilled style={{ color: '#d97706' }} />
            <span>待处理事项（{items.length}）</span>
          </Space>
          {hasOverflow && (
            <Button
              type="link"
              size="small"
              onClick={() => setExpanded((value) => !value)}
            >
              {expanded ? '收起' : `展开全部（${items.length}）`}
            </Button>
          )}
        </Flex>
      }
    >
      <div className="dashboard-attention-list">
        {visibleItems.map((item) => (
          <div
            key={item.id}
            className={`dashboard-attention-item is-${item.level}`}
          >
            <div className="dashboard-attention-body">
              <Flex align="center" gap={8} wrap>
                <Tag
                  color={item.level === 'blocking' ? 'error' : 'warning'}
                  style={{ margin: 0 }}
                >
                  {item.level === 'blocking' ? '阻塞' : '提醒'}
                </Tag>
                <Typography.Text strong>{item.title}</Typography.Text>
                {item.occurredAt && (
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {formatPastRelative(item.occurredAt)}
                  </Typography.Text>
                )}
              </Flex>
              <Typography.Text
                type="secondary"
                style={{ fontSize: 13 }}
                className="dashboard-attention-detail"
              >
                {item.detail}
              </Typography.Text>
            </div>
            <Button
              size="small"
              type={item.level === 'blocking' ? 'primary' : 'default'}
              ghost={item.level === 'blocking'}
              icon={<ArrowRightOutlined />}
              iconPlacement="end"
              onClick={() => navigate(item.actionRoute)}
            >
              {item.actionLabel}
            </Button>
          </div>
        ))}
      </div>
    </Card>
  );
}

function NewsCategoryPill({
  item,
  timeZone,
}: {
  item: DashboardNewsBriefCategorySnapshot;
  timeZone?: string;
}) {
  const statusMeta = BRIEF_STATUS_META[item.status];
  const popoverContent = (
    <Flex vertical gap={4} style={{ maxWidth: 260 }}>
      <Flex align="center" justify="space-between" gap={8}>
        <Typography.Text strong>{item.label}</Typography.Text>
        <Tag color={statusMeta.color} style={{ margin: 0 }}>
          {statusMeta.label}
        </Tag>
      </Flex>
      {item.title && (
        <Typography.Text style={{ fontSize: 12 }}>{item.title}</Typography.Text>
      )}
      {item.updatedAt && (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          更新于 {formatDateTime(item.updatedAt, timeZone)}
        </Typography.Text>
      )}
      {item.error && (
        <Typography.Text type="danger" style={{ fontSize: 12 }}>
          {item.error}
        </Typography.Text>
      )}
      {!item.title && !item.error && item.status === 'missing' && (
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          今日该板块尚未产生记录
        </Typography.Text>
      )}
    </Flex>
  );

  return (
    <Popover content={popoverContent} trigger={['hover', 'focus']}>
      <span tabIndex={0} className={`dashboard-news-pill is-${item.status}`}>
        <span
          className={`dashboard-dot is-${item.status}`}
          aria-hidden="true"
        />
        <span className="dashboard-news-pill-label">{item.label}</span>
        <span className="dashboard-news-pill-meta">
          {item.status === 'success'
            ? `${item.itemCount} 条`
            : statusMeta.label}
        </span>
      </span>
    </Popover>
  );
}

function WorkflowSummaryRow({ wf }: { wf: DashboardWorkflowItemSnapshot }) {
  const runMeta = wf.latestRunState
    ? (WORKFLOW_RUN_META[wf.latestRunState] ?? {
        color: 'default' as const,
        label: wf.latestRunState,
      })
    : { color: 'default' as const, label: '未执行' };
  const refTime = wf.latestIssueAsOf ?? wf.latestRunAt;

  return (
    <div
      className="dashboard-workflow-row"
      role="button"
      tabIndex={0}
      onClick={() => navigate(workflowDetailPath(wf.id))}
      onKeyDown={(e) =>
        onCardActivate(() => navigate(workflowDetailPath(wf.id)), e)
      }
    >
      <Flex align="center" gap={8} wrap style={{ minWidth: 0 }}>
        {wf.attentionLevel === 'blocking' && (
          <Tag color="error" style={{ margin: 0 }}>
            阻塞
          </Tag>
        )}
        {wf.attentionLevel === 'notice' && (
          <Tag color="warning" style={{ margin: 0 }}>
            提示
          </Tag>
        )}
        <Typography.Text strong ellipsis>
          {wf.name}
        </Typography.Text>
        {wf.activeMajor !== null && (
          <Tag style={{ margin: 0 }}>v{wf.activeMajor}</Tag>
        )}
      </Flex>

      <Flex align="center" gap={10} wrap>
        <Tag color={runMeta.color} style={{ margin: 0 }}>
          {runMeta.label}
        </Tag>
        {refTime && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {formatPastRelative(refTime)}
          </Typography.Text>
        )}
        {wf.visible && wf.deliveryMode === 'reader_and_api' && (
          <Button
            type="link"
            size="small"
            icon={<ExportOutlined />}
            href={`/feeds/${encodeURIComponent(wf.slug)}`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => event.stopPropagation()}
            style={{ paddingInline: 4 }}
          >
            阅读页
          </Button>
        )}
        <ArrowRightOutlined className="dashboard-row-arrow" aria-hidden />
      </Flex>
    </div>
  );
}

export function DashboardPage() {
  const { session } = useSession();
  const [data, setData] = useState<AdminDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [silentRefreshError, setSilentRefreshError] = useState<string | null>(
    null,
  );
  const [compactHeartbeat, setCompactHeartbeat] = useState(false);
  const [ingestionRange, setIngestionRange] =
    useState<DashboardIngestionRange>('24h');
  const [ingestionOverride, setIngestionOverride] =
    useState<DashboardIngestionResponse | null>(null);
  const [ingestionLoading, setIngestionLoading] = useState(false);
  const [sourceTab, setSourceTab] = useState<'top' | 'stale'>('top');

  const contentBoardRef = useRef<HTMLDivElement | null>(null);
  const ingestionCardRef = useRef<HTMLDivElement | null>(null);
  const ingestionRangeRef = useRef<DashboardIngestionRange>('24h');
  const lastFetchedAtRef = useRef<number>(0);
  const inFlightRef = useRef<boolean>(false);

  const fetchSnapshot = useCallback(
    async (opts?: { manual?: boolean; silent?: boolean }) => {
      if (inFlightRef.current && !opts?.manual) return;
      inFlightRef.current = true;
      if (opts?.manual) {
        setRefreshing(true);
      } else if (!opts?.silent) {
        setLoading(true);
      }

      try {
        const activeRange = ingestionRangeRef.current;
        const [res, ingestion7d] = await Promise.all([
          getDashboard({ refresh: opts?.manual }),
          activeRange === '7d'
            ? getDashboardIngestion('7d', { refresh: opts?.manual }).catch(
                () => null,
              )
            : Promise.resolve(null),
        ]);
        setData(res);
        if (activeRange === '7d' && ingestion7d) {
          setIngestionOverride(ingestion7d);
        }
        setLoadError(null);
        setSilentRefreshError(null);
        lastFetchedAtRef.current = Date.now();
      } catch (err) {
        const message = describeAdminError(err);
        if (opts?.silent) {
          setSilentRefreshError(message);
        } else {
          setLoadError(message);
        }
      } finally {
        inFlightRef.current = false;
        setLoading(false);
        setRefreshing(false);
      }
    },
    [],
  );

  const handleIngestionRangeChange = useCallback(
    async (nextRange: DashboardIngestionRange) => {
      ingestionRangeRef.current = nextRange;
      setIngestionRange(nextRange);
      if (nextRange === '24h') {
        setIngestionOverride(null);
        return;
      }
      setIngestionLoading(true);
      try {
        const res = await getDashboardIngestion('7d');
        if (ingestionRangeRef.current === '7d') {
          setIngestionOverride(res);
        }
      } catch {
        // 切换失败时保持现有视图，不打断其它板块
      } finally {
        setIngestionLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void fetchSnapshot();
  }, [fetchSnapshot]);

  // 响应式判断心跳条槽位数（移动端 10 槽，桌面端 14 槽）
  useEffect(() => {
    const query = window.matchMedia('(max-width: 767px)');
    const sync = () => setCompactHeartbeat(query.matches);
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  const hasRunningTask = useMemo(
    () =>
      data?.tasks.items.some((task) => task.running) === true ||
      (data?.kpi.taskReliability24h.runningCount ?? 0) > 0,
    [data],
  );

  // 自适应静默轮询 + 页面可见性暂停/切回补拉
  useEffect(() => {
    if (!data) return;

    const intervalMs = hasRunningTask ? POLL_RUNNING_MS : POLL_IDLE_MS;
    let timer: number | undefined;

    const scheduleNext = () => {
      if (document.hidden) return;
      timer = window.setInterval(() => {
        if (!document.hidden) {
          void fetchSnapshot({ silent: true });
        }
      }, intervalMs);
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        if (timer !== undefined) {
          window.clearInterval(timer);
          timer = undefined;
        }
        return;
      }
      if (
        Date.now() - lastFetchedAtRef.current >
        VISIBILITY_REFETCH_THRESHOLD_MS
      ) {
        void fetchSnapshot({ silent: true });
      }
      if (timer === undefined) {
        scheduleNext();
      }
    };

    scheduleNext();
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      if (timer !== undefined) window.clearInterval(timer);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [data, hasRunningTask, fetchSnapshot]);

  const quickNavMenu: MenuProps = useMemo(() => {
    const items: NonNullable<MenuProps['items']> = [
      { key: '/tasks', label: '定时任务中心' },
      { key: '/hot-history', label: '热点历史检索' },
      { key: '/settings', label: '运行时配置' },
      { key: '/deployment', label: '部署配置' },
    ];
    if (session?.workflowsEnabled) {
      items.push({ type: 'divider' });
      items.push({ key: WORKFLOWS_NEW_PATH, label: '新建简报栏目' });
    }
    if (session?.xPostsEnabled) {
      items.push({ key: '/x-posts/config', label: 'X 监控配置' });
    }
    return {
      items,
      onClick: ({ key }) => navigate(key),
    };
  }, [session?.workflowsEnabled, session?.xPostsEnabled]);

  if (loading && !data) {
    return <DashboardSkeleton />;
  }

  if (loadError && !data) {
    return (
      <div className="dashboard-page">
        <ErrorState
          title="无法加载系统总览"
          message={loadError}
          onRetry={() => void fetchSnapshot()}
        />
      </div>
    );
  }

  if (!data) return null;

  const { kpi, content, tasks, system, quotas, recentActivity } = data;
  const activeIngestion =
    ingestionRange === '7d' && ingestionOverride
      ? ingestionOverride
      : data.ingestion;
  const deltaText = formatDeltaPercent(kpi.hotItems24h.deltaPercent);
  const dailyBriefMeta = BRIEF_STATUS_META[content.dailyBrief.status];
  const pulseAnimating = data.overallStatus === 'blocking' || hasRunningTask;

  const providerBadges = [
    { label: 'OpenAI', ok: system.providers.openaiConfigured },
    { label: 'Tavily', ok: system.providers.tavilyConfigured },
    { label: 'DeepSeek 搜索', ok: system.providers.deepseekSearchConfigured },
    ...(session?.xPostsEnabled
      ? [{ label: 'SocialData', ok: system.providers.socialDataConfigured }]
      : []),
  ];

  const scrollToContentBoard = () => {
    contentBoardRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  };

  const scrollToIngestionSources = () => {
    setSourceTab(kpi.sourcesHealth.staleCount > 0 ? 'stale' : 'top');
    ingestionCardRef.current?.scrollIntoView({
      behavior: 'smooth',
      block: 'start',
    });
  };

  return (
    <Flex vertical gap={16} className="dashboard-page">
      {/* L0：态势顶栏 */}
      <Flex
        justify="space-between"
        align="center"
        gap={12}
        wrap
        className="dashboard-vital-header"
      >
        <Flex align="center" gap={12} wrap style={{ minWidth: 0 }}>
          <Typography.Title level={4} style={{ margin: 0 }}>
            总览
          </Typography.Title>
          <span className="dashboard-headline-pill">
            <span
              className={`dashboard-vital-dot is-${data.overallStatus}${pulseAnimating ? ' is-pulsing' : ''}`}
              aria-hidden="true"
            />
            <span className="dashboard-headline-text">{data.headline}</span>
          </span>
        </Flex>

        <Space size={8} wrap>
          {silentRefreshError ? (
            <Tooltip title={silentRefreshError}>
              <Button
                type="link"
                size="small"
                style={{ color: '#d97706', paddingInline: 4 }}
                onClick={() => void fetchSnapshot({ manual: true })}
              >
                自动刷新失败，点击重试
              </Button>
            </Tooltip>
          ) : (
            <Tooltip
              title={`服务端时区：${data.serverTimezone}（每 ${hasRunningTask ? '10 秒' : '60 秒'} 自动刷新）`}
            >
              <Typography.Text type="secondary" className="dashboard-freshness">
                更新于 {formatClockTime(data.generatedAt, data.serverTimezone)}
              </Typography.Text>
            </Tooltip>
          )}
          <Button
            icon={<ReloadOutlined />}
            loading={refreshing}
            onClick={() => void fetchSnapshot({ manual: true })}
          >
            刷新
          </Button>
          <Dropdown
            menu={quickNavMenu}
            trigger={['click']}
            placement="bottomRight"
          >
            <Button icon={<CompassOutlined />}>
              前往 <DownOutlined style={{ fontSize: 11 }} />
            </Button>
          </Dropdown>
        </Space>
      </Flex>

      {/* L1：待处理事项（健康时零 DOM 占位） */}
      <AttentionPanel items={data.attention} />

      {/* L2：4 栏核心脉搏 KPI 带 */}
      <div className="dashboard-kpi-grid">
        <div
          className="dashboard-kpi-card is-clickable"
          role="button"
          tabIndex={0}
          onClick={() => navigate('/hot-history')}
          onKeyDown={(e) => onCardActivate(() => navigate('/hot-history'), e)}
        >
          <Flex justify="space-between" align="center">
            <span className="dashboard-kpi-label">近 24h 热榜入库</span>
            <ArrowRightOutlined className="dashboard-row-arrow" aria-hidden />
          </Flex>
          <Flex align="baseline" justify="space-between" gap={8}>
            <div className="dashboard-kpi-value">
              {formatIntegerCount(kpi.hotItems24h.count)}
              <span className="dashboard-kpi-unit">条</span>
            </div>
            <Sparkline values={kpi.hotItems24h.sparkline7d} />
          </Flex>
          <div className="dashboard-kpi-sub">
            {deltaText ? (
              <span
                className={
                  (kpi.hotItems24h.deltaPercent ?? 0) >= 0 ? 'is-up' : 'is-down'
                }
              >
                较前日 {deltaText}
              </span>
            ) : (
              <span>较前日暂无基线</span>
            )}
            <span>· 累计 {formatCompactCount(kpi.hotItems24h.totalCount)}</span>
          </div>
        </div>

        <div
          className="dashboard-kpi-card is-clickable"
          role="button"
          tabIndex={0}
          onClick={scrollToIngestionSources}
          onKeyDown={(e) => onCardActivate(scrollToIngestionSources, e)}
        >
          <Flex justify="space-between" align="center">
            <span className="dashboard-kpi-label">热榜来源活跃度</span>
            <ArrowRightOutlined className="dashboard-row-arrow" aria-hidden />
          </Flex>
          <div className="dashboard-kpi-value">
            {kpi.sourcesHealth.active24h}
            <span className="dashboard-kpi-denom">
              {' '}
              / {kpi.sourcesHealth.enabledCount}
            </span>
          </div>
          <HairlineMeter
            value={kpi.sourcesHealth.active24h}
            max={Math.max(1, kpi.sourcesHealth.enabledCount)}
            label="热榜来源近24小时活跃比例"
          />
          <div className="dashboard-kpi-sub">
            {kpi.sourcesHealth.staleCount > 0 ? (
              <span style={{ color: '#d97706' }}>
                {kpi.sourcesHealth.staleCount} 源滞后
              </span>
            ) : (
              <span>全部启用源正常</span>
            )}
            {kpi.sourcesHealth.disabledCount > 0 && (
              <span>· {kpi.sourcesHealth.disabledCount} 源已禁用</span>
            )}
            {kpi.sourcesHealth.lastFetchAt && (
              <span>· {formatPastRelative(kpi.sourcesHealth.lastFetchAt)}</span>
            )}
          </div>
        </div>

        <div
          className="dashboard-kpi-card is-clickable"
          role="button"
          tabIndex={0}
          onClick={scrollToContentBoard}
          onKeyDown={(e) => onCardActivate(scrollToContentBoard, e)}
        >
          <Flex justify="space-between" align="center">
            <span className="dashboard-kpi-label">今日内容产出</span>
            <ArrowRightOutlined className="dashboard-row-arrow" aria-hidden />
          </Flex>
          <div className="dashboard-kpi-value">
            {kpi.contentToday.delivered}
            <span className="dashboard-kpi-denom">
              {' '}
              / {kpi.contentToday.expected}
            </span>
          </div>
          <div className="dashboard-kpi-sub">{kpi.contentToday.breakdown}</div>
        </div>

        <div
          className="dashboard-kpi-card is-clickable"
          role="button"
          tabIndex={0}
          onClick={() => navigate('/tasks')}
          onKeyDown={(e) => onCardActivate(() => navigate('/tasks'), e)}
        >
          <Flex justify="space-between" align="center">
            <span className="dashboard-kpi-label">调度执行健康度（24h）</span>
            <ArrowRightOutlined className="dashboard-row-arrow" aria-hidden />
          </Flex>
          <div className="dashboard-kpi-value">
            {kpi.taskReliability24h.successRate !== null
              ? `${kpi.taskReliability24h.successRate.toFixed(1)}%`
              : '—'}
            <span className="dashboard-kpi-denom">
              {' '}
              {kpi.taskReliability24h.successCount}/
              {kpi.taskReliability24h.totalCount}
            </span>
          </div>
          <div className="dashboard-kpi-sub">
            {kpi.taskReliability24h.runningCount > 0 ? (
              <Tag color="processing" style={{ margin: 0 }}>
                {kpi.taskReliability24h.runningCount} 项执行中
              </Tag>
            ) : kpi.taskReliability24h.lastFailureAt ? (
              <span>
                最近失败{' '}
                {formatPastRelative(kpi.taskReliability24h.lastFailureAt)}
              </span>
            ) : (
              <span>近 24h 零失败</span>
            )}
          </div>
        </div>
      </div>

      {/* L3：8:4 非对称编辑部双栏 */}
      <div className="dashboard-main-grid">
        {/* 左栏 8fr：业务叙事 */}
        <Flex vertical gap={16} className="dashboard-main-primary">
          {/* 模块 A：今日内容产出板 */}
          <div ref={contentBoardRef}>
            <Card
              className="dashboard-card"
              title="今日内容产出板"
              extra={
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  按各模块配置时区统计
                </Typography.Text>
              }
            >
              {content.status === 'degraded' && (
                <Alert
                  type="warning"
                  showIcon
                  message={content.error ?? '部分内容产线数据暂时无法加载'}
                  style={{ marginBottom: 12 }}
                />
              )}

              <Flex vertical gap={14}>
                {/* 财经每日简报 */}
                <div className="dashboard-content-block">
                  <Flex align="center" justify="space-between" gap={8} wrap>
                    <Space size={8} wrap>
                      <Typography.Text strong>财经每日简报</Typography.Text>
                      <Tag style={{ margin: 0 }}>{content.dailyBrief.date}</Tag>
                      <Tag color={dailyBriefMeta.color} style={{ margin: 0 }}>
                        {dailyBriefMeta.label}
                      </Tag>
                      {content.dailyBrief.topicCount > 0 && (
                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 12 }}
                        >
                          {content.dailyBrief.topicCount} 个主题
                        </Typography.Text>
                      )}
                      {content.dailyBrief.model && (
                        <Typography.Text code style={{ fontSize: 11 }}>
                          {content.dailyBrief.model}
                        </Typography.Text>
                      )}
                    </Space>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {content.dailyBrief.updatedAt
                        ? `更新于 ${formatClockTime(content.dailyBrief.updatedAt, data.serverTimezone)}`
                        : '今日尚未生成'}
                    </Typography.Text>
                  </Flex>
                  {content.dailyBrief.summaryPreview ? (
                    <Typography.Paragraph
                      type="secondary"
                      ellipsis={{
                        rows: 1,
                        tooltip: content.dailyBrief.summaryPreview,
                      }}
                      style={{ margin: '6px 0 0', fontSize: 13 }}
                    >
                      {content.dailyBrief.summaryPreview}
                    </Typography.Paragraph>
                  ) : content.dailyBrief.error ? (
                    <Typography.Text
                      type="danger"
                      style={{ display: 'block', marginTop: 6, fontSize: 12 }}
                    >
                      {content.dailyBrief.error}
                    </Typography.Text>
                  ) : null}
                </div>

                {/* 通用新闻简报 */}
                <div className="dashboard-content-block">
                  <Flex
                    align="center"
                    justify="space-between"
                    gap={8}
                    wrap
                    style={{ marginBottom: 8 }}
                  >
                    <Space size={8}>
                      <Typography.Text strong>通用新闻简报</Typography.Text>
                      <Tag style={{ margin: 0 }}>{content.newsBrief.date}</Tag>
                    </Space>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      悬停胶囊查看板块标题与详情
                    </Typography.Text>
                  </Flex>
                  <div className="dashboard-news-pills">
                    {content.newsBrief.categories.map((cat) => (
                      <NewsCategoryPill
                        key={cat.category}
                        item={cat}
                        timeZone={data.serverTimezone}
                      />
                    ))}
                  </div>
                </div>

                {/* 自定义工作流（仅 workflowsEnabled 时显示） */}
                {content.workflows && (
                  <div className="dashboard-content-block">
                    <Flex
                      align="center"
                      justify="space-between"
                      gap={8}
                      wrap
                      style={{ marginBottom: 8 }}
                    >
                      <Space size={8}>
                        <Typography.Text strong>
                          自定义简报工作流
                        </Typography.Text>
                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 12 }}
                        >
                          已上线 {content.workflows.publishedCount} / 共{' '}
                          {content.workflows.totalCount} 个栏目
                        </Typography.Text>
                      </Space>
                      <Button
                        type="link"
                        size="small"
                        onClick={() => navigate(WORKFLOWS_PATH)}
                        style={{ paddingInline: 0 }}
                      >
                        查看全部 <ArrowRightOutlined />
                      </Button>
                    </Flex>
                    {content.workflows.items.length === 0 ? (
                      <Flex align="center" justify="space-between" wrap gap={8}>
                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 13 }}
                        >
                          尚未创建工作流栏目
                        </Typography.Text>
                        <Button
                          size="small"
                          onClick={() => navigate(WORKFLOWS_NEW_PATH)}
                        >
                          新建简报栏目
                        </Button>
                      </Flex>
                    ) : (
                      <div className="dashboard-workflow-list">
                        {content.workflows.items.map((wf) => (
                          <WorkflowSummaryRow key={wf.id} wf={wf} />
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* X 帖子归档摘要（仅 xPostsEnabled 时显示） */}
                {content.xPosts && (
                  <div className="dashboard-content-block">
                    <Flex align="center" justify="space-between" gap={8} wrap>
                      <Space size={8} wrap>
                        <Typography.Text strong>X 帖子归档</Typography.Text>
                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 13 }}
                        >
                          监控 {content.xPosts.monitoredAccounts} 账号（
                          {content.xPosts.publicAccounts} 公开
                          {content.xPosts.reviewRequiredAccounts > 0
                            ? ` · ${content.xPosts.reviewRequiredAccounts} 待复核`
                            : ''}
                          ）· 今日返回 {content.xPosts.todayReturnedPosts} 贴 ·
                          请求 {content.xPosts.requests}/
                          {content.xPosts.requestLimit}
                        </Typography.Text>
                      </Space>
                      <Button
                        type="link"
                        size="small"
                        onClick={() => navigate('/x-posts')}
                        style={{ paddingInline: 0 }}
                      >
                        浏览帖子 <ArrowRightOutlined />
                      </Button>
                    </Flex>
                  </div>
                )}
              </Flex>
            </Card>
          </div>

          {/* 模块 B：定时任务心跳矩阵 */}
          <Card
            className="dashboard-card"
            title="定时任务心跳矩阵"
            extra={
              <Button
                type="link"
                size="small"
                onClick={() => navigate('/tasks')}
                style={{ paddingInline: 0 }}
              >
                任务中心 <ArrowRightOutlined />
              </Button>
            }
          >
            {tasks.status === 'degraded' && (
              <Alert
                type="warning"
                showIcon
                message={tasks.error ?? '任务记录暂不可用'}
                style={{ marginBottom: 12 }}
              />
            )}

            {tasks.items.length === 0 ? (
              <Typography.Text type="secondary">
                暂无定时任务记录，可前往「定时任务」查看配置。
              </Typography.Text>
            ) : (
              <div className="dashboard-heartbeat-list">
                {tasks.items.map((task) => {
                  const scheduleLabel = !task.scheduleEnabled
                    ? '已停用'
                    : task.schedulePlan
                      ? describeSchedulePlan(task.schedulePlan)
                      : (task.cronExpression ?? '自动调度');
                  const lastRun =
                    task.recentRuns[task.recentRuns.length - 1] ?? null;

                  return (
                    <div
                      key={task.key}
                      className="dashboard-heartbeat-row"
                      role="button"
                      tabIndex={0}
                      onClick={() => navigate(`/tasks?taskKey=${task.key}`)}
                      onKeyDown={(e) =>
                        onCardActivate(
                          () => navigate(`/tasks?taskKey=${task.key}`),
                          e,
                        )
                      }
                    >
                      <div className="dashboard-heartbeat-meta">
                        <Flex align="center" gap={6}>
                          <Typography.Text strong>{task.label}</Typography.Text>
                          {task.running && (
                            <Tag
                              color="processing"
                              icon={<SyncOutlined spin />}
                              style={{ margin: 0 }}
                            >
                              执行中
                            </Tag>
                          )}
                        </Flex>
                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 12 }}
                        >
                          {task.enabled
                            ? `自动 · ${scheduleLabel}`
                            : scheduleLabel}
                        </Typography.Text>
                      </div>

                      <HeartbeatStrip
                        runs={task.recentRuns}
                        slots={compactHeartbeat ? 10 : 14}
                        serverTimezone={data.serverTimezone}
                      />

                      <div className="dashboard-heartbeat-timing">
                        <Typography.Text style={{ fontSize: 12 }}>
                          {lastRun
                            ? `${formatDuration(lastRun.durationMs)} · ${formatPastRelative(lastRun.startedAt)}`
                            : '尚无执行记录'}
                        </Typography.Text>
                        <Typography.Text
                          type="secondary"
                          className="dashboard-heartbeat-next"
                        >
                          {task.nextRunAt
                            ? `下次 ${formatRelativeToNow(task.nextRunAt)}`
                            : '未排期'}
                        </Typography.Text>
                      </div>

                      <ArrowRightOutlined
                        className="dashboard-row-arrow"
                        aria-hidden
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </Card>

          {/* 模块 C：热榜采集遥测 */}
          <div ref={ingestionCardRef}>
            <Card
              className="dashboard-card"
              title="热榜采集遥测"
              extra={
                <Segmented
                  size="small"
                  value={ingestionRange}
                  options={[
                    { label: '近 24 小时', value: '24h' },
                    { label: '近 7 天', value: '7d' },
                  ]}
                  onChange={(val) =>
                    void handleIngestionRangeChange(
                      val as DashboardIngestionRange,
                    )
                  }
                />
              }
            >
              {activeIngestion.status === 'degraded' && (
                <Alert
                  type="warning"
                  showIcon
                  message={activeIngestion.error ?? '采集遥测数据暂时不可用'}
                  style={{ marginBottom: 12 }}
                />
              )}

              <Spin spinning={ingestionLoading}>
                {activeIngestion.buckets.every((b) => b.count === 0) ? (
                  <Flex
                    vertical
                    align="center"
                    gap={8}
                    className="dashboard-pulse-empty"
                  >
                    <Typography.Text type="secondary">
                      当前时间窗口尚未记录到历史热榜入库数据
                    </Typography.Text>
                    <Button
                      size="small"
                      onClick={() => navigate('/tasks?taskKey=hot-data-fetch')}
                    >
                      前往定时任务执行抓取 →
                    </Button>
                  </Flex>
                ) : (
                  <IngestionPulseChart
                    buckets={activeIngestion.buckets}
                    range={activeIngestion.range}
                  />
                )}

                <div className="dashboard-sources-panel">
                  <Flex
                    align="center"
                    justify="space-between"
                    gap={8}
                    wrap
                    style={{ marginBottom: 10 }}
                  >
                    <Segmented
                      size="small"
                      value={sourceTab}
                      options={[
                        {
                          label: `Top 写入源 (${activeIngestion.topSources.length})`,
                          value: 'top',
                        },
                        {
                          label: `滞后与异常源 (${activeIngestion.staleSources.length})`,
                          value: 'stale',
                        },
                      ]}
                      onChange={(val) => setSourceTab(val as 'top' | 'stale')}
                    />
                    <Button
                      type="link"
                      size="small"
                      onClick={() => navigate('/hot-history')}
                      style={{ paddingInline: 0 }}
                    >
                      历史检索 <ArrowRightOutlined />
                    </Button>
                  </Flex>

                  {sourceTab === 'top' ? (
                    activeIngestion.topSources.length === 0 ? (
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 13 }}
                      >
                        暂无入库来源分布
                      </Typography.Text>
                    ) : (
                      <div className="dashboard-source-list">
                        {(() => {
                          const maxCount = Math.max(
                            ...activeIngestion.topSources.map((s) => s.count),
                            1,
                          );
                          return activeIngestion.topSources.map((src) => (
                            <div
                              key={src.source}
                              className="dashboard-source-row"
                              role="button"
                              tabIndex={0}
                              onClick={() =>
                                navigate(
                                  `/hot-history?source=${encodeURIComponent(src.source)}`,
                                )
                              }
                              onKeyDown={(e) =>
                                onCardActivate(
                                  () =>
                                    navigate(
                                      `/hot-history?source=${encodeURIComponent(src.source)}`,
                                    ),
                                  e,
                                )
                              }
                            >
                              <Typography.Text strong ellipsis>
                                {src.title}
                              </Typography.Text>
                              <HairlineMeter
                                value={src.count}
                                max={maxCount}
                                label={`${src.title}写入占比`}
                              />
                              <Typography.Text style={{ fontSize: 12 }}>
                                {formatIntegerCount(src.count)} 条
                              </Typography.Text>
                              <Typography.Text
                                type="secondary"
                                style={{ fontSize: 12 }}
                              >
                                {formatPastRelative(src.lastFetchAt)}
                              </Typography.Text>
                              <ArrowRightOutlined
                                className="dashboard-row-arrow"
                                aria-hidden
                              />
                            </div>
                          ));
                        })()}
                      </div>
                    )
                  ) : activeIngestion.staleSources.length === 0 ? (
                    <Alert
                      type="success"
                      showIcon
                      message="全部已启用来源均在计划周期内正常更新"
                    />
                  ) : (
                    <div className="dashboard-source-list">
                      {activeIngestion.staleSources.map((src) => (
                        <div
                          key={src.source}
                          className="dashboard-source-row is-stale"
                          role="button"
                          tabIndex={0}
                          onClick={() =>
                            navigate(
                              `/hot-history?source=${encodeURIComponent(src.source)}`,
                            )
                          }
                          onKeyDown={(e) =>
                            onCardActivate(
                              () =>
                                navigate(
                                  `/hot-history?source=${encodeURIComponent(src.source)}`,
                                ),
                              e,
                            )
                          }
                        >
                          <Typography.Text strong ellipsis>
                            {src.title}
                          </Typography.Text>
                          <Tag
                            color={
                              src.reason === 'overdue' ? 'warning' : 'default'
                            }
                            style={{ margin: 0, justifySelf: 'start' }}
                          >
                            {src.reason === 'overdue'
                              ? `超期（每 ${src.intervalMinutes}m）`
                              : '近 24h 无新增'}
                          </Tag>
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            {formatPastRelative(src.lastFetchAt)}
                          </Typography.Text>
                          <ArrowRightOutlined
                            className="dashboard-row-arrow"
                            aria-hidden
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </Spin>
            </Card>
          </div>
        </Flex>

        {/* 右栏 4fr：系统底座 */}
        <Flex vertical gap={16} className="dashboard-main-secondary">
          <Card className="dashboard-card" title="基础设施与运行时态势">
            <div className="dashboard-spec-list">
              <div className="dashboard-spec-row">
                <span className="dashboard-spec-label">进程运行</span>
                <span className="dashboard-spec-value">
                  {formatUptime(system.uptimeSeconds)} · {system.nodeVersion}
                </span>
              </div>

              <div className="dashboard-spec-row">
                <span className="dashboard-spec-label">服务端时区</span>
                <span className="dashboard-spec-value">
                  {system.serverTimezone}
                </span>
              </div>

              <div className="dashboard-spec-row is-stacked">
                <Flex justify="space-between" align="center" gap={8}>
                  <span className="dashboard-spec-label">Heap 内存</span>
                  <span className="dashboard-spec-value">
                    {formatMegabytes(system.memory.heapUsedBytes)} /{' '}
                    {formatMegabytes(system.memory.heapTotalBytes)}
                  </span>
                </Flex>
                <HairlineMeter
                  value={system.memory.heapUsedBytes}
                  max={Math.max(1, system.memory.heapTotalBytes)}
                  label="进程 Heap 内存使用率"
                />
              </div>

              <div className="dashboard-spec-row">
                <span className="dashboard-spec-label">MongoDB</span>
                <Flex vertical align="end" gap={2} style={{ minWidth: 0 }}>
                  <Space size={6}>
                    <span
                      className={`dashboard-dot is-${system.mongodb.connected ? 'success' : 'failed'}`}
                      aria-hidden="true"
                    />
                    <span className="dashboard-spec-value">
                      {system.mongodb.connected ? '已连接' : '未连接'}
                    </span>
                  </Space>
                  <Typography.Text
                    type="secondary"
                    ellipsis={{ tooltip: system.mongodb.targetPreview }}
                    style={{ fontSize: 12, maxWidth: 220 }}
                  >
                    {system.mongodb.targetPreview}
                  </Typography.Text>
                </Flex>
              </div>

              <div className="dashboard-spec-row">
                <span className="dashboard-spec-label">Redis 缓存</span>
                <Flex vertical align="end" gap={2}>
                  <Space size={6}>
                    <span
                      className={`dashboard-dot is-${system.redis.connected ? 'success' : 'warning'}`}
                      aria-hidden="true"
                    />
                    <span className="dashboard-spec-value">
                      {system.redis.connected ? '在线' : '内存降级'}
                    </span>
                  </Space>
                  {system.redis.defaultCacheTtlSeconds !== null && (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      默认 TTL {system.redis.defaultCacheTtlSeconds}s
                    </Typography.Text>
                  )}
                </Flex>
              </div>

              <div className="dashboard-spec-row">
                <span className="dashboard-spec-label">运行时配置</span>
                <Flex vertical align="end" gap={2}>
                  <span className="dashboard-spec-value">
                    v{system.runtimeSettings.revision} ·{' '}
                    {system.runtimeSettings.overrideCount} 项覆盖
                  </span>
                  {system.runtimeSettings.requiresRestart ? (
                    <Button
                      type="link"
                      size="small"
                      style={{
                        color: '#d97706',
                        padding: 0,
                        height: 'auto',
                        fontSize: 12,
                      }}
                      onClick={() => navigate('/deployment')}
                    >
                      部署配置待重启生效 →
                    </Button>
                  ) : (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {system.runtimeSettings.state === 'ready'
                        ? '快照同步正常'
                        : `状态：${system.runtimeSettings.state}`}
                    </Typography.Text>
                  )}
                </Flex>
              </div>

              <div className="dashboard-spec-row is-stacked">
                <Flex justify="space-between" align="center" gap={8}>
                  <span className="dashboard-spec-label">AI 模型</span>
                  <Typography.Text
                    code
                    ellipsis={{ tooltip: system.providers.aiModel }}
                    style={{ fontSize: 12, maxWidth: 200 }}
                  >
                    {system.providers.aiModel}
                  </Typography.Text>
                </Flex>
                <Flex gap={6} wrap style={{ marginTop: 4 }}>
                  {providerBadges.map((badge) => (
                    <Tag
                      key={badge.label}
                      color={badge.ok ? 'success' : 'default'}
                      icon={
                        badge.ok ? (
                          <CheckCircleFilled />
                        ) : (
                          <CloseCircleOutlined />
                        )
                      }
                      style={{ margin: 0, fontSize: 12 }}
                    >
                      {badge.label}
                    </Tag>
                  ))}
                </Flex>
              </div>
            </div>
          </Card>

          {/* 模块 E：外部额度与成本护栏（按需渲染） */}
          {(quotas.xPosts || quotas.workflows) && (
            <Card className="dashboard-card" title="外部额度与成本护栏">
              <Flex vertical gap={14}>
                {quotas.xPosts && (
                  <div className="dashboard-quota-block">
                    <Flex
                      align="center"
                      justify="space-between"
                      gap={8}
                      style={{ marginBottom: 6 }}
                    >
                      <Typography.Text strong>
                        SocialData 日配额
                      </Typography.Text>
                      <Button
                        type="link"
                        size="small"
                        onClick={() => navigate('/x-posts/config')}
                        style={{ paddingInline: 0 }}
                      >
                        监控配置 <ArrowRightOutlined />
                      </Button>
                    </Flex>
                    <Flex
                      align="center"
                      justify="space-between"
                      gap={8}
                      style={{ marginBottom: 6 }}
                    >
                      <Typography.Text style={{ fontSize: 13 }}>
                        {quotas.xPosts.requests} / {quotas.xPosts.requestLimit}{' '}
                        次请求
                      </Typography.Text>
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                      >
                        预估 {formatUsd(quotas.xPosts.estimatedUsd)}
                      </Typography.Text>
                    </Flex>
                    <HairlineMeter
                      value={quotas.xPosts.requests}
                      max={Math.max(1, quotas.xPosts.requestLimit)}
                      blocked={
                        quotas.xPosts.blockedUntil !== null &&
                        Date.parse(quotas.xPosts.blockedUntil) > Date.now()
                      }
                      label="SocialData 请求额度消耗"
                    />
                    <Typography.Text
                      type="secondary"
                      style={{
                        display: 'block',
                        marginTop: 6,
                        fontSize: 12,
                      }}
                    >
                      返回 {quotas.xPosts.todayReturnedPosts} 贴 · 重置{' '}
                      {formatRelativeToNow(quotas.xPosts.resetsAt)}
                    </Typography.Text>
                    {quotas.xPosts.blockedUntil &&
                      Date.parse(quotas.xPosts.blockedUntil) > Date.now() && (
                        <Alert
                          type="error"
                          showIcon
                          style={{ marginTop: 8 }}
                          message={`限流冷却中（${quotas.xPosts.blockCode ?? 'rate_limited'}）`}
                          description={`预计恢复：${formatDateTime(quotas.xPosts.blockedUntil, data.serverTimezone)}`}
                        />
                      )}
                  </div>
                )}

                {quotas.workflows && (
                  <div className="dashboard-quota-block">
                    <Flex
                      align="center"
                      justify="space-between"
                      gap={8}
                      style={{ marginBottom: 8 }}
                    >
                      <Typography.Text strong>
                        工作流日额度（UTC {quotas.workflows.dateUtc}）
                      </Typography.Text>
                      <Button
                        type="link"
                        size="small"
                        onClick={() => navigate(WORKFLOWS_PATH)}
                        style={{ paddingInline: 0 }}
                      >
                        全部栏目 <ArrowRightOutlined />
                      </Button>
                    </Flex>
                    <Flex vertical gap={8}>
                      {[
                        {
                          label: '搜索调用',
                          used: quotas.workflows.totals.searchUsed,
                          limit: quotas.workflows.totals.searchLimit,
                        },
                        {
                          label: '原文读取',
                          used: quotas.workflows.totals.articleReadUsed,
                          limit: quotas.workflows.totals.articleReadLimit,
                        },
                        {
                          label: '模型调用',
                          used: quotas.workflows.totals.modelUsed,
                          limit: quotas.workflows.totals.modelLimit,
                        },
                      ].map((row) => (
                        <div key={row.label} className="dashboard-quota-row">
                          <Flex
                            justify="space-between"
                            align="center"
                            style={{ marginBottom: 4 }}
                          >
                            <Typography.Text
                              type="secondary"
                              style={{ fontSize: 12 }}
                            >
                              {row.label}
                            </Typography.Text>
                            <Typography.Text style={{ fontSize: 12 }}>
                              {row.used} / {row.limit}
                            </Typography.Text>
                          </Flex>
                          <HairlineMeter
                            value={row.used}
                            max={Math.max(1, row.limit)}
                            label={`工作流${row.label}额度`}
                          />
                        </div>
                      ))}
                    </Flex>

                    {quotas.workflows.tightWorkflows.length > 0 && (
                      <div className="dashboard-tight-workflows">
                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 12 }}
                        >
                          额度紧张栏目（≥70%）：
                        </Typography.Text>
                        <Flex vertical gap={4} style={{ marginTop: 4 }}>
                          {quotas.workflows.tightWorkflows.map((wf) => (
                            <div
                              key={wf.id}
                              className="dashboard-tight-row"
                              role="button"
                              tabIndex={0}
                              onClick={() =>
                                navigate(workflowDetailPath(wf.id))
                              }
                              onKeyDown={(e) =>
                                onCardActivate(
                                  () => navigate(workflowDetailPath(wf.id)),
                                  e,
                                )
                              }
                            >
                              <Typography.Text
                                ellipsis
                                style={{ fontSize: 12 }}
                              >
                                {wf.name}
                              </Typography.Text>
                              <Tag color="warning" style={{ margin: 0 }}>
                                {wf.highestKind === 'search'
                                  ? '搜索'
                                  : wf.highestKind === 'articleRead'
                                    ? '原文'
                                    : '模型'}{' '}
                                {wf.used}/{wf.limit}
                              </Tag>
                            </div>
                          ))}
                        </Flex>
                      </div>
                    )}
                  </div>
                )}
              </Flex>
            </Card>
          )}

          {/* 模块 F：近期后台动态 */}
          <Card
            className="dashboard-card"
            title="近期后台动态"
            extra={
              <Button
                type="link"
                size="small"
                onClick={() => navigate('/history')}
                style={{ paddingInline: 0 }}
              >
                变更记录 <ArrowRightOutlined />
              </Button>
            }
          >
            {recentActivity.length === 0 ? (
              <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                暂无人工配置变更或手动触发记录
              </Typography.Text>
            ) : (
              <div className="dashboard-activity-list">
                {recentActivity.map((item) => (
                  <div
                    key={item.id}
                    className="dashboard-activity-row"
                    role="button"
                    tabIndex={0}
                    onClick={() => navigate(item.route)}
                    onKeyDown={(e) =>
                      onCardActivate(() => navigate(item.route), e)
                    }
                  >
                    <span
                      className="dashboard-activity-icon"
                      aria-hidden="true"
                    >
                      {item.kind === 'setting_change' ? (
                        <HistoryOutlined />
                      ) : (
                        <ThunderboltOutlined />
                      )}
                    </span>
                    <div className="dashboard-activity-body">
                      <Flex align="center" justify="space-between" gap={6} wrap>
                        <Typography.Text strong style={{ fontSize: 13 }}>
                          {item.title}
                        </Typography.Text>
                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 12 }}
                        >
                          {formatPastRelative(item.at)}
                        </Typography.Text>
                      </Flex>
                      {item.detail && (
                        <Typography.Text
                          type="secondary"
                          ellipsis={{ tooltip: item.detail }}
                          style={{ fontSize: 12 }}
                        >
                          {item.detail}
                        </Typography.Text>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </Flex>
      </div>
    </Flex>
  );
}
