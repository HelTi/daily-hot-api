/**
 * 定时任务注册表。
 *
 * 管理后台只能看到、触发这里登记的任务；新增任务 = 加一个定义 + 在
 * `AdminTasksService` 里补执行分支 + 在对应调度器里用 `TaskRunsService` 记录
 * Cron 执行。任务键会写进 `task_runs.taskKey`，**不要改名**（历史记录依赖它）。
 */

export const X_POSTS_TASK_KEY = 'x-posts-sync';
export const WORKFLOW_DISPATCH_TASK_KEY = 'workflow-dispatch';

export type ScheduledTaskKey =
  | 'hot-data-fetch'
  | 'daily-brief'
  | 'news-brief'
  | typeof X_POSTS_TASK_KEY
  | typeof WORKFLOW_DISPATCH_TASK_KEY;

export interface ScheduledTaskDefinition {
  key: ScheduledTaskKey;
  /** 管理后台展示名。 */
  label: string;
  description: string;
  /**
   * 执行记录超过这个时长仍停在 running，视为进程中断/超时。
   * 下次触发前自动标记失败，避免正在运行锁永久挡住任务。
   */
  staleAfterMinutes: number;
  /**
   * 连续失败时是否仅首次触发失败告警，直到有后续执行成功后再恢复告警。
   * 适用于高频轮询、失败后会自动反复重试的任务（如 X 帖子同步），避免同一故障持续刷屏。
   */
  notifyFailureOnceUntilRecovery?: boolean;
}

export const SCHEDULED_TASKS: readonly ScheduledTaskDefinition[] = [
  {
    key: 'hot-data-fetch',
    label: '热榜抓取',
    description:
      '按各来源的抓取间隔刷新热榜并写入历史库，与热榜定时任务的调度逻辑一致。',
    // 单批最多 5 并发，正常几分钟内结束；15 分钟足够判定为异常。
    staleAfterMinutes: 15,
  },
  {
    key: 'daily-brief',
    label: '每日简报',
    description:
      '抓取每日简报来源并调用 AI 生成当日简报；当天已成功生成时直接复用，不会重复消耗额度。',
    // 与 BRIEF_GENERATING_TIMEOUT_MINUTES 默认值一致。
    staleAfterMinutes: 30,
  },
  {
    key: 'news-brief',
    label: '新闻简报',
    description: '按启用的新闻板块逐板块生成简报；已有成功记录的板块会被跳过。',
    // 与 NEWS_BRIEF_GENERATING_TIMEOUT_MINUTES 默认值一致。
    staleAfterMinutes: 30,
  },
  {
    key: X_POSTS_TASK_KEY,
    label: 'X 帖子同步',
    description: '按当前扫描计划检查到期的监控账号，增量抓取并保存公开帖子。',
    staleAfterMinutes: 5,
    notifyFailureOnceUntilRecovery: true,
  },
  {
    key: WORKFLOW_DISPATCH_TASK_KEY,
    label: '自定义简报调度',
    description:
      '按各自定义简报栏目的独立计划扫描到期槽位、预留并投递执行队列。',
    staleAfterMinutes: 5,
  },
];

const TASKS_BY_KEY = new Map<ScheduledTaskKey, ScheduledTaskDefinition>(
  SCHEDULED_TASKS.map((task) => [task.key, task]),
);

export function isScheduledTaskKey(key: string): key is ScheduledTaskKey {
  return TASKS_BY_KEY.has(key as ScheduledTaskKey);
}

export function getScheduledTaskDefinition(
  key: ScheduledTaskKey,
): ScheduledTaskDefinition {
  const definition = TASKS_BY_KEY.get(key);
  if (!definition) throw new Error(`未登记的定时任务: ${key}`);
  return definition;
}

export const SCHEDULED_TASK_KEYS: readonly ScheduledTaskKey[] =
  SCHEDULED_TASKS.map((task) => task.key);
