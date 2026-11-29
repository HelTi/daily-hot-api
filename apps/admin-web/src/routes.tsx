import { useEffect, useState, type ReactNode } from 'react';
import {
  App as AntdApp,
  Avatar,
  Breadcrumb,
  Button,
  Dropdown,
  Flex,
  Layout,
  Menu,
  Result,
  Typography,
  theme,
  type MenuProps,
} from 'antd';
import {
  GithubOutlined,
  HistoryOutlined,
  LogoutOutlined,
  MenuFoldOutlined,
  MenuUnfoldOutlined,
  ScheduleOutlined,
  SettingOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { describeAdminError } from './api/admin';
import { LoadingState } from './components/Feedback';
import { useLeaveGuard } from './hooks/useLeaveGuard';
import { useSession } from './hooks/useSession';
import { HistoryPage } from './pages/HistoryPage';
import { LoginPage } from './pages/LoginPage';
import { SettingsPage } from './pages/SettingsPage';
import { TasksPage } from './pages/TasksPage';
import { navigate, useRoute } from './router';

/** 项目仓库地址：侧边栏底部的 GitHub 入口。 */
const GITHUB_REPOSITORY = 'https://github.com/HelTi/daily-hot-api';

/** 当前 hash 路径对应的页面标题，用于 Header 面包屑。 */
const PAGE_TITLES: Record<string, string> = {
  '/settings': '运行时配置',
  '/history': '变更记录',
  '/tasks': '定时任务',
};

const MENU_ITEMS: MenuProps['items'] = [
  { key: '/settings', icon: <SettingOutlined />, label: '运行时配置' },
  { key: '/history', icon: <HistoryOutlined />, label: '变更记录' },
  { key: '/tasks', icon: <ScheduleOutlined />, label: '定时任务' },
];

function Redirect({ to }: { to: string }) {
  useEffect(() => {
    navigate(to);
  }, [to]);
  return <LoadingState text="正在跳转…" />;
}

/** 登录后的应用外壳：固定 Sider + Header + 内容区。 */
function AppLayout({ children }: { children: ReactNode }) {
  const { token } = theme.useToken();
  const { message, modal } = AntdApp.useApp();
  const { session, logout } = useSession();
  const { isDirty } = useLeaveGuard();
  const path = useRoute();
  const [collapsed, setCollapsed] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const siderWidth = collapsed ? 64 : 220;
  const pageTitle = PAGE_TITLES[path] ?? '管理后台';
  const username = session?.username ?? '管理员';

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
            <Avatar
              shape="square"
              size={32}
              style={{
                flexShrink: 0,
                background: token.colorPrimary,
                fontWeight: 600,
              }}
            >
              DH
            </Avatar>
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
              selectedKeys={[path]}
              items={MENU_ITEMS}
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
            <Flex
              align="center"
              gap={8}
              style={{ marginBottom: 8, paddingInline: 4, minWidth: 0 }}
            >
              <Avatar
                size="small"
                icon={<UserOutlined />}
                style={{ flexShrink: 0 }}
              />
              {!collapsed && (
                <Typography.Text ellipsis style={{ minWidth: 0 }}>
                  {username}
                </Typography.Text>
              )}
            </Flex>
            <Button
              block={!collapsed}
              type="text"
              danger
              icon={<LogoutOutlined />}
              loading={loggingOut}
              aria-label="退出登录"
              onClick={handleLogout}
            >
              {!collapsed && '退出'}
            </Button>
            {/* 折叠时只留图标，展开时图标 + 文字；新标签页打开，不打断后台操作。 */}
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
        }}
      >
        <Layout.Header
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
            <Breadcrumb items={[{ title: '管理后台' }, { title: pageTitle }]} />
          </Flex>
          <Dropdown menu={userMenu} trigger={['click']} placement="bottomRight">
            <Button type="text" icon={<UserOutlined />}>
              {username}
            </Button>
          </Dropdown>
        </Layout.Header>

        <Layout.Content
          style={{ padding: 24, minHeight: 'calc(100vh - 64px)' }}
        >
          <div style={{ maxWidth: 1200, margin: '0 auto' }}>{children}</div>
        </Layout.Content>
      </Layout>
    </Layout>
  );
}

export function AdminApp() {
  const { status, error, retryRestore } = useSession();
  const path = useRoute();

  if (status === 'checking') {
    return <LoadingState text="正在确认登录状态…" />;
  }

  if (path === '/login') {
    if (status === 'authenticated') return <Redirect to="/settings" />;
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
    // 未登录访问受保护页面：统一回登录页。
    return <Redirect to="/login" />;
  }

  if (path === '/settings') {
    return (
      <AppLayout>
        <SettingsPage />
      </AppLayout>
    );
  }
  if (path === '/history') {
    return (
      <AppLayout>
        <HistoryPage />
      </AppLayout>
    );
  }
  if (path === '/tasks') {
    return (
      <AppLayout>
        <TasksPage />
      </AppLayout>
    );
  }
  return <Redirect to="/settings" />;
}
