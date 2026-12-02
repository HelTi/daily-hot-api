import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Flex,
  Input,
  Radio,
  Select,
  Space,
  Tag,
  Typography,
} from 'antd';
import { ArrowLeftOutlined } from '@ant-design/icons';
import type { AdminWorkflowCapabilitiesResponse } from '@contracts';
import {
  createWorkflow,
  describeAdminError,
  getWorkflowCapabilities,
} from '../../api/admin';
import { navigate } from '../../router';
import { workflowDetailPath, WORKFLOWS_PATH } from './navigation';

const COMMON_TIMEZONES = [
  'Asia/Shanghai',
  'UTC',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
  'Asia/Tokyo',
];

const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/;

export function WorkflowCreateView() {
  const { message } = AntdApp.useApp();
  const [capabilities, setCapabilities] =
    useState<AdminWorkflowCapabilitiesResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [templateId, setTemplateId] = useState<string>('');
  const [slug, setSlug] = useState('');
  const [name, setName] = useState('');
  const [purpose, setPurpose] = useState('');
  const [timezone, setTimezone] = useState('Asia/Shanghai');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      setLoading(true);
      try {
        const res = await getWorkflowCapabilities();
        setCapabilities(res);
        if (res.templates.length > 0) {
          setTemplateId(res.templates[0].id);
        }
      } catch (err) {
        setLoadError(describeAdminError(err));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const selectedTemplate = useMemo(
    () => capabilities?.templates.find((t) => t.id === templateId) ?? null,
    [capabilities, templateId],
  );

  const normalizedSlug = slug.trim().toLowerCase();
  const slugValid = SLUG_RE.test(normalizedSlug);

  const handleSubmit = async () => {
    if (!slugValid || !name.trim()) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const created = await createWorkflow({
        slug: normalizedSlug,
        name: name.trim(),
        purpose: purpose.trim() || undefined,
        templateId: templateId || undefined,
        timezone,
      });
      message.success('栏目草稿已创建，请先完善采集来源并完成一次试跑');
      navigate(workflowDetailPath(created.id));
    } catch (err) {
      setSubmitError(describeAdminError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Flex vertical gap={16}>
      <Flex align="center" gap={8}>
        <Button
          type="text"
          icon={<ArrowLeftOutlined />}
          onClick={() => navigate(WORKFLOWS_PATH)}
        >
          返回列表
        </Button>
        <Typography.Title level={4} style={{ margin: 0 }}>
          从模板新建简报栏目
        </Typography.Title>
      </Flex>

      {loadError && <Alert type="error" showIcon message={loadError} />}

      <Card loading={loading} title="1. 选择内置模板">
        <Flex vertical gap={12}>
          <Radio.Group
            value={templateId}
            onChange={(e) => setTemplateId(e.target.value as string)}
          >
            <Flex gap={12} wrap>
              {(capabilities?.templates ?? []).map((tpl) => (
                <Card
                  key={tpl.id}
                  size="small"
                  hoverable
                  onClick={() => setTemplateId(tpl.id)}
                  style={{
                    width: 340,
                    borderColor: templateId === tpl.id ? '#1677ff' : undefined,
                  }}
                >
                  <Flex vertical gap={6}>
                    <Radio value={tpl.id}>
                      <Typography.Text strong>{tpl.name}</Typography.Text>
                    </Radio>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {tpl.description}
                    </Typography.Text>
                  </Flex>
                </Card>
              ))}
            </Flex>
          </Radio.Group>

          {selectedTemplate && (
            <Card
              size="small"
              type="inner"
              title="离线样例预览（创建后可在详情页修改来源并触发实时试跑）"
            >
              <Flex vertical gap={6}>
                <Space wrap>
                  <Tag color="blue">
                    节点数：{selectedTemplate.spec.nodes.length}
                  </Tag>
                  <Tag>空期策略：{selectedTemplate.spec.coverage.onEmpty}</Tag>
                  <Tag>
                    部分覆盖策略：{selectedTemplate.spec.coverage.onIncomplete}
                  </Tag>
                </Space>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  流程节点：
                  {selectedTemplate.spec.nodes
                    .map((n) => `${n.id}(${n.kind})`)
                    .join(' → ')}
                </Typography.Text>
              </Flex>
            </Card>
          )}
        </Flex>
      </Card>

      <Card title="2. 基本信息与公开路径">
        <Flex vertical gap={14} style={{ maxWidth: 640 }}>
          <Flex vertical gap={4}>
            <Typography.Text strong>
              公开标识（slug，创建后公开期不可更改）
            </Typography.Text>
            <Input
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="例如：ai-tool-updates"
              status={slug && !slugValid ? 'error' : undefined}
            />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              3–64 位小写字母、数字与连字符，首尾为字母或数字。公开后对应{' '}
              <code>/feeds/{normalizedSlug || '<slug>'}</code> 与{' '}
              <code>/api/feeds/{normalizedSlug || '<slug>'}/v1/*</code>。
            </Typography.Text>
          </Flex>

          <Flex vertical gap={4}>
            <Typography.Text strong>栏目名称</Typography.Text>
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="例如：AI 编程工具官方更新日报"
              maxLength={80}
            />
          </Flex>

          <Flex vertical gap={4}>
            <Typography.Text strong>栏目简介（可选）</Typography.Text>
            <Input.TextArea
              rows={2}
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="向读者说明本栏目关注的范围与更新频率"
              maxLength={300}
            />
          </Flex>

          <Flex vertical gap={4}>
            <Typography.Text strong>默认时区（IANA）</Typography.Text>
            <Select
              value={timezone}
              onChange={setTimezone}
              options={COMMON_TIMEZONES.map((tz) => ({ value: tz, label: tz }))}
            />
          </Flex>

          {submitError && <Alert type="error" showIcon message={submitError} />}

          <Space>
            <Button
              type="primary"
              loading={submitting}
              disabled={!slugValid || !name.trim()}
              onClick={() => void handleSubmit()}
            >
              创建草稿并进入编辑
            </Button>
            <Button onClick={() => navigate(WORKFLOWS_PATH)}>取消</Button>
          </Space>
        </Flex>
      </Card>
    </Flex>
  );
}
