import { CronTime } from 'cron';
import { z } from 'zod';
import type { TaskSchedulePlan } from '../admin/contracts';

const clock = z
  .string()
  .length(5)
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/);

const CRON_FIELDS = [
  ['second', 60],
  ['minute', 60],
  ['hour', 24],
  ['dayOfMonth', 31],
  ['month', 12],
  ['dayOfWeek', 7],
] as const;

const schedulePlan = z.discriminatedUnion('frequency', [
  z
    .object({
      frequency: z.literal('minutes'),
      interval: z
        .number()
        .int()
        .min(1)
        .max(30)
        .refine((interval) => 60 % interval === 0),
    })
    .strict(),
  z
    .object({
      frequency: z.literal('hours'),
      interval: z
        .number()
        .int()
        .min(1)
        .max(12)
        .refine((interval) => 24 % interval === 0),
      minute: z.number().int().min(0).max(59),
    })
    .strict(),
  z.object({ frequency: z.literal('daily'), time: clock }).strict(),
  z
    .object({
      frequency: z.literal('weekly'),
      daysOfWeek: z
        .array(z.number().int().min(0).max(6))
        .min(1)
        .max(7)
        .refine((days) => new Set(days).size === days.length),
      time: clock,
    })
    .strict(),
  z
    .object({
      frequency: z.literal('monthly'),
      dayOfMonth: z.number().int().min(1).max(31),
      time: clock,
    })
    .strict(),
]);

export function compileSchedulePlan(value: unknown): string | null {
  const result = schedulePlan.safeParse(value);
  if (!result.success) return null;
  const plan = result.data;
  if (plan.frequency === 'minutes') {
    return `${intervalField(plan.interval)} * * * *`;
  }
  if (plan.frequency === 'hours') {
    return `${plan.minute} ${intervalField(plan.interval)} * * *`;
  }
  const [hour, minute] = plan.time.split(':').map(Number);
  if (plan.frequency === 'weekly') {
    const weekdays = [...plan.daysOfWeek].sort((a, b) => a - b).join(',');
    return `${minute} ${hour} * * ${weekdays}`;
  }
  const date = plan.frequency === 'monthly' ? plan.dayOfMonth : '*';
  return `${minute} ${hour} ${date} * *`;
}

function intervalField(interval: number): string {
  return interval === 1 ? '*' : `*/${interval}`;
}

/** 通过 Cron 自身的标准化支持旧计划里的范围、名称和五段/六段写法。 */
export function readSchedulePlan(expression: string): TaskSchedulePlan | null {
  let fields: string[];
  try {
    const cron = new CronTime(expression);
    fields = CRON_FIELDS.map(([field, size]) => {
      // CronTime.toJSON() 可能把缺少末位的范围输出为 *，需要读取实际匹配值。
      const values = Object.keys(cron[field]);
      return values.length === size ? '*' : values.join(',');
    });
  } catch {
    return null;
  }
  const [seconds, minutes, hours, date, month, weekdays] = fields;
  if (seconds !== '0' || month !== '*') return null;

  const minute = singleValue(minutes);
  const hour = singleValue(hours);
  if (date === '*' && weekdays === '*') {
    const minuteInterval = alignedInterval(minutes, 60);
    if (hours === '*' && minuteInterval !== null) {
      return { frequency: 'minutes', interval: minuteInterval };
    }
    const hourInterval = alignedInterval(hours, 24);
    if (minute !== null && hourInterval !== null) {
      return { frequency: 'hours', interval: hourInterval, minute };
    }
  }
  if (minute === null || hour === null) return null;
  const time = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
  if (date === '*') {
    return weekdays === '*'
      ? { frequency: 'daily', time }
      : {
          frequency: 'weekly',
          daysOfWeek: weekdays.split(',').map(Number),
          time,
        };
  }
  const dayOfMonth = singleValue(date);
  return weekdays === '*' && dayOfMonth !== null
    ? { frequency: 'monthly', dayOfMonth, time }
    : null;
}

function singleValue(field: string): number | null {
  return /^\d+$/.test(field) ? Number(field) : null;
}

/** Cron 在每小时或每天重新开始计数，只解码能完整平铺的等间隔。 */
function alignedInterval(field: string, size: number): number | null {
  if (field === '*') return 1;
  const values = field.split(',').map(Number);
  const interval = size / values.length;
  return values.length > 1 &&
    Number.isInteger(interval) &&
    values.every((value, index) => value === index * interval)
    ? interval
    : null;
}
