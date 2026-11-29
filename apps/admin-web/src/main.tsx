import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { LeaveGuardProvider } from './hooks/useLeaveGuard';
import { SessionProvider } from './hooks/useSession';
import { App } from './routes';
import './styles.css';

/*
 * 路由用自写的 hash 路由（见 src/router.tsx），不需要 Provider：
 * 服务端只为 /admin/ 提供静态入口，刷新时不能依赖 history 回退。
 */
const container = document.getElementById('root');
if (container) {
  createRoot(container).render(
    <StrictMode>
      <LeaveGuardProvider>
        <SessionProvider>
          <App />
        </SessionProvider>
      </LeaveGuardProvider>
    </StrictMode>,
  );
}
