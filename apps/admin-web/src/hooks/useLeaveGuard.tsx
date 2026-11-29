import {
  createContext,
  useContext,
  useMemo,
  useRef,
  type ReactNode,
} from 'react';

/**
 * 「离开前拦截」上下文。
 *
 * 设置页有未保存草稿时注册一个 guard，顶部导航和退出按钮在跳转前调用
 * `confirmLeave`，由页面自己决定要不要弹窗确认；这样路由层不需要知道
 * 草稿状态，也不会在刷新页面时触发（那是 beforeunload 的职责）。
 */

/** 返回 true 表示允许离开当前页面。 */
type LeaveGuard = () => boolean;

interface LeaveGuardContextValue {
  /** 传 null 注销；页面卸载时务必清理。 */
  setGuard: (guard: LeaveGuard | null) => void;
  /** 没有注册 guard，或 guard 返回 true 时放行。 */
  confirmLeave: () => boolean;
}

const LeaveGuardContext = createContext<LeaveGuardContextValue | null>(null);

export function LeaveGuardProvider({ children }: { children: ReactNode }) {
  const guardRef = useRef<LeaveGuard | null>(null);
  const value = useMemo<LeaveGuardContextValue>(
    () => ({
      setGuard: (guard) => {
        guardRef.current = guard;
      },
      confirmLeave: () => (guardRef.current ? guardRef.current() : true),
    }),
    [],
  );
  return (
    <LeaveGuardContext.Provider value={value}>
      {children}
    </LeaveGuardContext.Provider>
  );
}

export function useLeaveGuard(): LeaveGuardContextValue {
  const value = useContext(LeaveGuardContext);
  if (!value) {
    throw new Error('useLeaveGuard 必须在 LeaveGuardProvider 内使用');
  }
  return value;
}
