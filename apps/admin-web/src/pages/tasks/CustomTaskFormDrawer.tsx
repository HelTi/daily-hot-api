import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Divider,
  Drawer,
  Flex,
  Input,
  InputNumber,
  Radio,
  Select,
  Space,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import {
  DeleteOutlined,
  PlusOutlined,
  ThunderboltOutlined,
} from '@ant-design/icons';
import type { TableColumnsType } from 'antd';
import type {
  AShareExchange,
  AdminCustomTaskQuotePreviewResponse,
  AdminCustomTasksCapabilitiesResponse,
  CustomTaskDeliveryChannel,
  CustomTaskPayload,
  CustomTaskPortfolioHolding,
  CustomTaskPortfolioHoldingSnapshot,
  CustomTaskPortfolioInput,
  CustomTaskSchedulePlan,
  CustomTaskSearchProvider,
  CustomTaskSearchTimeRange,
  CustomTaskSummary,
  CustomTaskTemplate,
} from '@contracts';
import {
  AdminApiError,
  createCustomTask,
  describeAdminError,
  fieldErrorsToRecord,
  previewCustomTaskQuotes,
  updateCustomTask,
} from '../../api/admin';
import { navigate } from '../../router';
import { TaskSchedulePicker } from './TaskSchedulePicker';
import {
  COMMON_TIMEZONES,
  CUSTOM_TASK_FREQUENCIES,
  DELIVERY_CHANNEL_OPTIONS,
  MAX_PORTFOLIO_HOLDINGS,
  QUOTE_PROVIDER_LABELS,
  createEmptyCustomTaskPayload,
  formatCurrencyYuan,
  formatQueriesText,
  formatSignedPercent,
  isValidAShareCodeDraft,
  normalizePortfolioInput,
  parseQueriesText,
  payloadFromSummary,
  switchCustomTaskFrequency,
  validateCustomTaskDraft,
} from './customTaskHelpers';

export interface CustomTaskFormDrawerProps {
  open: boolean;
  editingTask: CustomTaskSummary | null;
  capabilities: AdminCustomTasksCapabilitiesResponse | null;
  onClose: () => void;
  onSaved: (task: CustomTaskSummary, isCreate: boolean) => void;
}

export function CustomTaskFormDrawer({
  open,
  editingTask,
  capabilities,
  onClose,
  onSaved,
}: CustomTaskFormDrawerProps) {
  const isCreate = editingTask === null;
  const [payload, setPayload] = useState<CustomTaskPayload>(() =>
    createEmptyCustomTaskPayload(),
  );
  const [queriesText, setQueriesText] = useState('');
  const [saving, setSaving] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [quotePreview, setQuotePreview] =
    useState<AdminCustomTaskQuotePreviewResponse | null>(null);

  useEffect(() => {
    if (!open) return;
    const initial = editingTask
      ? payloadFromSummary(editingTask)
      : createEmptyCustomTaskPayload();
    setPayload(initial);
    setQueriesText(formatQueriesText(initial.inputs.webSearch.queries));
    setSubmitError(null);
    setFieldErrors({});
    setQuoteError(null);
    setQuotePreview(null);
  }, [editingTask, open]);

  const hotSourceOptions = useMemo(
    () =>
      (capabilities?.hotSources ?? []).map((source) => ({
        value: source.name,
        label: `${source.title} (${source.name})`,
      })),
    [capabilities?.hotSources],
  );

  const timezoneOptions = useMemo(() => {
    const list = new Set(COMMON_TIMEZONES);
    if (capabilities?.serverTimezone) list.add(capabilities.serverTimezone);
    if (payload.schedule.timezone) list.add(payload.schedule.timezone);
    return [...list].map((tz) => ({ value: tz, label: tz }));
  }, [capabilities?.serverTimezone, payload.schedule.timezone]);

  const applyTemplate = (template: CustomTaskTemplate) => {
    const cloned = structuredClone(template.payload);
    setPayload(cloned);
    setQueriesText(formatQueriesText(cloned.inputs.webSearch.queries));
    setSubmitError(null);
    setFieldErrors({});
    setQuoteError(null);
    setQuotePreview(null);
  };

  const portfolio = useMemo(
    () => normalizePortfolioInput(payload.inputs.portfolio),
    [payload.inputs.portfolio],
  );

  const updatePortfolio = (
    updater: (current: CustomTaskPortfolioInput) => CustomTaskPortfolioInput,
  ) => {
    setPayload((prev) => ({
      ...prev,
      inputs: {
        ...prev.inputs,
        portfolio: updater(normalizePortfolioInput(prev.inputs.portfolio)),
      },
    }));
    setQuotePreview(null);
    setQuoteError(null);
  };

  const handleUpdateHolding = (
    index: number,
    patch: Partial<CustomTaskPortfolioHolding>,
  ) => {
    updatePortfolio((current) => ({
      ...current,
      holdings: current.holdings.map((item, idx) =>
        idx === index ? { ...item, ...patch } : item,
      ),
    }));
  };

  const handleAddHolding = () => {
    updatePortfolio((current) => ({
      ...current,
      holdings: [...current.holdings, { code: '' }],
    }));
  };

  const handleRemoveHolding = (index: number) => {
    updatePortfolio((current) => ({
      ...current,
      holdings: current.holdings.filter((_, idx) => idx !== index),
    }));
  };

  const handlePreviewQuotes = async () => {
    if (portfolio.holdings.length === 0) {
      setQuoteError('请先添加至少 1 个 A 股持仓标的');
      return;
    }
    for (let i = 0; i < portfolio.holdings.length; i += 1) {
      if (!isValidAShareCodeDraft(portfolio.holdings[i].code)) {
        setQuoteError(
          `第 ${i + 1} 行持仓代码「${portfolio.holdings[i].code || '空'}」格式有误，请输入 6 位沪深北代码`,
        );
        return;
      }
    }

    setQuoteLoading(true);
    setQuoteError(null);
    try {
      const snapshot = await previewCustomTaskQuotes({
        holdings: portfolio.holdings,
        ...(portfolio.cashBalance !== undefined
          ? { cashBalance: portfolio.cashBalance }
          : {}),
      });
      setQuotePreview(snapshot);
    } catch (error) {
      setQuoteError(describeAdminError(error));
    } finally {
      setQuoteLoading(false);
    }
  };

  const quotePreviewColumns: TableColumnsType<CustomTaskPortfolioHoldingSnapshot> =
    [
      {
        title: '标的',
        key: 'name',
        render: (_, row) => (
          <Space orientation="vertical" size={0}>
            <Typography.Text strong>{row.name}</Typography.Text>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {row.symbol}
            </Typography.Text>
          </Space>
        ),
      },
      {
        title: '最新价',
        dataIndex: 'price',
        width: 90,
        render: (val: number | undefined, row) =>
          row.quoteStatus === 'unavailable' ? (
            <Tag color="warning">暂缺</Tag>
          ) : (
            (val ?? '—')
          ),
      },
      {
        title: '涨跌幅',
        dataIndex: 'changePercent',
        width: 90,
        render: (val: number | undefined, row) =>
          row.quoteStatus === 'unavailable' ? (
            '—'
          ) : (
            <Typography.Text
              type={
                val === undefined
                  ? undefined
                  : val > 0
                    ? 'danger'
                    : val < 0
                      ? 'success'
                      : undefined
              }
            >
              {formatSignedPercent(val)}
            </Typography.Text>
          ),
      },
      {
        title: '当日盈亏',
        dataIndex: 'dayPnl',
        width: 110,
        render: (val: number | undefined) => formatCurrencyYuan(val, true),
      },
      {
        title: '累计盈亏',
        key: 'totalPnl',
        width: 150,
        render: (_, row) =>
          row.totalPnl !== undefined
            ? `${formatCurrencyYuan(row.totalPnl, true)} (${formatSignedPercent(row.totalPnlPercent)})`
            : row.totalPnlPercent !== undefined
              ? formatSignedPercent(row.totalPnlPercent)
              : '—',
      },
      {
        title: '数据源',
        dataIndex: 'provider',
        width: 86,
        render: (provider) =>
          provider ? (
            <Tag>
              {
                QUOTE_PROVIDER_LABELS[
                  provider as keyof typeof QUOTE_PROVIDER_LABELS
                ]
              }
            </Tag>
          ) : (
            '—'
          ),
      },
    ];

  const handleSubmit = async () => {
    const nextPayload: CustomTaskPayload = {
      ...payload,
      inputs: {
        ...payload.inputs,
        webSearch: {
          ...payload.inputs.webSearch,
          queries: parseQueriesText(queriesText),
        },
      },
    };
    const localError = validateCustomTaskDraft(nextPayload);
    if (localError) {
      setSubmitError(localError);
      return;
    }

    setSaving(true);
    setSubmitError(null);
    setFieldErrors({});
    try {
      const saved = editingTask
        ? await updateCustomTask(editingTask.id, {
            ...nextPayload,
            baseRevision: editingTask.revision,
          })
        : await createCustomTask(nextPayload);
      onSaved(saved, isCreate);
    } catch (error) {
      if (error instanceof AdminApiError) {
        setFieldErrors(fieldErrorsToRecord(error.fieldErrors));
      }
      setSubmitError(describeAdminError(error));
    } finally {
      setSaving(false);
    }
  };

  const searchEnabled = payload.inputs.webSearch.enabled;
  const searchConfigured =
    Boolean(capabilities?.providers.tavilyConfigured) ||
    Boolean(capabilities?.providers.deepseekSearchConfigured);

  return (
    <Drawer
      title={isCreate ? '新建自定义定时任务' : `编辑任务 · ${editingTask.name}`}
      open={open}
      width={720}
      onClose={onClose}
      destroyOnHidden
      footer={
        <Flex justify="space-between" align="center" wrap gap={8}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            保存后可在列表点击「试跑预览」测试效果（不会发送邮件）
          </Typography.Text>
          <Space>
            <Button onClick={onClose} disabled={saving}>
              取消
            </Button>
            <Button
              type="primary"
              loading={saving}
              onClick={() => void handleSubmit()}
            >
              {isCreate ? '创建任务' : '保存修改'}
            </Button>
          </Space>
        </Flex>
      }
    >
      <Flex vertical gap={18}>
        {submitError && (
          <Alert
            type="error"
            showIcon
            title="提交失败"
            description={submitError}
          />
        )}

        {isCreate && (capabilities?.templates.length ?? 0) > 0 && (
          <Flex vertical gap={8}>
            <Typography.Text strong>一键套用场景模板</Typography.Text>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
                gap: 8,
              }}
            >
              {capabilities?.templates.map((tpl) => (
                <Card
                  key={tpl.id}
                  size="small"
                  hoverable
                  onClick={() => applyTemplate(tpl)}
                  style={{ cursor: 'pointer' }}
                >
                  <Flex vertical gap={4}>
                    <Typography.Text strong>{tpl.name}</Typography.Text>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {tpl.description}
                    </Typography.Text>
                  </Flex>
                </Card>
              ))}
            </div>
          </Flex>
        )}

        <Flex vertical gap={12}>
          <Typography.Title level={5} style={{ margin: 0 }}>
            1. 基本信息与定时计划
          </Typography.Title>
          <Flex gap={12} align="center" justify="space-between" wrap>
            <div style={{ flex: '1 1 320px' }}>
              <Typography.Text strong>任务名称</Typography.Text>
              <Input
                value={payload.name}
                maxLength={64}
                placeholder="例如：每日科技精读 / 每日持股仓位复盘"
                status={fieldErrors.name ? 'error' : undefined}
                onChange={(e) =>
                  setPayload((prev) => ({ ...prev, name: e.target.value }))
                }
                style={{ marginTop: 6 }}
              />
              {fieldErrors.name && (
                <Typography.Text type="danger" style={{ fontSize: 12 }}>
                  {fieldErrors.name}
                </Typography.Text>
              )}
            </div>
            <Flex vertical gap={6}>
              <Typography.Text strong>自动调度</Typography.Text>
              <Switch
                checked={payload.enabled}
                checkedChildren="启用"
                unCheckedChildren="暂停"
                onChange={(enabled) =>
                  setPayload((prev) => ({ ...prev, enabled }))
                }
              />
            </Flex>
          </Flex>

          <div>
            <Typography.Text strong>任务备注（可选）</Typography.Text>
            <Input
              value={payload.description}
              maxLength={200}
              placeholder="简要说明用途，展示在列表页"
              onChange={(e) =>
                setPayload((prev) => ({ ...prev, description: e.target.value }))
              }
              style={{ marginTop: 6 }}
            />
          </div>

          <Card size="small">
            <Flex vertical gap={14}>
              <TaskSchedulePicker
                plan={payload.schedule.plan}
                disabled={saving}
                allowedFrequencies={CUSTOM_TASK_FREQUENCIES}
                onFrequencyChange={(freq) =>
                  setPayload((prev) => ({
                    ...prev,
                    schedule: {
                      ...prev.schedule,
                      plan: switchCustomTaskFrequency(prev.schedule.plan, freq),
                    },
                  }))
                }
                onChange={(plan) =>
                  setPayload((prev) => ({
                    ...prev,
                    schedule: {
                      ...prev.schedule,
                      plan: plan as CustomTaskSchedulePlan,
                    },
                  }))
                }
              />
              <div>
                <Typography.Text strong>执行时区</Typography.Text>
                <Select
                  showSearch
                  value={payload.schedule.timezone}
                  options={timezoneOptions}
                  onChange={(timezone) =>
                    setPayload((prev) => ({
                      ...prev,
                      schedule: { ...prev.schedule, timezone },
                    }))
                  }
                  style={{ width: '100%', marginTop: 6 }}
                />
              </div>
            </Flex>
          </Card>
        </Flex>

        <Divider style={{ margin: '4px 0' }} />

        <Flex vertical gap={12}>
          <Typography.Title level={5} style={{ margin: 0 }}>
            2. 数据采集与个人上下文
          </Typography.Title>
          <div>
            <Flex justify="space-between" align="center">
              <Typography.Text strong>
                个人私有上下文（可选，如持仓明细 / 关注清单）
              </Typography.Text>
              <Tag color="blue">仅后台可见 · 永不公开</Tag>
            </Flex>
            <Input.TextArea
              rows={4}
              maxLength={8000}
              value={payload.inputs.privateContext}
              placeholder="例如：\n- 贵州茅台 (600519)：仓位 30%，长期核心底仓\n- 英伟达 (NVDA)：仓位 20%，关注 AI 算力订单与政策动态"
              onChange={(e) =>
                setPayload((prev) => ({
                  ...prev,
                  inputs: { ...prev.inputs, privateContext: e.target.value },
                }))
              }
              style={{ marginTop: 6 }}
            />
          </div>

          <Card size="small">
            <Flex vertical gap={10}>
              <Flex justify="space-between" align="center" wrap gap={8}>
                <Space>
                  <Typography.Text strong>
                    A 股持仓与自动行情（仅沪/深/北 A 股及场内 ETF）
                  </Typography.Text>
                  <Tag color="cyan">东方财富主源 + 腾讯财经备源</Tag>
                </Space>
                <Switch
                  checked={portfolio.enabled}
                  checkedChildren="开启"
                  unCheckedChildren="关闭"
                  onChange={(enabled) =>
                    updatePortfolio((current) => ({ ...current, enabled }))
                  }
                />
              </Flex>

              {portfolio.enabled && (
                <Flex vertical gap={10}>
                  <Flex justify="space-between" align="center" wrap gap={8}>
                    <Space size={8}>
                      <Typography.Text type="secondary">
                        现金及货基（元，可选）
                      </Typography.Text>
                      <InputNumber
                        min={0}
                        max={1_000_000_000}
                        step={1000}
                        placeholder="如 50000"
                        value={portfolio.cashBalance ?? null}
                        onChange={(val) =>
                          updatePortfolio((current) => {
                            const next: CustomTaskPortfolioInput = {
                              enabled: current.enabled,
                              holdings: current.holdings,
                            };
                            if (
                              typeof val === 'number' &&
                              Number.isFinite(val)
                            ) {
                              next.cashBalance = val;
                            }
                            return next;
                          })
                        }
                        style={{ width: 140 }}
                      />
                    </Space>
                    <Space>
                      <Button
                        size="small"
                        icon={<PlusOutlined />}
                        disabled={
                          portfolio.holdings.length >= MAX_PORTFOLIO_HOLDINGS
                        }
                        onClick={handleAddHolding}
                      >
                        添加标的 ({portfolio.holdings.length}/
                        {MAX_PORTFOLIO_HOLDINGS})
                      </Button>
                      <Button
                        size="small"
                        type="primary"
                        ghost
                        icon={<ThunderboltOutlined />}
                        loading={quoteLoading}
                        disabled={portfolio.holdings.length === 0}
                        onClick={() => void handlePreviewQuotes()}
                      >
                        试拉行情
                      </Button>
                    </Space>
                  </Flex>

                  {portfolio.holdings.length === 0 ? (
                    <Alert
                      type="info"
                      showIcon
                      title="暂无持仓标的，点击「添加标的」录入 6 位 A 股代码（如 600519、300750、510300）。"
                    />
                  ) : (
                    <Flex vertical gap={8}>
                      {portfolio.holdings.map((item, idx) => (
                        <Flex
                          key={`holding-${idx}`}
                          gap={6}
                          align="center"
                          wrap
                          style={{
                            padding: 8,
                            background: '#fafafa',
                            border: '1px solid #f0f0f0',
                            borderRadius: 6,
                          }}
                        >
                          <Input
                            value={item.code}
                            placeholder="代码 600519"
                            maxLength={16}
                            style={{ width: 112 }}
                            onChange={(e) =>
                              handleUpdateHolding(idx, {
                                code: e.target.value,
                              })
                            }
                          />
                          <Select<AShareExchange | 'AUTO'>
                            value={item.exchange ?? 'AUTO'}
                            style={{ width: 88 }}
                            options={[
                              { value: 'AUTO', label: '自动' },
                              { value: 'SH', label: '沪 SH' },
                              { value: 'SZ', label: '深 SZ' },
                              { value: 'BJ', label: '北 BJ' },
                            ]}
                            onChange={(val) =>
                              handleUpdateHolding(idx, {
                                exchange: val === 'AUTO' ? undefined : val,
                              })
                            }
                          />
                          <InputNumber
                            min={0}
                            max={1_000_000_000}
                            placeholder="股数"
                            value={item.shares ?? null}
                            style={{ width: 92 }}
                            onChange={(val) =>
                              handleUpdateHolding(idx, {
                                shares:
                                  typeof val === 'number' &&
                                  Number.isFinite(val)
                                    ? val
                                    : undefined,
                              })
                            }
                          />
                          <InputNumber
                            min={0.001}
                            max={1_000_000}
                            step={0.1}
                            placeholder="成本价"
                            value={item.costPrice ?? null}
                            style={{ width: 92 }}
                            onChange={(val) =>
                              handleUpdateHolding(idx, {
                                costPrice:
                                  typeof val === 'number' &&
                                  Number.isFinite(val)
                                    ? val
                                    : undefined,
                              })
                            }
                          />
                          <Input
                            value={item.note ?? ''}
                            placeholder="备注（如 核心底仓 / 关注批价）"
                            maxLength={120}
                            style={{ flex: '1 1 140px' }}
                            onChange={(e) =>
                              handleUpdateHolding(idx, {
                                note: e.target.value || undefined,
                              })
                            }
                          />
                          <Button
                            size="small"
                            danger
                            type="text"
                            icon={<DeleteOutlined />}
                            onClick={() => handleRemoveHolding(idx)}
                          />
                        </Flex>
                      ))}
                    </Flex>
                  )}

                  {quoteError && (
                    <Alert
                      type="error"
                      showIcon
                      title="试拉行情失败"
                      description={quoteError}
                    />
                  )}

                  {quotePreview && (
                    <Flex vertical gap={8}>
                      <Alert
                        type={
                          quotePreview.missingCodes.length > 0
                            ? 'warning'
                            : 'success'
                        }
                        showIcon
                        title={`行情获取完成（数据源：${
                          quotePreview.providersUsed.length > 0
                            ? quotePreview.providersUsed
                                .map((p) => QUOTE_PROVIDER_LABELS[p])
                                .join(' + ')
                            : '无'
                        }）`}
                        description={[
                          quotePreview.totalMarketValue !== undefined
                            ? `股票市值 ${formatCurrencyYuan(quotePreview.totalMarketValue)}`
                            : null,
                          quotePreview.totalAssetValue !== undefined
                            ? `账户总资产 ${formatCurrencyYuan(quotePreview.totalAssetValue)}`
                            : null,
                          quotePreview.totalDayPnl !== undefined
                            ? `当日盈亏 ${formatCurrencyYuan(quotePreview.totalDayPnl, true)} (${formatSignedPercent(quotePreview.totalDayPnlPercent)})`
                            : null,
                          quotePreview.totalPnl !== undefined
                            ? `累计盈亏 ${formatCurrencyYuan(quotePreview.totalPnl, true)} (${formatSignedPercent(quotePreview.totalPnlPercent)})`
                            : null,
                          quotePreview.missingCodes.length > 0
                            ? `未获取：${quotePreview.missingCodes.join(', ')}`
                            : null,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      />
                      <Table<CustomTaskPortfolioHoldingSnapshot>
                        rowKey="symbol"
                        size="small"
                        pagination={false}
                        columns={quotePreviewColumns}
                        dataSource={quotePreview.holdings}
                      />
                    </Flex>
                  )}
                </Flex>
              )}
            </Flex>
          </Card>

          <Card size="small">
            <Flex vertical gap={10}>
              <Flex justify="space-between" align="center">
                <Typography.Text strong>热榜数据源</Typography.Text>
                <Switch
                  checked={payload.inputs.hotSources.enabled}
                  checkedChildren="开启"
                  unCheckedChildren="关闭"
                  onChange={(enabled) =>
                    setPayload((prev) => ({
                      ...prev,
                      inputs: {
                        ...prev.inputs,
                        hotSources: { ...prev.inputs.hotSources, enabled },
                      },
                    }))
                  }
                />
              </Flex>
              {payload.inputs.hotSources.enabled && (
                <Flex vertical gap={10}>
                  <Select<string[]>
                    mode="multiple"
                    showSearch
                    optionFilterProp="label"
                    placeholder="选择要参考的热榜平台（最多 10 个）"
                    value={payload.inputs.hotSources.sources}
                    options={hotSourceOptions}
                    onChange={(sources) =>
                      setPayload((prev) => ({
                        ...prev,
                        inputs: {
                          ...prev.inputs,
                          hotSources: {
                            ...prev.inputs.hotSources,
                            sources: sources.slice(0, 10),
                          },
                        },
                      }))
                    }
                  />
                  <Space wrap size={16}>
                    <Space size={6}>
                      <Typography.Text type="secondary">
                        每源条数
                      </Typography.Text>
                      <InputNumber
                        min={1}
                        max={20}
                        value={payload.inputs.hotSources.topPerSource}
                        onChange={(val) =>
                          setPayload((prev) => ({
                            ...prev,
                            inputs: {
                              ...prev.inputs,
                              hotSources: {
                                ...prev.inputs.hotSources,
                                topPerSource: Number(val) || 8,
                              },
                            },
                          }))
                        }
                      />
                    </Space>
                    <Radio.Group
                      value={payload.inputs.hotSources.mode}
                      onChange={(e) =>
                        setPayload((prev) => ({
                          ...prev,
                          inputs: {
                            ...prev.inputs,
                            hotSources: {
                              ...prev.inputs.hotSources,
                              mode: e.target.value as 'live' | 'history',
                            },
                          },
                        }))
                      }
                    >
                      <Radio value="live">实时热榜</Radio>
                      <Radio value="history">历史热点</Radio>
                    </Radio.Group>
                    {payload.inputs.hotSources.mode === 'history' && (
                      <Space size={6}>
                        <Typography.Text type="secondary">回看</Typography.Text>
                        <InputNumber
                          min={1}
                          max={72}
                          value={payload.inputs.hotSources.lookbackHours}
                          onChange={(val) =>
                            setPayload((prev) => ({
                              ...prev,
                              inputs: {
                                ...prev.inputs,
                                hotSources: {
                                  ...prev.inputs.hotSources,
                                  lookbackHours: Number(val) || 24,
                                },
                              },
                            }))
                          }
                        />
                        <Typography.Text type="secondary">小时</Typography.Text>
                      </Space>
                    )}
                  </Space>
                </Flex>
              )}
            </Flex>
          </Card>

          <Card size="small">
            <Flex vertical gap={10}>
              <Flex justify="space-between" align="center">
                <Space>
                  <Typography.Text strong>联网搜索</Typography.Text>
                  {searchEnabled && !searchConfigured && (
                    <Tag color="warning">未检测到 Tavily/DeepSeek Key</Tag>
                  )}
                </Space>
                <Switch
                  checked={searchEnabled}
                  checkedChildren="开启"
                  unCheckedChildren="关闭"
                  onChange={(enabled) =>
                    setPayload((prev) => ({
                      ...prev,
                      inputs: {
                        ...prev.inputs,
                        webSearch: { ...prev.inputs.webSearch, enabled },
                      },
                    }))
                  }
                />
              </Flex>
              {searchEnabled && (
                <Flex vertical gap={10}>
                  <Radio.Group
                    value={payload.inputs.webSearch.mode}
                    onChange={(e) =>
                      setPayload((prev) => ({
                        ...prev,
                        inputs: {
                          ...prev.inputs,
                          webSearch: {
                            ...prev.inputs.webSearch,
                            mode: e.target.value as 'static' | 'ai_planned',
                          },
                        },
                      }))
                    }
                  >
                    <Radio value="ai_planned">
                      AI 自动拆词（根据上下文与指令动态生成搜索词）
                    </Radio>
                    <Radio value="static">固定关键词</Radio>
                  </Radio.Group>

                  <div>
                    <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                      {payload.inputs.webSearch.mode === 'ai_planned'
                        ? '参考关键词（可选，每行一条；AI 规划失败时自动回退到此列表）'
                        : '搜索关键词（每行一条，支持 {{today}} / {{yesterday}} 变量，最多 6 条）'}
                    </Typography.Text>
                    <Input.TextArea
                      rows={3}
                      value={queriesText}
                      placeholder="例如：AI 科技重大新闻 {{today}}"
                      onChange={(e) => setQueriesText(e.target.value)}
                      style={{ marginTop: 4 }}
                    />
                  </div>

                  <Space wrap size={16}>
                    <Space size={6}>
                      <Typography.Text type="secondary">
                        最多搜索
                      </Typography.Text>
                      <InputNumber
                        min={1}
                        max={6}
                        value={payload.inputs.webSearch.maxQueries}
                        onChange={(val) =>
                          setPayload((prev) => ({
                            ...prev,
                            inputs: {
                              ...prev.inputs,
                              webSearch: {
                                ...prev.inputs.webSearch,
                                maxQueries: Number(val) || 3,
                              },
                            },
                          }))
                        }
                      />
                      <Typography.Text type="secondary">条</Typography.Text>
                    </Space>
                    <Space size={6}>
                      <Typography.Text type="secondary">时效</Typography.Text>
                      <Select<CustomTaskSearchTimeRange>
                        value={payload.inputs.webSearch.timeRange}
                        style={{ width: 110 }}
                        options={[
                          { value: 'day', label: '近 1 天' },
                          { value: 'week', label: '近 1 周' },
                          { value: 'month', label: '近 1 月' },
                          { value: 'none', label: '不限' },
                        ]}
                        onChange={(timeRange) =>
                          setPayload((prev) => ({
                            ...prev,
                            inputs: {
                              ...prev.inputs,
                              webSearch: {
                                ...prev.inputs.webSearch,
                                timeRange,
                              },
                            },
                          }))
                        }
                      />
                    </Space>
                    <Space size={6}>
                      <Typography.Text type="secondary">引擎</Typography.Text>
                      <Select<CustomTaskSearchProvider[]>
                        mode="multiple"
                        style={{ minWidth: 180 }}
                        value={payload.inputs.webSearch.providers}
                        options={[
                          { value: 'tavily', label: 'Tavily' },
                          { value: 'deepseek', label: 'DeepSeek' },
                        ]}
                        onChange={(providers) =>
                          setPayload((prev) => ({
                            ...prev,
                            inputs: {
                              ...prev.inputs,
                              webSearch: {
                                ...prev.inputs.webSearch,
                                providers,
                              },
                            },
                          }))
                        }
                      />
                    </Space>
                  </Space>
                </Flex>
              )}
            </Flex>
          </Card>
        </Flex>

        <Divider style={{ margin: '4px 0' }} />

        <Flex vertical gap={12}>
          <Typography.Title level={5} style={{ margin: 0 }}>
            3. AI 分析指令与去重
          </Typography.Title>
          <div>
            <Typography.Text strong>分析指令（Prompt）</Typography.Text>
            <Input.TextArea
              rows={5}
              maxLength={4000}
              value={payload.ai.prompt}
              placeholder="告诉 AI 如何筛选信息、分析维度和输出格式"
              status={fieldErrors['ai.prompt'] ? 'error' : undefined}
              onChange={(e) =>
                setPayload((prev) => ({
                  ...prev,
                  ai: { ...prev.ai, prompt: e.target.value },
                }))
              }
              style={{ marginTop: 6 }}
            />
          </div>

          <Flex justify="space-between" align="center" wrap gap={12}>
            <Space wrap>
              <Switch
                checked={payload.ai.avoidRecentDuplicates}
                onChange={(avoidRecentDuplicates) =>
                  setPayload((prev) => ({
                    ...prev,
                    ai: { ...prev.ai, avoidRecentDuplicates },
                  }))
                }
              />
              <Typography.Text>
                自动参考近
                <InputNumber
                  size="small"
                  min={1}
                  max={7}
                  disabled={!payload.ai.avoidRecentDuplicates}
                  value={payload.ai.recentHistoryDays}
                  onChange={(val) =>
                    setPayload((prev) => ({
                      ...prev,
                      ai: {
                        ...prev.ai,
                        recentHistoryDays: Number(val) || 3,
                      },
                    }))
                  }
                  style={{ width: 56, marginInline: 6 }}
                />
                天已推送标题喂给 AI 避免重复推荐
              </Typography.Text>
            </Space>
            <Space wrap>
              <Switch
                checked={Boolean(payload.ai.includePreviousSummary)}
                onChange={(includePreviousSummary) =>
                  setPayload((prev) => ({
                    ...prev,
                    ai: { ...prev.ai, includePreviousSummary },
                  }))
                }
              />
              <Typography.Text>
                自动参考上期报告摘要（连续追踪持仓与事件演变，避免重复上期结论）
              </Typography.Text>
            </Space>

            <Space size={6}>
              <Typography.Text type="secondary">模型覆盖</Typography.Text>
              <Input
                value={payload.ai.model}
                maxLength={128}
                placeholder={`留空继承 (${capabilities?.providers.defaultModel ?? '全局模型'})`}
                onChange={(e) =>
                  setPayload((prev) => ({
                    ...prev,
                    ai: { ...prev.ai, model: e.target.value },
                  }))
                }
                style={{ width: 220 }}
              />
            </Space>
          </Flex>
        </Flex>

        <Divider style={{ margin: '4px 0' }} />

        <Flex vertical gap={12}>
          <Typography.Title level={5} style={{ margin: 0 }}>
            4. 多渠道推送设置
          </Typography.Title>
          <div>
            <Flex justify="space-between" align="center" wrap gap={8}>
              <Typography.Text strong>选择推送渠道（可多选）</Typography.Text>
              <a onClick={() => navigate('/settings?tab=notifications')}>
                配置与测试渠道
              </a>
            </Flex>
            <Select<CustomTaskDeliveryChannel[]>
              mode="multiple"
              value={payload.delivery.channels}
              placeholder="请至少选择一种推送渠道"
              style={{ width: '100%', marginTop: 6 }}
              options={DELIVERY_CHANNEL_OPTIONS.map((opt) => {
                const ready =
                  capabilities?.providers.channels?.[opt.value] ??
                  (opt.value === 'email'
                    ? capabilities?.providers.emailConfigured
                    : undefined);
                return {
                  value: opt.value,
                  label:
                    ready === undefined
                      ? opt.label
                      : `${opt.label}（${ready ? '已配置' : '未配置'}）`,
                };
              })}
              onChange={(channels) =>
                setPayload((prev) => ({
                  ...prev,
                  delivery: { ...prev.delivery, channels },
                }))
              }
            />
          </div>
          <div>
            <Typography.Text strong>
              推送标题模板（支持 {'{{today}}'} / {'{{title}}'}）
            </Typography.Text>
            <Input
              value={payload.delivery.emailSubject}
              maxLength={200}
              onChange={(e) =>
                setPayload((prev) => ({
                  ...prev,
                  delivery: { ...prev.delivery, emailSubject: e.target.value },
                }))
              }
              style={{ marginTop: 6 }}
            />
          </div>
          {payload.delivery.channels.includes('email') && (
            <div>
              <Typography.Text strong>
                指定收件邮箱（可选，留空继承全局 EMAIL_TO）
              </Typography.Text>
              <Input
                value={payload.delivery.emailTo}
                maxLength={512}
                placeholder="例如 user@example.com（多个用英文逗号分隔）"
                status={fieldErrors['delivery.emailTo'] ? 'error' : undefined}
                onChange={(e) =>
                  setPayload((prev) => ({
                    ...prev,
                    delivery: { ...prev.delivery, emailTo: e.target.value },
                  }))
                }
                style={{ marginTop: 6 }}
              />
              {fieldErrors['delivery.emailTo'] && (
                <Typography.Text type="danger" style={{ fontSize: 12 }}>
                  {fieldErrors['delivery.emailTo']}
                </Typography.Text>
              )}
            </div>
          )}
          <Space wrap>
            <Typography.Text strong>无参考材料时：</Typography.Text>
            <Radio.Group
              value={payload.delivery.onEmpty}
              onChange={(e) =>
                setPayload((prev) => ({
                  ...prev,
                  delivery: {
                    ...prev.delivery,
                    onEmpty: e.target.value as 'send' | 'skip',
                  },
                }))
              }
            >
              <Radio value="skip">跳过本次推送</Radio>
              <Radio value="send">仍执行分析并发送</Radio>
            </Radio.Group>
          </Space>
        </Flex>
      </Flex>
    </Drawer>
  );
}
