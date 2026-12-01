import { UserOutlined } from '@ant-design/icons';
import { Avatar, Flex, Tag, Typography } from 'antd';
import type { AdminXPostAccount, AdminXPostProviderState } from '@contracts';
import { AdminApiError, describeAdminError } from '../../api/admin';
import { formatDateTime } from '../../utils/format';

const SYNC_STATUS = {
  pending: { label: '等待首抓', color: 'processing' },
  ready: { label: '同步正常', color: 'success' },
  delayed: { label: '同步延迟', color: 'warning' },
  paused: { label: '已暂停', color: 'default' },
} as const;

const FAILURE_LABELS: Record<string, string> = {
  x_account_identity_conflict: '作者身份不符',
  x_account_not_found: '账号资料找不到',
  x_account_not_public: '账号已受保护',
  x_username_conflict: '公开用户名冲突',
  x_request_budget_exhausted: '今日请求额度已用完',
  x_provider_rate_limited: 'SocialData 限流',
  x_provider_balance: 'SocialData 余额不足',
  x_provider_auth: 'SocialData 凭据或权限异常',
  x_provider_timeout: 'SocialData 请求超时',
  x_provider_network_error: 'SocialData 连接失败',
  x_provider_invalid_response: 'SocialData 返回格式异常',
  x_provider_error: 'SocialData 请求失败',
  x_pagination_stalled: '分页没有进展',
  x_storage_unavailable: '数据库暂不可用',
  x_sync_deadline: '本轮同步超时',
};

export function failureText(code: string) {
  return FAILURE_LABELS[code] ?? code;
}

export function actionError(error: unknown) {
  if (error instanceof AdminApiError && error.message) {
    return error.retryAfterSeconds
      ? error.message + '，' + error.retryAfterSeconds + ' 秒后可重试'
      : error.message;
  }
  return describeAdminError(error);
}

export function time(iso: string | null) {
  return iso ? formatDateTime(iso) : '—';
}

export function providerBlock(
  provider: AdminXPostProviderState,
): string | undefined {
  const { usage } = provider;
  if (!provider.providerConfigured)
    return '请在部署环境配置 SOCIALDATA_API_KEY';
  if (usage.blockedUntil) {
    return (
      (usage.blockCode ? failureText(usage.blockCode) : '供应商暂不可用') +
      '，预计恢复于 ' +
      time(usage.blockedUntil)
    );
  }
  if (usage.requests >= usage.requestLimit) {
    return '今日请求额度已用完，额度重置于 ' + time(usage.resetsAt);
  }
}

type AccountIdentity = Pick<
  AdminXPostAccount,
  'displayName' | 'username' | 'avatarUrl'
>;

export function AccountAvatar({
  account,
  size = 36,
}: {
  account: AccountIdentity;
  size?: number;
}) {
  return (
    <Avatar
      size={size}
      className="x-account-avatar"
      icon={account.displayName ? undefined : <UserOutlined />}
      src={
        account.avatarUrl && (
          <img src={account.avatarUrl} alt="" referrerPolicy="no-referrer" />
        )
      }
    >
      {Array.from(account.displayName)[0]}
    </Avatar>
  );
}

export function AccountIdentity({ account }: { account: AccountIdentity }) {
  return (
    <Flex className="x-account-identity" gap={10} align="center">
      <AccountAvatar account={account} />
      <div className="x-account-name">
        <strong>{account.displayName}</strong>
        <span>@{account.username}</span>
      </div>
    </Flex>
  );
}

export function AccountStatus({ account }: { account: AdminXPostAccount }) {
  const status = account.removedAt
    ? { label: '已移出监控', color: 'default' }
    : account.availability === 'review_required'
      ? { label: '待校验', color: 'warning' }
      : SYNC_STATUS[account.status];
  return (
    <Flex align="center" gap={6} wrap>
      <Tag color={status.color}>{status.label}</Tag>
      {account.pendingPages && <Tag color="processing">待续页</Tag>}
    </Flex>
  );
}

export function VisibilityTag({ account }: { account: AdminXPostAccount }) {
  const visible = account.visible && account.availability === 'public';
  return (
    <Tag color={visible ? 'cyan' : 'default'}>
      {visible ? '访客可见' : '仅后台'}
    </Tag>
  );
}

export function AccountSyncError({ account }: { account: AdminXPostAccount }) {
  if (!account.lastErrorCode) return null;
  return (
    <Typography.Text type="secondary">
      {failureText(account.lastErrorCode)}
      {account.consecutiveFailures > 0 &&
        ' · 连续 ' + account.consecutiveFailures + ' 次'}
    </Typography.Text>
  );
}
