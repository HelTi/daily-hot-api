import { isSafeHttpUrl } from './customTaskHelpers';

export type MarkdownInlineNode =
  | { type: 'text'; text: string }
  | { type: 'strong'; text: string }
  | { type: 'code'; text: string }
  | { type: 'link'; label: string; href: string };

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4; content: MarkdownInlineNode[] }
  | { type: 'paragraph'; lines: MarkdownInlineNode[][] }
  | {
      type: 'table';
      headers: MarkdownInlineNode[][];
      rows: MarkdownInlineNode[][][];
    }
  | { type: 'blockquote'; lines: MarkdownInlineNode[][] }
  | { type: 'ul'; items: MarkdownInlineNode[][] }
  | { type: 'ol'; items: MarkdownInlineNode[][] }
  | { type: 'code'; content: string }
  | { type: 'hr' };

const HEADING_RE = /^(#{1,4})\s+(.+)$/;
const HR_RE = /^[-*_]{3,}$/;
const UL_RE = /^[-*+]\s+(.+)$/;
const OL_RE = /^\d+\.\s+(.+)$/;
const SEPARATOR_CELL_RE = /^:?-{1,}:?$/;
const INLINE_TOKEN_RE =
  /`([^`]+)`|\[([^\]]+)\]\(((?:\([^)\s]*\)|[^)\s])+)\)|\*\*([^*]+)\*\*/g;

function splitTableCells(line: string): string[] {
  const trimmed = line.trim();
  let start = 0;
  let end = trimmed.length;
  if (trimmed.startsWith('|')) start = 1;
  if (end > start && trimmed[end - 1] === '|' && trimmed[end - 2] !== '\\') {
    end -= 1;
  }
  const inner = trimmed.slice(start, end);
  const cells: string[] = [];
  let current = '';

  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '\\' && inner[i + 1] === '|') {
      current += '|';
      i += 1;
      continue;
    }
    if (ch === '|') {
      cells.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  cells.push(current.trim());
  return cells;
}

function isTableSeparator(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes('|')) return false;
  const cells = splitTableCells(trimmed);
  return (
    cells.length > 0 && cells.every((cell) => SEPARATOR_CELL_RE.test(cell))
  );
}

function isTableStart(lines: readonly string[], index: number): boolean {
  return (
    index + 1 < lines.length &&
    lines[index].trim().includes('|') &&
    isTableSeparator(lines[index + 1])
  );
}

function isBlockStart(lines: readonly string[], index: number): boolean {
  const trimmed = lines[index].trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('```')) return true;
  if (HEADING_RE.test(trimmed)) return true;
  if (HR_RE.test(trimmed)) return true;
  if (isTableStart(lines, index)) return true;
  if (trimmed.startsWith('>')) return true;
  if (UL_RE.test(trimmed)) return true;
  if (OL_RE.test(trimmed)) return true;
  return false;
}

/**
 * 解析行内 Markdown（仅支持行内代码、链接与 `**加粗**`）。
 * 故意不解析单星号斜体，避免 `*ST` 股票简称被误切。
 */
export function parseInlineMarkdown(raw: string): MarkdownInlineNode[] {
  const nodes: MarkdownInlineNode[] = [];
  let lastIndex = 0;
  INLINE_TOKEN_RE.lastIndex = 0;

  let match = INLINE_TOKEN_RE.exec(raw);
  while (match !== null) {
    if (match.index > lastIndex) {
      nodes.push({ type: 'text', text: raw.slice(lastIndex, match.index) });
    }

    if (match[1] !== undefined) {
      nodes.push({ type: 'code', text: match[1] });
    } else if (match[2] !== undefined && match[3] !== undefined) {
      const label = match[2];
      const href = match[3];
      if (isSafeHttpUrl(href)) {
        nodes.push({ type: 'link', label, href });
      } else {
        nodes.push({ type: 'text', text: label });
      }
    } else if (match[4] !== undefined) {
      nodes.push({ type: 'strong', text: match[4] });
    }

    lastIndex = match.index + match[0].length;
    match = INLINE_TOKEN_RE.exec(raw);
  }

  if (lastIndex < raw.length) {
    nodes.push({ type: 'text', text: raw.slice(lastIndex) });
  }

  return nodes;
}

/**
 * 将 AI 报告 Markdown 解析为纯 AST，由 React 直接安全渲染（不使用 dangerouslySetInnerHTML）。
 */
export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const trimmed = lines[i].trim();
    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed.startsWith('```')) {
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push({ type: 'code', content: codeLines.join('\n') });
      continue;
    }

    const headingMatch = HEADING_RE.exec(trimmed);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4;
      blocks.push({
        type: 'heading',
        level,
        content: parseInlineMarkdown(headingMatch[2]),
      });
      i += 1;
      continue;
    }

    if (HR_RE.test(trimmed)) {
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    if (isTableStart(lines, i)) {
      const headerCells = splitTableCells(trimmed);
      i += 2;
      const bodyRows: MarkdownInlineNode[][][] = [];
      while (
        i < lines.length &&
        lines[i].trim() !== '' &&
        lines[i].trim().includes('|')
      ) {
        const rawCells = splitTableCells(lines[i]);
        bodyRows.push(
          headerCells.map((_header, colIdx) =>
            parseInlineMarkdown(rawCells[colIdx] ?? ''),
          ),
        );
        i += 1;
      }
      blocks.push({
        type: 'table',
        headers: headerCells.map(parseInlineMarkdown),
        rows: bodyRows,
      });
      continue;
    }

    if (trimmed.startsWith('>')) {
      const quoteLines: MarkdownInlineNode[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('>')) {
        quoteLines.push(
          parseInlineMarkdown(lines[i].trim().replace(/^>\s?/, '')),
        );
        i += 1;
      }
      blocks.push({ type: 'blockquote', lines: quoteLines });
      continue;
    }

    if (UL_RE.test(trimmed)) {
      const items: MarkdownInlineNode[][] = [];
      while (i < lines.length) {
        const match = UL_RE.exec(lines[i].trim());
        if (!match) break;
        items.push(parseInlineMarkdown(match[1]));
        i += 1;
      }
      blocks.push({ type: 'ul', items });
      continue;
    }

    if (OL_RE.test(trimmed)) {
      const items: MarkdownInlineNode[][] = [];
      while (i < lines.length) {
        const match = OL_RE.exec(lines[i].trim());
        if (!match) break;
        items.push(parseInlineMarkdown(match[1]));
        i += 1;
      }
      blocks.push({ type: 'ol', items });
      continue;
    }

    const paraLines: MarkdownInlineNode[][] = [];
    while (i < lines.length && !isBlockStart(lines, i)) {
      paraLines.push(parseInlineMarkdown(lines[i].trim()));
      i += 1;
    }
    blocks.push({ type: 'paragraph', lines: paraLines });
  }

  return blocks;
}
