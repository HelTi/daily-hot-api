/**
 * Dashboard 纯函数格式化与微可视化几何计算。
 *
 * 与 UI 解耦，供 Jest 单测直接覆盖边界条件。
 */

const NUMBER_FORMAT = new Intl.NumberFormat('zh-CN');

export function formatUptime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '—';
  const totalMinutes = Math.floor(seconds / 60);
  if (totalMinutes < 1) return '不足 1 分钟';
  const days = Math.floor(totalMinutes / (60 * 24));
  const hours = Math.floor((totalMinutes % (60 * 24)) / 60);
  const minutes = totalMinutes % 60;

  if (days > 0) {
    return hours > 0 ? `${days} 天 ${hours} 小时` : `${days} 天`;
  }
  if (hours > 0) {
    return minutes > 0 ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`;
  }
  return `${minutes} 分钟`;
}

export function formatMegabytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—';
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

export function formatCompactCount(value: number): string {
  if (!Number.isFinite(value)) return '—';
  const safe = Math.max(0, Math.round(value));
  if (safe >= 10_000) {
    return `${(safe / 1000).toFixed(1)}k`;
  }
  return NUMBER_FORMAT.format(safe);
}

export function formatIntegerCount(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return NUMBER_FORMAT.format(Math.max(0, Math.round(value)));
}

export function formatPastRelative(
  iso: string | null,
  nowMs: number = Date.now(),
): string {
  if (!iso) return '暂无记录';
  const targetMs = Date.parse(iso);
  if (Number.isNaN(targetMs)) return '—';
  const diffMs = Math.max(0, nowMs - targetMs);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} 小时前`;
  const days = Math.floor(hours / 24);
  return `${days} 天前`;
}

export function formatDeltaPercent(delta: number | null): string | null {
  if (delta === null || !Number.isFinite(delta)) return null;
  if (delta === 0) return '持平';
  const sign = delta > 0 ? '+' : '';
  return `${sign}${delta.toFixed(1)}%`;
}

export function computeMeterPercent(used: number, limit: number): number {
  if (!Number.isFinite(used) || !Number.isFinite(limit) || limit <= 0) {
    return 0;
  }
  const ratio = (used / limit) * 100;
  return Math.min(100, Math.max(0, Math.round(ratio * 10) / 10));
}

export function resolveMeterStatus(
  percent: number,
  blocked = false,
): 'normal' | 'warning' | 'danger' {
  if (blocked || percent >= 95) return 'danger';
  if (percent >= 80) return 'warning';
  return 'normal';
}

export function buildSparklinePath(
  values: readonly number[],
  width: number,
  height: number,
  padding = 2,
): { linePath: string; areaPath: string } {
  const safeValues =
    values.length === 0
      ? [0, 0]
      : values.length === 1
        ? [values[0], values[0]]
        : values;

  const innerW = Math.max(1, width - padding * 2);
  const innerH = Math.max(1, height - padding * 2);
  const maxVal = Math.max(...safeValues, 0);
  const minVal = Math.min(...safeValues, 0);
  const span = maxVal - minVal;

  const points = safeValues.map((val, index) => {
    const x = padding + (index / (safeValues.length - 1)) * innerW;
    const normalized = span === 0 ? 0.5 : (val - minVal) / span;
    const y = padding + innerH - normalized * innerH;
    return {
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
    };
  });

  const linePath = points
    .map((pt, index) => `${index === 0 ? 'M' : 'L'}${pt.x} ${pt.y}`)
    .join(' ');
  const last = points[points.length - 1];
  const first = points[0];
  const baseline = Math.round((height - padding) * 100) / 100;
  const areaPath = `${linePath} L${last.x} ${baseline} L${first.x} ${baseline} Z`;

  return { linePath, areaPath };
}

export function formatUsd(amount: number): string {
  if (!Number.isFinite(amount) || amount < 0) return '$0.00';
  return `$${amount.toFixed(2)}`;
}

export interface PulseBarGeometry {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
  hitX: number;
  hitWidth: number;
}

export function computePulseBars(
  counts: readonly number[],
  svgWidth: number,
  svgHeight: number,
  options?: { topPadding?: number; bottomPadding?: number },
): { maxCount: number; bars: PulseBarGeometry[] } {
  if (counts.length === 0) {
    return { maxCount: 0, bars: [] };
  }

  const topPadding = options?.topPadding ?? 16;
  const bottomPadding = options?.bottomPadding ?? 24;
  const plotHeight = Math.max(8, svgHeight - topPadding - bottomPadding);
  const maxCount = Math.max(...counts, 0);
  const slotWidth = svgWidth / counts.length;
  const barWidth = Math.max(4, Math.min(34, slotWidth * 0.58));

  const bars: PulseBarGeometry[] = counts.map((raw, index) => {
    const count = Number.isFinite(raw) && raw > 0 ? raw : 0;
    const hitX = index * slotWidth;
    const x = hitX + (slotWidth - barWidth) / 2;
    const height =
      maxCount > 0 && count > 0
        ? Math.max(3, (count / maxCount) * plotHeight)
        : 2;
    const y = topPadding + plotHeight - height;
    return {
      index,
      x: Math.round(x * 100) / 100,
      y: Math.round(y * 100) / 100,
      width: Math.round(barWidth * 100) / 100,
      height: Math.round(height * 100) / 100,
      hitX: Math.round(hitX * 100) / 100,
      hitWidth: Math.round(slotWidth * 100) / 100,
    };
  });

  return { maxCount, bars };
}
