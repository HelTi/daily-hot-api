import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Checkbox,
  Divider,
  Empty,
  Flex,
  Form,
  Input,
  InputNumber,
  Radio,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
} from 'antd';
import {
  ArrowLeftOutlined,
  ExperimentOutlined,
  SaveOutlined,
} from '@ant-design/icons';
import type {
  AdminMonitorCapabilitiesResponse,
  AdminMonitorDryRunResponse,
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
  hasUnfilteredHotItemsRisk,
  MONITOR_CHANNEL_LABELS,
  MONITOR_CONFIDENCE_LABELS,
  splitKeywordInput,
  validateMonitorRuleDraft,
} from './monitorHelpers';
import { MONITORS_PATH } from './navigation';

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

  const [sampleLimit, setSampleLimit] = useState(20);
  const [dryRunSearch, setDryRunSearch] = useState(true);
  const [dryRunning, setDryRunning] = useState(false);
  const [dryRunResult, setDryRunResult] =
    useState<AdminMonitorDryRunResponse | null>(null);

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
    setIncludeText(tpl.config.filter.includeKeywords.join('\n'));
    setExcludeText(tpl.config.filter.excludeKeywords.join('\n'));
    setFieldErrors({});
    setDirty(true);
    message.info(`已套用模板「${tpl.name}」`);
  };

  const requestBack = () => {
    if (!dirty) {
      navigate(MONITORS_PATH);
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
        navigate(MONITORS_PATH);
      },
    });
  };

  const runClientValidation = (): boolean => {
    const errors = validateMonitorRuleDraft(currentPayload);
    setFieldErrors(errors);
    const messages = Object.values(errors);
    if (messages.length > 0) {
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
        navigate(MONITORS_PATH);
      }
    } catch (err) {
      const apiErrors = mapApiFieldErrors(err);
      if (Object.keys(apiErrors).length > 0) {
        setFieldErrors(apiErrors);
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

  const scrollToDryRun = () => {
    requestAnimationFrame(() => {
      document
        .getElementById('monitor-dry-run-panel')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  };

  const handleDryRun = async (shouldScroll = false) => {
    if (!runClientValidation()) return;
    if (shouldScroll) scrollToDryRun();
    setDryRunning(true);
    setDryRunResult(null);
    try {
      const res = await dryRunMonitorDraft({
        rule: currentPayload,
        sampleLimit,
        includeWebSearch: dryRunSearch,
      });
      setDryRunResult(res);
      if (shouldScroll) scrollToDryRun();
    } catch (err) {
      const apiErrors = mapApiFieldErrors(err);
      if (Object.keys(apiErrors).length > 0) {
        setFieldErrors(apiErrors);
        message.error(`试跑失败：${Object.values(apiErrors)[0]}`);
      } else {
        message.error(`试跑失败：${describeAdminError(err)}`);
      }
    } finally {
      setDryRunning(false);
    }
  };

  useEffect(() => {
    if (autoDryRun && ruleId && !loading && !loadError && revision > 0) {
      scrollToDryRun();
    }
  }, [autoDryRun, ruleId, loading, loadError, revision]);

  if (loading) return <LoadingState text="正在加载规则详情…" />;
  if (loadError) {
    return (
      <ErrorState
        title="无法加载监控规则"
        message={loadError}
        onRetry={() => navigate(MONITORS_PATH)}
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

  return (
    <Flex vertical gap={16} style={{ minWidth: 0 }}>
      <Flex justify="space-between" align="center" wrap gap={12}>
        <Space wrap>
          <Button icon={<ArrowLeftOutlined />} onClick={requestBack}>
            返回列表
          </Button>
          <Typography.Title level={4} style={{ margin: 0 }}>
            {ruleId ? `编辑监控规则：${config.name}` : '新建监控规则'}
          </Typography.Title>
          {dirty && <Tag color="warning">有未保存修改</Tag>}
        </Space>
        <Space wrap>
          <Button
            icon={<ExperimentOutlined />}
            loading={dryRunning}
            onClick={() => void handleDryRun(true)}
          >
            用历史数据试跑
          </Button>
          <Button
            type="primary"
            icon={<SaveOutlined />}
            loading={saving}
            onClick={() => void handleSave()}
          >
            保存规则
          </Button>
        </Space>
      </Flex>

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

      {!ruleId && (capabilities?.templates ?? []).length > 0 && (
        <Card size="small" title="快速套用预设模板">
          <Space wrap>
            {(capabilities?.templates ?? []).map((tpl) => (
              <Button key={tpl.key} onClick={() => applyTemplate(tpl)}>
                {tpl.name}
              </Button>
            ))}
          </Space>
        </Card>
      )}

      {!capabilities?.aiConfigured && (
        <Alert
          type="warning"
          showIcon
          title="尚未配置 OPENAI_API_KEY，后台不会执行 AI 评估与试跑，请先在「运行时配置」中完善模型密钥。"
        />
      )}

      <Form layout="vertical">
        <Flex vertical gap={16}>
          <Card size="small" title="1. 基本信息">
            <Flex gap={16} wrap>
              <Form.Item
                label="规则名称"
                required
                validateStatus={fieldErrors.name ? 'error' : undefined}
                help={fieldErrors.name}
                style={{ flex: 2, minWidth: 240 }}
              >
                <Input
                  value={config.name}
                  placeholder="例如：马斯克 SpaceX 动态"
                  maxLength={80}
                  onChange={(e) =>
                    updateConfig(
                      (prev) => ({ ...prev, name: e.target.value }),
                      ['name'],
                    )
                  }
                />
              </Form.Item>
              <Form.Item label="规则状态" style={{ minWidth: 120 }}>
                <Switch
                  checked={config.enabled}
                  checkedChildren="启用"
                  unCheckedChildren="停用"
                  onChange={(checked) =>
                    updateConfig((prev) => ({ ...prev, enabled: checked }))
                  }
                />
              </Form.Item>
            </Flex>
            <Form.Item label="备注说明" style={{ marginBottom: 0 }}>
              <Input
                value={config.description}
                placeholder="可选：记录这条规则想捕捉什么事件"
                maxLength={300}
                onChange={(e) =>
                  updateConfig((prev) => ({
                    ...prev,
                    description: e.target.value,
                  }))
                }
              />
            </Form.Item>
          </Card>

          <Card size="small" title="2. 监控来源">
            {fieldErrors.sources && (
              <Alert
                type="error"
                showIcon
                style={{ marginBottom: 12 }}
                title={fieldErrors.sources}
              />
            )}
            <Flex vertical gap={12}>
              <div>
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
                  <strong>启用 X 帖子监控</strong>
                </Checkbox>
                {config.sources.xPosts.enabled && (
                  <Flex
                    vertical
                    gap={10}
                    style={{ marginTop: 10, paddingLeft: 24 }}
                  >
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
                        checked={config.sources.xPosts.includeQuoteContext}
                        onChange={(e) =>
                          updateConfig((prev) => ({
                            ...prev,
                            sources: {
                              ...prev.sources,
                              xPosts: {
                                ...prev.sources.xPosts,
                                includeQuoteContext: e.target.checked,
                              },
                            },
                          }))
                        }
                      >
                        分析时拼接引用帖原文（推荐，避免漏判）
                      </Checkbox>
                    </Flex>
                  </Flex>
                )}
              </div>

              <Divider style={{ margin: '4px 0' }} />

              <div>
                <Checkbox
                  checked={config.sources.hotItems.enabled}
                  onChange={(e) =>
                    updateConfig(
                      (prev) => ({
                        ...prev,
                        sources: {
                          ...prev.sources,
                          hotItems: {
                            ...prev.sources.hotItems,
                            enabled: e.target.checked,
                          },
                        },
                      }),
                      ['sources', 'sources.hotItems.sources'],
                    )
                  }
                >
                  <strong>启用热榜 / 快讯监控</strong>
                </Checkbox>
                {config.sources.hotItems.enabled && (
                  <div style={{ marginTop: 10, paddingLeft: 24 }}>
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
                        placeholder="从 60+ 热榜/快讯源中多选（如 cls、jin10、wallstreet、36kr）"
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
                  </div>
                )}
              </div>
            </Flex>
          </Card>

          <Card size="small" title="3. 触发条件（粗筛 → AI 精判）">
            {unfilteredRisk && (
              <Alert
                type="warning"
                showIcon
                style={{ marginBottom: 14 }}
                title="成本提示：当前已勾选热榜/快讯来源且未填「包含关键词」"
                description="新抓取的热榜条目将全部打包送 AI 批量初筛（最多 10 条/次调用），并受本规则与全局「每日 AI 评估上限」兜底。若追求更低成本，建议补充 3–10 个粗筛包含关键词。"
              />
            )}

            <Flex gap={16} wrap>
              <Form.Item
                label="可选：包含关键词（留空则该范围全部送 AI）"
                extra="每行一个或用逗号分隔；命中任意一个即可进入 AI 判定。"
                style={{ flex: 1, minWidth: 240 }}
              >
                <Input.TextArea
                  rows={3}
                  value={includeText}
                  placeholder={'例如：\nSpaceX\nStarship\n星舰'}
                  onChange={(e) => {
                    setDirty(true);
                    setIncludeText(e.target.value);
                  }}
                />
              </Form.Item>
              <Form.Item
                label="可选：排除关键词"
                extra="每行一个或用逗号分隔；命中任意一个直接跳过。"
                style={{ flex: 1, minWidth: 240 }}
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
            </Flex>

            <Form.Item
              label="AI 自然语言触发条件"
              required
              validateStatus={fieldErrors['ai.condition'] ? 'error' : undefined}
              help={fieldErrors['ai.condition']}
              extra="写清楚「什么算命中、什么要忽略」，AI 会据此输出命中理由、中文翻译与紧急度。"
            >
              <Input.TextArea
                rows={4}
                value={config.ai.condition}
                maxLength={2000}
                showCount
                placeholder="例如：当内容涉及 SpaceX、星舰试飞、星链进展、估值或 IPO 等实质性消息时触发；忽略纯玩梗、表情回复或无关互动。"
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
            </Form.Item>

            <Flex gap={24} wrap>
              <Form.Item label="最低触发置信度">
                <Radio.Group
                  value={config.ai.minConfidence}
                  onChange={(e) =>
                    updateConfig((prev) => ({
                      ...prev,
                      ai: { ...prev.ai, minConfidence: e.target.value },
                    }))
                  }
                >
                  <Radio value="high">仅高置信度（推荐）</Radio>
                  <Radio value="medium">中及以上</Radio>
                </Radio.Group>
              </Form.Item>
              <Form.Item label="最大内容时效（分钟）">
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
                />
              </Form.Item>
            </Flex>
          </Card>

          <Card size="small" title="4. 命中后联网补充背景">
            <Form.Item label="开启联网补充背景">
              <Switch
                checked={config.ai.webSearch.enabled}
                checkedChildren="开启"
                unCheckedChildren="关闭"
                onChange={(checked) =>
                  updateConfig((prev) => ({
                    ...prev,
                    ai: {
                      ...prev.ai,
                      webSearch: { ...prev.ai.webSearch, enabled: checked },
                    },
                  }))
                }
              />
              <Typography.Text type="secondary" style={{ marginLeft: 12 }}>
                仅在 AI
                判定命中后按需触发，未命中零搜索开销；搜索失败时优雅降级照常推送。
              </Typography.Text>
            </Form.Item>

            {config.ai.webSearch.enabled && (
              <>
                <Flex gap={24} wrap>
                  <Form.Item label="搜索源（按顺序回退）">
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
                              providers: vals as ('tavily' | 'deepseek')[],
                            },
                          },
                        }));
                      }}
                    />
                  </Form.Item>
                  <Form.Item label="最多检索条数">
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
                  label="可选：背景补充关注点"
                  style={{ marginBottom: 0 }}
                >
                  <Input.TextArea
                    rows={2}
                    maxLength={600}
                    value={config.ai.webSearch.focusPrompt}
                    placeholder="例如：重点补充发射计划变化、官方确认时间点及对商业航天板块的影响。"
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
              </>
            )}
          </Card>

          <Card size="small" title="5. 邮件推送、静音时段与配额">
            <Form.Item label="推送模式">
              <Radio.Group
                value={config.delivery.mode}
                onChange={(e) =>
                  updateConfig((prev) => ({
                    ...prev,
                    delivery: { ...prev.delivery, mode: e.target.value },
                  }))
                }
              >
                <Radio value="batch">按规则合并推送（推荐）</Radio>
                <Radio value="immediate">即时单条推送</Radio>
                <Radio value="record_only">仅记录不推送（观察期）</Radio>
              </Radio.Group>
            </Form.Item>

            {config.delivery.mode === 'batch' && (
              <Flex gap={24} wrap>
                <Form.Item label="合并等待窗口（分钟）">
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
                <Form.Item label="攒满提前发送条数">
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

            <Flex gap={24} wrap>
              <Form.Item
                label="推送渠道"
                validateStatus={
                  fieldErrors['delivery.channels'] ? 'error' : undefined
                }
                help={fieldErrors['delivery.channels']}
              >
                <Checkbox.Group
                  value={config.delivery.channels}
                  options={(
                    [
                      'email',
                      'feishu',
                      'dingtalk',
                      'telegram',
                      'webhook',
                    ] as const
                  ).map((id) => ({
                    label: `${MONITOR_CHANNEL_LABELS[id]}${capabilities?.channels[id] ? '' : '（未配置）'}`,
                    value: id,
                  }))}
                  onChange={(vals) => {
                    if (vals.length === 0) return;
                    updateConfig(
                      (prev) => ({
                        ...prev,
                        delivery: {
                          ...prev.delivery,
                          channels: vals,
                        },
                      }),
                      ['delivery.channels'],
                    );
                  }}
                />
              </Form.Item>
              <Form.Item
                label="覆盖收件邮箱（留空则使用全局 EMAIL_TO）"
                validateStatus={
                  fieldErrors['delivery.emailTo'] ? 'error' : undefined
                }
                help={fieldErrors['delivery.emailTo']}
                style={{ minWidth: 240, flex: 1 }}
              >
                <Input
                  value={config.delivery.emailTo}
                  placeholder="多个邮箱用英文逗号分隔"
                  onChange={(e) =>
                    updateConfig(
                      (prev) => ({
                        ...prev,
                        delivery: { ...prev.delivery, emailTo: e.target.value },
                      }),
                      ['delivery.emailTo'],
                    )
                  }
                />
              </Form.Item>
            </Flex>

            <Divider style={{ margin: '12px 0' }} />

            <Form.Item label="静音时段策略">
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
              <Flex gap={12} wrap align="start" style={{ marginBottom: 14 }}>
                <Form.Item style={{ marginBottom: 0 }}>
                  <Switch
                    checked={config.delivery.customQuietHours.enabled}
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
                  help={fieldErrors['delivery.customQuietHours.start']}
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
                  help={fieldErrors['delivery.customQuietHours.end']}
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
                  value={config.delivery.customQuietHours.timezone}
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
              <Flex gap={24} wrap align="center" style={{ marginBottom: 14 }}>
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
                  <Radio value="record_only">静音期间仅记录不补发</Radio>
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

            <Flex gap={24} wrap>
              <Form.Item label="本规则每日最大 AI 评估条数">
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
              <Form.Item label="本规则每日最大推送批次数">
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
          </Card>
        </Flex>
      </Form>

      <Card id="monitor-dry-run-panel" size="small" title="历史数据试跑">
        <Flex
          justify="space-between"
          align="center"
          wrap
          gap={12}
          style={{ marginBottom: 14 }}
        >
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>
            只读模式：拉取库内真实历史帖子/热榜进行验证，不落库、不发邮件。
          </Typography.Text>
          <Space wrap>
            <Space size={6}>
              <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                样本数
              </Typography.Text>
              <InputNumber
                size="small"
                min={1}
                max={30}
                value={sampleLimit}
                onChange={(val) => setSampleLimit(Number(val ?? 20))}
                style={{ width: 68 }}
              />
            </Space>
            <Checkbox
              checked={dryRunSearch}
              onChange={(e) => setDryRunSearch(e.target.checked)}
            >
              试跑联网背景 & 预览邮件
            </Checkbox>
            <Button
              type="primary"
              icon={<ExperimentOutlined />}
              loading={dryRunning}
              onClick={() => void handleDryRun(false)}
            >
              开始试跑
            </Button>
          </Space>
        </Flex>

        {!dryRunResult ? (
          <Empty description="点击「开始试跑」，使用库中最新真实帖子/热榜验证触发条件与邮件效果" />
        ) : (
          <Flex vertical gap={12}>
            <Flex gap={8} wrap>
              <Tag>样本：{dryRunResult.sampleCount} 条</Tag>
              <Tag color="blue">
                粗筛通过：{dryRunResult.prefilterPassedCount} 条
              </Tag>
              <Tag color="green">命中：{dryRunResult.matchedCount} 条</Tag>
              {dryRunResult.usedModel && (
                <Tag>模型：{dryRunResult.usedModel}</Tag>
              )}
            </Flex>
            {dryRunResult.warnings.map((w) => (
              <Alert key={w} type="warning" showIcon title={w} />
            ))}
            {dryRunResult.emailPreviewHtml && (
              <Card
                size="small"
                title={`邮件效果预览：${dryRunResult.emailPreviewSubject ?? ''}`}
              >
                <iframe
                  title="monitor-dry-run-email-preview"
                  sandbox=""
                  srcDoc={dryRunResult.emailPreviewHtml}
                  style={{
                    width: '100%',
                    height: 460,
                    border: '1px solid #f0f0f0',
                    borderRadius: 6,
                    background: '#fff',
                  }}
                />
              </Card>
            )}
            <Flex vertical gap={8}>
              {dryRunResult.items.map((row) => (
                <Card
                  key={`${row.item.sourceType}:${row.item.itemId}`}
                  size="small"
                >
                  <Flex vertical gap={4}>
                    <Flex gap={6} wrap align="center">
                      <Tag>
                        {row.item.sourceType === 'x_post'
                          ? 'X 帖子'
                          : '热榜/快讯'}
                      </Tag>
                      <Typography.Text strong>
                        {row.item.sourceLabel}
                      </Typography.Text>
                      {!row.prefilterPassed ? (
                        <Tag>粗筛跳过：{row.prefilterSkipReason}</Tag>
                      ) : row.evaluation?.matched ? (
                        <Tag color="success">
                          命中 ·{' '}
                          {
                            MONITOR_CONFIDENCE_LABELS[row.evaluation.confidence]
                              .label
                          }
                        </Tag>
                      ) : row.evaluation ? (
                        <Tag color="default">未命中</Tag>
                      ) : (
                        <Tag color="warning">未调用 AI</Tag>
                      )}
                    </Flex>
                    <Typography.Text>
                      {row.item.text || row.item.title}
                    </Typography.Text>
                    {row.item.quote?.text && (
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                      >
                        引用 @{row.item.quote.authorUsername}：
                        {row.item.quote.text}
                      </Typography.Text>
                    )}
                    {row.evaluation && (
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                      >
                        AI 理由：{row.evaluation.reason}
                      </Typography.Text>
                    )}
                  </Flex>
                </Card>
              ))}
            </Flex>
          </Flex>
        )}
      </Card>
    </Flex>
  );
}
