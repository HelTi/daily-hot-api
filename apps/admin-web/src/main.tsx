import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App as AntdApp, ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import 'antd/dist/reset.css';
import { LeaveGuardProvider } from './hooks/useLeaveGuard';
import { SessionProvider } from './hooks/useSession';
import { AdminApp } from './routes';
import './styles.css';

/*
 * 全局 Provider 顺序：
 * ConfigProvider（中文语言包 + 主题 token）→ antd App（message/modal 上下文）
 * → 离开拦截 → 会话 → 路由页面。
 * 站内反馈统一通过 `App.useApp()` 获取 message/modal，禁用 antd 静态方法。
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
          <LeaveGuardProvider>
            <SessionProvider>
              <AdminApp />
            </SessionProvider>
          </LeaveGuardProvider>
        </AntdApp>
      </ConfigProvider>
    </StrictMode>,
  );
}
