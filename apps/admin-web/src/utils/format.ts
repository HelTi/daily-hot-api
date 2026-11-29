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
  return field.type === 'integer' && field.unit
    ? `${text} ${field.unit}`
    : text;
}

/** 服务端的 ISO 时间转成 `YYYY-MM-DD HH:mm:ss`，解析失败时原样展示。 */
export function formatDateTime(iso: string): string {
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
  }).format(date);
}
