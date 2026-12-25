import { Fragment, useMemo } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { parseMarkdownBlocks, type MarkdownInlineNode } from './markdownParser';

export interface MarkdownContentProps {
  content: string;
  style?: CSSProperties;
}

const HEADING_SIZES: Record<1 | 2 | 3 | 4, number> = {
  1: 18,
  2: 16,
  3: 14,
  4: 13,
};

function renderInlineNodes(nodes: MarkdownInlineNode[], keyPrefix: string) {
  return nodes.map((node, idx) => {
    const key = `${keyPrefix}-${idx}`;
    switch (node.type) {
      case 'strong':
        return <strong key={key}>{node.text}</strong>;
      case 'code':
        return (
          <code
            key={key}
            style={{
              padding: '1px 5px',
              background: '#f1f5f9',
              borderRadius: 4,
              fontFamily:
                'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
              fontSize: '0.9em',
              color: '#0f172a',
            }}
          >
            {node.text}
          </code>
        );
      case 'link':
        return (
          <a
            key={key}
            href={node.href}
            target="_blank"
            rel="noopener noreferrer"
            style={{ color: '#2563eb' }}
          >
            {node.label}
          </a>
        );
      default:
        return <Fragment key={key}>{node.text}</Fragment>;
    }
  });
}

function renderLinesWithBreak(
  lines: MarkdownInlineNode[][],
  keyPrefix: string,
): ReactNode[] {
  const output: ReactNode[] = [];
  lines.forEach((line, idx) => {
    if (idx > 0) output.push(<br key={`${keyPrefix}-br-${idx}`} />);
    output.push(
      <Fragment key={`${keyPrefix}-line-${idx}`}>
        {renderInlineNodes(line, `${keyPrefix}-l${idx}`)}
      </Fragment>,
    );
  });
  return output;
}

function inlineNodesText(nodes: MarkdownInlineNode[]): string {
  return nodes
    .map((node) => (node.type === 'link' ? node.label : node.text))
    .join('')
    .trim();
}

function getSignedCellColor(
  headerText: string,
  cellText: string,
): string | undefined {
  if (!/(涨跌|盈亏)/.test(headerText)) return undefined;
  const trimmed = cellText.trim();
  if (/^\+\s*¥?\s*\d/.test(trimmed)) return '#cf1322';
  if (/^-\s*¥?\s*\d/.test(trimmed)) return '#15803d';
  return undefined;
}

export function MarkdownContent({ content, style }: MarkdownContentProps) {
  const blocks = useMemo(() => parseMarkdownBlocks(content), [content]);

  return (
    <div
      style={{
        fontSize: 13,
        lineHeight: 1.7,
        color: '#1f2937',
        wordBreak: 'break-word',
        ...style,
      }}
    >
      {blocks.map((block, index) => {
        const key = `md-block-${index}`;
        switch (block.type) {
          case 'heading': {
            const headingStyle: CSSProperties = {
              margin: index === 0 ? '0 0 10px' : '18px 0 8px',
              fontSize: HEADING_SIZES[block.level],
              lineHeight: 1.4,
              fontWeight: 600,
              color: '#111827',
            };
            const children = renderInlineNodes(block.content, key);
            if (block.level === 1)
              return (
                <h1 key={key} style={headingStyle}>
                  {children}
                </h1>
              );
            if (block.level === 2)
              return (
                <h2 key={key} style={headingStyle}>
                  {children}
                </h2>
              );
            if (block.level === 3)
              return (
                <h3 key={key} style={headingStyle}>
                  {children}
                </h3>
              );
            return (
              <h4 key={key} style={headingStyle}>
                {children}
              </h4>
            );
          }

          case 'paragraph':
            return (
              <p key={key} style={{ margin: '8px 0' }}>
                {renderLinesWithBreak(block.lines, key)}
              </p>
            );

          case 'table':
            return (
              <div key={key} style={{ overflowX: 'auto', margin: '12px 0' }}>
                <table
                  style={{
                    width: '100%',
                    borderCollapse: 'collapse',
                    fontSize: 12,
                    fontVariantNumeric: 'tabular-nums',
                  }}
                >
                  <thead>
                    <tr>
                      {block.headers.map((header, colIdx) => (
                        <th
                          key={`${key}-h-${colIdx}`}
                          style={{
                            padding: '8px 10px',
                            border: '1px solid #e5e7eb',
                            background: '#f8fafc',
                            textAlign: 'left',
                            fontWeight: 600,
                            whiteSpace: 'nowrap',
                            color: '#0f172a',
                          }}
                        >
                          {renderInlineNodes(header, `${key}-h-${colIdx}`)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {block.rows.map((row, rowIdx) => (
                      <tr key={`${key}-r-${rowIdx}`}>
                        {row.map((cell, colIdx) => {
                          const headerText = inlineNodesText(
                            block.headers[colIdx] ?? [],
                          );
                          const signedColor = getSignedCellColor(
                            headerText,
                            inlineNodesText(cell),
                          );
                          return (
                            <td
                              key={`${key}-r-${rowIdx}-c-${colIdx}`}
                              style={{
                                padding: '7px 10px',
                                border: '1px solid #e5e7eb',
                                verticalAlign: 'top',
                                whiteSpace:
                                  colIdx === block.headers.length - 1
                                    ? 'normal'
                                    : 'nowrap',
                                minWidth:
                                  colIdx === block.headers.length - 1
                                    ? 160
                                    : undefined,
                                ...(signedColor
                                  ? { color: signedColor, fontWeight: 500 }
                                  : {}),
                              }}
                            >
                              {renderInlineNodes(
                                cell,
                                `${key}-r-${rowIdx}-c-${colIdx}`,
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );

          case 'blockquote':
            return (
              <blockquote
                key={key}
                style={{
                  margin: '10px 0',
                  padding: '8px 12px',
                  borderLeft: '3px solid #2563eb',
                  background: '#f8fafc',
                  color: '#334155',
                  fontSize: 12,
                  borderRadius: '0 6px 6px 0',
                }}
              >
                {renderLinesWithBreak(block.lines, key)}
              </blockquote>
            );

          case 'ul':
            return (
              <ul
                key={key}
                style={{ margin: '8px 0', paddingLeft: 20, lineHeight: 1.7 }}
              >
                {block.items.map((item, itemIdx) => (
                  <li key={`${key}-i-${itemIdx}`} style={{ margin: '3px 0' }}>
                    {renderInlineNodes(item, `${key}-i-${itemIdx}`)}
                  </li>
                ))}
              </ul>
            );

          case 'ol':
            return (
              <ol
                key={key}
                style={{ margin: '8px 0', paddingLeft: 20, lineHeight: 1.7 }}
              >
                {block.items.map((item, itemIdx) => (
                  <li key={`${key}-i-${itemIdx}`} style={{ margin: '3px 0' }}>
                    {renderInlineNodes(item, `${key}-i-${itemIdx}`)}
                  </li>
                ))}
              </ol>
            );

          case 'code':
            return (
              <pre
                key={key}
                style={{
                  margin: '10px 0',
                  padding: '10px 12px',
                  background: '#f8fafc',
                  border: '1px solid #e5e7eb',
                  borderRadius: 6,
                  overflowX: 'auto',
                  fontFamily:
                    'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
                  fontSize: 12,
                  lineHeight: 1.6,
                }}
              >
                <code>{block.content}</code>
              </pre>
            );

          case 'hr':
            return (
              <hr
                key={key}
                style={{
                  margin: '14px 0',
                  border: 'none',
                  borderTop: '1px solid #e5e7eb',
                }}
              />
            );
        }
      })}
    </div>
  );
}
