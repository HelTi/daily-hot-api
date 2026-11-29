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
 * 这里只登记「当前页面是否有未保存修改」的判断函数，不负责弹窗：
 * 站内跳转由布局层用 antd `Modal.confirm`（异步）确认，刷新/关页由各页面
 * 自己注册 beforeunload。这样路由层与表单状态保持解耦。
 */

/** 返回 true 表示当前页面还有未保存的修改。 */
type LeaveGuard = () => boolean;

interface LeaveGuardContextValue {
  /** 传 null 注销；页面卸载时务必清理。 */
  setGuard: (guard: LeaveGuard | null) => void;
  /** 没有注册 guard 时视为没有未保存修改。 */
  isDirty: () => boolean;
}

const LeaveGuardContext = createContext<LeaveGuardContextValue | null>(null);

export function LeaveGuardProvider({ children }: { children: ReactNode }) {
  const guardRef = useRef<LeaveGuard | null>(null);
  const value = useMemo<LeaveGuardContextValue>(
    () => ({
      setGuard: (guard) => {
        guardRef.current = guard;
      },
      isDirty: () => (guardRef.current ? guardRef.current() : false),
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
