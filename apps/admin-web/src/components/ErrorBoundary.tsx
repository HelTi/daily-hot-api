import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children?: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

/**
 * 根级渲染错误边界。
 *
 * 工作流画布/高级 JSON 等入口即使做了结构校验，也可能因为服务端返回的异常
 * 数据或第三方画布库的内部错误在渲染期抛异常。没有边界时 React 19 会卸载
 * 整棵树，管理后台变成纯白屏；这里兜底展示可恢复的 fallback。
 *
 * fallback 只用原生元素，避免 antd/Theme 上下文本身出错时再次渲染失败。
 */
export class ErrorBoundary extends Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const message =
      error instanceof Error
        ? error.message
        : typeof error === 'string'
          ? error
          : '未知渲染异常';
    return { hasError: true, message };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    // 保留控制台堆栈供排查；不要把错误上报到外部服务。
    console.error('[admin-web] 未捕获的渲染异常', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  private handleDismiss = () => {
    this.setState({ hasError: false, message: '' });
  };

  render(): ReactNode {
    if (!this.state.hasError) return this.props.children;

    return (
      <div
        role="alert"
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: 24,
          background: '#f5f7fa',
          color: '#1f2329',
          fontFamily:
            '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif',
        }}
      >
        <div
          style={{
            maxWidth: 560,
            width: '100%',
            padding: '28px 32px',
            background: '#fff',
            borderRadius: 12,
            boxShadow: '0 6px 24px rgba(15, 23, 42, 0.08)',
          }}
        >
          <h1 style={{ margin: 0, fontSize: 20, lineHeight: 1.4 }}>
            页面渲染出错
          </h1>
          <p style={{ margin: '12px 0 0', color: '#4e5969', lineHeight: 1.7 }}>
            管理后台遇到了未预期的渲染异常。未保存的编辑可能已经丢失，建议重新加载页面后重试。
          </p>
          <pre
            style={{
              margin: '12px 0 0',
              padding: '10px 12px',
              background: '#f7f8fa',
              borderRadius: 8,
              color: '#c62828',
              fontSize: 12,
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              maxHeight: 160,
              overflow: 'auto',
            }}
          >
            {this.state.message || '未知渲染异常'}
          </pre>
          <div style={{ display: 'flex', gap: 12, marginTop: 20 }}>
            <button
              type="button"
              onClick={this.handleReload}
              style={{
                padding: '8px 18px',
                border: 'none',
                borderRadius: 8,
                background: '#2563eb',
                color: '#fff',
                fontSize: 14,
                cursor: 'pointer',
              }}
            >
              重新加载
            </button>
            <button
              type="button"
              onClick={this.handleDismiss}
              style={{
                padding: '8px 18px',
                border: '1px solid #d0d5dd',
                borderRadius: 8,
                background: '#fff',
                color: '#1f2329',
                fontSize: 14,
                cursor: 'pointer',
              }}
            >
              尝试继续
            </button>
          </div>
        </div>
      </div>
    );
  }
}
