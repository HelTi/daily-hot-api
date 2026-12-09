import {
  buildSparklinePath,
  computeMeterPercent,
  computePulseBars,
  formatCompactCount,
  formatDeltaPercent,
  formatMegabytes,
  formatPastRelative,
  formatUptime,
  formatUsd,
  resolveMeterStatus,
} from '../src/pages/dashboard/dashboardHelpers';

describe('dashboardHelpers', () => {
  it('formats uptime across minutes, hours, and days', () => {
    expect(formatUptime(-1)).toBe('—');
    expect(formatUptime(30)).toBe('不足 1 分钟');
    expect(formatUptime(18 * 60)).toBe('18 分钟');
    expect(formatUptime(3 * 3600 + 12 * 60)).toBe('3 小时 12 分');
    expect(formatUptime(14 * 86_400 + 6 * 3600)).toBe('14 天 6 小时');
    expect(formatUptime(2 * 86_400)).toBe('2 天');
  });

  it('formats byte sizes and compact counts', () => {
    expect(formatMegabytes(148 * 1024 * 1024)).toBe('148 MB');
    expect(formatCompactCount(3482)).toBe('3,482');
    expect(formatCompactCount(142_800)).toBe('142.8k');
    expect(formatCompactCount(Number.NaN)).toBe('—');
  });

  it('formats relative past times and deltas', () => {
    const now = Date.parse('2026-12-09T14:00:00.000Z');
    expect(formatPastRelative(null, now)).toBe('暂无记录');
    expect(formatPastRelative('2026-12-09T13:59:40.000Z', now)).toBe('刚刚');
    expect(formatPastRelative('2026-12-09T13:52:00.000Z', now)).toBe(
      '8 分钟前',
    );
    expect(formatPastRelative('2026-12-09T11:00:00.000Z', now)).toBe(
      '3 小时前',
    );
    expect(formatPastRelative('2026-12-07T14:00:00.000Z', now)).toBe('2 天前');

    expect(formatDeltaPercent(null)).toBeNull();
    expect(formatDeltaPercent(0)).toBe('持平');
    expect(formatDeltaPercent(11.4)).toBe('+11.4%');
    expect(formatDeltaPercent(-5.2)).toBe('-5.2%');
  });

  it('computes meter percent and threshold status safely', () => {
    expect(computeMeterPercent(50, 0)).toBe(0);
    expect(computeMeterPercent(150, 100)).toBe(100);
    expect(computeMeterPercent(42, 200)).toBe(21);

    expect(resolveMeterStatus(50)).toBe('normal');
    expect(resolveMeterStatus(80)).toBe('warning');
    expect(resolveMeterStatus(95)).toBe('danger');
    expect(resolveMeterStatus(10, true)).toBe('danger');
  });

  it('builds safe sparkline paths for empty, flat, and multi-point arrays', () => {
    const empty = buildSparklinePath([], 64, 22);
    expect(empty.linePath).toContain('M2 ');
    expect(empty.areaPath).toContain('Z');

    const flat = buildSparklinePath([0, 0, 0, 0], 64, 22);
    expect(flat.linePath).not.toContain('NaN');

    const series = buildSparklinePath([10, 40, 20, 80], 64, 22);
    expect(series.linePath).toContain('M2 ');
    expect(series.linePath).not.toContain('NaN');
  });

  it('formats usd and computes pulse bar geometry cleanly', () => {
    expect(formatUsd(-1)).toBe('$0.00');
    expect(formatUsd(0.084)).toBe('$0.08');

    expect(computePulseBars([], 600, 132)).toEqual({ maxCount: 0, bars: [] });

    const zeroRes = computePulseBars([0, 0, 0], 600, 132);
    expect(zeroRes.maxCount).toBe(0);
    expect(zeroRes.bars).toHaveLength(3);
    expect(zeroRes.bars.every((b) => b.height === 2)).toBe(true);

    const normalRes = computePulseBars([50, 100, 0], 600, 132);
    expect(normalRes.maxCount).toBe(100);
    expect(normalRes.bars[1].height).toBeGreaterThan(normalRes.bars[0].height);
    expect(normalRes.bars[2].height).toBe(2);
    expect(normalRes.bars.every((b) => !Number.isNaN(b.y))).toBe(true);
  });
});
