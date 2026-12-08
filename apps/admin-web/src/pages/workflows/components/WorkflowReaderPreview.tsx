import { useMemo, useState } from 'react';
import {
  Alert,
  Card,
  Collapse,
  Empty,
  Flex,
  Space,
  Tag,
  Typography,
} from 'antd';
import type {
  AdminWorkflowDiagnosticItem,
  AdminWorkflowEvidenceBrief,
  WorkflowReaderCardItem,
  WorkflowReaderViewModel,
} from '@contracts';
import {
  DIAGNOSTIC_STATUS_META,
  formatNodeKind,
  formatShortCardTime,
} from '../utils/workflowLabels';
import { collectUniqueProvenanceRefs } from '../utils/workflowProvenance';

function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  return url.startsWith('http://') || url.startsWith('https://');
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * 从任意顶层数组或单层包装数组（如 `/updates/0/product`、`/items/0/title`、`/0/title`
 * 以及分组模式 `/groups/0/items/0/title`）归集某张卡片对应的全部证据引用编号。
 */
function resolveItemEvidenceRefs(
  provenance: Record<string, string[]> | null,
  itemKey:
    | { mode: 'list'; index: number }
    | { mode: 'grouped'; groupIndex: number; itemIndex: number },
): string[] {
  if (!provenance) return [];
  const pattern =
    itemKey.mode === 'list'
      ? new RegExp(`^(?:/[^/]+)?/${escapeRegex(String(itemKey.index))}(?:/|$)`)
      : new RegExp(
          `/${escapeRegex(String(itemKey.groupIndex))}/[^/]+/${escapeRegex(String(itemKey.itemIndex))}(?:/|$)`,
        );

  const refs: string[] = [];
  for (const [ptr, ptrRefs] of Object.entries(provenance)) {
    if (!pattern.test(ptr)) continue;
    for (const r of ptrRefs) {
      if (!refs.includes(r)) refs.push(r);
    }
  }
  return refs;
}

function DiagnosticsFunnelBar({
  diagnostics,
}: {
  diagnostics: AdminWorkflowDiagnosticItem[];
}) {
  if (!diagnostics || diagnostics.length === 0) return null;

  return (
    <Card size="small" type="inner" title="节点执行漏斗诊断">
      <Flex gap={8} wrap align="center">
        {diagnostics.map((diag, idx) => {
          const meta = DIAGNOSTIC_STATUS_META[diag.status] ?? {
            label: diag.status,
            color: 'default',
          };
          const countNum = diag.checkedCount ?? diag.candidateCount;
          return (
            <Flex key={`${diag.nodeId}-${idx}`} align="center" gap={6}>
              <div
                style={{
                  padding: '6px 10px',
                  borderRadius: 8,
                  border: '1px solid #f0f0f0',
                  background: diag.status === 'failed' ? '#fff2f0' : '#fafafa',
                }}
              >
                <Space size={4} wrap>
                  <Typography.Text strong style={{ fontSize: 12 }}>
                    {formatNodeKind(diag.kind)}
                  </Typography.Text>
                  <Tag color={meta.color} style={{ marginInlineEnd: 0 }}>
                    {meta.label}
                    {countNum !== undefined ? ` · ${countNum} 条` : ''}
                  </Tag>
                </Space>
                {(diag.detail ||
                  (diag.truncatedCount !== undefined &&
                    diag.truncatedCount > 0)) && (
                  <div style={{ fontSize: 11, color: '#8c8c8c', marginTop: 2 }}>
                    {diag.detail ?? `截断丢弃 ${diag.truncatedCount} 条`}
                  </div>
                )}
              </div>
              {idx < diagnostics.length - 1 && (
                <Typography.Text type="secondary">→</Typography.Text>
              )}
            </Flex>
          );
        })}
      </Flex>
    </Card>
  );
}

function ReplayDiffPanel({
  diff,
}: {
  diff: Array<{ path: string; before: unknown; after: unknown }>;
}) {
  if (diff.length === 0) {
    return (
      <Alert
        type="success"
        showIcon
        message="快照回放对比：输出内容与上次完全一致（0 处字段变化）"
      />
    );
  }

  return (
    <Card
      size="small"
      type="inner"
      title={`快照回放前后差异（共 ${diff.length} 处变化）`}
    >
      <Flex vertical gap={6} style={{ maxHeight: 240, overflow: 'auto' }}>
        {diff.slice(0, 30).map((entry, idx) => (
          <div
            key={`${entry.path}-${idx}`}
            style={{
              fontSize: 12,
              padding: '6px 8px',
              background: '#fafafa',
              borderRadius: 6,
              border: '1px solid #f0f0f0',
            }}
          >
            <div>
              <Typography.Text code>{entry.path}</Typography.Text>
            </div>
            <div style={{ color: '#cf1322' }}>
              − 修改前：{JSON.stringify(entry.before)}
            </div>
            <div style={{ color: '#389e0d' }}>
              + 修改后：{JSON.stringify(entry.after)}
            </div>
          </div>
        ))}
      </Flex>
    </Card>
  );
}

function CardItemBlock({
  item,
  cardId,
  refs,
  selected,
  timezone,
  sourceTitleMap,
  onSelect,
}: {
  item: WorkflowReaderCardItem;
  cardId: string;
  refs: string[];
  selected: boolean;
  timezone: string;
  sourceTitleMap?: ReadonlyMap<string, string>;
  onSelect: (cardId: string) => void;
}) {
  const displaySource = item.sourceName
    ? (sourceTitleMap?.get(item.sourceName) ?? item.sourceName)
    : undefined;
  const displayTime = formatShortCardTime(item.publishedAt, timezone);

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelect(cardId)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect(cardId);
        }
      }}
      style={{
        padding: '12px 14px',
        borderRadius: 10,
        border: selected ? '1px solid #1677ff' : '1px solid #eaeaea',
        background: selected ? '#f0f7ff' : '#fff',
        cursor: 'pointer',
        transition: 'all 0.15s',
      }}
    >
      <Flex justify="space-between" align="flex-start" gap={8} wrap>
        <Typography.Text strong style={{ fontSize: 15 }}>
          {item.title}
        </Typography.Text>
        <Flex gap={4} align="center" wrap>
          {displaySource && <Tag>{displaySource}</Tag>}
          {refs.length > 0 && (
            <Tag
              color={selected ? 'blue' : 'cyan'}
              style={{ marginInlineEnd: 0 }}
            >
              溯源 {refs.join(', ')}
            </Tag>
          )}
        </Flex>
      </Flex>
      {item.summary && (
        <Typography.Paragraph
          type="secondary"
          style={{ margin: '6px 0 8px', whiteSpace: 'pre-wrap', fontSize: 13 }}
        >
          {item.summary}
        </Typography.Paragraph>
      )}
      <Flex
        justify="space-between"
        gap={12}
        wrap
        align="center"
        style={{ fontSize: 12 }}
      >
        <Typography.Text type="secondary">
          {displayTime ? `发布/收录：${displayTime}` : '点击卡片核验原始摘录'}
        </Typography.Text>
        {isSafeHttpUrl(item.sourceUrl) && (
          <a
            href={item.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => event.stopPropagation()}
          >
            查看原文 ↗
          </a>
        )}
      </Flex>
    </div>
  );
}

export function WorkflowReaderPreview({
  readerView,
  provenance,
  evidenceMap,
  diagnostics,
  diff,
  payload,
  timezone = 'Asia/Shanghai',
  sourceTitleMap,
  badges = [],
  coverageFootnote,
}: {
  readerView: WorkflowReaderViewModel | null;
  provenance: Record<string, string[]> | null;
  evidenceMap?: Record<string, AdminWorkflowEvidenceBrief> | null;
  diagnostics?: AdminWorkflowDiagnosticItem[];
  diff?: Array<{ path: string; before: unknown; after: unknown }> | null;
  payload?: unknown;
  timezone?: string;
  sourceTitleMap?: ReadonlyMap<string, string>;
  /** 至多展示 2 个主状态标签（与阅读页保持一致）。 */
  badges?: Array<{ label: string; color?: string }>;
  coverageFootnote?: string | null;
}) {
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);

  const cardRefLookup = useMemo(() => {
    const map = new Map<string, string[]>();
    if (!readerView) return map;
    if (readerView.layout === 'list') {
      readerView.items.forEach((_, idx) => {
        map.set(
          `list-${idx}`,
          resolveItemEvidenceRefs(provenance, { mode: 'list', index: idx }),
        );
      });
    } else {
      readerView.groups.forEach((group, gIdx) => {
        group.items.forEach((_, iIdx) => {
          map.set(
            `group-${gIdx}-${iIdx}`,
            resolveItemEvidenceRefs(provenance, {
              mode: 'grouped',
              groupIndex: gIdx,
              itemIndex: iIdx,
            }),
          );
        });
      });
    }
    return map;
  }, [provenance, readerView]);

  const firstCardId = useMemo(() => {
    const firstKey = cardRefLookup.keys().next();
    return firstKey.done ? null : firstKey.value;
  }, [cardRefLookup]);

  const effectiveCardId =
    selectedCardId && cardRefLookup.has(selectedCardId)
      ? selectedCardId
      : firstCardId;
  const fallbackPayloadRefs = useMemo(
    () =>
      !readerView && payload !== undefined && payload !== null
        ? collectUniqueProvenanceRefs(provenance)
        : [],
    [payload, provenance, readerView],
  );
  const activeRefs = effectiveCardId
    ? (cardRefLookup.get(effectiveCardId) ?? [])
    : fallbackPayloadRefs;

  const primaryBadges = badges.slice(0, 2);

  return (
    <Flex vertical gap={12}>
      {(primaryBadges.length > 0 || coverageFootnote) && (
        <Flex justify="space-between" align="center" gap={8} wrap>
          <Flex gap={6} wrap>
            {primaryBadges.map((badge, index) => (
              <Tag key={index} color={badge.color}>
                {badge.label}
              </Tag>
            ))}
          </Flex>
          {coverageFootnote && (
            <Typography.Text type="warning" style={{ fontSize: 12 }}>
              {coverageFootnote}
            </Typography.Text>
          )}
        </Flex>
      )}

      {diagnostics && diagnostics.length > 0 && (
        <DiagnosticsFunnelBar diagnostics={diagnostics} />
      )}

      {diff !== undefined && diff !== null && <ReplayDiffPanel diff={diff} />}

      {!readerView ? (
        payload !== undefined && payload !== null ? (
          <Card
            size="small"
            type="inner"
            title="结构化 JSON 输出预览（仅 API 交付模式）"
          >
            <pre
              style={{
                margin: 0,
                maxHeight: 320,
                overflow: 'auto',
                fontSize: 12,
                background: '#fafafa',
                padding: 10,
                borderRadius: 6,
              }}
            >
              {JSON.stringify(payload, null, 2)}
            </pre>
          </Card>
        ) : (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="本次运行未产出新卡片（可能窗口内无符合条件的新增内容）"
          />
        )
      ) : (
          readerView.layout === 'grouped'
            ? readerView.groups.every((g) => g.items.length === 0)
            : readerView.items.length === 0
        ) ? (
        <Card size="small">
          <Typography.Text type="secondary">
            本期时间窗口内暂无满足条件的新增条目。
          </Typography.Text>
        </Card>
      ) : readerView.layout === 'grouped' ? (
        <Flex vertical gap={12}>
          {readerView.groups.map((group, groupIdx) => {
            const displayGroupTitle =
              sourceTitleMap?.get(group.title) ?? group.title;
            return (
              <Card
                key={`${group.title}-${groupIdx}`}
                size="small"
                title={displayGroupTitle}
              >
                <Flex vertical gap={8}>
                  {group.items.map((item, itemIdx) => {
                    const cardId = `group-${groupIdx}-${itemIdx}`;
                    return (
                      <CardItemBlock
                        key={cardId}
                        cardId={cardId}
                        item={item}
                        refs={cardRefLookup.get(cardId) ?? []}
                        selected={effectiveCardId === cardId}
                        timezone={timezone}
                        sourceTitleMap={sourceTitleMap}
                        onSelect={setSelectedCardId}
                      />
                    );
                  })}
                </Flex>
              </Card>
            );
          })}
        </Flex>
      ) : (
        <Flex vertical gap={8}>
          {readerView.items.map((item, idx) => {
            const cardId = `list-${idx}`;
            return (
              <CardItemBlock
                key={cardId}
                cardId={cardId}
                item={item}
                refs={cardRefLookup.get(cardId) ?? []}
                selected={effectiveCardId === cardId}
                timezone={timezone}
                sourceTitleMap={sourceTitleMap}
                onSelect={setSelectedCardId}
              />
            );
          })}
        </Flex>
      )}

      {activeRefs.length > 0 && (
        <Card
          size="small"
          type="inner"
          title={
            readerView
              ? '所选卡片的原始证据核验（点击上方任意卡片切换）'
              : '本次输出引用的原始证据核验'
          }
        >
          <Flex vertical gap={8}>
            {activeRefs.map((ref) => {
              const ev = evidenceMap?.[ref];
              if (!ev) {
                return (
                  <div key={ref} style={{ fontSize: 12 }}>
                    <Tag color="blue">{ref}</Tag>
                    <Typography.Text type="secondary">
                      证据快照已过期或未加载摘录详情
                    </Typography.Text>
                  </div>
                );
              }
              return (
                <div
                  key={ref}
                  style={{
                    padding: '8px 10px',
                    background: '#fafafa',
                    borderRadius: 8,
                    border: '1px solid #f0f0f0',
                    fontSize: 12,
                  }}
                >
                  <Flex justify="space-between" align="center" gap={8} wrap>
                    <Space size={6} wrap>
                      <Tag color="blue">{ev.ref}</Tag>
                      <Typography.Text strong>{ev.title}</Typography.Text>
                      {(ev.sourceName || ev.source) && (
                        <Tag>{ev.sourceName ?? ev.source}</Tag>
                      )}
                    </Space>
                    {isSafeHttpUrl(ev.canonicalUrl) && (
                      <a
                        href={ev.canonicalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        打开原始出处 ↗
                      </a>
                    )}
                  </Flex>
                  {ev.excerpt && (
                    <Typography.Paragraph
                      type="secondary"
                      style={{ margin: '6px 0 2px', fontSize: 12 }}
                    >
                      摘录：{ev.excerpt}
                    </Typography.Paragraph>
                  )}
                  <Typography.Text type="secondary" style={{ fontSize: 11 }}>
                    {ev.publishedAt
                      ? `原文时间：${formatShortCardTime(ev.publishedAt, timezone)} · `
                      : ''}
                    采集时间：{formatShortCardTime(ev.observedAt, timezone)}
                  </Typography.Text>
                </div>
              );
            })}
          </Flex>
        </Card>
      )}

      {payload !== undefined && payload !== null && readerView && (
        <Collapse
          size="small"
          items={[
            {
              key: 'raw-payload',
              label: '查看同步生成的 JSON API 响应结构（payload）',
              children: (
                <pre
                  style={{
                    margin: 0,
                    maxHeight: 280,
                    overflow: 'auto',
                    fontSize: 12,
                    background: '#fafafa',
                    padding: 10,
                    borderRadius: 6,
                  }}
                >
                  {JSON.stringify(payload, null, 2)}
                </pre>
              ),
            },
          ]}
        />
      )}
    </Flex>
  );
}
