import { Flex, Popover, Tag, Typography } from 'antd';
import type { DashboardTaskPulseRun } from '@contracts';
import { formatDateTime, formatDuration } from '../../../utils/format';

const STATUS_LABELS: Record<DashboardTaskPulseRun['status'], string> = {
  success: '成功',
  failed: '失败',
  running: '执行中',
};

const STATUS_COLORS: Record<
  DashboardTaskPulseRun['status'],
  'success' | 'error' | 'processing'
> = {
  success: 'success',
  failed: 'error',
  running: 'processing',
};

/**
 * 定时任务最近 N 次执行的心跳竖条矩阵。
 * 左侧不足时用淡灰空槽补齐；有记录的竖条支持 hover/focus 查看明细。
 */
export function HeartbeatStrip({
  runs,
  slots = 14,
  serverTimezone,
}: {
  runs: readonly DashboardTaskPulseRun[];
  slots?: number;
  serverTimezone?: string;
}) {
  const visibleRuns = runs.slice(-slots);
  const emptyCount = Math.max(0, slots - visibleRuns.length);

  return (
    <div
      className="dashboard-heartbeat-strip"
      aria-label={`最近 ${visibleRuns.length} 次执行记录`}
    >
      {Array.from({ length: emptyCount }, (_, index) => (
        <span
          key={`empty-${index}`}
          className="dashboard-heartbeat-bar is-empty"
          aria-hidden="true"
        />
      ))}
      {visibleRuns.map((run) => {
        const triggerLabel = run.trigger === 'manual' ? '手动触发' : '自动执行';
        const timeLabel = formatDateTime(run.startedAt, serverTimezone);
        const durationLabel = formatDuration(run.durationMs);
        const ariaLabel = `${timeLabel} ${triggerLabel} ${STATUS_LABELS[run.status]} 耗时 ${durationLabel}`;

        const content = (
          <Flex vertical gap={6} style={{ maxWidth: 260 }}>
            <Flex align="center" justify="space-between" gap={8}>
              <Tag color={STATUS_COLORS[run.status]} style={{ margin: 0 }}>
                {STATUS_LABELS[run.status]}
              </Tag>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                {triggerLabel}
              </Typography.Text>
            </Flex>
            <Typography.Text style={{ fontSize: 12 }}>
              开始：{timeLabel}
            </Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              耗时：{durationLabel}
            </Typography.Text>
            {run.summaryPreview && (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                摘要：{run.summaryPreview}
              </Typography.Text>
            )}
            {run.error && (
              <Typography.Text type="danger" style={{ fontSize: 12 }}>
                错误：{run.error}
              </Typography.Text>
            )}
          </Flex>
        );

        return (
          <Popover
            key={run.id}
            content={content}
            trigger={['hover', 'focus']}
            mouseEnterDelay={0.08}
          >
            <span
              role="img"
              tabIndex={0}
              aria-label={ariaLabel}
              className={`dashboard-heartbeat-bar is-${run.status}`}
              onClick={(event) => event.stopPropagation()}
            />
          </Popover>
        );
      })}
    </div>
  );
}
