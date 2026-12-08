import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Col,
  Flex,
  Input,
  Radio,
  Row,
  Segmented,
  Select,
  Space,
  Tag,
  Typography,
} from 'antd';
import {
  ArrowLeftOutlined,
  CheckCircleFilled,
  ExclamationCircleFilled,
  SafetyOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type {
  AdminWorkflowCapabilitiesResponse,
  AdminWorkflowSummary,
  AdminWorkflowVersionItem,
  WorkflowTemplateDefinition,
} from '@contracts';
import {
  createWorkflow,
  describeAdminError,
  getWorkflowCapabilities,
  listWorkflows,
  listWorkflowVersions,
} from '../../api/admin';
import { navigate } from '../../router';
import { WorkflowReaderPreview } from './components/WorkflowReaderPreview';
import {
  workflowDetailPath,
  WORKFLOWS_OFFICIAL_SOURCES_PATH,
  WORKFLOWS_PATH,
} from './navigation';
import {
  buildSampleEvidenceMap,
  buildSampleReaderView,
  COMMON_TIMEZONE_OPTIONS,
  formatNodeKind,
  validateWorkflowSlug,
} from './utils/workflowLabels';

const TEMPLATE_PRESETS: Record<
  string,
  { slug: string; name: string; purpose: string }
> = {
  'hot-ai-brief': {
    slug: 'tech-finance-brief',
    name: '科技财经要闻精选简报',
    purpose: '每日从主流财经与科技热榜提炼高价值动态，去除噪音与重复话题',
  },
  'search-discovery': {
    slug: 'search-signal-brief',
    name: '搜索动态追踪简报',
    purpose: '用搜索服务追踪目标领域最新动态，由 AI 提炼要点并保留原文链接',
  },
  'official-announcements': {
    slug: 'ai-tool-releases',
    name: 'AI 工具官方更新日报',
    purpose: '追踪已授权官方更新日志，仅收录带明确发布时间的核实改动',
  },
  'hot-list-digest': {
    slug: 'daily-hot-digest',
    name: '多平台热榜聚合速览',
    purpose: '零模型成本汇总多平台站内热榜快照，按热度排序输出 JSON',
  },
  'search-metric-object': {
    slug: 'nasdaq-close-index',
    name: '纳斯达克收盘指数指标 API',
    purpose:
      '每日通过联网搜索与 AI 逐字段提取最新收盘点位、涨跌幅与交易日期，以顶层单对象 JSON API 输出',
  },
};

function evaluateTemplateReadiness(
  tpl: WorkflowTemplateDefinition,
  caps: AdminWorkflowCapabilitiesResponse | null,
): { ready: boolean; badgeText: string; badgeColor: string; hint?: string } {
  if (!caps) {
    return { ready: true, badgeText: '加载中', badgeColor: 'default' };
  }
  const usesAi = tpl.spec.nodes.some((n) => n.kind === 'ai.extract');
  const usesOfficial = tpl.spec.nodes.some((n) => n.kind === 'official.read');
  const usesSearch = tpl.spec.nodes.some((n) => n.kind === 'web.search');

  if (usesOfficial && caps.officialPolicies.length === 0) {
    return {
      ready: false,
      badgeText: '需配置官网白名单',
      badgeColor: 'warning',
      hint: '该模板第 2 步会由服务端直接抓取官网页面核验发布时间（与搜索 Key 无关），出于防 SSRF 只能访问授权白名单内的 HTTPS 域名前缀；当前尚未配置白名单，可前往「简报工作流 → 官网白名单」（或在服务端 .env 配置 WORKFLOWS_OFFICIAL_SOURCES）添加，或改用「搜索线索追踪」/「热榜 AI 精选简报」模板。',
    };
  }
  if (
    usesSearch &&
    !caps.providers.tavilyConfigured &&
    !caps.providers.deepseekSearchConfigured
  ) {
    return {
      ready: false,
      badgeText: '需配置搜索 Key',
      badgeColor: 'warning',
      hint: '当前未配置 TAVILY_API_KEY 或 DEEPSEEK_API_KEY，搜索节点暂不可用。',
    };
  }
  if (usesAi && !caps.providers.openaiConfigured) {
    return {
      ready: false,
      badgeText: '需配置 AI 模型 Key',
      badgeColor: 'warning',
      hint: '当前未配置 OPENAI_API_KEY，AI 提炼节点无法调用模型；可先选用「多源热榜纯规则聚合」。',
    };
  }
  if (!usesAi && !usesOfficial && !usesSearch) {
    return {
      ready: true,
      badgeText: '零外部依赖 · 即刻可跑',
      badgeColor: 'blue',
    };
  }
  return {
    ready: true,
    badgeText: '环境已就绪 · 开箱即跑',
    badgeColor: 'success',
  };
}

export function WorkflowCreateView() {
  const { message } = AntdApp.useApp();
  const [capabilities, setCapabilities] =
    useState<AdminWorkflowCapabilitiesResponse | null>(null);
  const [existingWorkflows, setExistingWorkflows] = useState<
    AdminWorkflowSummary[]
  >([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [createMode, setCreateMode] = useState<'template' | 'copy'>('template');
  const [templateId, setTemplateId] = useState<string>('');
  const [sourceWorkflowId, setSourceWorkflowId] = useState<string>('');
  const [sourceVersions, setSourceVersions] = useState<
    AdminWorkflowVersionItem[]
  >([]);
  const [copyReleaseId, setCopyReleaseId] = useState<string>('');
  const [versionsLoading, setVersionsLoading] = useState(false);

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
        const [cap, wfList] = await Promise.all([
          getWorkflowCapabilities(),
          listWorkflows().catch(() => ({ items: [] })),
        ]);
        setCapabilities(cap);
        setExistingWorkflows(wfList.items);

        // 智能默认选中当前环境下可直接跑通的推荐模板
        const preferred =
          cap.templates.find((t) => evaluateTemplateReadiness(t, cap).ready) ??
          cap.templates[0];
        if (preferred) {
          setTemplateId(preferred.id);
        }
      } catch (err) {
        setLoadError(describeAdminError(err));
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const handleSelectSourceWorkflow = async (wfId: string) => {
    setSourceWorkflowId(wfId);
    setCopyReleaseId('');
    setSourceVersions([]);
    if (!wfId) return;
    setVersionsLoading(true);
    try {
      const res = await listWorkflowVersions(wfId);
      setSourceVersions(res.items);
      if (res.items.length > 0) {
        setCopyReleaseId(res.items[0].releaseId);
      }
    } catch (err) {
      message.error(describeAdminError(err));
    } finally {
      setVersionsLoading(false);
    }
  };

  const sourceTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of capabilities?.hotSourceCatalog ?? []) {
      map.set(item.name, item.title);
    }
    return map;
  }, [capabilities]);

  const selectedTemplate = useMemo(
    () => capabilities?.templates.find((t) => t.id === templateId) ?? null,
    [capabilities, templateId],
  );

  const selectedReadiness = useMemo(
    () =>
      selectedTemplate
        ? evaluateTemplateReadiness(selectedTemplate, capabilities)
        : null,
    [capabilities, selectedTemplate],
  );

  const sampleReaderView = useMemo(() => {
    if (!selectedTemplate) return null;
    return buildSampleReaderView(
      selectedTemplate.spec.output.readerView,
      selectedTemplate.samplePayload,
      sourceTitleMap,
    );
  }, [selectedTemplate, sourceTitleMap]);

  const sampleEvidenceMap = useMemo(() => {
    if (!selectedTemplate) return null;
    return buildSampleEvidenceMap(selectedTemplate.sampleEvidence);
  }, [selectedTemplate]);

  const sampleProvenance = useMemo(() => {
    if (!selectedTemplate || selectedTemplate.sampleEvidence.length === 0) {
      return null;
    }
    const firstRef = selectedTemplate.sampleEvidence[0].ref;
    return {
      '/items/0/title': [firstRef],
      '/updates/0/product': [firstRef],
      '/0/title': [firstRef],
    };
  }, [selectedTemplate]);

  const slugCheck = validateWorkflowSlug(slug);
  const canSubmit =
    slugCheck.valid &&
    Boolean(name.trim()) &&
    (createMode === 'template' ? Boolean(templateId) : Boolean(copyReleaseId));

  const applyPresetExample = () => {
    if (!selectedTemplate) return;
    const preset = TEMPLATE_PRESETS[selectedTemplate.id];
    if (!preset) return;
    if (!slug.trim()) setSlug(preset.slug);
    if (!name.trim()) setName(preset.name);
    if (!purpose.trim()) setPurpose(preset.purpose);
  };

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      const created = await createWorkflow({
        slug: slugCheck.normalized,
        name: name.trim(),
        purpose: purpose.trim() || undefined,
        templateId: createMode === 'template' ? templateId : undefined,
        copyFromReleaseId: createMode === 'copy' ? copyReleaseId : undefined,
        timezone,
      });
      message.success('栏目草稿已创建，正在进入可视化画布工作台…');
      navigate(workflowDetailPath(created.id));
    } catch (err) {
      setSubmitError(describeAdminError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Flex vertical gap={16}>
      <Flex justify="space-between" align="center" gap={8} wrap>
        <Space>
          <Button
            type="text"
            icon={<ArrowLeftOutlined />}
            onClick={() => navigate(WORKFLOWS_PATH)}
          >
            返回栏目列表
          </Button>
          <Typography.Title level={4} style={{ margin: 0 }}>
            新建简报栏目
          </Typography.Title>
        </Space>

        {capabilities && (
          <Space size={6} wrap>
            <Tag
              icon={
                capabilities.providers.openaiConfigured ? (
                  <CheckCircleFilled />
                ) : (
                  <ExclamationCircleFilled />
                )
              }
              color={
                capabilities.providers.openaiConfigured ? 'success' : 'warning'
              }
            >
              AI 模型：
              {capabilities.providers.openaiConfigured ? '已配置' : '未配置'}
            </Tag>
            <Tag
              color={
                capabilities.providers.tavilyConfigured ||
                capabilities.providers.deepseekSearchConfigured
                  ? 'success'
                  : 'default'
              }
            >
              联网搜索：
              {capabilities.providers.tavilyConfigured ||
              capabilities.providers.deepseekSearchConfigured
                ? '已就绪'
                : '未配置'}
            </Tag>
            <Tag
              color={
                capabilities.officialPolicies.length > 0 ? 'success' : 'default'
              }
            >
              官网白名单：{capabilities.officialPolicies.length} 组
            </Tag>
            <Button
              size="small"
              icon={<SafetyOutlined />}
              onClick={() => navigate(WORKFLOWS_OFFICIAL_SOURCES_PATH)}
            >
              配置白名单
            </Button>
          </Space>
        )}
      </Flex>

      {loadError && <Alert type="error" showIcon message={loadError} />}

      <Row gutter={[16, 16]}>
        <Col xs={24} lg={14}>
          <Flex vertical gap={16}>
            <Card
              loading={loading}
              title="1. 选择起点模板"
              extra={
                existingWorkflows.some((w) => w.latestReleaseId) ? (
                  <Segmented
                    size="small"
                    value={createMode}
                    onChange={(v) => setCreateMode(v as 'template' | 'copy')}
                    options={[
                      { value: 'template', label: '内置场景模板' },
                      { value: 'copy', label: '复制已有栏目版本' },
                    ]}
                  />
                ) : null
              }
            >
              {createMode === 'template' ? (
                <Flex vertical gap={12}>
                  <Radio.Group
                    value={templateId}
                    onChange={(e) => setTemplateId(e.target.value as string)}
                    style={{ width: '100%' }}
                  >
                    <Flex vertical gap={10}>
                      {(capabilities?.templates ?? []).map((tpl) => {
                        const status = evaluateTemplateReadiness(
                          tpl,
                          capabilities,
                        );
                        const active = templateId === tpl.id;
                        return (
                          <Card
                            key={tpl.id}
                            size="small"
                            hoverable
                            onClick={() => setTemplateId(tpl.id)}
                            style={{
                              borderColor: active ? '#1677ff' : undefined,
                              background: active ? '#f8fbff' : undefined,
                            }}
                          >
                            <Flex vertical gap={6}>
                              <Flex
                                justify="space-between"
                                align="center"
                                gap={8}
                                wrap
                              >
                                <Radio value={tpl.id}>
                                  <Typography.Text strong>
                                    {tpl.name}
                                  </Typography.Text>
                                </Radio>
                                <Space size={4} wrap>
                                  <Tag color={status.badgeColor}>
                                    {status.badgeText}
                                  </Tag>
                                  <Tag>
                                    {tpl.defaultDeliveryMode === 'api_only'
                                      ? 'JSON API'
                                      : '阅读页 + API'}
                                  </Tag>
                                </Space>
                              </Flex>
                              <Typography.Text
                                type="secondary"
                                style={{ fontSize: 13, paddingLeft: 24 }}
                              >
                                {tpl.description}
                              </Typography.Text>
                              <Typography.Text
                                type="secondary"
                                style={{ fontSize: 12, paddingLeft: 24 }}
                              >
                                数据管线：
                                {tpl.spec.nodes
                                  .map((n) => formatNodeKind(n.kind))
                                  .join(' → ')}
                              </Typography.Text>
                            </Flex>
                          </Card>
                        );
                      })}
                    </Flex>
                  </Radio.Group>

                  {selectedReadiness && !selectedReadiness.ready && (
                    <Alert
                      type="warning"
                      showIcon
                      message="当前环境尚缺该模板所需外部配置"
                      description={selectedReadiness.hint}
                    />
                  )}
                </Flex>
              ) : (
                <Flex vertical gap={12}>
                  <Flex vertical gap={4}>
                    <Typography.Text strong>选择源栏目</Typography.Text>
                    <Select
                      placeholder="选择一个已有已发布版本的栏目"
                      value={sourceWorkflowId || undefined}
                      onChange={(val) => void handleSelectSourceWorkflow(val)}
                      options={existingWorkflows
                        .filter((w) => Boolean(w.latestReleaseId))
                        .map((w) => ({
                          value: w.id,
                          label: `${w.name} (${w.slug})`,
                        }))}
                    />
                  </Flex>
                  <Flex vertical gap={4}>
                    <Typography.Text strong>
                      选择要复制的不可变版本
                    </Typography.Text>
                    <Select
                      loading={versionsLoading}
                      disabled={!sourceWorkflowId}
                      placeholder="选择版本号"
                      value={copyReleaseId || undefined}
                      onChange={setCopyReleaseId}
                      options={sourceVersions.map((v) => ({
                        value: v.releaseId,
                        label: `版本 #${v.releaseNo} · 契约 v${v.contractMajor}（${new Date(v.createdAt).toLocaleString('zh-CN', { hour12: false })}）`,
                      }))}
                    />
                  </Flex>
                </Flex>
              )}
            </Card>

            <Card
              title="2. 填写栏目名称与公开路径"
              extra={
                createMode === 'template' && selectedTemplate ? (
                  <Button
                    size="small"
                    type="link"
                    icon={<ThunderboltOutlined />}
                    onClick={applyPresetExample}
                  >
                    一键填入示例信息
                  </Button>
                ) : null
              }
            >
              <Flex vertical gap={14}>
                <Flex vertical gap={4}>
                  <Typography.Text strong>栏目名称</Typography.Text>
                  <Input
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="例如：科技财经要闻精选简报"
                    maxLength={64}
                  />
                </Flex>

                <Flex vertical gap={4}>
                  <Typography.Text strong>
                    英文路径标识（slug，上线后对外固定）
                  </Typography.Text>
                  <Input
                    value={slug}
                    onChange={(e) => setSlug(e.target.value)}
                    placeholder="例如：tech-finance-brief（2–48 位小写字母、数字或连字符）"
                    status={slugCheck.error ? 'error' : undefined}
                    maxLength={48}
                  />
                  {slugCheck.error ? (
                    <Typography.Text type="danger" style={{ fontSize: 12 }}>
                      {slugCheck.error}
                    </Typography.Text>
                  ) : selectedTemplate?.defaultDeliveryMode === 'api_only' ? (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      结构化接口：
                      <code>
                        /api/feeds/{slugCheck.normalized || '<slug>'}/v1/latest
                      </code>
                      （仅 API 交付，不生成阅读页）
                    </Typography.Text>
                  ) : (
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      上线后公开阅读地址：
                      <code>/feeds/{slugCheck.normalized || '<slug>'}</code>
                      ，结构化接口：
                      <code>
                        /api/feeds/{slugCheck.normalized || '<slug>'}/v1/latest
                      </code>
                    </Typography.Text>
                  )}
                </Flex>

                <Flex vertical gap={4}>
                  <Typography.Text strong>
                    读者简介（可选，显示在公开阅读页顶部）
                  </Typography.Text>
                  <Input.TextArea
                    rows={2}
                    value={purpose}
                    onChange={(e) => setPurpose(e.target.value)}
                    placeholder="一句中文说明本栏目筛选什么内容、适合谁阅读"
                    maxLength={240}
                  />
                </Flex>

                <Flex vertical gap={4}>
                  <Typography.Text strong>栏目时间基准时区</Typography.Text>
                  <Select
                    value={timezone}
                    onChange={setTimezone}
                    options={COMMON_TIMEZONE_OPTIONS}
                  />
                </Flex>

                {submitError && (
                  <Alert type="error" showIcon message={submitError} />
                )}

                <Space>
                  <Button
                    type="primary"
                    loading={submitting}
                    disabled={!canSubmit}
                    onClick={() => void handleSubmit()}
                  >
                    创建并进入画布工作台
                  </Button>
                  <Button onClick={() => navigate(WORKFLOWS_PATH)}>取消</Button>
                </Space>
              </Flex>
            </Card>
          </Flex>
        </Col>

        <Col xs={24} lg={10}>
          <Card
            size="small"
            title="成品效果离线预览（所见即所得）"
            style={{ position: 'sticky', top: 16 }}
          >
            {createMode === 'template' && selectedTemplate ? (
              <WorkflowReaderPreview
                readerView={sampleReaderView}
                provenance={sampleProvenance}
                evidenceMap={sampleEvidenceMap}
                payload={selectedTemplate.samplePayload}
                timezone={timezone}
                sourceTitleMap={sourceTitleMap}
                badges={[
                  { label: '模板离线样例', color: 'blue' },
                  {
                    label:
                      selectedTemplate.defaultDeliveryMode === 'api_only'
                        ? '仅 JSON 接口'
                        : '公开阅读页 + API',
                    color: 'green',
                  },
                ]}
              />
            ) : (
              <Alert
                type="info"
                showIcon
                message="复制已有版本"
                description="创建后将完整继承所选版本的节点配置、输出 Schema 与阅读卡片映射，你可以在工作台中自由修改并重新试跑。"
              />
            )}
          </Card>
        </Col>
      </Row>
    </Flex>
  );
}
