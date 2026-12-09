import { useCallback, useState } from 'react';
import {
  ArrowLeftOutlined,
  ExportOutlined,
  SafetyCertificateOutlined,
  SettingOutlined,
  SyncOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App,
  Button,
  Card,
  Descriptions,
  Flex,
  Result,
  Skeleton,
  Tooltip,
  Typography,
} from 'antd';
import {
  AdminApiError,
  getXPostAccount,
  getXPostArchive,
  revalidateXPostAccount,
} from '../../api/admin';
import { Link } from '../../router';
import {
  AccountAvatar,
  AccountStatus,
  AccountSyncError,
  actionError,
  providerBlock,
  time,
  VisibilityTag,
} from './AccountDisplay';
import { AccountEditor } from './AccountEditor';
import { CONFIG_PATH, returnPath, X_SYNC_RUNS_PATH } from './navigation';
import { PostFeed, readPostFilters } from './PostFeed';
import { SyncNotice } from './SyncNotice';
import type { AccountSync } from './useAccountSync';
import { useRequest } from '../../hooks/useRequest';

export function AccountPostsPage({
  id,
  location,
  revision,
  sync,
  onChange,
}: {
  id: string;
  location: string;
  revision: number;
  sync: AccountSync;
  onChange: () => void;
}) {
  const { message } = App.useApp();
  const [editing, setEditing] = useState(false);
  const [validating, setValidating] = useState(false);
  const { q, type, media } = readPostFilters(location);
  const loadAccount = useCallback(() => getXPostAccount(id), [id]);
  const loadFeed = useCallback(
    (cursor?: string) => getXPostArchive(id, { q, type, media }, cursor),
    [id, q, type, media],
  );
  const { data, loading, error, reload } = useRequest(loadAccount, revision);
  const back = returnPath(location);
  const notFound = error instanceof AdminApiError && error.status === 404;

  async function revalidate() {
    setValidating(true);
    try {
      await revalidateXPostAccount(id);
      message.success('账号资料已校验');
    } catch (failure) {
      message.error(actionError(failure));
    } finally {
      setValidating(false);
      onChange();
    }
  }

  const backLink = (
    <Link className="x-secondary-link x-back-link" to={back}>
      <ArrowLeftOutlined aria-hidden />{' '}
      {back.startsWith(CONFIG_PATH) ? '返回监控配置' : '返回帖子浏览'}
    </Link>
  );

  if (!data) {
    return (
      <Flex vertical gap={16}>
        {backLink}
        <Card>
          {loading ? (
            <Skeleton active avatar paragraph={{ rows: 3 }} />
          ) : (
            <Result
              status={notFound ? '404' : 'error'}
              title={notFound ? '找不到该监控账号' : '账号详情加载失败'}
              subTitle={
                notFound ? '可返回名单选择其他账号。' : actionError(error)
              }
              extra={
                !notFound && (
                  <Button type="primary" onClick={() => void reload()}>
                    重试加载
                  </Button>
                )
              }
            />
          )}
        </Card>
      </Flex>
    );
  }

  const { account } = data;
  const removed = !!account.removedAt;
  const block = providerBlock(data);
  const requiresReview = account.availability === 'review_required';
  const syncReason =
    block ??
    (requiresReview
      ? '请先重新校验账号资料'
      : !account.enabled
        ? '账号已暂停，请在监控配置中恢复'
        : sync.busy
          ? '有同步任务正在执行'
          : undefined);
  const runningHere = sync.busy && sync.run?.accountId === id;

  return (
    <Flex vertical gap={16}>
      {backLink}
      {error != null && (
        <Alert
          type="error"
          showIcon
          title="同步状态更新失败"
          description={actionError(error)}
          action={
            <Button size="small" onClick={() => void reload()}>
              重试
            </Button>
          }
        />
      )}
      <Card className="x-profile">
        <Flex align="center" justify="space-between" gap={16} wrap>
          <Flex align="center" gap={16} className="x-profile-identity">
            <AccountAvatar account={account} size={60} />
            <div>
              <Typography.Title level={3}>
                {account.displayName}
              </Typography.Title>
              <a
                href={'https://x.com/' + encodeURIComponent(account.username)}
                target="_blank"
                rel="noopener noreferrer"
                className="x-secondary-link"
              >
                @{account.username} <ExportOutlined aria-hidden />
              </a>
            </div>
          </Flex>
          {!removed && (
            <Flex align="center" gap={8} wrap>
              <Button
                icon={<SettingOutlined aria-hidden />}
                onClick={() => setEditing(true)}
              >
                监控配置
              </Button>
              {requiresReview ? (
                <Tooltip title={block}>
                  <span>
                    <Button
                      type="primary"
                      icon={<SafetyCertificateOutlined aria-hidden />}
                      disabled={!!block}
                      loading={validating}
                      onClick={() => void revalidate()}
                    >
                      重新校验资料
                    </Button>
                  </span>
                </Tooltip>
              ) : (
                <Tooltip title={runningHere ? undefined : syncReason}>
                  <span>
                    <Button
                      type="primary"
                      icon={<SyncOutlined aria-hidden />}
                      disabled={!!syncReason && !runningHere}
                      loading={runningHere}
                      onClick={() => void sync.start(id)}
                    >
                      立即同步
                    </Button>
                  </span>
                </Tooltip>
              )}
            </Flex>
          )}
        </Flex>
        <div className="x-profile-summary">
          <div>
            <span>账号状态</span>
            <AccountStatus account={account} />
          </div>
          <div>
            <span>已归档</span>
            <strong>{data.postCount.toLocaleString()} 条</strong>
          </div>
          <div>
            <span>{removed ? '移出时间' : '同步间隔'}</span>
            <strong>
              {removed
                ? time(account.removedAt)
                : `${account.intervalMinutes} 分钟`}
            </strong>
          </div>
          <div>
            <span>访客可见性</span>
            <VisibilityTag account={account} />
          </div>
        </div>
      </Card>
      {block && !removed && (
        <Alert
          type="warning"
          showIcon
          title="新帖同步暂不可用"
          description={block}
        />
      )}
      {!removed && <SyncNotice sync={sync} accountId={id} />}
      <div className="x-browse-grid x-detail-grid">
        <div className="x-browse-feed">
          <PostFeed
            title="已归档帖子"
            location={location}
            load={loadFeed}
            revision={revision}
            onRefresh={onChange}
            empty={
              removed || account.lastSuccessAt
                ? '本地存档暂无帖子'
                : account.enabled && !requiresReview
                  ? '等待首次同步完成'
                  : '账号恢复同步后会开始归档帖子'
            }
          />
        </div>
        <aside aria-label="同步详情">
          <Card size="small" className="x-detail-card">
            <Typography.Title level={5}>同步详情</Typography.Title>
            <Descriptions
              column={1}
              colon={false}
              layout="vertical"
              size="small"
              items={[
                {
                  key: 'lastSuccessAt',
                  label: '上次成功',
                  children: time(account.lastSuccessAt),
                },
                {
                  key: 'nextSyncAt',
                  label: '计划下次同步',
                  children: time(account.nextSyncAt),
                },
                {
                  key: 'lastAttemptAt',
                  label: '上次尝试',
                  children: time(account.lastAttemptAt),
                },
                {
                  key: 'lastProfileCheckedAt',
                  label: '上次资料校验',
                  children: time(data.lastProfileCheckedAt),
                },
                {
                  key: 'id',
                  label: 'X 用户 ID',
                  children: (
                    <Typography.Text copyable>{account.id}</Typography.Text>
                  ),
                },
              ]}
            />
            <AccountSyncError account={account} />
            <Link
              className="x-secondary-link x-detail-runs"
              to={X_SYNC_RUNS_PATH}
            >
              查看执行记录
            </Link>
          </Card>
        </aside>
      </div>
      {editing && !removed && (
        <AccountEditor
          account={account}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            onChange();
          }}
        />
      )}
    </Flex>
  );
}
