import type { DashboardAttentionItem } from '@contracts';
import {
  filterAttentionItems,
  formatAttentionAriaLabel,
  formatAttentionBadgeTooltip,
  formatAttentionCategory,
  summarizeAttention,
} from '../src/pages/attention/attentionHelpers';

function makeItem(
  overrides: Partial<DashboardAttentionItem>,
): DashboardAttentionItem {
  return {
    id: 'item-1',
    level: 'warning',
    category: 'task',
    title: '示例事项',
    detail: '示例详情',
    actionLabel: '查看',
    actionRoute: '/tasks',
    ...overrides,
  };
}

describe('attentionHelpers', () => {
  it('summarizes empty, warning-only, blocking-only, and mixed lists', () => {
    expect(summarizeAttention([])).toEqual({
      total: 0,
      blockingCount: 0,
      warningCount: 0,
      level: 'healthy',
    });

    const warnings = [
      makeItem({ id: 'w1', level: 'warning' }),
      makeItem({ id: 'w2', level: 'warning' }),
    ];
    expect(summarizeAttention(warnings)).toEqual({
      total: 2,
      blockingCount: 0,
      warningCount: 2,
      level: 'warning',
    });

    const blocking = [makeItem({ id: 'b1', level: 'blocking' })];
    expect(summarizeAttention(blocking)).toEqual({
      total: 1,
      blockingCount: 1,
      warningCount: 0,
      level: 'blocking',
    });

    const mixed = [...blocking, ...warnings];
    expect(summarizeAttention(mixed)).toEqual({
      total: 3,
      blockingCount: 1,
      warningCount: 2,
      level: 'blocking',
    });
  });

  it('filters items by level without mutating the source array', () => {
    const items = [
      makeItem({ id: 'b1', level: 'blocking' }),
      makeItem({ id: 'w1', level: 'warning' }),
      makeItem({ id: 'b2', level: 'blocking' }),
    ];

    const all = filterAttentionItems(items, 'all');
    expect(all.map((item) => item.id)).toEqual(['b1', 'w1', 'b2']);
    expect(all).not.toBe(items);

    expect(
      filterAttentionItems(items, 'blocking').map((item) => item.id),
    ).toEqual(['b1', 'b2']);
    expect(
      filterAttentionItems(items, 'warning').map((item) => item.id),
    ).toEqual(['w1']);
  });

  it('maps every attention category to its Chinese label', () => {
    expect(formatAttentionCategory('task')).toBe('定时任务');
    expect(formatAttentionCategory('workflow')).toBe('简报工作流');
    expect(formatAttentionCategory('x-posts')).toBe('X 帖子');
    expect(formatAttentionCategory('sources')).toBe('热榜来源');
    expect(formatAttentionCategory('deployment')).toBe('部署配置');
    expect(formatAttentionCategory('infra')).toBe('基础设施');
  });

  it('formats badge tooltip and aria label across all states', () => {
    const empty = summarizeAttention([]);
    const blockingOnly = summarizeAttention([
      makeItem({ id: 'b1', level: 'blocking' }),
    ]);
    const warningOnly = summarizeAttention([
      makeItem({ id: 'w1', level: 'warning' }),
      makeItem({ id: 'w2', level: 'warning' }),
    ]);
    const mixed = summarizeAttention([
      makeItem({ id: 'b1', level: 'blocking' }),
      makeItem({ id: 'w1', level: 'warning' }),
    ]);

    expect(formatAttentionBadgeTooltip(empty, false)).toBe('待处理事项');
    expect(formatAttentionBadgeTooltip(empty, true)).toBe(
      '待处理事项（当前无异常）',
    );
    expect(formatAttentionBadgeTooltip(blockingOnly, true)).toBe(
      '待处理事项：1 项阻塞（点击查看）',
    );
    expect(formatAttentionBadgeTooltip(warningOnly, true)).toBe(
      '待处理事项：2 项提醒（点击查看）',
    );
    expect(formatAttentionBadgeTooltip(mixed, true)).toBe(
      '待处理事项：1 项阻塞，1 项提醒（点击查看）',
    );

    expect(formatAttentionAriaLabel(empty, false)).toBe('待处理事项');
    expect(formatAttentionAriaLabel(empty, true)).toBe(
      '待处理事项，当前无待处理项',
    );
    expect(formatAttentionAriaLabel(mixed, true)).toBe(
      '待处理事项，共 2 项待处理',
    );
  });
});
