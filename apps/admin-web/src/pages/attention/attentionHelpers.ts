import type {
  DashboardAttentionItem,
  DashboardOverallStatus,
} from '@contracts';

export type AttentionLevelFilter = 'all' | 'blocking' | 'warning';

export interface AttentionSummary {
  total: number;
  blockingCount: number;
  warningCount: number;
  level: DashboardOverallStatus;
}

export const ATTENTION_CATEGORY_LABELS: Record<
  DashboardAttentionItem['category'],
  string
> = {
  task: '定时任务',
  workflow: '简报工作流',
  'x-posts': 'X 帖子',
  sources: '热榜来源',
  deployment: '部署配置',
  infra: '基础设施',
};

export function summarizeAttention(
  items: readonly DashboardAttentionItem[],
): AttentionSummary {
  let blockingCount = 0;
  let warningCount = 0;
  for (const item of items) {
    if (item.level === 'blocking') {
      blockingCount += 1;
    } else {
      warningCount += 1;
    }
  }
  const total = blockingCount + warningCount;
  const level: DashboardOverallStatus =
    blockingCount > 0 ? 'blocking' : warningCount > 0 ? 'warning' : 'healthy';
  return { total, blockingCount, warningCount, level };
}

export function filterAttentionItems(
  items: readonly DashboardAttentionItem[],
  filter: AttentionLevelFilter,
): DashboardAttentionItem[] {
  if (filter === 'all') return [...items];
  return items.filter((item) => item.level === filter);
}

export function formatAttentionCategory(
  category: DashboardAttentionItem['category'],
): string {
  return ATTENTION_CATEGORY_LABELS[category] ?? category;
}

export function formatAttentionBadgeTooltip(
  summary: AttentionSummary,
  loaded: boolean,
): string {
  if (!loaded) return '待处理事项';
  if (summary.total === 0) return '待处理事项（当前无异常）';
  if (summary.blockingCount > 0 && summary.warningCount > 0) {
    return `待处理事项：${summary.blockingCount} 项阻塞，${summary.warningCount} 项提醒（点击查看）`;
  }
  if (summary.blockingCount > 0) {
    return `待处理事项：${summary.blockingCount} 项阻塞（点击查看）`;
  }
  return `待处理事项：${summary.warningCount} 项提醒（点击查看）`;
}

export function formatAttentionAriaLabel(
  summary: AttentionSummary,
  loaded: boolean,
): string {
  if (!loaded) return '待处理事项';
  if (summary.total === 0) return '待处理事项，当前无待处理项';
  return `待处理事项，共 ${summary.total} 项待处理`;
}
