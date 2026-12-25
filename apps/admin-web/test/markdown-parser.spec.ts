import {
  parseInlineMarkdown,
  parseMarkdownBlocks,
} from '../src/pages/tasks/markdownParser';

describe('markdownParser', () => {
  it('parses headings, 10-column portfolio table with escaped pipes, and multi-line blockquote', () => {
    const md = [
      '## 今日持仓行情与盈亏概览',
      '',
      '| 标的 | 代码 | 最新价 | 今日涨跌 | 成本价 | 累计盈亏 | 持仓市值 | 当日盈亏 | 仓位占比 | 备注 |',
      '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
      '| 乐鑫科技 | SH688018 | 157.76 | -5.92% | 165.31 | -7,550.00 (-4.57%) | 157,760.00 | -9,930.00 | 65.36% | 核心底仓 \\| 关注业绩 |',
      '| *ST示例 | SZ000001 | 10.00 | +1.00% | 9.50 | +50.00 | 1,000.00 | +10.00 | 1.00% | 观察 *ST 摘帽 |',
      '',
      '> **组合汇总**：股票市值 ¥191,384.00',
      '> 行情来源：腾讯财经 · 采集时间：2026-12-25 11:20:13',
    ].join('\n');

    const blocks = parseMarkdownBlocks(md);
    expect(blocks).toHaveLength(3);

    expect(blocks[0]).toEqual({
      type: 'heading',
      level: 2,
      content: [{ type: 'text', text: '今日持仓行情与盈亏概览' }],
    });

    const table = blocks[1];
    expect(table.type).toBe('table');
    if (table.type === 'table') {
      expect(table.headers).toHaveLength(10);
      expect(table.rows).toHaveLength(2);
      expect(table.rows[0][9]).toEqual([
        { type: 'text', text: '核心底仓 | 关注业绩' },
      ]);
      expect(table.rows[1][0]).toEqual([{ type: 'text', text: '*ST示例' }]);
      expect(table.rows[1][9]).toEqual([
        { type: 'text', text: '观察 *ST 摘帽' },
      ]);
    }

    const quote = blocks[2];
    expect(quote.type).toBe('blockquote');
    if (quote.type === 'blockquote') {
      expect(quote.lines).toHaveLength(2);
      expect(quote.lines[0]).toEqual([
        { type: 'strong', text: '组合汇总' },
        { type: 'text', text: '：股票市值 ¥191,384.00' },
      ]);
    }
  });

  it('parses lists, code fences, hr, inline code, safe links, and blocks unsafe URLs', () => {
    const md = [
      '前置说明行',
      '| 指标 | 数值 |',
      '| :--- | ---: |',
      '| PE | 32 |',
      '',
      '- 要点一',
      '- 要点二',
      '',
      '1. 步骤一',
      '2. 步骤二',
      '',
      '---',
      '',
      '```txt',
      'raw line 1',
      '```',
    ].join('\n');

    const blocks = parseMarkdownBlocks(md);
    expect(blocks.map((b) => b.type)).toEqual([
      'paragraph',
      'table',
      'ul',
      'ol',
      'hr',
      'code',
    ]);

    const inline = parseInlineMarkdown(
      '查看 `SH688018` 与 [公告](https://example.com/a) 和 [危险](javascript:alert(1))',
    );
    expect(inline).toEqual([
      { type: 'text', text: '查看 ' },
      { type: 'code', text: 'SH688018' },
      { type: 'text', text: ' 与 ' },
      { type: 'link', label: '公告', href: 'https://example.com/a' },
      { type: 'text', text: ' 和 ' },
      { type: 'text', text: '危险' },
    ]);
  });
});
