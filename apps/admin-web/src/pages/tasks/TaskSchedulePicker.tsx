import { Button, Flex, Segmented, Select, TimePicker, Typography } from 'antd';
import dayjs from 'dayjs';
import type { TaskSchedulePlan } from '@contracts';

export type ScheduleFrequency = TaskSchedulePlan['frequency'];

const FREQUENCIES = [
  { value: 'minutes', label: '按分钟' },
  { value: 'hours', label: '按小时' },
  { value: 'daily', label: '每天' },
  { value: 'weekly', label: '每周' },
  { value: 'monthly', label: '每月' },
] satisfies { value: ScheduleFrequency; label: string }[];

const WEEKDAYS = [
  { value: 1, label: '周一' },
  { value: 2, label: '周二' },
  { value: 3, label: '周三' },
  { value: 4, label: '周四' },
  { value: 5, label: '周五' },
  { value: 6, label: '周六' },
  { value: 0, label: '周日' },
];
const WORKDAYS = [1, 2, 3, 4, 5];
const WEEKEND = [0, 6];

function intervalOptions(cycle: number, unit: string) {
  return Array.from({ length: cycle / 2 }, (_, index) => index + 1)
    .filter((interval) => cycle % interval === 0)
    .map((value) => ({
      value,
      label: value === 1 ? `每${unit}` : `每 ${value} ${unit}`,
    }));
}

const MINUTE_INTERVALS = intervalOptions(60, '分钟');
const HOUR_INTERVALS = intervalOptions(24, '小时');
const MINUTE_OFFSETS = Array.from({ length: 60 }, (_, value) => ({
  value,
  label: value === 0 ? '整点' : `第 ${value} 分`,
}));
const MONTH_DAYS = Array.from({ length: 31 }, (_, index) => ({
  value: index + 1,
  label: `${index + 1} 日`,
}));

export function describeSchedulePlan(plan: TaskSchedulePlan): string {
  switch (plan.frequency) {
    case 'minutes':
      return plan.interval === 1 ? '每分钟' : `每 ${plan.interval} 分钟`;
    case 'hours': {
      const interval =
        plan.interval === 1 ? '每小时' : `每 ${plan.interval} 小时`;
      const minute = plan.minute === 0 ? '整点' : `第 ${plan.minute} 分`;
      return `${interval} · ${minute}`;
    }
    case 'daily':
      return `每天 ${plan.time}`;
    case 'weekly': {
      const days = WEEKDAYS.filter(({ value }) =>
        plan.daysOfWeek.includes(value),
      );
      if (days.length === 0) return '请选择执行日';
      if (days.length === 7) return `每天 ${plan.time}`;
      if (
        days.length === 5 &&
        WORKDAYS.every((day) => plan.daysOfWeek.includes(day))
      ) {
        return `工作日 ${plan.time}`;
      }
      if (
        days.length === 2 &&
        WEEKEND.every((day) => plan.daysOfWeek.includes(day))
      ) {
        return `周末 ${plan.time}`;
      }
      return `${days.map(({ label }) => label).join('、')} ${plan.time}`;
    }
    case 'monthly':
      return `每月 ${plan.dayOfMonth} 日 ${plan.time}`;
  }
}

export function TaskSchedulePicker({
  plan,
  disabled,
  allowedFrequencies,
  onFrequencyChange,
  onChange,
}: {
  plan: TaskSchedulePlan;
  disabled: boolean;
  allowedFrequencies?: ScheduleFrequency[];
  onFrequencyChange: (frequency: ScheduleFrequency) => void;
  onChange: (plan: TaskSchedulePlan) => void;
}) {
  const frequencyOptions = allowedFrequencies
    ? FREQUENCIES.filter((item) => allowedFrequencies.includes(item.value))
    : FREQUENCIES;

  return (
    <Flex vertical gap={14}>
      <Flex vertical gap={8}>
        <Typography.Text strong>执行频率</Typography.Text>
        <Segmented<ScheduleFrequency>
          block
          aria-label="执行频率"
          styles={{ label: { paddingInline: 3 } }}
          value={plan.frequency}
          options={frequencyOptions}
          onChange={onFrequencyChange}
          disabled={disabled}
        />
      </Flex>

      {plan.frequency === 'minutes' && (
        <Flex vertical gap={8}>
          <Typography.Text strong>执行间隔</Typography.Text>
          <Select
            aria-label="执行间隔"
            options={MINUTE_INTERVALS}
            value={plan.interval}
            onChange={(interval) => onChange({ ...plan, interval })}
            disabled={disabled}
          />
        </Flex>
      )}

      {plan.frequency === 'hours' && (
        <div className="task-schedule-fields">
          <Flex vertical gap={8}>
            <Typography.Text strong>执行间隔</Typography.Text>
            <Select
              aria-label="执行间隔"
              options={HOUR_INTERVALS}
              value={plan.interval}
              onChange={(interval) => onChange({ ...plan, interval })}
              disabled={disabled}
            />
          </Flex>
          <Flex vertical gap={8}>
            <Typography.Text strong>小时内的时间</Typography.Text>
            <Select
              aria-label="小时内的时间"
              options={MINUTE_OFFSETS}
              value={plan.minute}
              onChange={(minute) => onChange({ ...plan, minute })}
              disabled={disabled}
            />
          </Flex>
        </div>
      )}

      {plan.frequency === 'weekly' && (
        <Flex vertical gap={8} role="group" aria-label="执行日">
          <Flex justify="space-between" align="center" gap={8} wrap>
            <Typography.Text strong>执行日</Typography.Text>
            <Flex gap={4}>
              <Button
                type="link"
                size="small"
                disabled={disabled}
                onClick={() => onChange({ ...plan, daysOfWeek: WORKDAYS })}
              >
                工作日
              </Button>
              <Button
                type="link"
                size="small"
                disabled={disabled}
                onClick={() => onChange({ ...plan, daysOfWeek: WEEKEND })}
              >
                周末
              </Button>
            </Flex>
          </Flex>
          <div className="task-schedule-weekdays">
            {WEEKDAYS.map(({ value, label }) => {
              const selected = plan.daysOfWeek.includes(value);
              return (
                <Button
                  key={value}
                  autoInsertSpace={false}
                  type={selected ? 'primary' : 'default'}
                  aria-pressed={selected}
                  disabled={disabled}
                  onClick={() => {
                    const daysOfWeek = selected
                      ? plan.daysOfWeek.filter((day) => day !== value)
                      : [...plan.daysOfWeek, value].sort((a, b) => a - b);
                    onChange({ ...plan, daysOfWeek });
                  }}
                >
                  {label}
                </Button>
              );
            })}
          </div>
        </Flex>
      )}

      {'time' in plan && (
        <div className="task-schedule-fields">
          {plan.frequency === 'monthly' && (
            <Flex vertical gap={8}>
              <Typography.Text strong>每月几日</Typography.Text>
              <Select
                aria-label="每月几日"
                options={MONTH_DAYS}
                value={plan.dayOfMonth}
                onChange={(dayOfMonth) => onChange({ ...plan, dayOfMonth })}
                disabled={disabled}
              />
            </Flex>
          )}
          <Flex vertical gap={8}>
            <Typography.Text strong>执行时间</Typography.Text>
            <TimePicker
              aria-label="执行时间"
              value={dayjs(`2000-01-15T${plan.time}`)}
              format="HH:mm"
              allowClear={false}
              showNow={false}
              needConfirm={false}
              disabled={disabled}
              onChange={(time) => {
                if (time) onChange({ ...plan, time: time.format('HH:mm') });
              }}
            />
          </Flex>
        </div>
      )}

      {plan.frequency === 'monthly' && plan.dayOfMonth > 28 && (
        <Typography.Text type="secondary" className="tasks-meta">
          当月没有该日期时跳过。
        </Typography.Text>
      )}
    </Flex>
  );
}
