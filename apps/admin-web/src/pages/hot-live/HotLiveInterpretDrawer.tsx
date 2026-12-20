import {
  BulbOutlined,
  ExportOutlined,
  FireOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Divider,
  Drawer,
  Flex,
  Skeleton,
  Space,
  Tag,
  Typography,
} from 'antd';
import type {
  AdminHotListInterpretResponse,
  AdminHotListItem,
} from '@contracts';
import { describeAdminError } from '../../api/admin';
import { formatDateTime } from '../../utils/format';
import { formatHotScore, sanitizeHttpUrl } from './hotLiveHelpers';

interface HotLiveInterpretDrawerProps {
  open: boolean;
  item: AdminHotListItem | null;
  sourceTitle: string;
  aiAvailable: boolean;
  searchAvailable: boolean;
  loading: boolean;
  error: unknown;
  result: AdminHotListInterpretResponse | null;
  onClose: () => void;
  onRetry: (forceRefresh?: boolean) => void;
}

export function HotLiveInterpretDrawer({
  open,
  item,
  sourceTitle,
  aiAvailable,
  searchAvailable,
  loading,
  error,
  result,
  onClose,
  onRetry,
}: HotLiveInterpretDrawerProps) {
  const itemUrl = sanitizeHttpUrl(item?.mobileUrl || item?.url);
  const hotText = formatHotScore(item?.hot);

  return (
    <Drawer
      title={
        <Space size={8}>
          <BulbOutlined />
          <span>AI 热点解读</span>
        </Space>
      }
      width="min(560px, 100vw)"
      open={open}
      onClose={onClose}
      extra={
        aiAvailable &&
        item && (
          <Button
            size="small"
            icon={<ReloadOutlined />}
            loading={loading}
            onClick={() => onRetry(true)}
          >
            重新解读
          </Button>
        )
      }
    >
      {item && (
        <Flex vertical gap={16}>
          <div className="hot-live-interpret-source-card">
            <Flex align="center" gap={8} wrap style={{ marginBottom: 8 }}>
              <Tag color="blue">{sourceTitle}</Tag>
              {hotText && (
                <Tag icon={<FireOutlined />} color="volcano">
                  {hotText}
                </Tag>
              )}
              {item.author && <Tag>{item.author}</Tag>}
            </Flex>
            <Typography.Title level={5} style={{ margin: 0 }}>
              {item.title}
            </Typography.Title>
            {item.desc && (
              <Typography.Paragraph
                type="secondary"
                style={{ marginTop: 8, marginBottom: 0, fontSize: 13 }}
              >
                {item.desc}
              </Typography.Paragraph>
            )}
            {itemUrl && (
              <div style={{ marginTop: 8 }}>
                <Typography.Link
                  href={itemUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  查看原文 <ExportOutlined />
                </Typography.Link>
              </div>
            )}
          </div>

          {!aiAvailable && (
            <Alert
              type="warning"
              showIcon
              title="未配置 AI 模型密钥"
              description="当前服务未配置 OPENAI_API_KEY，暂无法生成热点解读。请前往「配置 → 运行时配置 → 共用模型」或服务端环境变量中配置。"
            />
          )}

          {aiAvailable && loading && (
            <Flex vertical gap={12}>
              <Alert
                type="info"
                showIcon
                title={
                  searchAvailable
                    ? '正在结合联网搜索结果生成 AI 解读…'
                    : '正在分析热点内容并生成 AI 解读…'
                }
              />
              <Skeleton active paragraph={{ rows: 6 }} />
            </Flex>
          )}

          {aiAvailable && !loading && error != null && (
            <Alert
              type="error"
              showIcon
              title="AI 解读失败"
              description={describeAdminError(error)}
              action={
                <Button size="small" onClick={() => onRetry(false)}>
                  重试
                </Button>
              }
            />
          )}

          {aiAvailable && !loading && !error && result && (
            <Flex vertical gap={16}>
              {result.tags.length > 0 && (
                <Flex gap={6} wrap>
                  {result.tags.map((tag) => (
                    <Tag key={tag} color="geekblue">
                      {tag}
                    </Tag>
                  ))}
                </Flex>
              )}

              <div className="hot-live-interpret-summary">
                <Typography.Text
                  strong
                  style={{ display: 'block', marginBottom: 6 }}
                >
                  核心摘要
                </Typography.Text>
                <Typography.Paragraph style={{ margin: 0 }}>
                  {result.summary}
                </Typography.Paragraph>
              </div>

              {result.background && (
                <div>
                  <Typography.Text
                    strong
                    style={{ display: 'block', marginBottom: 6 }}
                  >
                    事件背景
                  </Typography.Text>
                  <Typography.Paragraph style={{ margin: 0 }}>
                    {result.background}
                  </Typography.Paragraph>
                </div>
              )}

              {result.keyPoints.length > 0 && (
                <div>
                  <Typography.Text
                    strong
                    style={{ display: 'block', marginBottom: 6 }}
                  >
                    关键看点
                  </Typography.Text>
                  <ul className="hot-live-interpret-points">
                    {result.keyPoints.map((point, index) => (
                      <li key={index}>{point}</li>
                    ))}
                  </ul>
                </div>
              )}

              {result.impact && (
                <div>
                  <Typography.Text
                    strong
                    style={{ display: 'block', marginBottom: 6 }}
                  >
                    影响与关注方向
                  </Typography.Text>
                  <Typography.Paragraph style={{ margin: 0 }}>
                    {result.impact}
                  </Typography.Paragraph>
                </div>
              )}

              {result.references.length > 0 && (
                <div>
                  <Typography.Text
                    strong
                    style={{ display: 'block', marginBottom: 6 }}
                  >
                    参考资料
                  </Typography.Text>
                  <Flex vertical gap={6}>
                    {result.references.map((ref) => (
                      <Typography.Link
                        key={ref.url}
                        href={ref.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        ellipsis
                      >
                        {ref.title} <ExportOutlined />
                      </Typography.Link>
                    ))}
                  </Flex>
                </div>
              )}

              <Divider style={{ margin: '4px 0' }} />

              <Flex align="center" justify="space-between" gap={8} wrap>
                <Space size={6} wrap>
                  <Tag>{result.model}</Tag>
                  {result.searchProvider && (
                    <Tag color="cyan">搜索：{result.searchProvider}</Tag>
                  )}
                  <Tag color={result.fromCache ? 'default' : 'green'}>
                    {result.fromCache ? '缓存命中' : '实时生成'}
                  </Tag>
                </Space>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  生成于 {formatDateTime(result.generatedAt)}
                </Typography.Text>
              </Flex>
            </Flex>
          )}
        </Flex>
      )}
    </Drawer>
  );
}
