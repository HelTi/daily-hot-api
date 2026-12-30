import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Checkbox,
  Collapse,
  Divider,
  Flex,
  Form,
  Input,
  InputNumber,
  Radio,
  Segmented,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
} from 'antd';
import {
  ArrowLeftOutlined,
  ExperimentOutlined,
  RobotOutlined,
  SaveOutlined,
  UndoOutlined,
} from '@ant-design/icons';
import type {
  AdminMonitorCapabilitiesResponse,
  AdminMonitorDryRunResponse,
  MonitorConfidence,
  MonitorDeliveryMode,
  MonitorRuleConfig,
  MonitorRuleTemplate,
} from '@contracts';
import {
  AdminApiError,
  createMonitorRule,
  describeAdminError,
  dryRunMonitorDraft,
  getMonitorRule,
  updateMonitorRule,
} from '../../api/admin';
import { ErrorState, LoadingState } from '../../components/Feedback';
import { useLeaveGuard } from '../../hooks/useLeaveGuard';
import { navigate } from '../../router';
import {
  createDefaultMonitorRuleConfig,
  evaluateMonitorTemplateReadiness,
  formatSourcesSummary,
  hasUnfilteredHotItemsRisk,
  MONITOR_CHANNEL_LABELS,
  MONITOR_CONDITION_SNIPPETS,
  MONITOR_HOT_SOURCE_PRESETS,
  MONITOR_MAX_AGE_PRESETS,
  splitKeywordInput,
  summarizeAdvancedSections,
  summarizeXPostFilter,
  validateMonitorRuleDraft,
} from './monitorHelpers';
import { MONITORS_RULES_PATH } from './navigation';
import {
  MONITOR_AI_ASSIST_EXAMPLES,
  RuleAiAssistModal,
} from './RuleAiAssistModal';
import { RuleDryRunDrawer } from './RuleDryRunDrawer';
import { RuleSummarySidebar } from './RuleSummarySidebar';

interface RuleEditorPageProps {
  ruleId?: string;
  initialTemplate?: MonitorRuleTemplate | null;
  capabilities: AdminMonitorCapabilitiesResponse | null;
  autoDryRun?: boolean;
}

const TIMEZONE_OPTIONS = [
  'Asia/Shanghai',
  'Asia/Tokyo',
  'Asia/Singapore',
  'UTC',
  'America/New_York',
  'America/Los_Angeles',
  'Europe/London',
].map((value) => ({ label: value, value }));

const CHANNEL_ORDER = [
  'email',
  'feishu',
  'dingtalk',
  'telegram',
  'webhook',
] as const;

const DELIVERY_MODE_OPTIONS: readonly {
  value: MonitorDeliveryMode;
  title: string;
  badge?: string;
  description: string;
}[] = [
  {
    value: 'batch',
    title: '合并汇总',
    badge: '推荐',
    description: '短时间多条命中打包成一封，顶部自动汇总，防刷屏。',
  },
  {
    value: 'immediate',
    title: '即时单条',
    description: '命中后立即单独发送，适合少量高价值的突发预警。',
  },
  {
    value: 'record_only',
    title: '仅记录观察',
    description: '照常分析并落库到「命中与推送」，不打扰任何渠道。',
  },
];

const CONFIDENCE_OPTIONS: readonly {
  value: MonitorConfidence;
  title: string;
  badge?: string;
  description: string;
}[] = [
  {
    value: 'high',
    title: '严格 · 仅高置信度',
    badge: '推荐',
    description: '宁可少报也不骚扰，只推送 AI 把握很高的实质性消息。',
  },
  {
    value: 'medium',
    title: '宽松 · 中及以上',
    description: '尽量避免漏掉线索，适合前期探索或信息密度低的专题。',
  },
];

function mapApiFieldErrors(error: unknown): Record<string, string> {
  if (!(error instanceof AdminApiError) || !error.fieldErrors?.length) {
    return {};
  }
  const map: Record<string, string> = {};
  for (const item of error.fieldErrors) {
    if (item.field) {
      map[item.field] = item.message;
    }
  }
  return map;
}

function detectAdvancedErrorPanels(errors: Record<string, string>): string[] {
  const keys = Object.keys(errors);
  const panels = new Set<string>();
  for (const key of keys) {
    if (
      key.startsWith('delivery.emailTo') ||
      key.startsWith('delivery.customQuietHours') ||
      key.startsWith('delivery.batch')
    ) {
      panels.add('delivery');
    } else if (key.startsWith('ai.webSearch')) {
      panels.add('webSearch');
    } else if (key.startsWith('filter.')) {
      panels.add('filter');
    }
  }
  return [...panels];
}

function resolveNamePlaceholder(
  config: MonitorRuleConfig,
  hotTitleMap: Map<string, string>,
): string {
  if (config.sources.hotItems.enabled && config.sources.hotItems.sources[0]) {
    const firstTitle =
      hotTitleMap.get(config.sources.hotItems.sources[0]) ??
      config.sources.hotItems.sources[0];
    return `例如：${firstTitle}突发动态`;
  }
  if (config.sources.xPosts.enabled) {
    return '例如：马斯克 SpaceX 动态';
  }
  return '例如：AI 大模型重大发布';
}

export function RuleEditorPage({
  ruleId,
  initialTemplate,
  capabilities,
  autoDryRun,
}: RuleEditorPageProps) {
  const { message, modal } = AntdApp.useApp();
  const { setGuard } = useLeaveGuard();

  const [config, setConfig] = useState<MonitorRuleConfig>(() =>
    initialTemplate
      ? structuredClone(initialTemplate.config)
      : createDefaultMonitorRuleConfig(),
  );
  const [activeTemplateKey, setActiveTemplateKey] = useState<string | null>(
    initialTemplate?.key ?? null,
  );
  const [includeText, setIncludeText] = useState(() =>
    (initialTemplate?.config.filter.includeKeywords ?? []).join('\n'),
  );
  const [excludeText, setExcludeText] = useState(() =>
    (initialTemplate?.config.filter.excludeKeywords ?? []).join('\n'),
  );
  const [revision, setRevision] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(Boolean(ruleId));
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [advancedOpenKeys, setAdvancedOpenKeys] = useState<string[]>([]);
  const [keywordsOpen, setKeywordsOpen] = useState<boolean>(
    () =>
      Boolean(initialTemplate?.config.sources.hotItems.enabled) ||
      (initialTemplate?.config.filter.includeKeywords.length ?? 0) > 0,
  );

  const [dryRunOpen, setDryRunOpen] = useState(false);
  const [sampleLimit, setSampleLimit] = useState(20);
  const [dryRunSearch, setDryRunSearch] = useState(true);
  const [dryRunning, setDryRunning] = useState(false);
  const [dryRunResult, setDryRunResult] =
    useState<AdminMonitorDryRunResponse | null>(null);

  const [aiBannerPrompt, setAiBannerPrompt] = useState('');
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [aiModalPrompt, setAiModalPrompt] = useState('');
  const [aiAutoSubmitToken, setAiAutoSubmitToken] = useState(0);

  useEffect(() => {
    setGuard(() => dirty);
    return () => setGuard(null);
  }, [dirty, setGuard]);

  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  useEffect(() => {
    if (!ruleId) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    void getMonitorRule(ruleId)
      .then((detail) => {
        if (cancelled) return;
        const loaded: MonitorRuleConfig = {
          name: detail.name,
          description: detail.description,
          enabled: detail.enabled,
          sources: detail.sources,
          filter: detail.filter,
          ai: detail.ai,
          delivery: detail.delivery,
        };
        setConfig(loaded);
        setIncludeText(detail.filter.includeKeywords.join('\n'));
        setExcludeText(detail.filter.excludeKeywords.join('\n'));
        setKeywordsOpen(
          detail.sources.hotItems.enabled ||
            detail.filter.includeKeywords.length > 0,
        );
        setRevision(detail.revision);
        setFieldErrors({});
        setDirty(false);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(describeAdminError(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [ruleId]);

  useEffect(() => {
    if (autoDryRun && ruleId && !loading && !loadError && revision > 0) {
      setDryRunOpen(true);
    }
  }, [autoDryRun, ruleId, loading, loadError, revision]);

  const hotTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const source of capabilities?.hotSources ?? []) {
      map.set(source.name, source.title);
    }
    return map;
  }, [capabilities?.hotSources]);

  const availableHotSourceSet = useMemo(
    () => new Set((capabilities?.hotSources ?? []).map((s) => s.name)),
    [capabilities?.hotSources],
  );

  const xAccountLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const acc of capabilities?.xAccounts ?? []) {
      map.set(acc.id, `@${acc.username}`);
    }
    return map;
  }, [capabilities?.xAccounts]);

  const currentPayload = useMemo<MonitorRuleConfig>(
    () => ({
      ...config,
      filter: {
        ...config.filter,
        includeKeywords: splitKeywordInput(includeText),
        excludeKeywords: splitKeywordInput(excludeText),
      },
    }),
    [config, includeText, excludeText],
  );

  const unfilteredRisk = hasUnfilteredHotItemsRisk(currentPayload);
  const advancedSummaries = useMemo(
    () => summarizeAdvancedSections(currentPayload),
    [currentPayload],
  );

  const hasAnyConfiguredChannel = useMemo(() => {
    if (!capabilities) return false;
    return CHANNEL_ORDER.some((id) => capabilities.channels[id]);
  }, [capabilities]);

  const hasUnconfiguredChannel = useMemo(() => {
    if (!capabilities) return false;
    return CHANNEL_ORDER.some((id) => !capabilities.channels[id]);
  }, [capabilities]);

  const hasAnySearchProvider = Boolean(
    capabilities?.searchProviders.tavily ||
    capabilities?.searchProviders.deepseek,
  );

  const clearFieldError = (...keys: string[]) => {
    setFieldErrors((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const key of keys) {
        if (key in next) {
          delete next[key];
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  };

  const updateConfig = (
    updater: (prev: MonitorRuleConfig) => MonitorRuleConfig,
    clearKeys: string[] = [],
  ) => {
    setDirty(true);
    setConfig(updater);
    if (clearKeys.length > 0) clearFieldError(...clearKeys);
  };

  const applyTemplate = (tpl: MonitorRuleTemplate) => {
    setConfig(structuredClone(tpl.config));
    setActiveTemplateKey(tpl.key);
    setIncludeText(tpl.config.filter.includeKeywords.join('\n'));
    setExcludeText(tpl.config.filter.excludeKeywords.join('\n'));
    setKeywordsOpen(
      tpl.config.sources.hotItems.enabled ||
        tpl.config.filter.includeKeywords.length > 0,
    );
    setFieldErrors({});
    setDirty(true);
    message.info(`已套用模板「${tpl.name}」`);
  };

  const resetToBlank = () => {
    setConfig(createDefaultMonitorRuleConfig());
    setActiveTemplateKey(null);
    setIncludeText('');
    setExcludeText('');
    setKeywordsOpen(false);
    setFieldErrors({});
    setDirty(false);
    message.info('已重置为空白配置');
  };

  const applyHotPreset = (presetSources: readonly string[], label: string) => {
    const validSources =
      availableHotSourceSet.size > 0
        ? presetSources.filter((name) => availableHotSourceSet.has(name))
        : [...presetSources];
    if (validSources.length === 0) {
      message.warning(`当前环境暂无「${label}」分组的可用热榜源`);
      return;
    }
    const merged = [
      ...new Set([...config.sources.hotItems.sources, ...validSources]),
    ];
    updateConfig(
      (prev) => ({
        ...prev,
        sources: {
          ...prev.sources,
          hotItems: {
            ...prev.sources.hotItems,
            enabled: true,
            sources: merged,
          },
        },
      }),
      ['sources', 'sources.hotItems.sources'],
    );
    setKeywordsOpen(true);
    message.success(`已添加「${label}」常用源（共 ${merged.length} 个）`);
  };

  const handleInsertSnippet = (snippetText: string, label: string) => {
    const current = config.ai.condition.trim();
    const apply = () => {
      updateConfig(
        (prev) => ({ ...prev, ai: { ...prev.ai, condition: snippetText } }),
        ['ai.condition'],
      );
    };
    if (!current || current === snippetText) {
      apply();
      return;
    }
    modal.confirm({
      title: `替换当前 AI 触发条件为「${label}」范例？`,
      content: '当前文本框已有内容，确认后将覆盖为所选范例。',
      okText: '确认替换',
      cancelText: '保留原内容',
      onOk: apply,
    });
  };

  const jumpToSection = (sectionId: string) => {
    requestAnimationFrame(() => {
      document
        .getElementById(sectionId)
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const expandAdvancedForErrors = (errors: Record<string, string>) => {
    const panels = detectAdvancedErrorPanels(errors);
    if (panels.length > 0) {
      setAdvancedOpenKeys((prev) => [...new Set([...prev, ...panels])]);
    }
  };

  const requestBack = () => {
    if (!dirty) {
      navigate(MONITORS_RULES_PATH);
      return;
    }
    modal.confirm({
      title: '有未保存的修改',
      content: '返回列表将丢失当前规则的未保存改动，确定继续吗？',
      okText: '放弃修改并返回',
      cancelText: '继续编辑',
      okButtonProps: { danger: true },
      onOk: () => {
        setDirty(false);
        navigate(MONITORS_RULES_PATH);
      },
    });
  };

  const runClientValidation = (): boolean => {
    const errors = validateMonitorRuleDraft(currentPayload);
    setFieldErrors(errors);
    const messages = Object.values(errors);
    if (messages.length > 0) {
      expandAdvancedForErrors(errors);
      message.error(`请修正表单错误：${messages[0]}`);
      requestAnimationFrame(() => {
        document
          .getElementById('monitor-rule-error-summary')
          ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      });
      return false;
    }
    return true;
  };

  const handleSave = async () => {
    if (!runClientValidation()) return;
    setSaving(true);
    try {
      if (ruleId) {
        const updated = await updateMonitorRule(ruleId, {
          ...currentPayload,
          baseRevision: revision,
        });
        setRevision(updated.revision);
        setFieldErrors({});
        setDirty(false);
        message.success('监控规则已保存');
      } else {
        await createMonitorRule(currentPayload);
        setFieldErrors({});
        setDirty(false);
        message.success('已创建监控规则');
        navigate(MONITORS_RULES_PATH);
      }
    } catch (err) {
      const apiErrors = mapApiFieldErrors(err);
      if (Object.keys(apiErrors).length > 0) {
        setFieldErrors(apiErrors);
        expandAdvancedForErrors(apiErrors);
        const firstMsg = Object.values(apiErrors)[0];
        message.error(`保存失败：${firstMsg}`);
        requestAnimationFrame(() => {
          document
            .getElementById('monitor-rule-error-summary')
            ?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        });
      } else {
        message.error(`保存失败：${describeAdminError(err)}`);
      }
    } finally {
      setSaving(false);
    }
  };

  const applyAiDraft = (draftConfig: MonitorRuleConfig) => {
    setConfig(structuredClone(draftConfig));
    setActiveTemplateKey(null);
    setIncludeText(draftConfig.filter.includeKeywords.join('\n'));
    setExcludeText(draftConfig.filter.excludeKeywords.join('\n'));
    setKeywordsOpen(
      draftConfig.sources.hotItems.enabled ||
        draftConfig.filter.includeKeywords.length > 0,
    );
    setFieldErrors({});
    setDirty(true);
    setAiModalOpen(false);
    message.success('已填入 AI 生成的规则草稿，可微调或直接点击试跑验证');
  };

  const openAiAssistModal = (seedPrompt: string, autoSubmit: boolean) => {
    setAiModalPrompt(seedPrompt);
    if (autoSubmit && seedPrompt.trim().length >= 4) {
      setAiAutoSubmitToken((prev) => prev + 1);
    }
    setAiModalOpen(true);
  };

  const handleDryRun = async () => {
    if (!runClientValidation()) {
      setDryRunOpen(false);
      return;
    }
    setDryRunOpen(true);
    setDryRunning(true);
    setDryRunResult(null);
    try {
      const res = await dryRunMonitorDraft({
        rule: currentPayload,
        sampleLimit,
        includeWebSearch: dryRunSearch,
      });
      setDryRunResult(res);
    } catch (err) {
      const apiErrors = mapApiFieldErrors(err);
      if (Object.keys(apiErrors).length > 0) {
        setFieldErrors(apiErrors);
        expandAdvancedForErrors(apiErrors);
        message.error(`试跑失败：${Object.values(apiErrors)[0]}`);
      } else {
        message.error(`试跑失败：${describeAdminError(err)}`);
      }
    } finally {
      setDryRunning(false);
    }
  };

  if (loading) return <LoadingState text="正在加载规则详情…" />;
  if (loadError) {
    return (
      <ErrorState
        title="无法加载监控规则"
        message={loadError}
        onRetry={() => navigate(MONITORS_RULES_PATH)}
      />
    );
  }

  const hotSourceOptions = (capabilities?.hotSources ?? []).map((s) => ({
    label: `${s.title} (${s.name})`,
    value: s.name,
  }));

  const xAccountOptions = (capabilities?.xAccounts ?? []).map((acc) => ({
    label: `${acc.displayName} (@${acc.username})${acc.enabled ? '' : ' [已停用]'}`,
    value: acc.id,
  }));

  const errorList = Object.entries(fieldErrors);
  const namePlaceholder = resolveNamePlaceholder(config, hotTitleMap);
  const maxAgePresetMatched = MONITOR_MAX_AGE_PRESETS.some(
    (p) => p.minutes === config.filter.maxAgeMinutes,
  );

  return (
    <Flex vertical gap={16} style={{ minWidth: 0 }}>
      <Flex justify="space-between" align="center" wrap gap={12}>
        <Space wrap>
          <Button icon={<ArrowLeftOutlined />} onClick={requestBack}>
            返回列表
          </Button>
          <div>
            <Space wrap size={8} align="center">
              <Typography.Title level={4} style={{ margin: 0 }}>
                {ruleId
                  ? `编辑监控规则：${config.name || '未命名'}`
                  : '新建监控规则'}
              </Typography.Title>
              {dirty && <Tag color="warning">有未保存修改</Tag>}
            </Space>
            <Typography.Text
              type="secondary"
              style={{ display: 'block', fontSize: 13 }}
            >
              只需完成核心 3 步即可生效，其余低频参数已内置推荐默认值。
            </Typography.Text>
          </div>
        </Space>
        <Space wrap>
          {ruleId && (
            <Button
              icon={<RobotOutlined />}
              onClick={() => openAiAssistModal(config.description || '', false)}
            >
              AI 帮我填
            </Button>
          )}
          <Button
            icon={<ExperimentOutlined />}
            loading={dryRunning}
            onClick={() => void handleDryRun()}
          >
            用历史数据试跑
          </Button>
          <Button
            type="primary"
            icon={<SaveOutlined />}
            loading={saving}
            onClick={() => void handleSave()}
          >
            {ruleId ? '保存修改' : '保存规则'}
          </Button>
        </Space>
      </Flex>

      <div className="monitor-editor-layout">
        <div className="monitor-editor-main">
          {errorList.length > 0 && (
            <Alert
              id="monitor-rule-error-summary"
              type="error"
              showIcon
              title={`有 ${errorList.length} 项配置需要修正`}
              description={
                <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                  {errorList.map(([field, msg]) => (
                    <li key={field}>{msg}</li>
                  ))}
                </ul>
              }
            />
          )}

          {capabilities && !capabilities.aiConfigured && (
            <Alert
              type="warning"
              showIcon
              title="尚未配置 OPENAI_API_KEY"
              description={
                <Space wrap size={8}>
                  <span>规则可先保存，但后台暂无法执行 AI 判定与试跑。</span>
                  <Button
                    type="link"
                    size="small"
                    style={{ paddingInline: 0 }}
                    onClick={() => navigate('/settings?tab=ai')}
                  >
                    前往运行时配置 →
                  </Button>
                </Space>
              }
            />
          )}

          {!ruleId && (
            <div className="monitor-ai-banner">
              <Flex justify="space-between" align="center" wrap gap={8}>
                <Space size={8} wrap>
                  <RobotOutlined style={{ color: '#2563eb', fontSize: 16 }} />
                  <Typography.Text strong>AI 一句话帮我填</Typography.Text>
                  {capabilities?.aiConfigured ? (
                    <Tag color="blue" style={{ margin: 0 }}>
                      {capabilities.aiModel}
                    </Tag>
                  ) : (
                    <Tag color="warning" style={{ margin: 0 }}>
                      未配置 AI 密钥
                    </Tag>
                  )}
                </Space>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  自动匹配本实例可用来源、关键词、判定条件与通知渠道
                </Typography.Text>
              </Flex>
              <Flex gap={8} wrap align="center">
                <Input
                  value={aiBannerPrompt}
                  style={{ flex: 1, minWidth: 220 }}
                  placeholder="例如：帮我盯财联社和金十，有央行降准降息或关税突发就推邮箱"
                  maxLength={1000}
                  onChange={(e) => setAiBannerPrompt(e.target.value)}
                  onPressEnter={() => openAiAssistModal(aiBannerPrompt, true)}
                />
                <Button
                  type="primary"
                  icon={<RobotOutlined />}
                  disabled={capabilities !== null && !capabilities.aiConfigured}
                  onClick={() => openAiAssistModal(aiBannerPrompt, true)}
                >
                  生成草稿
                </Button>
              </Flex>
              <Flex gap={6} wrap align="center">
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  试试看：
                </Typography.Text>
                {MONITOR_AI_ASSIST_EXAMPLES.map((example, idx) => (
                  <Button
                    key={example}
                    size="small"
                    type="dashed"
                    onClick={() => {
                      setAiBannerPrompt(example);
                      openAiAssistModal(example, true);
                    }}
                  >
                    示例 {idx + 1}
                  </Button>
                ))}
              </Flex>
            </div>
          )}

          {!ruleId && (capabilities?.templates ?? []).length > 0 && (
            <Card
              size="small"
              title="从常用场景快速开始"
              extra={
                activeTemplateKey && (
                  <Button
                    type="link"
                    size="small"
                    icon={<UndoOutlined />}
                    onClick={resetToBlank}
                  >
                    重置为空白
                  </Button>
                )
              }
            >
              <div className="monitor-template-grid">
                {(capabilities?.templates ?? []).map((tpl) => {
                  const readiness = evaluateMonitorTemplateReadiness(
                    tpl,
                    capabilities,
                  );
                  const isActive = activeTemplateKey === tpl.key;
                  const sourceTags = formatSourcesSummary(
                    tpl.config.sources,
                    hotTitleMap,
                    xAccountLabelMap,
                  );
                  return (
                    <button
                      key={tpl.key}
                      type="button"
                      className={`monitor-template-card${isActive ? ' is-selected' : ''}`}
                      onClick={() => applyTemplate(tpl)}
                    >
                      <Flex
                        justify="space-between"
                        align="start"
                        gap={6}
                        style={{ width: '100%' }}
                      >
                        <Typography.Text strong style={{ fontSize: 14 }}>
                          {tpl.name}
                        </Typography.Text>
                        <Tag
                          color={readiness.badgeColor}
                          style={{ margin: 0, flexShrink: 0 }}
                        >
                          {readiness.badgeText}
                        </Tag>
                      </Flex>
                      <Typography.Text
                        type="secondary"
                        style={{
                          fontSize: 12,
                          lineHeight: 1.5,
                          textAlign: 'left',
                        }}
                      >
                        {tpl.description}
                      </Typography.Text>
                      <Flex gap={4} wrap>
                        {sourceTags.map((tag) => (
                          <Tag
                            key={tag}
                            color="geekblue"
                            style={{ margin: 0, fontSize: 11 }}
                          >
                            {tag}
                          </Tag>
                        ))}
                      </Flex>
                      {readiness.hint && (
                        <Typography.Text
                          type="warning"
                          style={{ fontSize: 11, textAlign: 'left' }}
                        >
                          {readiness.hint}
                        </Typography.Text>
                      )}
                    </button>
                  );
                })}
              </div>
            </Card>
          )}

          <Form layout="vertical" component="div">
            <Flex vertical gap={16}>
              <Card
                id="monitor-step-sources"
                className="monitor-editor-section"
                size="small"
                title={
                  <Space size={8}>
                    <span className="monitor-step-badge">1</span>
                    <span>监控哪些来源</span>
                  </Space>
                }
                extra={
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    可单选或同时监听双源
                  </Typography.Text>
                }
              >
                {fieldErrors.sources && (
                  <Alert
                    type="error"
                    showIcon
                    style={{ marginBottom: 12 }}
                    title={fieldErrors.sources}
                  />
                )}
                <Flex vertical gap={12}>
                  <div
                    className={`monitor-source-card${config.sources.xPosts.enabled ? ' is-enabled' : ''}`}
                  >
                    <Checkbox
                      checked={config.sources.xPosts.enabled}
                      onChange={(e) =>
                        updateConfig(
                          (prev) => ({
                            ...prev,
                            sources: {
                              ...prev.sources,
                              xPosts: {
                                ...prev.sources.xPosts,
                                enabled: e.target.checked,
                              },
                            },
                          }),
                          ['sources', 'sources.xPosts.accountIds'],
                        )
                      }
                    >
                      <Space size={8} wrap>
                        <Typography.Text strong>X 帖子</Typography.Text>
                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 12 }}
                        >
                          盯重点人物或机构的最新推文（自动跳过首次历史回填）
                        </Typography.Text>
                      </Space>
                    </Checkbox>

                    {config.sources.xPosts.enabled && (
                      <Flex
                        vertical
                        gap={10}
                        style={{ marginTop: 12, paddingLeft: 24 }}
                      >
                        {capabilities &&
                          capabilities.xAccounts.length === 0 && (
                            <Alert
                              type="info"
                              showIcon
                              title="还没有已监控的 X 账号"
                              description={
                                <Space wrap size={8}>
                                  <span>
                                    可先添加 X 账号，或改用下方「热榜 /
                                    快讯」源。
                                  </span>
                                  <Button
                                    type="link"
                                    size="small"
                                    style={{ paddingInline: 0 }}
                                    onClick={() => navigate('/x-posts/config')}
                                  >
                                    前往 X 帖子配置 →
                                  </Button>
                                </Space>
                              }
                            />
                          )}

                        <Radio.Group
                          value={config.sources.xPosts.scope}
                          onChange={(e) =>
                            updateConfig(
                              (prev) => ({
                                ...prev,
                                sources: {
                                  ...prev.sources,
                                  xPosts: {
                                    ...prev.sources.xPosts,
                                    scope: e.target.value,
                                  },
                                },
                              }),
                              ['sources.xPosts.accountIds'],
                            )
                          }
                        >
                          <Radio value="all">全部已监控账号</Radio>
                          <Radio value="selected">指定账号</Radio>
                        </Radio.Group>

                        {config.sources.xPosts.scope === 'selected' && (
                          <Form.Item
                            validateStatus={
                              fieldErrors['sources.xPosts.accountIds']
                                ? 'error'
                                : undefined
                            }
                            help={fieldErrors['sources.xPosts.accountIds']}
                            style={{ marginBottom: 0 }}
                          >
                            <Select
                              mode="multiple"
                              allowClear
                              showSearch
                              optionFilterProp="label"
                              placeholder="选择要监控的 X 账号"
                              options={xAccountOptions}
                              value={config.sources.xPosts.accountIds}
                              onChange={(vals) =>
                                updateConfig(
                                  (prev) => ({
                                    ...prev,
                                    sources: {
                                      ...prev.sources,
                                      xPosts: {
                                        ...prev.sources.xPosts,
                                        accountIds: vals,
                                      },
                                    },
                                  }),
                                  ['sources.xPosts.accountIds'],
                                )
                              }
                            />
                          </Form.Item>
                        )}

                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 12 }}
                        >
                          当前过滤：
                          {summarizeXPostFilter(config.sources.xPosts)}
                          （如需调整请在下方「高级设置 → 筛选与时效」修改）
                        </Typography.Text>
                      </Flex>
                    )}
                  </div>

                  <div
                    className={`monitor-source-card${config.sources.hotItems.enabled ? ' is-enabled' : ''}`}
                  >
                    <Checkbox
                      checked={config.sources.hotItems.enabled}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        updateConfig(
                          (prev) => ({
                            ...prev,
                            sources: {
                              ...prev.sources,
                              hotItems: {
                                ...prev.sources.hotItems,
                                enabled: checked,
                              },
                            },
                          }),
                          ['sources', 'sources.hotItems.sources'],
                        );
                        if (checked) setKeywordsOpen(true);
                      }}
                    >
                      <Space size={8} wrap>
                        <Typography.Text strong>热榜 / 快讯</Typography.Text>
                        <Typography.Text
                          type="secondary"
                          style={{ fontSize: 12 }}
                        >
                          从 60+ 平台实时热榜与快讯流中捕捉突发事件
                        </Typography.Text>
                      </Space>
                    </Checkbox>

                    {config.sources.hotItems.enabled && (
                      <Flex
                        vertical
                        gap={10}
                        style={{ marginTop: 12, paddingLeft: 24 }}
                      >
                        <Flex align="center" gap={6} wrap>
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            常用组合一键添加：
                          </Typography.Text>
                          {MONITOR_HOT_SOURCE_PRESETS.map((preset) => (
                            <Button
                              key={preset.key}
                              size="small"
                              onClick={() =>
                                applyHotPreset(preset.sources, preset.label)
                              }
                              title={preset.description}
                            >
                              + {preset.label}
                            </Button>
                          ))}
                        </Flex>

                        <Form.Item
                          validateStatus={
                            fieldErrors['sources.hotItems.sources']
                              ? 'error'
                              : undefined
                          }
                          help={fieldErrors['sources.hotItems.sources']}
                          style={{ marginBottom: 0 }}
                        >
                          <Select
                            mode="multiple"
                            allowClear
                            showSearch
                            optionFilterProp="label"
                            placeholder="搜索或选择热榜/快讯源（如 财联社、金十、36氪、GitHub）"
                            options={hotSourceOptions}
                            value={config.sources.hotItems.sources}
                            onChange={(vals) =>
                              updateConfig(
                                (prev) => ({
                                  ...prev,
                                  sources: {
                                    ...prev.sources,
                                    hotItems: {
                                      ...prev.sources.hotItems,
                                      sources: vals,
                                    },
                                  },
                                }),
                                ['sources.hotItems.sources'],
                              )
                            }
                            style={{ width: '100%' }}
                          />
                        </Form.Item>
                      </Flex>
                    )}
                  </div>
                </Flex>
              </Card>

              <Card
                id="monitor-step-condition"
                className="monitor-editor-section"
                size="small"
                title={
                  <Space size={8}>
                    <span className="monitor-step-badge">2</span>
                    <span>什么情况算命中</span>
                  </Space>
                }
                extra={
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    用大白话告诉 AI 怎么判断
                  </Typography.Text>
                }
              >
                <Form.Item
                  label="AI 自然语言触发条件"
                  required
                  validateStatus={
                    fieldErrors['ai.condition'] ? 'error' : undefined
                  }
                  help={fieldErrors['ai.condition']}
                  extra="建议写清两件事：① 什么消息必须推送；② 什么噪音需要忽略。"
                >
                  <Flex vertical gap={8}>
                    <Input.TextArea
                      rows={4}
                      value={config.ai.condition}
                      maxLength={2000}
                      showCount
                      placeholder="例如：当内容涉及 SpaceX、星舰试飞、星链进展或融资 IPO 等实质性消息时触发；忽略纯玩梗、表情回复或日常寒暄。"
                      onChange={(e) =>
                        updateConfig(
                          (prev) => ({
                            ...prev,
                            ai: { ...prev.ai, condition: e.target.value },
                          }),
                          ['ai.condition'],
                        )
                      }
                    />
                    <Flex gap={6} wrap align="center">
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                      >
                        快速插入范例：
                      </Typography.Text>
                      {MONITOR_CONDITION_SNIPPETS.map((snippet) => (
                        <Button
                          key={snippet.key}
                          size="small"
                          type="dashed"
                          onClick={() =>
                            handleInsertSnippet(snippet.text, snippet.label)
                          }
                        >
                          {snippet.label}
                        </Button>
                      ))}
                    </Flex>
                  </Flex>
                </Form.Item>

                <Form.Item label="判定严格度">
                  <div className="monitor-choice-grid is-two">
                    {CONFIDENCE_OPTIONS.map((opt) => {
                      const active = config.ai.minConfidence === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          className={`monitor-choice-card${active ? ' is-selected' : ''}`}
                          onClick={() =>
                            updateConfig((prev) => ({
                              ...prev,
                              ai: { ...prev.ai, minConfidence: opt.value },
                            }))
                          }
                        >
                          <Flex align="center" gap={6}>
                            <Typography.Text strong style={{ fontSize: 13 }}>
                              {opt.title}
                            </Typography.Text>
                            {opt.badge && (
                              <Tag color="blue" style={{ margin: 0 }}>
                                {opt.badge}
                              </Tag>
                            )}
                          </Flex>
                          <Typography.Text
                            type="secondary"
                            style={{
                              fontSize: 12,
                              lineHeight: 1.5,
                              textAlign: 'left',
                            }}
                          >
                            {opt.description}
                          </Typography.Text>
                        </button>
                      );
                    })}
                  </div>
                </Form.Item>

                <Collapse
                  size="small"
                  activeKey={keywordsOpen ? ['keywords'] : []}
                  onChange={(keys) =>
                    setKeywordsOpen(
                      Array.isArray(keys)
                        ? keys.includes('keywords')
                        : keys === 'keywords',
                    )
                  }
                  items={[
                    {
                      key: 'keywords',
                      label: (
                        <Space size={8} wrap>
                          <Typography.Text strong style={{ fontSize: 13 }}>
                            关键词零成本初筛（可选）
                          </Typography.Text>
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            {currentPayload.filter.includeKeywords.length > 0
                              ? `已识别 ${currentPayload.filter.includeKeywords.length} 个包含词`
                              : '留空则该范围新内容全部送 AI'}
                          </Typography.Text>
                        </Space>
                      ),
                      children: (
                        <Flex vertical gap={10}>
                          {unfilteredRisk && (
                            <Alert
                              type="warning"
                              showIcon
                              title="已勾选热榜/快讯源，建议补充 3–10 个粗筛词以大幅降低 AI 调用成本"
                              description="不填仍可保存，系统会按最多 10 条/次批量送 AI，并受每日评估上限兜底。"
                            />
                          )}
                          <Form.Item
                            label="包含关键词（命中任意一个才进入 AI 精判）"
                            extra="每行一个，或用中英文逗号分隔；这不是替代 AI 条件，而是先在内存中帮你省钱过滤。"
                            style={{ marginBottom: 0 }}
                          >
                            <Input.TextArea
                              rows={3}
                              value={includeText}
                              placeholder={'例如：\n央行\n降息\n关税'}
                              onChange={(e) => {
                                setDirty(true);
                                setIncludeText(e.target.value);
                              }}
                            />
                          </Form.Item>
                        </Flex>
                      ),
                    },
                  ]}
                />
              </Card>

              <Card
                id="monitor-step-delivery"
                className="monitor-editor-section"
                size="small"
                title={
                  <Space size={8}>
                    <span className="monitor-step-badge">3</span>
                    <span>通知方式与规则命名</span>
                  </Space>
                }
                extra={
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    决定怎么提醒你并给规则起个名
                  </Typography.Text>
                }
              >
                <Form.Item label="推送节奏">
                  <div className="monitor-choice-grid is-three">
                    {DELIVERY_MODE_OPTIONS.map((opt) => {
                      const active = config.delivery.mode === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          className={`monitor-choice-card${active ? ' is-selected' : ''}`}
                          onClick={() =>
                            updateConfig((prev) => ({
                              ...prev,
                              delivery: { ...prev.delivery, mode: opt.value },
                            }))
                          }
                        >
                          <Flex align="center" gap={6}>
                            <Typography.Text strong style={{ fontSize: 13 }}>
                              {opt.title}
                            </Typography.Text>
                            {opt.badge && (
                              <Tag color="blue" style={{ margin: 0 }}>
                                {opt.badge}
                              </Tag>
                            )}
                          </Flex>
                          <Typography.Text
                            type="secondary"
                            style={{
                              fontSize: 12,
                              lineHeight: 1.5,
                              textAlign: 'left',
                            }}
                          >
                            {opt.description}
                          </Typography.Text>
                        </button>
                      );
                    })}
                  </div>
                </Form.Item>

                {config.delivery.mode === 'record_only' ? (
                  <Alert
                    type="info"
                    showIcon
                    style={{ marginBottom: 16 }}
                    title="观察期模式：命中结果仅记录在「命中与推送」，不会向任何渠道发送消息。"
                  />
                ) : (
                  <Form.Item
                    label={
                      <Flex align="center" gap={8} wrap>
                        <span>推送渠道</span>
                        {hasUnconfiguredChannel && (
                          <Button
                            type="link"
                            size="small"
                            style={{ paddingInline: 0, height: 'auto' }}
                            onClick={() =>
                              navigate('/settings?tab=notifications')
                            }
                          >
                            前往配置通知渠道 →
                          </Button>
                        )}
                      </Flex>
                    }
                    validateStatus={
                      fieldErrors['delivery.channels'] ? 'error' : undefined
                    }
                    help={fieldErrors['delivery.channels']}
                  >
                    <Checkbox.Group
                      value={config.delivery.channels}
                      options={CHANNEL_ORDER.map((id) => {
                        const configured = capabilities?.channels[id] ?? true;
                        const selected = config.delivery.channels.includes(id);
                        return {
                          label: `${MONITOR_CHANNEL_LABELS[id]}${configured ? '' : '（未配置）'}`,
                          value: id,
                          disabled:
                            !configured && !selected && hasAnyConfiguredChannel,
                        };
                      })}
                      onChange={(vals) => {
                        if (vals.length === 0) return;
                        updateConfig(
                          (prev) => ({
                            ...prev,
                            delivery: { ...prev.delivery, channels: vals },
                          }),
                          ['delivery.channels'],
                        );
                      }}
                    />
                  </Form.Item>
                )}

                <Form.Item label="命中后自动联网补充背景">
                  <Flex align="center" gap={12} wrap>
                    <Switch
                      checked={config.ai.webSearch.enabled}
                      checkedChildren="开启"
                      unCheckedChildren="关闭"
                      onChange={(checked) =>
                        updateConfig((prev) => ({
                          ...prev,
                          ai: {
                            ...prev.ai,
                            webSearch: {
                              ...prev.ai.webSearch,
                              enabled: checked,
                            },
                          },
                        }))
                      }
                    />
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {capabilities && !hasAnySearchProvider
                        ? '尚未配置 Tavily / DeepSeek 搜索密钥，命中时会自动降级为纯 AI 摘要照常推送。'
                        : '仅在命中后按需触发，未命中零搜索开销；搜索源等细节可在「高级设置」微调。'}
                    </Typography.Text>
                  </Flex>
                </Form.Item>

                <Divider style={{ margin: '16px 0' }} />

                <div id="monitor-field-name" className="monitor-editor-section">
                  <Flex gap={16} wrap>
                    <Form.Item
                      label="规则名称"
                      required
                      validateStatus={fieldErrors.name ? 'error' : undefined}
                      help={fieldErrors.name}
                      style={{ flex: 2, minWidth: 220, marginBottom: 0 }}
                    >
                      <Input
                        value={config.name}
                        placeholder={namePlaceholder}
                        maxLength={80}
                        onChange={(e) =>
                          updateConfig(
                            (prev) => ({ ...prev, name: e.target.value }),
                            ['name'],
                          )
                        }
                      />
                    </Form.Item>
                    <Form.Item
                      label="备注（可选）"
                      style={{ flex: 3, minWidth: 240, marginBottom: 0 }}
                    >
                      <Input
                        value={config.description}
                        placeholder="记录这条规则想捕捉什么事件，方便日后维护"
                        maxLength={300}
                        onChange={(e) =>
                          updateConfig((prev) => ({
                            ...prev,
                            description: e.target.value,
                          }))
                        }
                      />
                    </Form.Item>
                  </Flex>
                </div>
              </Card>

              <div
                id="monitor-step-advanced"
                className="monitor-editor-section"
              >
                <Collapse
                  activeKey={advancedOpenKeys}
                  onChange={(keys) =>
                    setAdvancedOpenKeys(
                      Array.isArray(keys) ? keys : keys ? [keys] : [],
                    )
                  }
                  items={[
                    {
                      key: 'filter',
                      label: (
                        <Flex
                          justify="space-between"
                          align="center"
                          wrap
                          gap={8}
                        >
                          <Typography.Text strong>
                            高级设置 · 筛选与时效
                          </Typography.Text>
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            {advancedSummaries.filter}
                          </Typography.Text>
                        </Flex>
                      ),
                      children: (
                        <Flex vertical gap={12}>
                          <Form.Item
                            label="排除关键词（命中任意一个直接跳过）"
                            extra="每行一个，或用中英文逗号分隔，避免广告、抽奖等干扰。"
                            style={{ marginBottom: 0 }}
                          >
                            <Input.TextArea
                              rows={3}
                              value={excludeText}
                              placeholder={'例如：\n抽奖\n广告\n直播回放'}
                              onChange={(e) => {
                                setDirty(true);
                                setExcludeText(e.target.value);
                              }}
                            />
                          </Form.Item>

                          <Form.Item
                            label="仅分析多久内发布的新内容"
                            extra="防止服务停机恢复后把历史旧闻一次性全部推送。"
                            style={{ marginBottom: 0 }}
                          >
                            <Flex gap={12} wrap align="center">
                              <Segmented
                                value={
                                  maxAgePresetMatched
                                    ? config.filter.maxAgeMinutes
                                    : 'custom'
                                }
                                options={[
                                  ...MONITOR_MAX_AGE_PRESETS.map((p) => ({
                                    label: p.label,
                                    value: p.minutes,
                                  })),
                                  { label: '自定义', value: 'custom' },
                                ]}
                                onChange={(val) => {
                                  if (typeof val === 'number') {
                                    updateConfig((prev) => ({
                                      ...prev,
                                      filter: {
                                        ...prev.filter,
                                        maxAgeMinutes: val,
                                      },
                                    }));
                                  }
                                }}
                              />
                              <Space size={6}>
                                <InputNumber
                                  min={10}
                                  max={10080}
                                  value={config.filter.maxAgeMinutes}
                                  onChange={(val) =>
                                    updateConfig((prev) => ({
                                      ...prev,
                                      filter: {
                                        ...prev.filter,
                                        maxAgeMinutes: Number(val ?? 360),
                                      },
                                    }))
                                  }
                                  style={{ width: 96 }}
                                />
                                <Typography.Text
                                  type="secondary"
                                  style={{ fontSize: 12 }}
                                >
                                  分钟
                                </Typography.Text>
                              </Space>
                            </Flex>
                          </Form.Item>

                          {config.sources.xPosts.enabled && (
                            <>
                              <Divider style={{ margin: '4px 0' }} />
                              <Form.Item
                                label="X 帖子类型与上下文"
                                style={{ marginBottom: 0 }}
                              >
                                <Flex gap={16} wrap align="center">
                                  <Radio.Group
                                    value={config.sources.xPosts.postType}
                                    onChange={(e) =>
                                      updateConfig((prev) => ({
                                        ...prev,
                                        sources: {
                                          ...prev.sources,
                                          xPosts: {
                                            ...prev.sources.xPosts,
                                            postType: e.target.value,
                                          },
                                        },
                                      }))
                                    }
                                  >
                                    <Radio value="all">原创 + 引用帖</Radio>
                                    <Radio value="original">仅原创</Radio>
                                    <Radio value="quote">仅引用帖</Radio>
                                  </Radio.Group>
                                  <Checkbox
                                    checked={
                                      config.sources.xPosts.includeQuoteContext
                                    }
                                    onChange={(e) =>
                                      updateConfig((prev) => ({
                                        ...prev,
                                        sources: {
                                          ...prev.sources,
                                          xPosts: {
                                            ...prev.sources.xPosts,
                                            includeQuoteContext:
                                              e.target.checked,
                                          },
                                        },
                                      }))
                                    }
                                  >
                                    分析时拼接引用帖原文（推荐，避免漏判）
                                  </Checkbox>
                                </Flex>
                              </Form.Item>
                            </>
                          )}
                        </Flex>
                      ),
                    },
                    {
                      key: 'webSearch',
                      label: (
                        <Flex
                          justify="space-between"
                          align="center"
                          wrap
                          gap={8}
                        >
                          <Typography.Text strong>
                            高级设置 · 联网背景调优
                          </Typography.Text>
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            {advancedSummaries.webSearch}
                          </Typography.Text>
                        </Flex>
                      ),
                      children: config.ai.webSearch.enabled ? (
                        <Flex vertical gap={12}>
                          <Flex gap={24} wrap>
                            <Form.Item
                              label="搜索源（按顺序回退）"
                              style={{ marginBottom: 0 }}
                            >
                              <Checkbox.Group
                                value={config.ai.webSearch.providers}
                                options={[
                                  {
                                    label: `Tavily${capabilities?.searchProviders.tavily ? '' : '（未配置密钥）'}`,
                                    value: 'tavily',
                                  },
                                  {
                                    label: `DeepSeek Search${capabilities?.searchProviders.deepseek ? '' : '（未配置密钥）'}`,
                                    value: 'deepseek',
                                  },
                                ]}
                                onChange={(vals) => {
                                  if (vals.length === 0) return;
                                  updateConfig((prev) => ({
                                    ...prev,
                                    ai: {
                                      ...prev.ai,
                                      webSearch: {
                                        ...prev.ai.webSearch,
                                        providers: vals as (
                                          'tavily' | 'deepseek'
                                        )[],
                                      },
                                    },
                                  }));
                                }}
                              />
                            </Form.Item>
                            <Form.Item
                              label="最多检索条数"
                              style={{ marginBottom: 0 }}
                            >
                              <InputNumber
                                min={1}
                                max={10}
                                value={config.ai.webSearch.maxResults}
                                onChange={(val) =>
                                  updateConfig((prev) => ({
                                    ...prev,
                                    ai: {
                                      ...prev.ai,
                                      webSearch: {
                                        ...prev.ai.webSearch,
                                        maxResults: Number(val ?? 5),
                                      },
                                    },
                                  }))
                                }
                              />
                            </Form.Item>
                          </Flex>
                          <Form.Item
                            label="背景补充关注点（可选）"
                            extra="告诉 AI 联网搜索后重点提炼哪类信息。"
                            style={{ marginBottom: 0 }}
                          >
                            <Input.TextArea
                              rows={2}
                              maxLength={600}
                              value={config.ai.webSearch.focusPrompt}
                              placeholder="例如：重点补充发射计划变化、官方确认时间点及对相关板块的影响。"
                              onChange={(e) =>
                                updateConfig((prev) => ({
                                  ...prev,
                                  ai: {
                                    ...prev.ai,
                                    webSearch: {
                                      ...prev.ai.webSearch,
                                      focusPrompt: e.target.value,
                                    },
                                  },
                                }))
                              }
                            />
                          </Form.Item>
                        </Flex>
                      ) : (
                        <Typography.Text type="secondary">
                          当前已在第 3 步关闭「命中后自动联网补充背景」。
                        </Typography.Text>
                      ),
                    },
                    {
                      key: 'delivery',
                      label: (
                        <Flex
                          justify="space-between"
                          align="center"
                          wrap
                          gap={8}
                        >
                          <Typography.Text strong>
                            高级设置 · 推送与静音细节
                          </Typography.Text>
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            {advancedSummaries.delivery}
                          </Typography.Text>
                        </Flex>
                      ),
                      children: (
                        <Flex vertical gap={12}>
                          {config.delivery.mode === 'batch' && (
                            <Flex gap={24} wrap>
                              <Form.Item
                                label="合并等待窗口（分钟）"
                                extra="首条命中后等待该时长再打包发出。"
                                style={{ marginBottom: 0 }}
                              >
                                <InputNumber
                                  min={5}
                                  max={120}
                                  value={config.delivery.batchWindowMinutes}
                                  onChange={(val) =>
                                    updateConfig((prev) => ({
                                      ...prev,
                                      delivery: {
                                        ...prev.delivery,
                                        batchWindowMinutes: Number(val ?? 15),
                                      },
                                    }))
                                  }
                                />
                              </Form.Item>
                              <Form.Item
                                label="攒满提前发送条数"
                                extra="未到时间但命中攒满该数量时会立即发出一批。"
                                style={{ marginBottom: 0 }}
                              >
                                <InputNumber
                                  min={1}
                                  max={30}
                                  value={config.delivery.batchMaxItems}
                                  onChange={(val) =>
                                    updateConfig((prev) => ({
                                      ...prev,
                                      delivery: {
                                        ...prev.delivery,
                                        batchMaxItems: Number(val ?? 10),
                                      },
                                    }))
                                  }
                                />
                              </Form.Item>
                            </Flex>
                          )}

                          <Form.Item
                            label="覆盖收件邮箱（留空则使用全局 EMAIL_TO）"
                            validateStatus={
                              fieldErrors['delivery.emailTo']
                                ? 'error'
                                : undefined
                            }
                            help={fieldErrors['delivery.emailTo']}
                            style={{ marginBottom: 0 }}
                          >
                            <Input
                              value={config.delivery.emailTo}
                              placeholder="多个邮箱用英文逗号分隔"
                              onChange={(e) =>
                                updateConfig(
                                  (prev) => ({
                                    ...prev,
                                    delivery: {
                                      ...prev.delivery,
                                      emailTo: e.target.value,
                                    },
                                  }),
                                  ['delivery.emailTo'],
                                )
                              }
                            />
                          </Form.Item>

                          <Divider style={{ margin: '4px 0' }} />

                          <Form.Item
                            label="静音时段策略"
                            style={{ marginBottom: 0 }}
                          >
                            <Radio.Group
                              value={config.delivery.quietHoursMode}
                              onChange={(e) =>
                                updateConfig(
                                  (prev) => ({
                                    ...prev,
                                    delivery: {
                                      ...prev.delivery,
                                      quietHoursMode: e.target.value,
                                    },
                                  }),
                                  [
                                    'delivery.customQuietHours.start',
                                    'delivery.customQuietHours.end',
                                  ],
                                )
                              }
                            >
                              <Radio value="global">跟随全局静音时段</Radio>
                              <Radio value="custom">本规则自定义</Radio>
                              <Radio value="off">全天不静音</Radio>
                            </Radio.Group>
                          </Form.Item>

                          {config.delivery.quietHoursMode === 'custom' && (
                            <Flex gap={12} wrap align="start">
                              <Form.Item style={{ marginBottom: 0 }}>
                                <Switch
                                  checked={
                                    config.delivery.customQuietHours.enabled
                                  }
                                  checkedChildren="开启"
                                  unCheckedChildren="关闭"
                                  onChange={(checked) =>
                                    updateConfig(
                                      (prev) => ({
                                        ...prev,
                                        delivery: {
                                          ...prev.delivery,
                                          customQuietHours: {
                                            ...prev.delivery.customQuietHours,
                                            enabled: checked,
                                          },
                                        },
                                      }),
                                      [
                                        'delivery.customQuietHours.start',
                                        'delivery.customQuietHours.end',
                                      ],
                                    )
                                  }
                                />
                              </Form.Item>
                              <Form.Item
                                validateStatus={
                                  fieldErrors['delivery.customQuietHours.start']
                                    ? 'error'
                                    : undefined
                                }
                                help={
                                  fieldErrors['delivery.customQuietHours.start']
                                }
                                style={{ marginBottom: 0 }}
                              >
                                <Input
                                  style={{ width: 96 }}
                                  value={config.delivery.customQuietHours.start}
                                  placeholder="23:00"
                                  onChange={(e) =>
                                    updateConfig(
                                      (prev) => ({
                                        ...prev,
                                        delivery: {
                                          ...prev.delivery,
                                          customQuietHours: {
                                            ...prev.delivery.customQuietHours,
                                            start: e.target.value,
                                          },
                                        },
                                      }),
                                      [
                                        'delivery.customQuietHours.start',
                                        'delivery.customQuietHours.end',
                                      ],
                                    )
                                  }
                                />
                              </Form.Item>
                              <span style={{ lineHeight: '32px' }}>至</span>
                              <Form.Item
                                validateStatus={
                                  fieldErrors['delivery.customQuietHours.end']
                                    ? 'error'
                                    : undefined
                                }
                                help={
                                  fieldErrors['delivery.customQuietHours.end']
                                }
                                style={{ marginBottom: 0 }}
                              >
                                <Input
                                  style={{ width: 96 }}
                                  value={config.delivery.customQuietHours.end}
                                  placeholder="07:30"
                                  onChange={(e) =>
                                    updateConfig(
                                      (prev) => ({
                                        ...prev,
                                        delivery: {
                                          ...prev.delivery,
                                          customQuietHours: {
                                            ...prev.delivery.customQuietHours,
                                            end: e.target.value,
                                          },
                                        },
                                      }),
                                      ['delivery.customQuietHours.end'],
                                    )
                                  }
                                />
                              </Form.Item>
                              <Select
                                style={{ width: 170 }}
                                options={TIMEZONE_OPTIONS}
                                value={
                                  config.delivery.customQuietHours.timezone
                                }
                                onChange={(val) =>
                                  updateConfig((prev) => ({
                                    ...prev,
                                    delivery: {
                                      ...prev.delivery,
                                      customQuietHours: {
                                        ...prev.delivery.customQuietHours,
                                        timezone: val,
                                      },
                                    },
                                  }))
                                }
                              />
                            </Flex>
                          )}

                          {config.delivery.quietHoursMode !== 'off' && (
                            <Flex gap={24} wrap align="center">
                              <Radio.Group
                                value={config.delivery.quietAction}
                                onChange={(e) =>
                                  updateConfig((prev) => ({
                                    ...prev,
                                    delivery: {
                                      ...prev.delivery,
                                      quietAction: e.target.value,
                                    },
                                  }))
                                }
                              >
                                <Radio value="defer_digest">
                                  静音结束合并发送夜间汇总（推荐）
                                </Radio>
                                <Radio value="record_only">
                                  静音期间仅记录不补发
                                </Radio>
                              </Radio.Group>
                              <Checkbox
                                checked={config.delivery.bypassHighUrgency}
                                onChange={(e) =>
                                  updateConfig((prev) => ({
                                    ...prev,
                                    delivery: {
                                      ...prev.delivery,
                                      bypassHighUrgency: e.target.checked,
                                    },
                                  }))
                                }
                              >
                                高紧急度事件突破静音立即推送
                              </Checkbox>
                            </Flex>
                          )}
                        </Flex>
                      ),
                    },
                    {
                      key: 'quota',
                      label: (
                        <Flex
                          justify="space-between"
                          align="center"
                          wrap
                          gap={8}
                        >
                          <Typography.Text strong>
                            高级设置 · 成本与日配额上限
                          </Typography.Text>
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            {advancedSummaries.quota}
                          </Typography.Text>
                        </Flex>
                      ),
                      children: (
                        <Flex vertical gap={12}>
                          <Typography.Text
                            type="secondary"
                            style={{ fontSize: 12 }}
                          >
                            达到上限后当天自动暂停评估或推送（次日零点重置），防止异常刷屏或模型费用失控。
                          </Typography.Text>
                          <Flex gap={24} wrap>
                            <Form.Item
                              label="本规则每日最大 AI 评估条数"
                              style={{ marginBottom: 0 }}
                            >
                              <InputNumber
                                min={1}
                                max={5000}
                                value={config.delivery.dailyEvalLimit}
                                onChange={(val) =>
                                  updateConfig((prev) => ({
                                    ...prev,
                                    delivery: {
                                      ...prev.delivery,
                                      dailyEvalLimit: Number(val ?? 100),
                                    },
                                  }))
                                }
                              />
                            </Form.Item>
                            <Form.Item
                              label="本规则每日最大推送批次数"
                              style={{ marginBottom: 0 }}
                            >
                              <InputNumber
                                min={1}
                                max={500}
                                value={config.delivery.dailyPushLimit}
                                onChange={(val) =>
                                  updateConfig((prev) => ({
                                    ...prev,
                                    delivery: {
                                      ...prev.delivery,
                                      dailyPushLimit: Number(val ?? 20),
                                    },
                                  }))
                                }
                              />
                            </Form.Item>
                          </Flex>
                        </Flex>
                      ),
                    },
                  ]}
                />
              </div>
            </Flex>
          </Form>
        </div>

        <aside className="monitor-editor-aside">
          <RuleSummarySidebar
            config={currentPayload}
            capabilities={capabilities}
            hotTitleMap={hotTitleMap}
            xAccountLabelMap={xAccountLabelMap}
            isEdit={Boolean(ruleId)}
            dirty={dirty}
            saving={saving}
            dryRunning={dryRunning}
            onToggleEnabled={(checked) =>
              updateConfig((prev) => ({ ...prev, enabled: checked }))
            }
            onSave={() => void handleSave()}
            onOpenDryRun={() => setDryRunOpen(true)}
            onJumpToSection={jumpToSection}
          />
        </aside>
      </div>

      <RuleDryRunDrawer
        open={dryRunOpen}
        onClose={() => setDryRunOpen(false)}
        conditionText={config.ai.condition}
        sampleLimit={sampleLimit}
        onSampleLimitChange={setSampleLimit}
        includeWebSearch={dryRunSearch}
        onIncludeWebSearchChange={setDryRunSearch}
        running={dryRunning}
        result={dryRunResult}
        onRun={() => void handleDryRun()}
      />

      <RuleAiAssistModal
        open={aiModalOpen}
        initialPrompt={aiModalPrompt}
        autoSubmitToken={aiAutoSubmitToken}
        aiConfigured={capabilities?.aiConfigured ?? false}
        aiModel={capabilities?.aiModel}
        hasDirtyDraft={dirty}
        hotTitleMap={hotTitleMap}
        xAccountLabelMap={xAccountLabelMap}
        onClose={() => setAiModalOpen(false)}
        onApply={applyAiDraft}
      />
    </Flex>
  );
}
