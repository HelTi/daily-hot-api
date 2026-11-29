import { Alert, Button, Flex, Spin, Typography } from 'antd';

/**
 * 页面级反馈组件：加载态与错误态。
 * 具体页面用 antd 的 Spin / Alert / Skeleton 组合，这里只保留跨页面复用的两种形态。
 */

export function LoadingState({ text = '加载中…' }: { text?: string }) {
  return (
    <Flex
      vertical
      align="center"
      justify="center"
      gap={12}
      style={{ minHeight: '50vh', padding: 48 }}
      role="status"
      aria-live="polite"
    >
      <Spin size="large" />
      <Typography.Text type="secondary">{text}</Typography.Text>
    </Flex>
  );
}

export function ErrorState({
  title = '加载失败',
  message,
  onRetry,
}: {
  title?: string;
  message: string;
  onRetry?: () => void;
}) {
  return (
    <Alert
      type="error"
      showIcon
      message={title}
      description={message}
      action={
        onRetry ? (
          <Button size="small" onClick={onRetry}>
            重试
          </Button>
        ) : undefined
      }
    />
  );
}
