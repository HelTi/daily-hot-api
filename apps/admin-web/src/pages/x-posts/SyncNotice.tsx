import { Alert } from 'antd';
import { Link } from '../../router';
import { X_SYNC_RUNS_PATH } from './navigation';
import type { AccountSync } from './useAccountSync';

export function SyncNotice({
  sync,
  accountId,
}: {
  sync: AccountSync;
  accountId?: string;
}) {
  const { run } = sync;
  if (!run || (accountId && run.accountId !== accountId)) return null;
  if (run.phase !== 'finished') {
    return (
      <Alert
        showIcon
        type="info"
        title="正在同步帖子"
        description="本轮结束后将自动更新存档和同步状态。"
      />
    );
  }
  return (
    <Alert
      showIcon
      type={run.type}
      title={run.text}
      action={
        run.type !== 'success' && <Link to={X_SYNC_RUNS_PATH}>执行记录</Link>
      }
      closable={{ onClose: sync.dismiss }}
    />
  );
}
