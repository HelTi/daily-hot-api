import { useCallback } from 'react';
import { RightOutlined } from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  Empty,
  Flex,
  Input,
  Pagination,
  Skeleton,
  Typography,
} from 'antd';
import { getXPostFeed, listXPostAccounts } from '../../api/admin';
import { Link, routeQuery } from '../../router';
import { AccountIdentity, actionError } from './AccountDisplay';
import { accountPath, CONFIG_PATH, readPage, updateQuery } from './navigation';
import { PostFeed, readPostFilters } from './PostFeed';
import { useRequest } from '../../hooks/useRequest';

const DIRECTORY_PAGE_SIZE = 8;

function AccountDirectory({
  location,
  revision,
}: {
  location: string;
  revision: number;
}) {
  const query = routeQuery(location);
  const page = readPage(query.get('accountsPage'));
  const q = query.get('accountQ')?.trim().slice(0, 120) ?? '';
  const fetchAccounts = useCallback(
    () => listXPostAccounts(page, DIRECTORY_PAGE_SIZE, { q, scope: 'all' }),
    [page, q],
  );
  const { data, error, loading, reload } = useRequest(fetchAccounts, revision);
  const search = (value: string) =>
    updateQuery(location, { accountQ: value.trim(), accountsPage: undefined });

  return (
    <Card className="x-directory-card" size="small">
      <Flex vertical gap={12}>
        <Flex gap={8} align="baseline">
          <Typography.Title level={5}>账号存档</Typography.Title>
          {data && (
            <Typography.Text type="secondary">{data.total} 个</Typography.Text>
          )}
        </Flex>
        <Input.Search
          key={q}
          defaultValue={q}
          aria-label="搜索账号存档"
          placeholder="显示名或 @用户名"
          maxLength={120}
          allowClear
          onSearch={search}
        />
        {loading && !data && <Skeleton active paragraph={{ rows: 4 }} />}
        {error != null && (
          <Alert
            type="error"
            showIcon
            title="账号加载失败"
            description={actionError(error)}
            action={
              <Button size="small" onClick={() => void reload()}>
                重试
              </Button>
            }
          />
        )}
        {data && !error && data.items.length === 0 && (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={q ? '没有匹配的账号' : '暂无账号存档'}
          >
            {q ? (
              <Button onClick={() => search('')}>清除搜索</Button>
            ) : (
              <Link to={CONFIG_PATH}>添加账号</Link>
            )}
          </Empty>
        )}
        {data && data.items.length > 0 && (
          <ul className="x-directory-list">
            {data.items.map((account) => (
              <li key={account.id}>
                <Link
                  to={accountPath(account.id, location)}
                  className="x-directory-link"
                >
                  <AccountIdentity account={account} />
                  <RightOutlined className="x-directory-chevron" />
                </Link>
              </li>
            ))}
          </ul>
        )}
        {data && (
          <Pagination
            size="small"
            simple
            hideOnSinglePage
            current={page}
            total={data.total}
            pageSize={DIRECTORY_PAGE_SIZE}
            onChange={(next) =>
              updateQuery(location, {
                accountsPage: next > 1 ? String(next) : undefined,
              })
            }
          />
        )}
      </Flex>
    </Card>
  );
}

export function PostsBrowsePage({
  location,
  revision,
}: {
  location: string;
  revision: number;
}) {
  const { q, type, media } = readPostFilters(location);
  const load = useCallback(
    (cursor?: string) => getXPostFeed({ q, type, media }, cursor),
    [q, type, media],
  );
  return (
    <div className="x-browse-grid">
      <aside className="x-browse-directory" aria-label="账号存档">
        <AccountDirectory location={location} revision={revision} />
      </aside>
      <div className="x-browse-feed">
        <PostFeed
          title="最新帖子"
          location={location}
          revision={revision}
          load={load}
          empty="监控账号完成首次同步后，帖子会出现在这里"
          linkAuthors
        />
      </div>
    </div>
  );
}
