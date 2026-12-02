import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Collapse,
  Flex,
  Input,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import { PlusOutlined, ReloadOutlined } from '@ant-design/icons';
import type { AdminWorkflowSummary } from '@contracts';
import { describeAdminError, listWorkflows } from '../../api/admin';
import { navigate } from '../../router';
import { workflowDetailPath, WORKFLOWS_NEW_PATH } from './navigation';

function formatIso(value: string | null): string {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString('zh-CN', { hour12: false });
}

export function WorkflowsListView() {
  const [items, setItems] = useState<AdminWorkflowSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [sourceDependency, setSourceDependency] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listWorkflows({
        includeArchived,
        sourceDependency: sourceDependency.trim() || undefined,
      });
      setItems(res.items);
    } catch (err) {
      setError(describeAdminError(err));
    } finally {
      setLoading(false);
    }
  }, [includeArchived, sourceDependency]);

  useEffect(() => {
    void load();
  }, [load]);

  const blockingItems = items.filter((i) => i.attentionLevel === 'blocking');
  const noticeItems = items.filter((i) => i.attentionLevel === 'notice');

  return (
    <Flex vertical gap={16}>
      <Flex justify="space-between" align="center" gap={12} wrap>
        <div>
          <Typography.Title level={4} style={{ margin: 0 }}>
            自定义简报工作流
          </Typography.Title>
          <Typography.Text type="secondary">
            按模板或自然语言创建结构化情报简报，经试跑确认后公开为阅读页与固定版本
            JSON API。
          </Typography.Text>
        </div>
        <Space>
          <Button
            icon={<ReloadOutlined />}
            onClick={() => void load()}
            loading={loading}
          >
            刷新
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => navigate(WORKFLOWS_NEW_PATH)}
          >
            新建栏目
          </Button>
        </Space>
      </Flex>

      {error && <Alert type="error" showIcon message={error} />}

      {blockingItems.length > 0 && (
        <Card
          size="small"
          title={
            <Space>
              <Tag color="error">阻塞</Tag>
              <span>需要立即处理（{blockingItems.length}）</span>
            </Space>
          }
        >
          <Flex vertical gap={8}>
            {blockingItems.map((wf) => (
              <Flex
                key={wf.id}
                justify="space-between"
                align="center"
                gap={8}
                wrap
              >
                <Space>
                  <Typography.Text strong>{wf.name}</Typography.Text>
                  <Typography.Text code>{wf.slug}</Typography.Text>
                  <Typography.Text type="danger">
                    {wf.attentionReason ?? '存在阻塞异常'}
                  </Typography.Text>
                </Space>
                <Button
                  size="small"
                  type="link"
                  onClick={() => navigate(workflowDetailPath(wf.id))}
                >
                  进入排查
                </Button>
              </Flex>
            ))}
          </Flex>
        </Card>
      )}

      {noticeItems.length > 0 && (
        <Collapse
          size="small"
          items={[
            {
              key: 'notice',
              label: (
                <Space>
                  <Tag color="warning">提示</Tag>
                  <span>
                    非阻塞异常提醒（{noticeItems.length}
                    ，如部分来源覆盖或已暂停）
                  </span>
                </Space>
              ),
              children: (
                <Flex vertical gap={6}>
                  {noticeItems.map((wf) => (
                    <Flex
                      key={wf.id}
                      justify="space-between"
                      align="center"
                      gap={8}
                      wrap
                    >
                      <Space>
                        <Typography.Text strong>{wf.name}</Typography.Text>
                        <Typography.Text type="secondary">
                          {wf.attentionReason ?? '请留意最新运行状态'}
                        </Typography.Text>
                      </Space>
                      <Button
                        size="small"
                        type="link"
                        onClick={() => navigate(workflowDetailPath(wf.id))}
                      >
                        查看详情
                      </Button>
                    </Flex>
                  ))}
                </Flex>
              ),
            },
          ]}
        />
      )}

      <Card size="small">
        <Flex
          justify="space-between"
          align="center"
          gap={12}
          wrap
          style={{ marginBottom: 12 }}
        >
          <Flex gap={12} align="center" wrap>
            <Input.Search
              allowClear
              placeholder="按来源依赖过滤（如 cls 或 policy:xxx）"
              style={{ width: 280 }}
              value={sourceDependency}
              onChange={(e) => setSourceDependency(e.target.value)}
              onSearch={() => void load()}
            />
            <Space>
              <Switch
                checked={includeArchived}
                onChange={setIncludeArchived}
                size="small"
              />
              <Typography.Text type="secondary">显示已归档栏目</Typography.Text>
            </Space>
          </Flex>
          <Typography.Text type="secondary">
            共 {items.length} 个栏目
          </Typography.Text>
        </Flex>

        <Table<AdminWorkflowSummary>
          rowKey="id"
          loading={loading}
          dataSource={items}
          pagination={{ pageSize: 20, hideOnSinglePage: true }}
          columns={[
            {
              title: '栏目',
              key: 'name',
              render: (_, wf) => (
                <Flex vertical gap={2}>
                  <Space size={6}>
                    <Typography.Link
                      strong
                      onClick={() => navigate(workflowDetailPath(wf.id))}
                    >
                      {wf.name}
                    </Typography.Link>
                    {wf.archivedAt && <Tag>已归档</Tag>}
                  </Space>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {wf.slug}
                    {wf.purpose ? ` · ${wf.purpose}` : ''}
                  </Typography.Text>
                </Flex>
              ),
            },
            {
              title: '公开状态',
              key: 'visibility',
              width: 170,
              render: (_, wf) =>
                wf.visible ? (
                  <Space size={4} wrap>
                    <Tag color="green">已公开</Tag>
                    <Tag>
                      {wf.deliveryMode === 'api_only'
                        ? '仅 API'
                        : '阅读页 + API'}
                    </Tag>
                    {wf.activeMajor !== null && <Tag>v{wf.activeMajor}</Tag>}
                  </Space>
                ) : (
                  <Tag>{wf.everPublished ? '已取消公开' : '未公开草稿'}</Tag>
                ),
            },
            {
              title: '定时调度',
              key: 'schedule',
              width: 200,
              render: (_, wf) => (
                <Flex vertical gap={2}>
                  <Space size={4}>
                    <Tag color={wf.scheduleEnabled ? 'blue' : 'default'}>
                      {wf.scheduleEnabled ? '运行中' : '未开启'}
                    </Tag>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {wf.timezone}
                    </Typography.Text>
                  </Space>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    下次：{formatIso(wf.nextRunAt)}
                  </Typography.Text>
                </Flex>
              ),
            },
            {
              title: '最近运行',
              key: 'latestRun',
              width: 180,
              render: (_, wf) => (
                <Flex vertical gap={2}>
                  <Typography.Text style={{ fontSize: 12 }}>
                    {wf.latestRunState ?? '尚未运行'}
                  </Typography.Text>
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {formatIso(wf.latestRunAt)}
                  </Typography.Text>
                </Flex>
              ),
            },
            {
              title: '操作',
              key: 'actions',
              width: 110,
              render: (_, wf) => (
                <Button
                  type="link"
                  size="small"
                  onClick={() => navigate(workflowDetailPath(wf.id))}
                >
                  管理
                </Button>
              ),
            },
          ]}
        />
      </Card>
    </Flex>
  );
}
