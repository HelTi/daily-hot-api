import type { AdminSettingField, AdminSettingValue } from '@contracts';

/** 把类型化设置值格式化成页面上的可读文本（列表用顿号、补上单位）。 */
export function formatFieldValue(
  field: Pick<AdminSettingField, 'type' | 'unit' | 'options'>,
  value: AdminSettingValue | undefined,
): string {
  if (value === undefined) return '—';
  if (Array.isArray(value)) {
    if (value.length === 0) return '（空列表）';
    const labels = new Map(
      (field.options ?? []).map((option) => [option.value, option.label]),
    );
    return value.map((item) => labels.get(item) ?? item).join('、');
  }
  if (typeof value === 'boolean') return value ? '开启' : '关闭';
  const text = String(value);
  if (text.length === 0) return '（留空）';
  return field.type === 'integer' && field.unit
    ? `${text} ${field.unit}`
    : text;
}

/** 密钥字段只展示「已配置 / 未配置」，真实值不会下发到浏览器。 */
export function formatSecretState(configured: boolean | undefined): string {
  return configured ? '已配置' : '未配置';
}

/** 服务端的 ISO 时间转成 `YYYY-MM-DD HH:mm:ss`，解析失败时原样展示。 */
export function formatDateTime(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone,
  }).format(date);
}

/** 服务端的 ISO 时间转成 `HH:mm:ss`，解析失败时返回 `—`。 */
export function formatClockTime(iso: string, timeZone?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
    timeZone,
  }).format(date);
}

/** 毫秒耗时转成便于阅读的文本；任务尚未结束或没有耗时数据时显示「—」。 */
export function formatDuration(durationMs: number | undefined): string {
  if (durationMs === undefined || !Number.isFinite(durationMs)) return '—';
  const safeMs = Math.max(0, durationMs);
  if (safeMs < 1000) return `${Math.round(safeMs)} 毫秒`;
  const totalSeconds = safeMs / 1000;
  if (totalSeconds < 60) {
    // 59.96 秒这类值四舍五入会变成「60.0 秒」，直接进位成 1 分更好读。
    return totalSeconds >= 59.95 ? '1 分' : `${totalSeconds.toFixed(1)} 秒`;
  }
  let totalMinutes = Math.floor(totalSeconds / 60);
  let seconds = Math.round(totalSeconds - totalMinutes * 60);
  // 秒数向上取整到 60 时进位到分钟，避免出现「2 分 60 秒」。
  if (seconds === 60) {
    totalMinutes += 1;
    seconds = 0;
  }
  if (totalMinutes < 60) {
    return seconds === 0
      ? `${totalMinutes} 分`
      : `${totalMinutes} 分 ${seconds} 秒`;
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (minutes === 0) return `${hours} 小时`;
  return `${hours} 小时 ${minutes} 分`;
}

/** 距离某个未来时间点还有多久，用于「下次自动执行」的相对提示。 */
export function formatRelativeToNow(iso: string): string {
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return '';
  const remaining = target - Date.now();
  if (remaining <= 0) return '即将执行';
  return `还有 ${formatDuration(remaining)}`;
}
