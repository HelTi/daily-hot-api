import type { ReactNode } from 'react';

/**
 * 页面级反馈组件：加载态、错误态与顶部提示横幅。
 * 三个页面共用，保持错误样式和可访问性属性一致。
 */

export function LoadingState({ text = '加载中…' }: { text?: string }) {
  return (
    <div className="page-status" role="status" aria-live="polite">
      <span className="spinner" aria-hidden="true" />
      <span>{text}</span>
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="page-status error" role="alert">
      <p>{message}</p>
      {onRetry && (
        <button type="button" className="button secondary" onClick={onRetry}>
          重试
        </button>
      )}
    </div>
  );
}

export type BannerTone = 'error' | 'warning' | 'success' | 'info';

export function Banner({
  tone,
  children,
  actions,
}: {
  tone: BannerTone;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div
      className={`banner ${tone}`}
      role={tone === 'error' ? 'alert' : 'status'}
    >
      <div className="banner-text">{children}</div>
      {actions && <div className="banner-actions">{actions}</div>}
    </div>
  );
}
