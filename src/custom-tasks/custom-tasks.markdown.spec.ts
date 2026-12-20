import {
  renderCustomReportEmailHtml,
  renderMarkdownToSafeHtml,
} from './custom-tasks.markdown';

describe('custom-tasks.markdown', () => {
  it('escapes raw HTML and blocks javascript: URLs to prevent XSS', () => {
    const html = renderMarkdownToSafeHtml(
      [
        '# 标题 <script>alert(1)</script>',
        '',
        '点击 [危险链接](javascript:alert(1)) 或 [安全链接](https://example.com/a?b=1)',
        '',
        '<img src=x onerror=alert(2) />',
      ].join('\n'),
    );

    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('javascript:');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('href="https://example.com/a?b=1"');
  });

  it('renders headings, lists, blockquotes, tables, bold, and code blocks', () => {
    const html = renderCustomReportEmailHtml({
      taskName: '每日持仓复盘',
      reportTitle: '今日盘后复盘',
      dateLabel: '2026-12-16',
      evidenceCount: 5,
      markdown: [
        '## 核心结论',
        '',
        '> 注意分散风险',
        '',
        '- **贵州茅台**：批价平稳',
        '- `NVDA`：算力需求持续',
        '',
        '| 标的 | 结论 |',
        '| --- | --- |',
        '| 茅台 | 稳健 |',
      ].join('\n'),
    });

    expect(html).toContain('Daily Hot API · 每日持仓复盘 · 2026-12-16');
    expect(html).toContain('今日盘后复盘');
    expect(html).toContain('<h2');
    expect(html).toContain('<blockquote');
    expect(html).toContain('<strong>贵州茅台</strong>');
    expect(html).toContain('<code');
    expect(html).toContain('<table');
    expect(html).toContain('本次参考材料 5 条');
  });
});
