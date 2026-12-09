import type { HotHistoryItem } from '../../api/hotHistory';

export function getHotHistoryTime({
  timestamp,
  createdAt,
}: Pick<HotHistoryItem, 'timestamp' | 'createdAt'>) {
  if (typeof timestamp === 'number' && timestamp > 0) {
    const date = new Date(timestamp);
    if (Number.isFinite(date.getTime())) return { date, fromCreatedAt: false };
  }

  // 早期今日头条记录有时把话题 ID 写进 timestamp，使用可核对的入库时间。
  if (createdAt) {
    const date = new Date(createdAt);
    if (Number.isFinite(date.getTime())) return { date, fromCreatedAt: true };
  }
  return undefined;
}
