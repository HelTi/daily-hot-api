import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { AdminDashboardResponse } from '@contracts';
import { describeAdminError, getDashboard } from '../api/admin';
import { useRoute } from '../router';

const POLL_RUNNING_MS = 10_000;
const POLL_IDLE_MS = 60_000;
const STALE_REFETCH_MS = 15_000;

interface RefreshOptions {
  manual?: boolean;
  silent?: boolean;
}

interface DashboardSnapshotContextValue {
  data: AdminDashboardResponse | null;
  loading: boolean;
  refreshing: boolean;
  loadError: string | null;
  silentRefreshError: string | null;
  hasRunningTask: boolean;
  refresh: (opts?: RefreshOptions) => Promise<AdminDashboardResponse | null>;
  refreshIfStale: () => void;
}

const DashboardSnapshotContext =
  createContext<DashboardSnapshotContextValue | null>(null);

/**
 * 共享的总览快照 Provider。
 *
 * 在登录态外壳内挂载，使顶部导航铃铛的待办数、总览页与待处理事项页复用同一份
 * `GET /api/admin/dashboard` 数据与轮询定时器，避免重复请求。
 */
export function DashboardSnapshotProvider({
  children,
}: {
  children: ReactNode;
}) {
  const path = useRoute();
  const [data, setData] = useState<AdminDashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [silentRefreshError, setSilentRefreshError] = useState<string | null>(
    null,
  );

  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const lastFetchedAtRef = useRef(0);
  const dataRef = useRef<AdminDashboardResponse | null>(null);
  const loadErrorRef = useRef<string | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(
    async (opts?: RefreshOptions): Promise<AdminDashboardResponse | null> => {
      if (inFlightRef.current && !opts?.manual) return null;
      inFlightRef.current = true;
      if (opts?.manual) {
        setRefreshing(true);
      } else if (!opts?.silent && dataRef.current === null) {
        setLoading(true);
      }

      try {
        const res = await getDashboard({ refresh: opts?.manual });
        if (!mountedRef.current) return null;
        dataRef.current = res;
        loadErrorRef.current = null;
        lastFetchedAtRef.current = Date.now();
        setData(res);
        setLoadError(null);
        setSilentRefreshError(null);
        return res;
      } catch (err) {
        if (!mountedRef.current) return null;
        const message = describeAdminError(err);
        if (opts?.silent && dataRef.current !== null) {
          setSilentRefreshError(message);
        } else {
          loadErrorRef.current = message;
          setLoadError(message);
        }
        return null;
      } finally {
        inFlightRef.current = false;
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [],
  );

  const refreshIfStale = useCallback(() => {
    if (dataRef.current === null) {
      if (!inFlightRef.current && loadErrorRef.current !== null) {
        void refresh();
      }
      return;
    }
    if (Date.now() - lastFetchedAtRef.current > STALE_REFETCH_MS) {
      void refresh({ silent: true });
    }
  }, [refresh]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const hasRunningTask = useMemo(
    () =>
      data?.tasks.items.some((task) => task.running) === true ||
      (data?.kpi.taskReliability24h.runningCount ?? 0) > 0,
    [data],
  );

  const isWatchRoute = path === '/dashboard' || path === '/attention';

  useEffect(() => {
    if (!data) return;

    const intervalMs =
      isWatchRoute && hasRunningTask ? POLL_RUNNING_MS : POLL_IDLE_MS;
    let timer: number | undefined;

    const scheduleNext = () => {
      if (document.hidden) return;
      timer = window.setInterval(() => {
        if (!document.hidden) {
          void refresh({ silent: true });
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
      if (Date.now() - lastFetchedAtRef.current > STALE_REFETCH_MS) {
        void refresh({ silent: true });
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
  }, [data, hasRunningTask, isWatchRoute, refresh]);

  const value = useMemo<DashboardSnapshotContextValue>(
    () => ({
      data,
      loading,
      refreshing,
      loadError,
      silentRefreshError,
      hasRunningTask,
      refresh,
      refreshIfStale,
    }),
    [
      data,
      loading,
      refreshing,
      loadError,
      silentRefreshError,
      hasRunningTask,
      refresh,
      refreshIfStale,
    ],
  );

  return (
    <DashboardSnapshotContext.Provider value={value}>
      {children}
    </DashboardSnapshotContext.Provider>
  );
}

export function useDashboardSnapshot(): DashboardSnapshotContextValue {
  const value = useContext(DashboardSnapshotContext);
  if (!value) {
    throw new Error(
      'useDashboardSnapshot 必须在 DashboardSnapshotProvider 内使用',
    );
  }
  return value;
}
