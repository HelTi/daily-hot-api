import { useState, type ReactNode } from 'react';
import {
  ExportOutlined,
  PictureOutlined,
  PlayCircleOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Empty,
  Flex,
  Image,
  Input,
  Segmented,
  Skeleton,
  Tag,
  Typography,
} from 'antd';
import type {
  AdminXPostFeedItem,
  AdminXPostFilters,
  XPostItem,
} from '@contracts';
import { Link, routeQuery } from '../../router';
import { formatDateTime } from '../../utils/format';
import { AccountAvatar, AccountIdentity, actionError } from './AccountDisplay';
import { accountPath, updateQuery } from './navigation';
import { useRequest } from '../../hooks/useRequest';

type TimelinePost = XPostItem & { author?: AdminXPostFeedItem['author'] };
type FeedPage = { items: TimelinePost[]; nextCursor: string | null };

const POST_TYPES = [
  { label: '全部', value: 'all' },
  { label: '原创', value: 'original' },
  { label: '引用', value: 'quote' },
] as const;

export function readPostFilters(location: string): AdminXPostFilters {
  const query = routeQuery(location);
  const type = query.get('type');
  return {
    q: query.get('q')?.trim().slice(0, 120) || undefined,
    type: type === 'original' || type === 'quote' ? type : undefined,
    media: query.get('media') === 'with' ? 'with' : undefined,
  };
}

function MediaThumbnail({ previewUrl, kind }: XPostItem['media'][number]) {
  const [failed, setFailed] = useState(false);
  const label = kind === 'video' ? '视频封面' : '帖子图片';
  return (
    <div className="x-post-thumbnail">
      {failed ? (
        <div className="x-media-fallback">
          <PictureOutlined aria-hidden /> {label}暂不可预览
        </div>
      ) : (
        <Image
          src={previewUrl}
          alt={label}
          aria-label={`放大查看${label}`}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          preview={{ cover: <PictureOutlined aria-hidden /> }}
        />
      )}
      {!failed && kind === 'video' && (
        <span className="x-video-label">
          <PlayCircleOutlined aria-hidden /> 视频封面
        </span>
      )}
    </div>
  );
}

function PostMedia({ media }: { media: XPostItem['media'] }) {
  return (
    <Image.PreviewGroup>
      <div className="x-post-media">
        {media.map((item, index) => (
          <MediaThumbnail key={item.previewUrl + index} {...item} />
        ))}
      </div>
    </Image.PreviewGroup>
  );
}

/** 正文与引用正文共用的折叠展示：超过 6 行或 360 字时默认收起。 */
function CollapsibleText({
  text,
  className,
}: {
  text: string;
  className: string;
}) {
  const [expanded, setExpanded] = useState(false);
  if (!text) return null;
  const preview = Array.from(text.split('\n', 6).join('\n'))
    .slice(0, 360)
    .join('');
  const long = preview.length < text.length;
  return (
    <>
      <p className={`${className}${long && !expanded ? ' is-collapsed' : ''}`}>
        {long && !expanded ? preview.trimEnd() + '…' : text}
      </p>
      {long && (
        <Button
          type="link"
          size="small"
          className="x-expand-post"
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded ? '收起全文' : '展开全文'}
        </Button>
      )}
    </>
  );
}

/** 引用帖内容快照；老帖子只有引用链接时由调用方展示回退提示。 */
function QuotePost({ quote }: { quote: NonNullable<XPostItem['quote']> }) {
  return (
    <div className="x-quote-card">
      {quote.author && (
        <Flex align="center" gap={8} wrap className="x-quote-author">
          <AccountAvatar account={quote.author} size={20} />
          <strong>{quote.author.displayName}</strong>
          <span>@{quote.author.username}</span>
        </Flex>
      )}
      <CollapsibleText text={quote.text} className="x-quote-text" />
      {quote.media.length > 0 && <PostMedia media={quote.media} />}
      <a
        className="x-quote-link"
        href={quote.url}
        target="_blank"
        rel="noopener noreferrer"
      >
        查看被引用帖 <ExportOutlined aria-hidden />
      </a>
    </div>
  );
}

function TimelineItem({
  post,
  origin,
}: {
  post: TimelinePost;
  origin?: string;
}) {
  return (
    <article className="x-timeline-item">
      <Flex justify="space-between" align="center" gap={8} wrap>
        {post.author && origin && (
          <Link
            className="x-account-link"
            to={accountPath(post.author.id, origin)}
          >
            <AccountIdentity account={post.author} />
          </Link>
        )}
        <Flex align="center" gap={8} wrap>
          <Tag color={post.type === 'quote' ? 'geekblue' : 'default'}>
            {post.type === 'quote' ? '引用' : '原创'}
          </Tag>
          <time className="x-post-time" dateTime={post.publishedAt}>
            {formatDateTime(post.publishedAt)}
          </time>
        </Flex>
      </Flex>
      <CollapsibleText text={post.text} className="x-post-text" />
      {post.media.length > 0 && <PostMedia media={post.media} />}
      {post.quote ? (
        <QuotePost quote={post.quote} />
      ) : (
        post.quoteUrl && (
          <div className="x-quote-card is-legacy">
            <Typography.Text type="secondary">引用内容未存档</Typography.Text>
            <a
              className="x-quote-link"
              href={post.quoteUrl}
              target="_blank"
              rel="noopener noreferrer"
            >
              查看被引用帖 <ExportOutlined aria-hidden />
            </a>
          </div>
        )
      )}
      <Flex align="center" gap={12} wrap className="x-post-actions">
        <a href={post.url} target="_blank" rel="noopener noreferrer">
          查看原帖 <ExportOutlined aria-hidden />
        </a>
        <Typography.Text
          copyable={{
            text: post.url,
            tooltips: ['复制原帖链接', '已复制原帖链接'],
          }}
        />
      </Flex>
    </article>
  );
}

export function PostList({
  items,
  origin,
}: {
  items: TimelinePost[];
  origin?: string;
}) {
  return (
    <div className="x-timeline">
      {items.map((post) => (
        <TimelineItem key={post.tweetId} post={post} origin={origin} />
      ))}
    </div>
  );
}

interface MorePosts {
  base: FeedPage;
  items: TimelinePost[];
  nextCursor: string | null;
  loading: boolean;
  error?: string;
}

export function PostFeed({
  location,
  load,
  revision,
  title,
  empty,
  onRefresh,
  linkAuthors,
}: {
  location: string;
  load: (cursor?: string) => Promise<FeedPage>;
  revision: number;
  title: string;
  empty: ReactNode;
  onRefresh?: () => void;
  linkAuthors?: boolean;
}) {
  const filters = readPostFilters(location);
  const { data, error, loading, reload } = useRequest(load, revision);
  const [more, setMore] = useState<MorePosts>();
  const extra = more?.base === data ? more : undefined;
  const items = extra?.items ?? data?.items ?? [];
  const cursor = extra ? extra.nextCursor : data?.nextCursor;
  const filtered = !!(filters.q || filters.type || filters.media);
  const clear = () =>
    updateQuery(location, { q: undefined, type: undefined, media: undefined });

  async function loadOlder() {
    if (!data || !cursor || extra?.loading) return;
    const next = { base: data, items, nextCursor: cursor, loading: true };
    setMore(next);
    try {
      const page = await load(cursor);
      setMore((current) =>
        current === next
          ? {
              base: data,
              items: [...items, ...page.items],
              nextCursor: page.nextCursor,
              loading: false,
            }
          : current,
      );
    } catch (failure) {
      setMore((current) =>
        current === next
          ? { ...next, error: actionError(failure), loading: false }
          : current,
      );
    }
  }

  return (
    <Card className="x-feed-card">
      <div className="x-feed-controls">
        <Flex justify="space-between" align="center" gap={8} wrap>
          <Flex align="baseline" gap={8} wrap>
            <Typography.Title level={4}>{title}</Typography.Title>
            {items.length > 0 && (
              <Typography.Text type="secondary">
                已加载 {items.length} 条
              </Typography.Text>
            )}
          </Flex>
          <Button
            size="small"
            icon={<ReloadOutlined aria-hidden />}
            loading={loading}
            onClick={() => {
              if (onRefresh) onRefresh();
              else void reload();
            }}
          >
            刷新存档
          </Button>
        </Flex>
        <div className="x-feed-filters">
          <Input.Search
            key={filters.q ?? ''}
            defaultValue={filters.q}
            aria-label="搜索帖子正文"
            placeholder="搜索帖子正文"
            maxLength={120}
            allowClear
            onSearch={(value) => updateQuery(location, { q: value.trim() })}
          />
          <Flex align="center" gap={12} wrap>
            <Segmented
              aria-label="帖子类型"
              value={filters.type ?? 'all'}
              options={[...POST_TYPES]}
              onChange={(value) =>
                updateQuery(location, {
                  type: value === 'all' ? undefined : value,
                })
              }
            />
            <Checkbox
              checked={filters.media === 'with'}
              onChange={(event) =>
                updateQuery(location, {
                  media: event.target.checked ? 'with' : undefined,
                })
              }
            >
              仅含媒体
            </Checkbox>
          </Flex>
        </div>
      </div>
      {error != null && (
        <Alert
          type="error"
          showIcon
          title="帖子加载失败"
          description={actionError(error)}
          action={
            <Button size="small" onClick={() => void reload()}>
              重试加载
            </Button>
          }
        />
      )}
      {loading && !data && <Skeleton active paragraph={{ rows: 4 }} />}
      {data && !error && items.length === 0 && !cursor && (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={filtered ? '没有符合条件的帖子' : empty}
        >
          {filtered && <Button onClick={clear}>清除筛选</Button>}
        </Empty>
      )}
      <PostList items={items} origin={linkAuthors ? location : undefined} />
      {cursor && (
        <Flex vertical align="center" gap={8} className="x-feed-footer">
          {extra?.error && (
            <Typography.Text type="danger" role="alert">
              {extra.error}
            </Typography.Text>
          )}
          <Button
            loading={extra?.loading}
            disabled={loading}
            onClick={() => void loadOlder()}
          >
            {extra?.error ? '重试加载更早帖子' : '加载更早帖子'}
          </Button>
        </Flex>
      )}
      {data && !cursor && items.length > 0 && (
        <div className="x-feed-footer">
          <Typography.Text type="secondary">已显示全部匹配帖子</Typography.Text>
        </div>
      )}
    </Card>
  );
}
