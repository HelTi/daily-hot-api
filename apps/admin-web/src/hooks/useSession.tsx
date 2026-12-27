import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { AdminSessionInfo } from '@contracts';
import {
  AdminApiError,
  describeAdminError,
  getSession,
  login as apiLogin,
  logout as apiLogout,
  onUnauthorized,
} from '../api/admin';

/**
 * 管理会话。
 *
 * 页面刷新后没有内存状态，必须用 `GET /auth/session` 恢复；CSRF 令牌随会话
 * 信息一起重新取回并保存在 api 客户端内存中。任何接口返回 401 时，
 * api 客户端会通知这里清空会话，App 随之把路由切回登录页。
 */

export type SessionStatus =
  'checking' | 'authenticated' | 'anonymous' | 'error';

interface SessionContextValue {
  status: SessionStatus;
  session: AdminSessionInfo | null;
  /** status 为 error 时的可读原因。 */
  error: string | null;
  login: (username: string, password: string) => Promise<void>;
  /** 失败会抛出 AdminApiError，由调用方决定是否提示。 */
  logout: () => Promise<void>;
  retryRestore: () => void;
  /** 静默刷新当前会话能力标记（如在线切换 X 帖子 / 智能监控总开关后），不触发整页 loading。 */
  refreshSession: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<SessionStatus>('checking');
  const [session, setSession] = useState<AdminSessionInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [restoreAttempt, setRestoreAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setStatus('checking');
    setError(null);
    void getSession()
      .then((info) => {
        if (cancelled) return;
        setSession(info);
        setStatus('authenticated');
      })
      .catch((restoreError: unknown) => {
        if (cancelled) return;
        // 401 只表示当前没有有效会话，是登录页的正常入口，不算错误。
        if (
          restoreError instanceof AdminApiError &&
          restoreError.status === 401
        ) {
          setSession(null);
          setStatus('anonymous');
          return;
        }
        setSession(null);
        setError(describeAdminError(restoreError));
        setStatus('error');
      });
    return () => {
      cancelled = true;
    };
  }, [restoreAttempt]);

  useEffect(
    () =>
      onUnauthorized(() => {
        setSession(null);
        setStatus('anonymous');
      }),
    [],
  );

  const login = useCallback(async (username: string, password: string) => {
    const info = await apiLogin({ username, password });
    setSession(info);
    setError(null);
    setStatus('authenticated');
  }, []);

  const logout = useCallback(async () => {
    await apiLogout();
    setSession(null);
    setStatus('anonymous');
  }, []);

  const retryRestore = useCallback(() => {
    setRestoreAttempt((attempt) => attempt + 1);
  }, []);

  const refreshSession = useCallback(async () => {
    try {
      const info = await getSession();
      setSession(info);
    } catch {
      // 静默刷新失败不打断当前操作；会话若真已失效，后续请求会通过 401 统一跳转登录页。
    }
  }, []);

  const value = useMemo<SessionContextValue>(
    () => ({
      status,
      session,
      error,
      login,
      logout,
      retryRestore,
      refreshSession,
    }),
    [status, session, error, login, logout, retryRestore, refreshSession],
  );

  return (
    <SessionContext.Provider value={value}>{children}</SessionContext.Provider>
  );
}

export function useSession(): SessionContextValue {
  const value = useContext(SessionContext);
  if (!value) {
    throw new Error('useSession 必须在 SessionProvider 内使用');
  }
  return value;
}
