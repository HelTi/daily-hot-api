import { useCallback, useState } from 'react';
import {
  ClockCircleOutlined,
  EllipsisOutlined,
  PlusOutlined,
  ReloadOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App,
  Button,
  Card,
  Dropdown,
  Empty,
  Flex,
  Input,
  Pagination,
  Progress,
  Select,
  Skeleton,
  Typography,
  type MenuProps,
} from 'antd';
import type {
  AdminXPostAccount,
  AdminXPostAccountFilters,
  AdminXPostProviderState,
} from '@contracts';
import {
  editXPostAccount,
  listXPostAccounts,
  removeXPostAccount,
  revalidateXPostAccount,
} from '../../api/admin';
import { Link, navigate, routeQuery } from '../../router';
import {
  AccountIdentity,
  AccountStatus,
  AccountSyncError,
  actionError,
  providerBlock,
  time,
  VisibilityTag,
} from './AccountDisplay';
import { AccountEditor } from './AccountEditor';
import {
  accountPath,
  CONFIG_PATH,
  readPage,
  updateQuery,
  X_SYNC_RUNS_PATH,
} from './navigation';
import { SyncNotice } from './SyncNotice';
import type { AccountSync } from './useAccountSync';
import { useRequest } from '../../hooks/useRequest';

const PAGE_SIZE = 20;
const SYNC_FILTERS = [
  { value: 'enabled', label: '已启用' },
  { value: 'paused', label: '已暂停' },
  { value: 'review_required', label: '待校验' },
] as const;
const VISIBILITY_FILTERS = [
  { value: 'public', label: '访客可见' },
  { value: 'hidden', label: '仅后台' },
] as const;

function UsageSummary({ provider }: { provider: AdminXPostProviderState }) {
  const { usage } = provider;
  const percent = Math.min(
    100,
    Math.round((usage.requests / usage.requestLimit) * 100),
  );
  return (
    <div className="x-usage-grid">
      <Card size="small" className="x-usage-card">
        <span>今日请求</span>
        <strong>
          {usage.requests.toLocaleString()}{' '}
          <small>/ {usage.requestLimit.toLocaleString()}</small>
        </strong>
        <Progress
          size="small"
          percent={percent}
          showInfo={false}
          status={percent >= 100 ? 'exception' : 'normal'}
        />
      </Card>
      <Card size="small" className="x-usage-card">
        <span>今日返回帖子</span>
        <strong>
          {usage.returnedPosts.toLocaleString()} <small>条</small>
        </strong>
        <Typography.Text type="secondary">
          空搜索 {usage.emptySearches.toLocaleString()} 次
        </Typography.Text>
      </Card>
      <Card size="small" className="x-usage-card">
        <span>今日已知费用估算</span>
        <strong>${usage.estimatedUsd.toFixed(4)}</strong>
        <Typography.Text type="secondary">
          实际费用以 SocialData 账单为准
        </Typography.Text>
      </Card>
    </div>
  );
}

export function AccountsConfigPage({
  location,
  revision,
  sync,
  onChange,
}: {
  location: string;
  revision: number;
  sync: AccountSync;
  onChange: () => void;
}) {
  const { modal, message } = App.useApp();
  const params = routeQuery(location);
  const page = readPage(params.get('page'));
  const q = params.get('q')?.trim().slice(0, 120) ?? '';
  const state = SYNC_FILTERS.find(
    (option) => option.value === params.get('state'),
  )?.value;
  const visibility = VISIBILITY_FILTERS.find(
    (option) => option.value === params.get('visibility'),
  )?.value;
  const load = useCallback(
    () => listXPostAccounts(page, PAGE_SIZE, { q, state, visibility }),
    [page, q, state, visibility],
  );
  const { data, error, loading, reload } = useRequest(load, revision);
  const [editor, setEditor] = useState<AdminXPostAccount | 'create'>();
  const [actionId, setActionId] = useState<string>();
  const block = data && providerBlock(data);
  const canFetch = !!data && !block;
  const filtered = !!(q || state || visibility);

  function filter(fields: AdminXPostAccountFilters) {
    updateQuery(location, { ...fields, page: undefined });
  }

  async function changeAccount(
    account: AdminXPostAccount,
    action: 'revalidate' | 'toggle' | 'hide' | 'remove',
  ) {
    setActionId(account.id);
    try {
      if (action === 'remove') {
        await removeXPostAccount(account.id, account.revision);
        message.success('已删除监控账号');
        if (page > 1 && data?.items.length === 1) {
          updateQuery(location, {
            page: page > 2 ? String(page - 1) : undefined,
          });
        }
      } else if (action === 'revalidate') {
        await revalidateXPostAccount(account.id);
        message.success('账号资料已校验');
      } else {
        await editXPostAccount(account.id, {
          baseRevision: account.revision,
          ...(action === 'hide'
            ? { enabled: false, visible: false }
            : { enabled: !account.enabled }),
        });
        message.success(
          action === 'hide'
            ? '已暂停同步并取消公开'
            : account.enabled
              ? '已暂停同步'
              : '已恢复同步',
        );
      }
    } catch (failure) {
      message.error(actionError(failure));
    } finally {
      setActionId(undefined);
      onChange();
    }
  }

  function accountMenu(account: AdminXPostAccount): MenuProps {
    const changing = !!actionId;
    return {
      items: [
        {
          key: 'sync',
          label: '立即同步',
          disabled:
            !canFetch ||
            !account.enabled ||
            account.availability !== 'public' ||
            sync.busy ||
            changing,
        },
        {
          key: 'toggle',
          label: account.enabled ? '暂停同步' : '恢复同步',
          disabled: changing,
        },
        {
          key: 'revalidate',
          label: '重新校验资料',
          disabled: !canFetch || changing,
        },
        { type: 'divider' },
        {
          key: 'hide',
          label: '暂停同步并取消公开',
          danger: true,
          disabled: changing || (!account.enabled && !account.visible),
        },
        {
          key: 'remove',
          label: '删除监控账号',
          danger: true,
          disabled: changing,
        },
      ],
      onClick: ({ key }) => {
        if (key === 'sync') void sync.start(account.id);
        if (key === 'toggle' || key === 'revalidate')
          void changeAccount(account, key);
        if (key === 'hide') {
          modal.confirm({
            title: `暂停 @${account.username} 的同步并取消公开？`,
            content: '已归档的帖子仍可在后台查看。',
            okText: '确认暂停并取消公开',
            cancelText: '取消',
            okButtonProps: { danger: true },
            onOk: () => changeAccount(account, 'hide'),
          });
        }
        if (key === 'remove') {
          modal.confirm({
            title: `删除监控账号 @${account.username}？`,
            content:
              '该账号将停止同步，并从监控名单和访客页移除。已归档的帖子仍可在后台「帖子浏览」中查看。',
            okText: '删除监控账号',
            cancelText: '取消',
            okButtonProps: { danger: true },
            focusable: { autoFocusButton: 'cancel' },
            onOk: () => changeAccount(account, 'remove'),
          });
        }
      },
    };
  }

  const refresh = () => void reload();
  const openAccount = (id: string) => navigate(accountPath(id, location));

  return (
    <Flex vertical gap={16}>
      {data && <UsageSummary provider={data} />}
      {block && (
        <Alert
          type="warning"
          showIcon
          title="新帖同步暂不可用"
          description={block}
        />
      )}
      <SyncNotice sync={sync} />
      <Card className="x-config-card">
        <div className="x-config-toolbar">
          <Flex justify="space-between" align="center" gap={12} wrap>
            <Flex align="baseline" gap={8}>
              <Typography.Title level={4}>监控账号</Typography.Title>
              {data && (
                <Typography.Text type="secondary">
                  {data.total} 个
                </Typography.Text>
              )}
            </Flex>
            <Flex align="center" gap={8} wrap>
              <Link className="x-secondary-link" to={X_SYNC_RUNS_PATH}>
                <ClockCircleOutlined aria-hidden /> 执行记录
              </Link>
              <Button
                icon={<ReloadOutlined />}
                aria-label="刷新监控名单"
                title="刷新监控名单"
                loading={loading}
                onClick={refresh}
              />
              <Button
                type="primary"
                icon={<PlusOutlined aria-hidden />}
                onClick={() => setEditor('create')}
              >
                添加账号
              </Button>
            </Flex>
          </Flex>
          <Flex align="center" gap={8} wrap>
            <Input.Search
              key={q}
              defaultValue={q}
              placeholder="显示名或 @用户名"
              aria-label="筛选监控账号"
              maxLength={120}
              allowClear
              className="x-config-search"
              onSearch={(value) => filter({ q: value.trim() })}
            />
            <Select
              aria-label="筛选同步状态"
              placeholder="同步状态"
              options={[...SYNC_FILTERS]}
              value={state}
              allowClear
              onChange={(value) => filter({ state: value })}
              className="x-config-select"
            />
            <Select
              aria-label="筛选访客可见性"
              placeholder="访客可见性"
              options={[...VISIBILITY_FILTERS]}
              value={visibility}
              allowClear
              onChange={(value) => filter({ visibility: value })}
              className="x-config-select"
            />
            {filtered && (
              <Button type="text" onClick={() => navigate(CONFIG_PATH)}>
                清除筛选
              </Button>
            )}
          </Flex>
        </div>
        {error != null && (
          <Alert
            type="error"
            showIcon
            title="监控名单加载失败"
            description={actionError(error)}
            action={
              <Button size="small" onClick={refresh}>
                重试
              </Button>
            }
          />
        )}
        {loading && !data && <Skeleton active paragraph={{ rows: 4 }} />}
        {data && !error && data.items.length === 0 && (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              filtered
                ? '没有符合条件的账号'
                : page > 1
                  ? '此页暂无账号'
                  : '还没有监控账号'
            }
          >
            {filtered ? (
              <Button onClick={() => navigate(CONFIG_PATH)}>清除筛选</Button>
            ) : (
              page === 1 && (
                <Button type="primary" onClick={() => setEditor('create')}>
                  添加第一个账号
                </Button>
              )
            )}
          </Empty>
        )}
        {!!data?.items.length && (
          <>
            <div className="x-config-row x-config-columns" aria-hidden>
              <span>账号</span>
              <span>同步状态</span>
              <span>访客可见性</span>
              <span>同步时间</span>
              <span>操作</span>
            </div>
            <ul className="x-config-list" aria-label="监控账号列表">
              {data.items.map((account) => (
                <li key={account.id} className="x-config-row">
                  <Link
                    className="x-account-link"
                    to={accountPath(account.id, location)}
                  >
                    <AccountIdentity account={account} />
                  </Link>
                  <Flex vertical gap={4}>
                    <AccountStatus account={account} />
                    <Typography.Text type="secondary">
                      每 {account.intervalMinutes} 分钟
                    </Typography.Text>
                    <AccountSyncError account={account} />
                  </Flex>
                  <div>
                    <VisibilityTag account={account} />
                  </div>
                  <div className="x-config-times">
                    <span>成功 {time(account.lastSuccessAt)}</span>
                    <span>下次 {time(account.nextSyncAt)}</span>
                  </div>
                  <Flex gap={6} align="center">
                    <Button size="small" onClick={() => setEditor(account)}>
                      配置
                    </Button>
                    <Dropdown trigger={['click']} menu={accountMenu(account)}>
                      <Button
                        size="small"
                        type="text"
                        icon={<EllipsisOutlined />}
                        loading={
                          actionId === account.id ||
                          (sync.busy && sync.run?.accountId === account.id)
                        }
                        aria-label={`更多操作 @${account.username}`}
                      />
                    </Dropdown>
                  </Flex>
                </li>
              ))}
            </ul>
          </>
        )}
        {data && (data.total > PAGE_SIZE || page > 1) && (
          <Flex justify="end" className="x-config-pagination">
            <Pagination
              current={page}
              pageSize={PAGE_SIZE}
              total={data.total}
              showSizeChanger={false}
              onChange={(next) =>
                updateQuery(location, {
                  page: next > 1 ? String(next) : undefined,
                })
              }
            />
          </Flex>
        )}
      </Card>
      {editor && (
        <AccountEditor
          account={editor === 'create' ? undefined : editor}
          provider={data}
          onClose={() => setEditor(undefined)}
          onUsageChange={refresh}
          onView={(id) => {
            setEditor(undefined);
            openAccount(id);
          }}
          onSaved={(account) => {
            setEditor(undefined);
            onChange();
            if (editor === 'create') openAccount(account.id);
          }}
        />
      )}
    </Flex>
  );
}
