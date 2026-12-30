import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import {
  App as AntdApp,
  Badge,
  Breadcrumb,
  Button,
  Dropdown,
  Flex,
  Layout,
  Menu,
  Result,
  Tooltip,
  Typography,
  theme,
  type MenuProps,
} from 'antd';
import {
  AlertOutlined,
  BellOutlined,
  BranchesOutlined,
  ControlOutlined,
  DashboardOutlined,
  DatabaseOutlined,
  FileTextOutlined,
  FilterOutlined,
  FireOutlined,
  GithubOutlined,
  HistoryOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  RadarChartOutlined,
  ReadOutlined,
  ScheduleOutlined,
  SettingOutlined,
  SlidersOutlined,
  ThunderboltOutlined,
  UserOutlined,
} from '@ant-design/icons';
import type { AdminTaskKey } from '@contracts';
import { describeAdminError } from './api/admin';
import { LoadingState } from './components/Feedback';
import {
  DashboardSnapshotProvider,
  useDashboardSnapshot,
} from './hooks/useDashboardSnapshot';
import { useLeaveGuard } from './hooks/useLeaveGuard';
import { useSession } from './hooks/useSession';
import {
  formatAttentionAriaLabel,
  formatAttentionBadgeTooltip,
  summarizeAttention,
} from './pages/attention/attentionHelpers';
import { DeploymentPage } from './pages/DeploymentPage';
import { HistoryPage } from './pages/HistoryPage';
import { LoginPage } from './pages/LoginPage';
import { SettingsPage } from './pages/settings/SettingsPage';
import { TasksPage } from './pages/TasksPage';
import {
  accountIdFromPath,
  isXPostsPath,
  POSTS_PATH,
} from './pages/x-posts/navigation';
import {
  isWorkflowsPath,
  workflowRouteMatch,
  WORKFLOWS_PATH,
} from './pages/workflows/navigation';
import {
  isMonitorsPath,
  monitorMenuSelectedKey,
  monitorRouteMatch,
  MONITORS_HITS_PATH,
  MONITORS_MENU_KEY,
  MONITORS_NEW_PATH,
  MONITORS_PATH,
  MONITORS_RULES_PATH,
  MONITORS_SETTINGS_PATH,
  resolveLegacyMonitorsPath,
} from './pages/monitors/navigation';
import { navigate, routeQuery, useRoute, useRouteLocation } from './router';

const DashboardPage = lazy(() =>
  import('./pages/dashboard/DashboardPage').then(({ DashboardPage }) => ({
    default: DashboardPage,
  })),
);

const AttentionPage = lazy(() =>
  import('./pages/attention/AttentionPage').then(({ AttentionPage }) => ({
    default: AttentionPage,
  })),
);

const XPostsPage = lazy(() =>
  import('./pages/XPostsPage').then(({ XPostsPage }) => ({
    default: XPostsPage,
  })),
);

const WorkflowsPage = lazy(() =>
  import('./pages/workflows/WorkflowsPage').then(({ WorkflowsPage }) => ({
    default: WorkflowsPage,
  })),
);

const MonitorsPage = lazy(() =>
  import('./pages/monitors/MonitorsPage').then(({ MonitorsPage }) => ({
    default: MonitorsPage,
  })),
);

const HotHistoryPage = lazy(() =>
  import('./pages/hot-history/HotHistoryPage').then(({ HotHistoryPage }) => ({
    default: HotHistoryPage,
  })),
);

const HotLivePage = lazy(() =>
  import('./pages/hot-live/HotLivePage').then(({ HotLivePage }) => ({
    default: HotLivePage,
  })),
);

const DASHBOARD_PATH = '/dashboard';
const ATTENTION_PATH = '/attention';
const HOT_LIVE_PATH = '/hot-live';
const HOT_HISTORY_PATH = '/hot-history';
const CONFIG_MENU_KEY = 'config';

function isConfigPath(path: string): boolean {
  return path === '/settings' || path === '/deployment' || path === '/history';
}

const VALID_TASK_KEYS = new Set<AdminTaskKey>([
  'hot-data-fetch',
  'daily-brief',
  'news-brief',
  'x-posts-sync',
  'workflow-dispatch',
]);

function parseTaskKeyParam(raw: string | null): AdminTaskKey | undefined {
  if (!raw || !VALID_TASK_KEYS.has(raw as AdminTaskKey)) return undefined;
  return raw as AdminTaskKey;
}

/** 项目仓库地址：侧边栏底部的 GitHub 入口。 */
const GITHUB_REPOSITORY = 'https://github.com/HelTi/daily-hot-api';

/** 在线文档地址：顶部导航栏右侧文档入口。 */
const ONLINE_DOCS_URL = 'https://helti.github.io/daily-hot-api/';

/** 当前 hash 路径对应的页面标题，用于 Header 面包屑。 */
const PAGE_TITLES: Record<string, string> = {
  [DASHBOARD_PATH]: '总览',
  [ATTENTION_PATH]: '待处理事项',
  '/settings': '运行时配置',
  '/deployment': '部署配置',
  '/history': '变更记录',
  '/tasks': '定时任务',
  [HOT_LIVE_PATH]: '实时热点',
  [HOT_HISTORY_PATH]: '热点历史',
  '/x-posts': 'X 帖子',
  '/x-posts/config': '监控配置',
  '/workflows': '简报工作流',
  '/workflows/new': '新建栏目',
  '/workflows/official-sources': '官网白名单',
  [MONITORS_PATH]: '监控规则',
  [MONITORS_RULES_PATH]: '监控规则',
  [MONITORS_NEW_PATH]: '新建监控规则',
  '/monitors/new': '新建监控规则',
  [MONITORS_HITS_PATH]: '命中与推送',
  [MONITORS_SETTINGS_PATH]: '全局设置与概览',
};

const CONFIG_MENU_ITEM: NonNullable<MenuProps['items']>[number] = {
  key: CONFIG_MENU_KEY,
  icon: <SettingOutlined />,
  label: '系统配置',
  children: [
    { key: '/settings', icon: <SlidersOutlined />, label: '运行时配置' },
    { key: '/deployment', icon: <DatabaseOutlined />, label: '部署配置' },
    { key: '/history', icon: <HistoryOutlined />, label: '变更记录' },
  ],
};

const BASE_MENU_ITEMS: NonNullable<MenuProps['items']> = [
  { key: DASHBOARD_PATH, icon: <DashboardOutlined />, label: '总览' },
  { key: '/tasks', icon: <ScheduleOutlined />, label: '定时任务' },
  { key: HOT_LIVE_PATH, icon: <ThunderboltOutlined />, label: '实时热点' },
  { key: HOT_HISTORY_PATH, icon: <FireOutlined />, label: '热点历史' },
  { key: '/x-posts', icon: <ReadOutlined />, label: 'X 帖子' },
  {
    key: MONITORS_MENU_KEY,
    icon: <RadarChartOutlined />,
    label: '智能监控',
    children: [
      {
        key: MONITORS_RULES_PATH,
        icon: <FilterOutlined />,
        label: '监控规则',
      },
      {
        key: MONITORS_HITS_PATH,
        icon: <AlertOutlined />,
        label: '命中与推送',
      },
      {
        key: MONITORS_SETTINGS_PATH,
        icon: <ControlOutlined />,
        label: '全局设置与概览',
      },
    ],
  },
];

function Redirect({ to }: { to: string }) {
  useEffect(() => {
    navigate(to);
  }, [to]);
  return <LoadingState text="正在跳转…" />;
}

function canResumeAfterLogin(path: string) {
  return (
    path === DASHBOARD_PATH ||
    path === ATTENTION_PATH ||
    path === '/tasks' ||
    path === HOT_LIVE_PATH ||
    path === HOT_HISTORY_PATH ||
    isXPostsPath(path) ||
    isWorkflowsPath(path) ||
    isMonitorsPath(path)
  );
}

/** 登录后的应用外壳：固定 Sider + Header + 内容区。 */
function AppLayout({ children }: { children: ReactNode }) {
  const { token } = theme.useToken();
  const { message, modal } = AntdApp.useApp();
  const { session, logout } = useSession();
  const { data: dashboardData } = useDashboardSnapshot();
  const { isDirty } = useLeaveGuard();
  const path = useRoute();
  const xPosts = isXPostsPath(path);
  const workflows = isWorkflowsPath(path);
  const monitors = isMonitorsPath(path);
  const compactOnMobile =
    xPosts ||
    monitors ||
    path === HOT_LIVE_PATH ||
    path === HOT_HISTORY_PATH ||
    path === DASHBOARD_PATH ||
    path === ATTENTION_PATH;
  const [collapsed, setCollapsed] = useState(false);
  const [openKeys, setOpenKeys] = useState<string[]>(() => {
    const initial: string[] = [];
    if (isConfigPath(path)) initial.push(CONFIG_MENU_KEY);
    if (isMonitorsPath(path)) initial.push(MONITORS_MENU_KEY);
    return initial;
  });
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    if (isConfigPath(path)) {
      setOpenKeys((prev) =>
        prev.includes(CONFIG_MENU_KEY) ? prev : [...prev, CONFIG_MENU_KEY],
      );
    }
    if (isMonitorsPath(path)) {
      setOpenKeys((prev) =>
        prev.includes(MONITORS_MENU_KEY) ? prev : [...prev, MONITORS_MENU_KEY],
      );
    }
  }, [path]);

  const menuItems: NonNullable<MenuProps['items']> = [
    ...BASE_MENU_ITEMS,
    ...(session?.workflowsEnabled === true
      ? [
          {
            key: WORKFLOWS_PATH,
            icon: <BranchesOutlined />,
            label: '简报工作流',
          },
        ]
      : []),
    CONFIG_MENU_ITEM,
  ];

  const siderWidth = collapsed ? 64 : 220;
  const wfMatch = workflowRouteMatch(path);
  const monMatch = monitorRouteMatch(path);
  const pageTitle =
    PAGE_TITLES[path] ??
    (accountIdFromPath(path)
      ? '账号详情'
      : monMatch?.view === 'edit'
        ? '编辑监控规则'
        : monitors && !monMatch
          ? '页面不存在'
          : wfMatch?.view === 'detail'
            ? '栏目详情'
            : wfMatch?.view === 'run'
              ? '运行详情'
              : '管理后台');
  const breadcrumb = [{ title: '管理后台' }, { title: pageTitle }];
  if (isConfigPath(path)) breadcrumb.splice(1, 0, { title: '系统配置' });
  if (xPosts && path !== POSTS_PATH)
    breadcrumb.splice(1, 0, { title: 'X 帖子' });
  if (monitors) {
    if (monMatch?.view === 'new' || monMatch?.view === 'edit') {
      breadcrumb.splice(1, 0, { title: '智能监控' }, { title: '监控规则' });
    } else {
      breadcrumb.splice(1, 0, { title: '智能监控' });
    }
  }
  if (workflows && path !== WORKFLOWS_PATH)
    breadcrumb.splice(1, 0, { title: '简报工作流' });
  const username = session?.username ?? '管理员';
  const attentionLoaded = dashboardData !== null;
  const attentionSummary = summarizeAttention(dashboardData?.attention ?? []);
  const attentionTooltip = formatAttentionBadgeTooltip(
    attentionSummary,
    attentionLoaded,
  );
  const attentionAriaLabel = formatAttentionAriaLabel(
    attentionSummary,
    attentionLoaded,
  );

  /**
   * 所有会离开当前页面的动作（站内跳转、退出）都经过这里。
   * 有未保存草稿时用 antd Modal.confirm 异步确认，确认后才执行动作。
   */
  const requestLeave = (action: () => void, content?: string) => {
    if (!isDirty()) {
      action();
      return;
    }
    modal.confirm({
      title: '有未保存的修改',
      content: content ?? '离开当前页面将丢失未保存的配置草稿，确定继续吗？',
      okText: '放弃修改并继续',
      cancelText: '留在本页',
      okButtonProps: { danger: true },
      onOk: () => {
        action();
      },
    });
  };

  const handleLogout = () => {
    if (loggingOut) return;
    requestLeave(() => {
      setLoggingOut(true);
      void (async () => {
        try {
          await logout();
          message.success('已退出登录');
          navigate('/login');
        } catch (error) {
          // 退出失败（例如存储 503）时保留会话，提示后由用户决定重试。
          message.error(`退出失败：${describeAdminError(error)}`);
        } finally {
          setLoggingOut(false);
        }
      })();
    }, '退出登录将丢失未保存的配置草稿，确定退出吗？');
  };

  const handleMenuClick = (key: string) => {
    if (key === path) return;
    requestLeave(() => navigate(key));
  };

  const userMenu: MenuProps = {
    items: [
      {
        key: 'logout',
        icon: <LogoutOutlined />,
        label: '退出登录',
        danger: true,
      },
    ],
    onClick: ({ key }) => {
      if (key === 'logout') handleLogout();
    },
  };

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Sider
        theme="light"
        width={220}
        collapsedWidth={64}
        collapsible
        collapsed={collapsed}
        onCollapse={setCollapsed}
        trigger={null}
        breakpoint="lg"
        onBreakpoint={(broken) => setCollapsed(broken)}
        style={{
          position: 'fixed',
          insetInlineStart: 0,
          top: 0,
          bottom: 0,
          zIndex: 20,
          overflow: 'hidden',
          borderInlineEnd: `1px solid ${token.colorBorderSecondary}`,
        }}
      >
        <div className="sider-inner">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: 10,
              height: 64,
              padding: '0 16px',
              overflow: 'hidden',
              borderBottom: `1px solid ${token.colorBorderSecondary}`,
            }}
          >
            <img
              src={`${import.meta.env.BASE_URL}logo.png`}
              alt="Daily Hot API"
              width={32}
              height={32}
              style={{
                width: 32,
                height: 32,
                flexShrink: 0,
                display: 'block',
              }}
            />
            {!collapsed && (
              <div style={{ minWidth: 0, lineHeight: 1.25 }}>
                <Typography.Text strong ellipsis style={{ display: 'block' }}>
                  Daily Hot API
                </Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  管理后台
                </Typography.Text>
              </div>
            )}
          </div>

          <div className="sider-menu">
            <Menu
              mode="inline"
              selectedKeys={[
                xPosts
                  ? POSTS_PATH
                  : workflows
                    ? WORKFLOWS_PATH
                    : monitors
                      ? monitorMenuSelectedKey(path)
                      : path,
              ]}
              {...(!collapsed ? { openKeys, onOpenChange: setOpenKeys } : {})}
              items={menuItems}
              onClick={({ key }) => handleMenuClick(key)}
              style={{ borderInlineEnd: 0 }}
            />
          </div>

          <div
            style={{
              padding: 12,
              borderTop: `1px solid ${token.colorBorderSecondary}`,
            }}
          >
            {/*
             * 用户与退出只在 Header 右上角的下拉菜单里提供，侧边栏这里不重复；
             * 底部只保留 GitHub 入口。
             */}
            <a
              className={`sider-github-link${collapsed ? ' is-collapsed' : ''}`}
              href={GITHUB_REPOSITORY}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="在 GitHub 上查看 daily-hot-api"
              title="在 GitHub 上查看 daily-hot-api"
            >
              <GithubOutlined aria-hidden />
              {!collapsed && <span>GitHub</span>}
            </a>
          </div>
        </div>
      </Layout.Sider>

      <Layout
        style={{
          marginInlineStart: siderWidth,
          transition: 'margin-inline-start 0.2s',
          minWidth: 0,
        }}
      >
        <Layout.Header
          className={compactOnMobile ? 'admin-compact-header' : undefined}
          style={{
            position: 'sticky',
            top: 0,
            zIndex: 10,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            height: 64,
            padding: '0 24px',
            background: token.colorBgContainer,
            borderBottom: `1px solid ${token.colorBorderSecondary}`,
          }}
        >
          <Flex align="center" gap={12}>
            <Button
              type="text"
              icon={collapsed ? <MenuUnfoldOutlined /> : <MenuFoldOutlined />}
              aria-label={collapsed ? '展开菜单' : '折叠菜单'}
              onClick={() => setCollapsed((value) => !value)}
            />
            <Breadcrumb items={breadcrumb} />
          </Flex>
          <Flex align="center" gap={6}>
            <Tooltip title="在线文档" placement="bottomRight">
              <Button
                type="text"
                className="header-attention-btn"
                href={ONLINE_DOCS_URL}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="打开在线文档"
                icon={<FileTextOutlined className="header-attention-icon" />}
              />
            </Tooltip>
            <Tooltip title={attentionTooltip} placement="bottomRight">
              <Button
                type="text"
                className={`header-attention-btn${path === ATTENTION_PATH ? ' is-active' : ''}`}
                aria-label={attentionAriaLabel}
                aria-current={path === ATTENTION_PATH ? 'page' : undefined}
                onClick={() => handleMenuClick(ATTENTION_PATH)}
              >
                <Badge
                  count={attentionSummary.total}
                  size="small"
                  overflowCount={99}
                  color={
                    attentionSummary.blockingCount > 0 ? '#ef4444' : '#d97706'
                  }
                  offset={[4, -3]}
                >
                  <BellOutlined className="header-attention-icon" />
                </Badge>
              </Button>
            </Tooltip>
            <Dropdown
              menu={userMenu}
              trigger={['click']}
              placement="bottomRight"
            >
              <Button type="text" icon={<UserOutlined />}>
                {username}
              </Button>
            </Dropdown>
          </Flex>
        </Layout.Header>

        <Layout.Content
          className={compactOnMobile ? 'admin-compact-content' : undefined}
          style={{
            padding: compactOnMobile ? undefined : 24,
            minHeight: 'calc(100vh - 64px)',
            minWidth: 0,
          }}
        >
          {children}
        </Layout.Content>
      </Layout>
    </Layout>
  );
}

export function AdminApp() {
  const { status, error, retryRestore, session } = useSession();
  const path = useRoute();
  const location = useRouteLocation();

  if (status === 'checking') {
    return <LoadingState text="正在确认登录状态…" />;
  }

  if (path === '/login') {
    if (status === 'authenticated') {
      const next = routeQuery(location).get('next');
      return (
        <Redirect
          to={
            next && canResumeAfterLogin(next.split('?', 1)[0])
              ? next
              : DASHBOARD_PATH
          }
        />
      );
    }
    return <LoginPage />;
  }

  if (status !== 'authenticated') {
    if (status === 'error') {
      return (
        <div className="login-page">
          <Result
            status="warning"
            title="暂时无法连接管理后台"
            subTitle={error ?? '无法确认登录状态。'}
            extra={
              <Button type="primary" onClick={retryRestore}>
                重试
              </Button>
            }
          />
        </div>
      );
    }
    const next = canResumeAfterLogin(path)
      ? '?' + new URLSearchParams({ next: location }).toString()
      : '';
    return <Redirect to={'/login' + next} />;
  }

  let pageContent: ReactNode;
  if (path === DASHBOARD_PATH) {
    pageContent = (
      <Suspense fallback={<LoadingState text="正在加载系统总览…" />}>
        <DashboardPage />
      </Suspense>
    );
  } else if (path === ATTENTION_PATH) {
    pageContent = (
      <Suspense fallback={<LoadingState text="正在加载待处理事项…" />}>
        <AttentionPage />
      </Suspense>
    );
  } else if (path === '/settings') {
    pageContent = <SettingsPage />;
  } else if (path === '/deployment') {
    pageContent = <DeploymentPage />;
  } else if (path === '/history') {
    pageContent = <HistoryPage />;
  } else if (path === HOT_LIVE_PATH) {
    const initialSource =
      routeQuery(location).get('source')?.trim() || undefined;
    pageContent = (
      <Suspense fallback={<LoadingState text="正在加载实时热点…" />}>
        <HotLivePage initialSource={initialSource} />
      </Suspense>
    );
  } else if (path === HOT_HISTORY_PATH) {
    const initialSource =
      routeQuery(location).get('source')?.trim() || undefined;
    pageContent = (
      <Suspense fallback={<LoadingState text="正在加载热点历史…" />}>
        <HotHistoryPage
          key={initialSource ?? 'all'}
          initialSource={initialSource}
        />
      </Suspense>
    );
  } else if (path === '/tasks') {
    const taskKey = parseTaskKeyParam(routeQuery(location).get('taskKey'));
    pageContent = <TasksPage key={taskKey ?? 'all'} initialTaskKey={taskKey} />;
  } else if (isXPostsPath(path)) {
    pageContent = (
      <Suspense fallback={<LoadingState text="正在加载 X 帖子…" />}>
        <XPostsPage enabled={session?.xPostsEnabled === true} />
      </Suspense>
    );
  } else if (path === MONITORS_PATH) {
    return <Redirect to={resolveLegacyMonitorsPath(location)} />;
  } else if (isMonitorsPath(path)) {
    pageContent = (
      <Suspense fallback={<LoadingState text="正在加载智能监控…" />}>
        <MonitorsPage enabled={session?.monitorsEnabled === true} />
      </Suspense>
    );
  } else if (isWorkflowsPath(path)) {
    pageContent = (
      <Suspense fallback={<LoadingState text="正在加载简报工作流…" />}>
        <WorkflowsPage enabled={session?.workflowsEnabled === true} />
      </Suspense>
    );
  } else {
    return <Redirect to={DASHBOARD_PATH} />;
  }

  return (
    <DashboardSnapshotProvider>
      <AppLayout>{pageContent}</AppLayout>
    </DashboardSnapshotProvider>
  );
}
