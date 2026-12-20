function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function isSafeHttpUrl(raw: string): boolean {
  try {
    const url = new URL(raw);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * 渲染行内 Markdown（已先做全量 HTML 转义，再解析链接、加粗与行内代码）。
 * 仅允许 `http://` 与 `https://` 链接，杜绝 `javascript:` / 原始 HTML 注入。
 */
function renderInline(raw: string): string {
  const escaped = escapeHtml(raw);
  const codeSegments: string[] = [];
  let result = escaped.replace(/`([^`]+)`/g, (_match, code: string) => {
    const token = `\uE000CODE${codeSegments.length}\uE000`;
    codeSegments.push(
      `<code style="padding:2px 5px;background:#f3f4f6;border-radius:4px;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:0.9em;">${code}</code>`,
    );
    return token;
  });

  result = result.replace(
    /\[([^\]]+)\]\(([^)\s]+)\)/g,
    (_match, label: string, url: string) => {
      const unescapedUrl = url
        .replaceAll('&amp;', '&')
        .replaceAll('&#39;', "'")
        .replaceAll('&quot;', '"');
      if (!isSafeHttpUrl(unescapedUrl)) {
        return `${label}（已拦截不安全链接）`;
      }
      const safeHref = escapeHtml(unescapedUrl);
      return `<a href="${safeHref}" target="_blank" rel="noopener noreferrer" style="color:#1677ff;text-decoration:none;">${label}</a>`;
    },
  );

  result = result.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');

  return result.replace(/\uE000CODE(\d+)\uE000/g, (_match, index: string) => {
    return codeSegments[Number(index)] ?? '';
  });
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = trimmed.replace(/^\||\|$/g, '').split('|');
  return (
    cells.length > 0 && cells.every((cell) => /^:?-+:?$/.test(cell.trim()))
  );
}

function splitTableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\||\|$/g, '')
    .split('|')
    .map((cell) => cell.trim());
}

/** 将 AI 生成的 Markdown 安全渲染为邮件正文 HTML（禁用任何原始 HTML 标签）。 */
export function renderMarkdownToSafeHtml(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(escapeHtml(lines[i]));
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        `<pre style="margin:12px 0;padding:12px 14px;background:#f7f8fa;border:1px solid #e5e7eb;border-radius:6px;overflow-x:auto;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.6;"><code>${codeLines.join('\n')}</code></pre>`,
      );
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const fontSize =
        level === 1 ? 20 : level === 2 ? 17 : level === 3 ? 15 : 14;
      blocks.push(
        `<h${level} style="margin:18px 0 8px;font-size:${fontSize}px;line-height:1.4;color:#111827;font-weight:600;">${renderInline(headingMatch[2])}</h${level}>`,
      );
      i += 1;
      continue;
    }

    if (/^[-*_]{3,}$/.test(trimmed)) {
      blocks.push(
        '<hr style="margin:16px 0;border:none;border-top:1px solid #e5e7eb;" />',
      );
      i += 1;
      continue;
    }

    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparator(lines[i + 1])
    ) {
      const headers = splitTableCells(trimmed);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().includes('|')) {
        bodyRows.push(splitTableCells(lines[i]));
        i += 1;
      }
      const headHtml = headers
        .map(
          (cell) =>
            `<th style="padding:8px 10px;border:1px solid #e5e7eb;background:#f9fafb;text-align:left;font-weight:600;">${renderInline(cell)}</th>`,
        )
        .join('');
      const rowsHtml = bodyRows
        .map(
          (row) =>
            `<tr>${headers
              .map(
                (_col, idx) =>
                  `<td style="padding:8px 10px;border:1px solid #e5e7eb;vertical-align:top;">${renderInline(row[idx] ?? '')}</td>`,
              )
              .join('')}</tr>`,
        )
        .join('');
      blocks.push(
        `<table style="width:100%;border-collapse:collapse;margin:12px 0;font-size:13px;"><thead><tr>${headHtml}</tr></thead><tbody>${rowsHtml}</tbody></table>`,
      );
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i += 1;
      }
      blocks.push(
        `<blockquote style="margin:12px 0;padding:8px 14px;border-left:3px solid #1677ff;background:#f8fafc;color:#374151;">${quoteLines.map(renderInline).join('<br />')}</blockquote>`,
      );
      continue;
    }

    if (/^[-*+]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*+]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*+]\s+/, ''));
        i += 1;
      }
      blocks.push(
        `<ul style="margin:10px 0;padding-left:22px;line-height:1.7;">${items
          .map((item) => `<li style="margin:4px 0;">${renderInline(item)}</li>`)
          .join('')}</ul>`,
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        `<ol style="margin:10px 0;padding-left:22px;line-height:1.7;">${items
          .map((item) => `<li style="margin:4px 0;">${renderInline(item)}</li>`)
          .join('')}</ol>`,
      );
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,4}\s+|```|>|[-*+]\s+|\d+\.\s+|[-*_]{3,}$)/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }
    blocks.push(
      `<p style="margin:10px 0;line-height:1.75;color:#1f2937;">${paraLines.map(renderInline).join('<br />')}</p>`,
    );
  }

  return blocks.join('');
}

export function renderCustomReportEmailHtml(input: {
  taskName: string;
  reportTitle: string;
  dateLabel: string;
  markdown: string;
  evidenceCount: number;
}): string {
  const bodyHtml = renderMarkdownToSafeHtml(input.markdown);
  return (
    `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'PingFang SC','Microsoft YaHei',sans-serif;max-width:720px;margin:0 auto;padding:24px 16px;color:#1f2937;background:#ffffff;">` +
    `<div style="border-bottom:2px solid #1677ff;padding-bottom:14px;margin-bottom:20px;">` +
    `<div style="font-size:12px;color:#6b7280;margin-bottom:6px;">Daily Hot API · ${escapeHtml(input.taskName)} · ${escapeHtml(input.dateLabel)}</div>` +
    `<h1 style="margin:0;font-size:21px;line-height:1.35;color:#111827;">${escapeHtml(input.reportTitle)}</h1>` +
    `</div>` +
    `<div style="font-size:14px;">${bodyHtml}</div>` +
    `<div style="margin-top:28px;padding-top:12px;border-top:1px solid #e5e7eb;font-size:12px;color:#9ca3af;">` +
    `由 Daily Hot API 自定义定时任务自动生成并推送（本次参考材料 ${input.evidenceCount} 条）。` +
    `</div>` +
    `</div>`
  );
}
