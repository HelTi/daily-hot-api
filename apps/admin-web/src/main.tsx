import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App as AntdApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import 'antd/dist/reset.css';
import { ErrorBoundary } from './components/ErrorBoundary';
import { LeaveGuardProvider } from './hooks/useLeaveGuard';
import { SessionProvider } from './hooks/useSession';
import { AdminApp } from './routes';
import './styles.css';

/*
 * 全局 Provider 顺序：
 * ConfigProvider（中文语言包 + 主题 token）→ antd App（message/modal 上下文）
 * → 错误边界 → 离开拦截 → 会话 → 路由页面。
 * 站内反馈统一通过 `App.useApp()` 获取 message/modal，禁用 antd 静态方法。
 * ErrorBoundary 放在 antd App 内、业务树外：渲染异常时整页展示可重新加载的
 * fallback，而不是让 React 卸载整棵树留下白屏。
 */
const container = document.getElementById('root');
if (container) {
  createRoot(container).render(
    <StrictMode>
      <ConfigProvider
        locale={zhCN}
        theme={{
          token: {
            colorPrimary: '#2563eb',
            colorInfo: '#2563eb',
            borderRadius: 8,
            colorBgLayout: '#f5f7fa',
          },
        }}
      >
        <AntdApp>
          <ErrorBoundary>
            <LeaveGuardProvider>
              <SessionProvider>
                <AdminApp />
              </SessionProvider>
            </LeaveGuardProvider>
          </ErrorBoundary>
        </AntdApp>
      </ConfigProvider>
    </StrictMode>,
  );
}
