import { computeNextRunAt } from './cron-next-run';

describe('computeNextRunAt', () => {
  it('computes the next run in the configured timezone', () => {
    // 2026-01-01T00:00Z = 北京时间 08:00，当天 12:00 还没到。
    const next = computeNextRunAt(
      '0 12 * * *',
      'Asia/Shanghai',
      new Date('2026-01-01T00:00:00.000Z'),
    );

    expect(next).toBe('2026-01-01T04:00:00.000Z');
  });

  it('rolls over to the next day when today already ran', () => {
    const next = computeNextRunAt(
      '30 8 * * *',
      'Asia/Shanghai',
      new Date('2026-01-01T02:00:00.000Z'), // 已经是北京时间 10:00
    );

    expect(next).toBe('2026-01-02T00:30:00.000Z');
  });

  it('uses the process timezone when none is configured', () => {
    const next = computeNextRunAt(
      '0 * * * *',
      null,
      new Date('2026-01-01T00:30:00.000Z'),
    );

    expect(next).toBe('2026-01-01T01:00:00.000Z');
  });

  it('returns null for missing or invalid expressions instead of throwing', () => {
    expect(computeNextRunAt(null, 'Asia/Shanghai')).toBeNull();
    expect(computeNextRunAt('', 'Asia/Shanghai')).toBeNull();
    expect(computeNextRunAt('not-a-cron', 'Asia/Shanghai')).toBeNull();
  });
});
