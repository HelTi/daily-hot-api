import { useCallback, useEffect, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Collapse,
  Empty,
  Flex,
  Input,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  DeleteOutlined,
  ExportOutlined,
  PlusOutlined,
  ReloadOutlined,
  SafetyOutlined,
} from '@ant-design/icons';
import type { AdminWorkflowSummary } from '@contracts';
import {
  deleteWorkflowDraft,
  describeAdminError,
  listWorkflows,
} from '../../api/admin';
import { navigate } from '../../router';
import { DeleteDraftModal } from './components/WorkflowActionModals';
import {
  workflowDetailPath,
  WORKFLOWS_NEW_PATH,
  WORKFLOWS_OFFICIAL_SOURCES_PATH,
} from './navigation';
import { isDeletableDraft } from './utils/workflowLifecycle';
import {
  describeSchedulePlan,
  formatInTimezone,
  formatRunState,
  runStateColor,
} from './utils/workflowLabels';

export function WorkflowsListView() {
  const { message } = AntdApp.useApp();
  const [items, setItems] = useState<AdminWorkflowSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [includeArchived, setIncludeArchived] = useState(false);
  const [sourceDependency, setSourceDependency] = useState('');
  const [deletingTarget, setDeletingTarget] =
    useState<AdminWorkflowSummary | null>(null);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);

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

  const handleConfirmDelete = async () => {
    if (!deletingTarget) return;
    // 服务端只允许删除从未公开的私有草稿；曾公开 / 在线栏目应走下线或归档。
    if (!isDeletableDraft(deletingTarget)) {
      message.warning('该栏目曾公开或正在上线，只能下线或归档，不能删除');
      setDeletingTarget(null);
      return;
    }
    setDeleteSubmitting(true);
    try {
      await deleteWorkflowDraft(deletingTarget.id, deletingTarget.editRevision);
      message.success(`已删除未上线草稿「${deletingTarget.name}」`);
      setDeletingTarget(null);
      await load();
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setDeleteSubmitting(false);
    }
  };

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
            从站内热榜或授权官网自动提炼结构化简报，试跑验证后一键上线为公开阅读页与版本化
            JSON 接口。
          </Typography.Text>
        </div>
        <Space wrap>
          <Button
            icon={<ReloadOutlined />}
            onClick={() => void load()}
            loading={loading}
          >
            刷新
          </Button>
          <Button
            icon={<SafetyOutlined />}
            onClick={() => navigate(WORKFLOWS_OFFICIAL_SOURCES_PATH)}
          >
            官网白名单
          </Button>
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={() => navigate(WORKFLOWS_NEW_PATH)}
          >
            新建简报栏目
          </Button>
        </Space>
      </Flex>

      {error && <Alert type="error" showIcon message={error} />}

      {blockingItems.length > 0 && (
        <Card
          size="small"
          style={{ borderColor: '#ffa39e', background: '#fff2f0' }}
          title={
            <Space>
              <Tag color="error">需处理</Tag>
              <span>
                存在运行阻塞或首期缺失的栏目（{blockingItems.length}）
              </span>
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
                <Space wrap>
                  <Typography.Text strong>{wf.name}</Typography.Text>
                  <Typography.Text code>{wf.slug}</Typography.Text>
                  <Typography.Text type="danger">
                    {wf.attentionReason ?? '最近运行异常，请进入工作台排查'}
                  </Typography.Text>
                </Space>
                <Button
                  size="small"
                  type="primary"
                  danger
                  ghost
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
                  <Tag color="warning">提醒</Tag>
                  <span>一般状态提醒（{noticeItems.length}）</span>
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
                      <Space wrap>
                        <Typography.Text strong>{wf.name}</Typography.Text>
                        <Typography.Text type="secondary">
                          {wf.attentionReason ?? '请留意最近运行状态'}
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
          <Flex gap={12} align="center" wrap style={{ minWidth: 0 }}>
            <Input.Search
              allowClear
              placeholder="按来源过滤（如 cls、36kr 或官网策略名）"
              style={{ width: 290, maxWidth: '100%' }}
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

        {!loading &&
        items.length === 0 &&
        !sourceDependency.trim() &&
        !includeArchived ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description={
              <Flex vertical gap={4} align="center">
                <Typography.Text>还没有创建任何自定义简报栏目</Typography.Text>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  推荐使用「热榜 AI 精选简报」模板，无需额外白名单即可在 1
                  分钟内完成试跑与上线。
                </Typography.Text>
              </Flex>
            }
          >
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => navigate(WORKFLOWS_NEW_PATH)}
            >
              新建首个简报栏目
            </Button>
          </Empty>
        ) : (
          <Table<AdminWorkflowSummary>
            rowKey="id"
            loading={loading}
            dataSource={items}
            scroll={{ x: 'max-content' }}
            pagination={{ pageSize: 20, hideOnSinglePage: true }}
            columns={[
              {
                title: '简报栏目',
                key: 'name',
                width: 240,
                render: (_, wf) => (
                  <Flex vertical gap={2}>
                    <Space size={6} wrap>
                      <Typography.Link
                        strong
                        onClick={() => navigate(workflowDetailPath(wf.id))}
                      >
                        {wf.name}
                      </Typography.Link>
                      <Typography.Text code style={{ fontSize: 12 }}>
                        {wf.slug}
                      </Typography.Text>
                      {wf.archivedAt && <Tag>已归档</Tag>}
                    </Space>
                    {wf.purpose && (
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                        ellipsis={{ tooltip: wf.purpose }}
                      >
                        {wf.purpose}
                      </Typography.Text>
                    )}
                  </Flex>
                ),
              },
              {
                title: '上线状态',
                key: 'visibility',
                width: 190,
                render: (_, wf) =>
                  wf.visible ? (
                    <Space size={4} wrap>
                      <Tag color="green">已上线</Tag>
                      <Tag color="blue">
                        {wf.deliveryMode === 'api_only'
                          ? '仅 JSON 接口'
                          : '阅读页 + API'}
                      </Tag>
                      {wf.activeMajor !== null && <Tag>v{wf.activeMajor}</Tag>}
                    </Space>
                  ) : (
                    <Tag>{wf.everPublished ? '已下线' : '草稿调试中'}</Tag>
                  ),
              },
              {
                title: '自动排期',
                key: 'schedule',
                width: 220,
                render: (_, wf) => (
                  <Flex vertical gap={2}>
                    <Space size={4} wrap>
                      <Tag
                        color={wf.scheduleEnabled ? 'processing' : 'default'}
                      >
                        {describeSchedulePlan(
                          wf.schedulePlan,
                          wf.scheduleEnabled,
                        )}
                      </Tag>
                    </Space>
                    <Typography.Text
                      type="secondary"
                      style={{ fontSize: 12, whiteSpace: 'nowrap' }}
                    >
                      {wf.scheduleEnabled && wf.nextRunAt
                        ? `下次：${formatInTimezone(wf.nextRunAt, wf.timezone)}`
                        : `时区：${wf.timezone}`}
                    </Typography.Text>
                  </Flex>
                ),
              },
              {
                title: '最近运行',
                key: 'latestRun',
                width: 190,
                render: (_, wf) => (
                  <Flex vertical gap={2}>
                    <div>
                      <Tag color={runStateColor(wf.latestRunState)}>
                        {formatRunState(wf.latestRunState)}
                      </Tag>
                    </div>
                    <Typography.Text
                      type="secondary"
                      style={{ fontSize: 12, whiteSpace: 'nowrap' }}
                    >
                      {formatInTimezone(wf.latestRunAt, wf.timezone)}
                    </Typography.Text>
                  </Flex>
                ),
              },
              {
                title: '操作',
                key: 'actions',
                width: 180,
                fixed: 'right',
                render: (_, wf) => (
                  <Space size={4} wrap>
                    <Button
                      type="link"
                      size="small"
                      onClick={() => navigate(workflowDetailPath(wf.id))}
                    >
                      工作台
                    </Button>
                    {wf.visible && wf.deliveryMode === 'reader_and_api' && (
                      <Button
                        type="link"
                        size="small"
                        icon={<ExportOutlined />}
                        href={`/feeds/${wf.slug}`}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        阅读页
                      </Button>
                    )}
                    {isDeletableDraft(wf) && (
                      <Button
                        type="link"
                        size="small"
                        danger
                        icon={<DeleteOutlined />}
                        onClick={() => setDeletingTarget(wf)}
                      >
                        删除草稿
                      </Button>
                    )}
                  </Space>
                ),
              },
            ]}
          />
        )}
      </Card>

      <DeleteDraftModal
        open={Boolean(deletingTarget)}
        slug={deletingTarget?.slug ?? ''}
        name={deletingTarget?.name}
        submitting={deleteSubmitting}
        onCancel={() => setDeletingTarget(null)}
        onConfirm={() => void handleConfirmDelete()}
      />
    </Flex>
  );
}
