import { CronTime } from 'cron';

/**
 * 计算 Cron 下一次执行时间。
 *
 * 使用与调度器相同的 `cron` 库和同样的时区参数，避免页面显示的时间与真实触发
 * 不一致（例如浏览器时区、服务器时区与配置时区三者不同）。表达式非法时返回
 * null，而不是让整个任务概览接口失败。
 */
export function computeNextRunAt(
  expression: string | null | undefined,
  timezone: string | null | undefined,
  from: Date = new Date(),
): string | null {
  if (!expression) return null;
  try {
    const cronTime = timezone
      ? new CronTime(expression, timezone)
      : new CronTime(expression);
    return cronTime.getNextDateFrom(from).toJSDate().toISOString();
  } catch {
    return null;
  }
}
