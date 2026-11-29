import { useEffect, useState, type MouseEvent, type ReactNode } from 'react';
import { describeAdminError } from './api/admin';
import { Banner, LoadingState } from './components/Feedback';
import { useLeaveGuard } from './hooks/useLeaveGuard';
import { useSession } from './hooks/useSession';
import { HistoryPage } from './pages/HistoryPage';
import { LoginPage } from './pages/LoginPage';
import { SettingsPage } from './pages/SettingsPage';
import { Link, navigate, useRoute } from './router';

function Redirect({ to }: { to: string }) {
  useEffect(() => {
    navigate(to);
  }, [to]);
  return <LoadingState text="正在跳转…" />;
}

/** 需要登录的页面外壳：顶部导航、当前用户与退出入口。 */
function AppLayout({ children }: { children: ReactNode }) {
  const { session, logout } = useSession();
  const { confirmLeave } = useLeaveGuard();
  const path = useRoute();
  const [loggingOut, setLoggingOut] = useState(false);
  const [logoutError, setLogoutError] = useState<string | null>(null);

  // 所有站内导航都先问一遍设置页的未保存 guard；取消则阻止默认跳转。
  const guardNavigation = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!confirmLeave()) event.preventDefault();
  };

  const handleLogout = () => {
    if (loggingOut) return;
    if (!confirmLeave()) return;
    setLoggingOut(true);
    setLogoutError(null);
    void (async () => {
      try {
        await logout();
        navigate('/login');
      } catch (error) {
        // 退出失败（例如存储 503）时保留会话，提示后由用户决定重试。
        setLogoutError(`退出失败：${describeAdminError(error)}`);
      } finally {
        setLoggingOut(false);
      }
    })();
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-inner">
          <div className="brand">
            Daily Hot API<span className="brand-sub">管理后台</span>
          </div>
          <nav className="app-nav" aria-label="后台导航">
            <Link
              to="/settings"
              className={`nav-link${path === '/settings' ? ' active' : ''}`}
              current={path === '/settings'}
              onClick={guardNavigation}
            >
              运行时配置
            </Link>
            <Link
              to="/history"
              className={`nav-link${path === '/history' ? ' active' : ''}`}
              current={path === '/history'}
              onClick={guardNavigation}
            >
              变更记录
            </Link>
          </nav>
          <div className="app-user">
            {session && <span className="user-name">{session.username}</span>}
            <button
              type="button"
              className="button ghost"
              onClick={handleLogout}
              disabled={loggingOut}
            >
              {loggingOut ? '退出中…' : '退出'}
            </button>
          </div>
        </div>
        {logoutError && (
          <div className="app-header-banner">
            <Banner tone="error">{logoutError}</Banner>
          </div>
        )}
      </header>
      <main className="app-main">{children}</main>
    </div>
  );
}

export function App() {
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
          <div className="card login-card">
            <h1>暂时无法连接管理后台</h1>
            <p className="hint">{error ?? '无法确认登录状态。'}</p>
            <button
              type="button"
              className="button primary block"
              onClick={retryRestore}
            >
              重试
            </button>
          </div>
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
  return <Redirect to="/settings" />;
}
