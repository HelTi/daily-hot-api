import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  ReloadOutlined,
  RollbackOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Empty,
  Flex,
  Input,
  Modal,
  Popconfirm,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { AdminWorkflowOfficialSourcePolicy } from '@contracts';
import {
  deleteWorkflowOfficialSource,
  describeAdminError,
  listWorkflowOfficialSources,
  upsertWorkflowOfficialSource,
} from '../../../api/admin';
import { navigate } from '../../../router';
import { workflowDetailPath } from '../navigation';
import {
  OFFICIAL_SOURCE_DESCRIPTION_MAX_LENGTH,
  parseOfficialSourcePrefixLines,
  validatePolicyNameClient,
} from '../utils/officialSourcesValidation';

export interface WorkflowOfficialSourcesPanelProps {
  compact?: boolean;
  onChanged?: () => void;
  onNavigateToWorkflow?: () => void;
}

const ORIGIN_TAG: Record<
  AdminWorkflowOfficialSourcePolicy['origin'],
  { label: string; color: string }
> = {
  managed: { label: '后台配置', color: 'blue' },
  env: { label: '环境变量', color: 'default' },
  override: { label: '覆盖环境变量', color: 'purple' },
};

export function WorkflowOfficialSourcesPanel({
  compact = false,
  onChanged,
  onNavigateToWorkflow,
}: WorkflowOfficialSourcesPanelProps) {
  const { message } = AntdApp.useApp();
  const [items, setItems] = useState<AdminWorkflowOfficialSourcePolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyPolicy, setBusyPolicy] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [editingOrigin, setEditingOrigin] = useState<
    AdminWorkflowOfficialSourcePolicy['origin'] | null
  >(null);
  const [policyInput, setPolicyInput] = useState('');
  const [descriptionInput, setDescriptionInput] = useState('');
  const [prefixesText, setPrefixesText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [showValidation, setShowValidation] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await listWorkflowOfficialSources();
      setItems(res.items);
    } catch (err) {
      setError(describeAdminError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreateModal = () => {
    setEditingOrigin(null);
    setPolicyInput('');
    setDescriptionInput('');
    setPrefixesText('');
    setSubmitError(null);
    setShowValidation(false);
    setModalOpen(true);
  };

  const openEditModal = (record: AdminWorkflowOfficialSourcePolicy) => {
    setEditingOrigin(record.origin);
    setPolicyInput(record.policy);
    setDescriptionInput(record.description);
    setPrefixesText(record.prefixes.join('\n'));
    setSubmitError(null);
    setShowValidation(false);
    setModalOpen(true);
  };

  const policyNameError = useMemo(() => {
    if (editingOrigin !== null) return null;
    return validatePolicyNameClient(policyInput);
  }, [editingOrigin, policyInput]);

  const parsedPrefixes = useMemo(
    () => parseOfficialSourcePrefixLines(prefixesText),
    [prefixesText],
  );

  const handleSave = async () => {
    setShowValidation(true);
    setSubmitError(null);
    if (policyNameError || parsedPrefixes.errors.length > 0) {
      return;
    }
    const targetPolicy = policyInput.trim();
    const trimmedDesc = descriptionInput.trim();
    if (trimmedDesc.length > OFFICIAL_SOURCE_DESCRIPTION_MAX_LENGTH) {
      setSubmitError(
        `备注说明最多 ${OFFICIAL_SOURCE_DESCRIPTION_MAX_LENGTH} 字`,
      );
      return;
    }

    setSubmitting(true);
    try {
      const res = await upsertWorkflowOfficialSource(targetPolicy, {
        prefixes: parsedPrefixes.prefixes,
        description: trimmedDesc,
      });
      setItems(res.items);
      setModalOpen(false);
      message.success(`已保存官网白名单策略「${targetPolicy}」`);
      onChanged?.();
    } catch (err) {
      setSubmitError(describeAdminError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (record: AdminWorkflowOfficialSourcePolicy) => {
    setBusyPolicy(record.policy);
    try {
      const res = await deleteWorkflowOfficialSource(record.policy);
      setItems(res.items);
      message.success(
        record.origin === 'override'
          ? `已清除后台覆盖，「${record.policy}」恢复为环境变量配置`
          : `已删除官网白名单策略「${record.policy}」`,
      );
      onChanged?.();
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setBusyPolicy(null);
    }
  };

  const handleJumpWorkflow = (workflowId: string) => {
    onNavigateToWorkflow?.();
    navigate(workflowDetailPath(workflowId));
  };

  const renderReferences = (record: AdminWorkflowOfficialSourcePolicy) => {
    if (record.referencedWorkflows.length === 0) {
      return <Typography.Text type="secondary">暂无引用</Typography.Text>;
    }
    return (
      <Space size={[4, 4]} wrap>
        {record.referencedWorkflows.map((ref) => (
          <Tag
            key={ref.workflowId}
            color={ref.archived ? 'default' : 'cyan'}
            style={{ cursor: 'pointer', marginInlineEnd: 0 }}
            onClick={() => handleJumpWorkflow(ref.workflowId)}
          >
            {ref.name}
            {ref.archived ? '（已归档）' : ''}
          </Tag>
        ))}
      </Space>
    );
  };

  const renderActions = (record: AdminWorkflowOfficialSourcePolicy) => (
    <Space size={4} wrap>
      <Button
        size="small"
        icon={<EditOutlined />}
        onClick={() => openEditModal(record)}
      >
        {record.origin === 'env' ? '覆盖编辑' : '编辑'}
      </Button>
      {record.origin !== 'env' ? (
        <Popconfirm
          title={
            record.origin === 'override'
              ? `恢复「${record.policy}」为环境变量配置？`
              : `删除官网白名单策略「${record.policy}」？`
          }
          description={
            record.referencedWorkflows.length > 0
              ? record.origin === 'override'
                ? `当前有 ${record.referencedWorkflows.length} 个栏目引用该策略，恢复后将改用部署环境变量中的前缀。`
                : `当前有 ${record.referencedWorkflows.length} 个栏目引用该策略，删除后这些栏目将无法通过校验或执行官网抓取。`
              : undefined
          }
          okText={record.origin === 'override' ? '确认恢复' : '确认删除'}
          okButtonProps={{ danger: record.origin !== 'override' }}
          cancelText="取消"
          onConfirm={() => void handleDelete(record)}
        >
          <Button
            size="small"
            danger={record.origin !== 'override'}
            icon={
              record.origin === 'override' ? (
                <RollbackOutlined />
              ) : (
                <DeleteOutlined />
              )
            }
            loading={busyPolicy === record.policy}
          >
            {record.origin === 'override' ? '恢复环境变量' : '删除'}
          </Button>
        </Popconfirm>
      ) : null}
    </Space>
  );

  return (
    <Flex vertical gap={16}>
      <Alert
        type="info"
        showIcon
        message="安全边界与生效规则"
        description="仅允许 https://（默认 443 端口）的公网域名及路径前缀，禁止 IP 字面量、localhost、凭据、查询参数（?）与锚点（#）；服务端抓取时仍会做 DNS Pinning 与内网 IP 拦截。保存后本实例立即生效，多实例约 15 秒内同步。"
      />

      <Flex justify="space-between" align="center" gap={8} wrap>
        <Typography.Text type="secondary">
          共 {items.length} 组策略（支持在后台新增、修改，或覆盖服务端环境变量{' '}
          <code>WORKFLOWS_OFFICIAL_SOURCES</code>）
        </Typography.Text>
        <Space wrap>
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
            onClick={openCreateModal}
          >
            新增白名单策略
          </Button>
        </Space>
      </Flex>

      {error && <Alert type="error" showIcon message={error} />}

      {compact ? (
        items.length === 0 && !loading ? (
          <Card size="small">
            <Empty
              image={Empty.PRESENTED_IMAGE_SIMPLE}
              description="暂无官网白名单策略，点击右上角「新增白名单策略」创建"
            />
          </Card>
        ) : (
          <Flex vertical gap={10}>
            {items.map((record) => {
              const tag = ORIGIN_TAG[record.origin];
              return (
                <Card
                  key={record.policy}
                  size="small"
                  loading={loading}
                  title={
                    <Space size={6} wrap>
                      <Typography.Text code>{record.policy}</Typography.Text>
                      <Tag color={tag.color}>{tag.label}</Tag>
                    </Space>
                  }
                  extra={renderActions(record)}
                >
                  <Flex vertical gap={8}>
                    {record.description ? (
                      <Typography.Text type="secondary">
                        {record.description}
                      </Typography.Text>
                    ) : null}
                    <Flex vertical gap={4}>
                      <Typography.Text strong style={{ fontSize: 12 }}>
                        允许的 HTTPS 前缀（{record.prefixes.length} 条）
                      </Typography.Text>
                      <Space size={[4, 4]} wrap>
                        {record.prefixes.map((prefix) => (
                          <Tag
                            key={prefix}
                            style={{
                              marginInlineEnd: 0,
                              wordBreak: 'break-all',
                            }}
                          >
                            {prefix}
                          </Tag>
                        ))}
                      </Space>
                    </Flex>
                    <Flex vertical gap={4}>
                      <Typography.Text strong style={{ fontSize: 12 }}>
                        关联栏目
                      </Typography.Text>
                      {renderReferences(record)}
                    </Flex>
                  </Flex>
                </Card>
              );
            })}
          </Flex>
        )
      ) : (
        <Table<AdminWorkflowOfficialSourcePolicy>
          rowKey="policy"
          loading={loading}
          dataSource={items}
          pagination={false}
          locale={{
            emptyText: (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description="暂无官网白名单策略，点击右上角「新增白名单策略」创建"
              />
            ),
          }}
          columns={[
            {
              title: '策略名称',
              dataIndex: 'policy',
              width: 200,
              render: (policy: string, record) => {
                const tag = ORIGIN_TAG[record.origin];
                return (
                  <Flex vertical gap={4}>
                    <Space size={6} wrap>
                      <Typography.Text code>{policy}</Typography.Text>
                      <Tag color={tag.color}>{tag.label}</Tag>
                    </Space>
                    {record.description ? (
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                      >
                        {record.description}
                      </Typography.Text>
                    ) : null}
                  </Flex>
                );
              },
            },
            {
              title: '允许的 HTTPS URL 前缀',
              dataIndex: 'prefixes',
              render: (prefixes: string[]) => (
                <Space size={[4, 4]} wrap>
                  {prefixes.map((prefix) => (
                    <Tag
                      key={prefix}
                      style={{ marginInlineEnd: 0, wordBreak: 'break-all' }}
                    >
                      {prefix}
                    </Tag>
                  ))}
                </Space>
              ),
            },
            {
              title: '关联栏目',
              dataIndex: 'referencedWorkflows',
              width: 220,
              render: (_refs, record) => renderReferences(record),
            },
            {
              title: '更新时间',
              dataIndex: 'updatedAt',
              width: 170,
              render: (updatedAt: string | null, record) =>
                updatedAt ? (
                  new Date(updatedAt).toLocaleString('zh-CN')
                ) : (
                  <Typography.Text type="secondary">
                    {record.origin === 'env' ? '启动环境变量' : '-'}
                  </Typography.Text>
                ),
            },
            {
              title: '操作',
              key: 'actions',
              width: 200,
              render: (_val, record) => renderActions(record),
            },
          ]}
        />
      )}

      <Modal
        open={modalOpen}
        title={
          editingOrigin === 'env'
            ? `覆盖环境变量策略「${policyInput}」`
            : editingOrigin !== null
              ? `编辑官网白名单策略「${policyInput}」`
              : '新增官网白名单策略'
        }
        okText="保存"
        cancelText="取消"
        confirmLoading={submitting}
        onOk={() => void handleSave()}
        onCancel={() => setModalOpen(false)}
        destroyOnHidden
      >
        <Flex vertical gap={12}>
          <div>
            <Typography.Text strong>策略标识（英文名）</Typography.Text>
            <Input
              style={{ marginTop: 4 }}
              value={policyInput}
              disabled={editingOrigin !== null}
              placeholder="例如：tool-official"
              maxLength={64}
              onChange={(e) => setPolicyInput(e.target.value)}
            />
            {showValidation && policyNameError ? (
              <Typography.Text type="danger" style={{ fontSize: 12 }}>
                {policyNameError}
              </Typography.Text>
            ) : (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                以字母或数字开头，仅允许字母、数字、_ 或
                -，保存后供「官方原文核验」节点选用
              </Typography.Text>
            )}
          </div>

          <div>
            <Typography.Text strong>备注说明（可选）</Typography.Text>
            <Input
              style={{ marginTop: 4 }}
              value={descriptionInput}
              placeholder="例如：Cursor / Claude 官方更新日志"
              maxLength={OFFICIAL_SOURCE_DESCRIPTION_MAX_LENGTH}
              onChange={(e) => setDescriptionInput(e.target.value)}
            />
          </div>

          <div>
            <Flex justify="space-between" align="center">
              <Typography.Text strong>
                允许的 HTTPS URL 前缀（每行一条）
              </Typography.Text>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                已识别 {parsedPrefixes.prefixes.length} 条有效前缀
              </Typography.Text>
            </Flex>
            <Input.TextArea
              style={{ marginTop: 4 }}
              rows={5}
              value={prefixesText}
              placeholder={
                'https://cursor.com/changelog\nhttps://docs.anthropic.com/en/release-notes'
              }
              onChange={(e) => setPrefixesText(e.target.value)}
            />
            {(showValidation || prefixesText.trim().length > 0) &&
            parsedPrefixes.errors.length > 0 ? (
              <Flex vertical gap={2} style={{ marginTop: 4 }}>
                {parsedPrefixes.errors.slice(0, 4).map((err) => (
                  <Typography.Text
                    key={`${err.line}-${err.message}`}
                    type="danger"
                    style={{ fontSize: 12 }}
                  >
                    第 {err.line} 行：{err.message}
                  </Typography.Text>
                ))}
              </Flex>
            ) : (
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                如仅允许特定目录，请精确到路径前缀（例如{' '}
                <code>https://example.org/changelog/</code>）
              </Typography.Text>
            )}
          </div>

          {submitError && <Alert type="error" showIcon message={submitError} />}
        </Flex>
      </Modal>
    </Flex>
  );
}
