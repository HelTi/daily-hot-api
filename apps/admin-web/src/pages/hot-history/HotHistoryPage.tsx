import { useCallback, useState } from 'react';
import { SearchOutlined } from '@ant-design/icons';
import {
  Alert,
  Button,
  Card,
  DatePicker,
  Empty,
  Flex,
  Form,
  Input,
  Select,
  Table,
  Typography,
  type TableColumnsType,
  type TableProps,
} from 'antd';
import type { Dayjs } from 'dayjs';
import 'dayjs/locale/zh-cn';
import { describeAdminError } from '../../api/admin';
import {
  getHotSourceTitles,
  listHotHistorySources,
  searchHotHistory,
  type HotHistoryItem,
  type HotHistoryQuery,
} from '../../api/hotHistory';
import { useRequest } from '../../hooks/useRequest';
import { navigate } from '../../router';
import { formatDateTime } from '../../utils/format';
import { HotHistoryHeader } from './HotHistoryHeader';
import { getHotHistoryTime } from './hotHistoryTime';

interface FilterFields {
  keyword?: string;
  source?: string;
  startDate?: Dayjs | null;
  endDate?: Dayjs | null;
}

const DEFAULT_QUERY: HotHistoryQuery = {
  page: 1,
  limit: 20,
  sortBy: 'timestamp',
  sortOrder: 'desc',
};
const HOT_NUMBER_FORMAT = new Intl.NumberFormat('zh-CN');

function articleHref(value: string): string | undefined {
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
  } catch {
    return undefined;
  }
}

function HotHistoryTitle({ item }: { item: HotHistoryItem }) {
  const href = articleHref(item.url);
  return (
    <Flex vertical gap={4} className="hot-history-item-title">
      {href ? (
        <Typography.Link
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          title={item.title}
        >
          {item.title}
        </Typography.Link>
      ) : (
        <Typography.Text title={item.title}>{item.title}</Typography.Text>
      )}
      {item.desc && (
        <Typography.Text type="secondary" title={item.desc}>
          {item.desc}
        </Typography.Text>
      )}
    </Flex>
  );
}

export function HotHistoryPage({
  initialSource,
}: {
  initialSource?: string;
} = {}) {
  const [form] = Form.useForm<FilterFields>();
  const startDate = Form.useWatch('startDate', form);
  const endDate = Form.useWatch('endDate', form);
  const [query, setQuery] = useState<HotHistoryQuery>(() =>
    initialSource ? { ...DEFAULT_QUERY, source: initialSource } : DEFAULT_QUERY,
  );
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision((value) => value + 1), []);

  const loadHistory = useCallback(() => searchHotHistory(query), [query]);
  const history = useRequest(loadHistory, revision);
  const sources = useRequest(listHotHistorySources, revision);
  const { data: sourceTitles } = useRequest(getHotSourceTitles);
  const sourceOptions = (sources.data ?? [])
    .map((value) => ({ value, label: sourceTitles?.get(value) ?? value }))
    .sort((a, b) => a.label.localeCompare(b.label, 'zh-CN'));

  const applyFilters = (fields: FilterFields) => {
    setQuery((previous) => ({
      ...previous,
      page: 1,
      source: fields.source,
      keyword: fields.keyword?.trim(),
      startDate: fields.startDate?.startOf('day').toISOString(),
      endDate: fields.endDate?.endOf('day').toISOString(),
    }));
  };

  const resetFilters = () => {
    form.setFieldsValue({
      keyword: undefined,
      source: undefined,
      startDate: null,
      endDate: null,
    });
    applyFilters({});
    if (initialSource) {
      navigate('/hot-history');
    }
  };

  const onTableChange: NonNullable<TableProps<HotHistoryItem>['onChange']> = (
    pagination,
    _filters,
    sorter,
    action,
  ) => {
    if (action.action === 'sort' && !Array.isArray(sorter)) {
      setQuery((previous) => ({
        ...previous,
        page: 1,
        sortBy: sorter.columnKey === 'title' ? 'title' : 'timestamp',
        sortOrder: sorter.order === 'ascend' ? 'asc' : 'desc',
      }));
    }
    if (action.action === 'paginate') {
      setQuery((previous) => ({
        ...previous,
        page:
          pagination.pageSize !== previous.limit
            ? 1
            : (pagination.current ?? 1),
        limit: pagination.pageSize ?? previous.limit,
      }));
    }
  };

  const sortOrder = query.sortOrder === 'asc' ? 'ascend' : 'descend';
  const columns: TableColumnsType<HotHistoryItem> = [
    {
      title: '标题',
      key: 'title',
      sorter: true,
      sortDirections: ['ascend', 'descend', 'ascend'],
      sortOrder: query.sortBy === 'title' ? sortOrder : null,
      render: (_, item) => <HotHistoryTitle item={item} />,
    },
    {
      title: '来源',
      dataIndex: 'source',
      width: 130,
      ellipsis: true,
      render: (source: string) => sourceTitles?.get(source) ?? source,
    },
    {
      title: '热度',
      dataIndex: 'hot',
      width: 110,
      align: 'right',
      ellipsis: true,
      render: (hot: HotHistoryItem['hot']) =>
        typeof hot === 'number' ? HOT_NUMBER_FORMAT.format(hot) : hot || '—',
    },
    {
      title: '热点时间',
      key: 'timestamp',
      dataIndex: 'timestamp',
      width: 176,
      sorter: true,
      sortDirections: ['descend', 'ascend', 'descend'],
      sortOrder: query.sortBy === 'timestamp' ? sortOrder : null,
      render: (_, item) => {
        const time = getHotHistoryTime(item);
        if (!time) return '—';
        const text = formatDateTime(time.date.toISOString());
        if (!time.fromCreatedAt) return text;
        return (
          <Flex vertical gap={2}>
            <Typography.Text>{text}</Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              入库时间
            </Typography.Text>
          </Flex>
        );
      },
    },
  ];

  const hasFilters = Boolean(
    query.keyword || query.source || query.startDate || query.endDate,
  );

  return (
    <Flex vertical gap={16} className="hot-history-page">
      <HotHistoryHeader refreshing={history.loading} onRefresh={refresh} />

      <Card size="small">
        <Form<FilterFields>
          className="hot-history-filters"
          form={form}
          initialValues={initialSource ? { source: initialSource } : undefined}
          layout="vertical"
          onFinish={applyFilters}
        >
          <Form.Item
            name="keyword"
            label="关键词"
            className="hot-history-keyword"
          >
            <Input allowClear maxLength={100} placeholder="搜索标题或描述" />
          </Form.Item>
          <Form.Item name="source" label="来源" className="hot-history-source">
            <Select
              allowClear
              showSearch={{ optionFilterProp: ['label', 'value'] }}
              options={sourceOptions}
              loading={sources.loading}
              placeholder="全部来源"
              notFoundContent={sources.error ? '来源暂不可用' : '暂无匹配来源'}
            />
          </Form.Item>
          <Form.Item
            label="热点日期"
            htmlFor="hot-history-start-date"
            className="hot-history-dates"
          >
            <Flex gap={8} wrap>
              <Form.Item name="startDate" noStyle>
                <DatePicker
                  id="hot-history-start-date"
                  aria-label="热点开始日期"
                  placeholder="开始日期"
                  maxDate={endDate ?? undefined}
                />
              </Form.Item>
              <Form.Item name="endDate" noStyle>
                <DatePicker
                  aria-label="热点结束日期"
                  placeholder="结束日期"
                  minDate={startDate ?? undefined}
                />
              </Form.Item>
            </Flex>
          </Form.Item>
          <Flex gap={8}>
            <Button type="primary" htmlType="submit" icon={<SearchOutlined />}>
              查询
            </Button>
            <Button onClick={resetFilters}>重置</Button>
          </Flex>
        </Form>
        {sources.error != null && (
          <Button
            type="link"
            size="small"
            onClick={() => void sources.reload()}
          >
            来源加载失败，重试
          </Button>
        )}
      </Card>

      {history.error != null && (
        <Alert
          type="error"
          showIcon
          title="热点历史加载失败"
          description={describeAdminError(history.error)}
          action={
            <Button size="small" onClick={() => void history.reload()}>
              重试
            </Button>
          }
        />
      )}

      <Card styles={{ body: { padding: 0 } }}>
        <Table<HotHistoryItem>
          rowKey="_id"
          columns={columns}
          dataSource={history.data?.data ?? []}
          loading={history.loading}
          size="small"
          tableLayout="fixed"
          scroll={{ x: 660 }}
          onChange={onTableChange}
          styles={{ pagination: { root: { paddingInline: 12 } } }}
          locale={{
            emptyText:
              history.error || history.loading ? (
                ' '
              ) : (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description={
                    hasFilters ? '没有符合条件的热点' : '暂无热点历史'
                  }
                >
                  {hasFilters && (
                    <Button onClick={resetFilters}>清除筛选</Button>
                  )}
                </Empty>
              ),
          }}
          pagination={
            history.data && history.data.total > 0
              ? {
                  current: query.page,
                  pageSize: query.limit,
                  total: history.data.total,
                  showSizeChanger: true,
                  showLessItems: true,
                  pageSizeOptions: [20, 50, 100],
                  showTotal: (total) => `共 ${total} 条`,
                }
              : false
          }
        />
      </Card>
    </Flex>
  );
}
