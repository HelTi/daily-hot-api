import { useState } from 'react';
import { Card, Empty, Flex, Tag, Typography } from 'antd';
import type {
  WorkflowReaderCardItem,
  WorkflowReaderViewModel,
} from '@contracts';

function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  return url.startsWith('http://') || url.startsWith('https://');
}

function CardItemBlock({
  item,
  pointer,
  provenance,
  selectedPointer,
  onSelectPointer,
}: {
  item: WorkflowReaderCardItem;
  pointer: string;
  provenance: Record<string, string[]> | null;
  selectedPointer: string | null;
  onSelectPointer: (pointer: string) => void;
}) {
  const refs = provenance?.[pointer] ?? [];
  const selected = selectedPointer === pointer;

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelectPointer(pointer)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelectPointer(pointer);
        }
      }}
      style={{
        padding: '10px 12px',
        borderRadius: 8,
        border: selected ? '1px solid #1677ff' : '1px solid #f0f0f0',
        background: selected ? '#f0f7ff' : '#fff',
        cursor: 'pointer',
      }}
    >
      <Flex justify="space-between" align="flex-start" gap={8} wrap>
        <Typography.Text strong>{item.title}</Typography.Text>
        <Flex gap={6} align="center" wrap>
          {item.sourceName && <Tag>{item.sourceName}</Tag>}
          {refs.length > 0 && (
            <Tag color={selected ? 'blue' : 'default'}>
              证据 {refs.length} 条
            </Tag>
          )}
        </Flex>
      </Flex>
      {item.summary && (
        <Typography.Paragraph
          type="secondary"
          style={{ margin: '6px 0 4px', whiteSpace: 'pre-wrap' }}
        >
          {item.summary}
        </Typography.Paragraph>
      )}
      <Flex gap={12} wrap align="center" style={{ fontSize: 12 }}>
        {item.publishedAt && (
          <Typography.Text type="secondary">{item.publishedAt}</Typography.Text>
        )}
        {isSafeHttpUrl(item.sourceUrl) && (
          <a
            href={item.sourceUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(event) => event.stopPropagation()}
          >
            查看来源 ↗
          </a>
        )}
      </Flex>
    </div>
  );
}

export function WorkflowReaderPreview({
  readerView,
  provenance,
  badges = [],
  coverageFootnote,
}: {
  readerView: WorkflowReaderViewModel | null;
  provenance: Record<string, string[]> | null;
  /** 至多展示 2 个主状态标签（与阅读页保持一致）。 */
  badges?: Array<{ label: string; color?: string }>;
  coverageFootnote?: string | null;
}) {
  const [selectedPointer, setSelectedPointer] = useState<string | null>(null);

  if (!readerView) {
    return (
      <Empty
        image={Empty.PRESENTED_IMAGE_SIMPLE}
        description="当前运行暂无可渲染的阅读卡片视图"
      />
    );
  }

  const primaryBadges = badges.slice(0, 2);
  const selectedRefs = selectedPointer
    ? (provenance?.[selectedPointer] ?? [])
    : [];

  const isEmpty =
    readerView.layout === 'grouped'
      ? readerView.groups.every((g) => g.items.length === 0)
      : readerView.items.length === 0;

  return (
    <Flex vertical gap={12}>
      <Flex justify="space-between" align="center" gap={8} wrap>
        <Flex gap={6} wrap>
          {primaryBadges.map((badge, index) => (
            <Tag key={index} color={badge.color}>
              {badge.label}
            </Tag>
          ))}
        </Flex>
        {coverageFootnote && (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {coverageFootnote}
          </Typography.Text>
        )}
      </Flex>

      {isEmpty ? (
        <Card size="small">
          <Typography.Text type="secondary">
            本期时间窗口内暂无满足条件的更新内容。
          </Typography.Text>
        </Card>
      ) : readerView.layout === 'grouped' ? (
        <Flex vertical gap={12}>
          {readerView.groups.map((group, groupIdx) => (
            <Card key={group.title} size="small" title={group.title}>
              <Flex vertical gap={8}>
                {group.items.map((item, itemIdx) => (
                  <CardItemBlock
                    key={`${groupIdx}-${itemIdx}`}
                    item={item}
                    pointer={`/groups/${groupIdx}/items/${itemIdx}`}
                    provenance={provenance}
                    selectedPointer={selectedPointer}
                    onSelectPointer={setSelectedPointer}
                  />
                ))}
              </Flex>
            </Card>
          ))}
        </Flex>
      ) : (
        <Flex vertical gap={8}>
          {readerView.items.map((item, idx) => (
            <CardItemBlock
              key={idx}
              item={item}
              pointer={`/items/${idx}`}
              provenance={provenance}
              selectedPointer={selectedPointer}
              onSelectPointer={setSelectedPointer}
            />
          ))}
        </Flex>
      )}

      {provenance && Object.keys(provenance).length > 0 && (
        <Card size="small" title="证据溯源（点击指针查看对应证据引用）">
          {selectedPointer && selectedRefs.length > 0 ? (
            <Flex vertical gap={6}>
              <Typography.Text code>{selectedPointer}</Typography.Text>
              <Flex gap={6} wrap>
                {selectedRefs.map((ref) => (
                  <Tag key={ref} color="blue">
                    {ref}
                  </Tag>
                ))}
              </Flex>
            </Flex>
          ) : (
            <Flex vertical gap={4}>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                已记录 {Object.keys(provenance).length} 处字段级证据指针。
              </Typography.Text>
              <Flex gap={6} wrap>
                {Object.entries(provenance)
                  .slice(0, 10)
                  .map(([ptr, refs]) => (
                    <Tag
                      key={ptr}
                      color={selectedPointer === ptr ? 'blue' : 'default'}
                      style={{ cursor: 'pointer' }}
                      onClick={() => setSelectedPointer(ptr)}
                    >
                      {ptr} ({refs.length})
                    </Tag>
                  ))}
              </Flex>
            </Flex>
          )}
        </Card>
      )}
    </Flex>
  );
}
