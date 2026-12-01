import type { TaskSchedulePlan } from '../admin/contracts';
import { compileSchedulePlan, readSchedulePlan } from './task-schedule-plan';

describe('task schedule plans', () => {
  it.each<{ plan: TaskSchedulePlan; cron: string }>([
    { plan: { frequency: 'minutes', interval: 1 }, cron: '* * * * *' },
    { plan: { frequency: 'minutes', interval: 15 }, cron: '*/15 * * * *' },
    {
      plan: { frequency: 'hours', interval: 3, minute: 0 },
      cron: '0 */3 * * *',
    },
    {
      plan: { frequency: 'hours', interval: 1, minute: 25 },
      cron: '25 * * * *',
    },
    { plan: { frequency: 'daily', time: '12:00' }, cron: '0 12 * * *' },
    { plan: { frequency: 'daily', time: '08:30' }, cron: '30 8 * * *' },
    {
      plan: { frequency: 'weekly', daysOfWeek: [0, 2, 5], time: '09:15' },
      cron: '15 9 * * 0,2,5',
    },
    {
      plan: { frequency: 'monthly', dayOfMonth: 31, time: '23:45' },
      cron: '45 23 31 * *',
    },
  ])('round trips $cron', ({ plan, cron }) => {
    expect(compileSchedulePlan(plan)).toBe(cron);
    expect(readSchedulePlan(cron)).toEqual(plan);
  });

  it('recognizes weekday names, ranges, explicit seconds and Sunday aliases', () => {
    expect(readSchedulePlan('0 30 8 * * mon-fri,7')).toEqual({
      frequency: 'weekly',
      daysOfWeek: [0, 1, 2, 3, 4, 5],
      time: '08:30',
    });
    expect(
      compileSchedulePlan({
        frequency: 'weekly',
        daysOfWeek: [5, 0, 2],
        time: '08:30',
      }),
    ).toBe('30 8 * * 0,2,5');
  });

  it.each([
    '30 0 12 * * *',
    '0 9,17 * * *',
    '0 9 1 1 *',
    '0 9 1 * 1',
    '0 9 1-30 * *',
    '0 9 * 1-11 *',
    '*/7 * * * *',
    '0 */5 * * *',
    'invalid',
  ])('preserves %s as a custom plan', (cron) => {
    expect(readSchedulePlan(cron)).toBeNull();
  });

  it.each([
    { frequency: 'minutes', interval: 7 },
    { frequency: 'hours', interval: 5, minute: 0 },
    { frequency: 'hours', interval: 2, minute: 60 },
    { frequency: 'daily', time: '24:00' },
    { frequency: 'daily', time: '9:00' },
    { frequency: 'daily', time: '09:00', timezone: 'Pacific/Kiritimati' },
    { frequency: 'weekly', daysOfWeek: [], time: '09:00' },
    { frequency: 'weekly', daysOfWeek: [1, 1], time: '09:00' },
    { frequency: 'weekly', daysOfWeek: [7], time: '09:00' },
    { frequency: 'monthly', dayOfMonth: 32, time: '09:00' },
  ])('rejects invalid selections %j', (plan) => {
    expect(compileSchedulePlan(plan)).toBeNull();
  });
});
