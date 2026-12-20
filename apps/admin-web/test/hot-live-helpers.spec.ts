import type { AdminHotListItem, AdminHotListSourceInfo } from '@contracts';
import {
  buildItemKey,
  buildQuickSources,
  filterHotItems,
  formatHotItemTime,
  formatHotScore,
  sanitizeHttpUrl,
} from '../src/pages/hot-live/hotLiveHelpers';

function makeSource(
  name: string,
  title: string,
): AdminHotListSourceInfo {
  return {
    name,
    title,
    type: '热榜',
    refreshBlocked: false,
  };
}

function makeItem(
  overrides: Partial<AdminHotListItem> = {},
): AdminHotListItem {
  return {
    id: '1',
    title: '测试热点',
    url: 'https://example.com/1',
    ...overrides,
  };
}

describe('hotLiveHelpers', () => {
  describe('buildQuickSources', () => {
    const all = [
      makeSource('zhihu', '知乎'),
      makeSource('baidu', '百度'),
      makeSource('cls', '财联社'),
      makeSource('github', 'GitHub'),
      makeSource('custom', '自定义'),
    ];

    it('收藏平台排在最前并去重，同时补入当前选中平台', () => {
      const result = buildQuickSources(
        all,
        ['github', 'unknown'],
        'custom',
        2,
      );
      expect(result.map((s) => s.name)).toEqual([
        'github',
        'zhihu',
        'baidu',
        'custom',
      ]);
    });
  });

  describe('formatHotScore', () => {
    it('按万/亿格式化大数值并过滤零与空白', () => {
      expect(formatHotScore(19950000)).toBe('1995万');
      expect(formatHotScore(15200)).toBe('1.5万');
      expect(formatHotScore(9500)).toBe('9,500');
      expect(formatHotScore(150000000)).toBe('1.5亿');
      expect(formatHotScore(' 894万热度 ')).toBe('894万热度');
      expect(formatHotScore(0)).toBeNull();
      expect(formatHotScore('0')).toBeNull();
      expect(formatHotScore('')).toBeNull();
      expect(formatHotScore(undefined)).toBeNull();
    });
  });

  describe('formatHotItemTime', () => {
    const nowMs = new Date('2026-12-14T21:30:00+08:00').getTime();

    it('兼容毫秒与秒级时间戳，并过滤 0 与异常大数', () => {
      const ms = new Date('2026-12-14T20:08:00').getTime();
      expect(formatHotItemTime(ms, nowMs)).toBe('12/14 20:08');
      expect(formatHotItemTime(Math.floor(ms / 1000), nowMs)).toBe(
        '12/14 20:08',
      );
      expect(formatHotItemTime(0, nowMs)).toBeNull();
      expect(formatHotItemTime(Number('7599134239472226000'), nowMs)).toBeNull();
      expect(formatHotItemTime(undefined, nowMs)).toBeNull();
    });
  });

  describe('sanitizeHttpUrl', () => {
    it('仅允许 http 与 https 协议', () => {
      expect(sanitizeHttpUrl('https://zhihu.com/hot')).toBe(
        'https://zhihu.com/hot',
      );
      expect(sanitizeHttpUrl('javascript:alert(1)')).toBeUndefined();
      expect(sanitizeHttpUrl('data:text/html,hi')).toBeUndefined();
      expect(sanitizeHttpUrl('not-a-url')).toBeUndefined();
    });
  });

  describe('filterHotItems & buildItemKey', () => {
    const items = [
      makeItem({ id: 'a', title: '地震最新救援进展', desc: '甘肃会宁' }),
      makeItem({ id: 'b', title: '中科院官网动态', author: '光明日报' }),
      makeItem({ id: 'c', title: '其他新闻' }),
    ];

    it('保留原始榜位排名并支持按标题、摘要、作者筛选', () => {
      const filtered = filterHotItems(items, 'zhihu', '光明日报');

      expect(filtered).toHaveLength(1);
      expect(filtered[0].rank).toBe(2);
      expect(filtered[0].item.id).toBe('b');
      expect(filtered[0].key).toBe(buildItemKey('zhihu', items[1], 1));
    });
  });
});
