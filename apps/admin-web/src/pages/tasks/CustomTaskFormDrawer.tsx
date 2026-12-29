import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Collapse,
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
  Tooltip,
  Typography,
} from 'antd';
import {
  BulbOutlined,
  DeleteOutlined,
  PlusOutlined,
  RobotOutlined,
  SwapOutlined,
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
import {
  PortfolioContextAiModal,
  PortfolioImportAiModal,
  PromptCraftAiModal,
} from './CustomTaskAiAssistModals';
import { PortfolioTradeModal } from './PortfolioTradeModal';
import { TRADE_ACTION_LABELS } from './portfolioTradeHelpers';
import { TaskSchedulePicker } from './TaskSchedulePicker';
import {
  COMMON_TIMEZONES,
  CUSTOM_TASK_FREQUENCIES,
  DELIVERY_CHANNEL_OPTIONS,
  MAX_COST_PRICE_DECIMALS,
  MAX_PORTFOLIO_HOLDINGS,
  MAX_WEB_SEARCH_QUERIES,
  QUOTE_PROVIDER_LABELS,
  applyPortfolioQuotePreviewNames,
  applySuggestedHoldingNotes,
  createEmptyCustomTaskPayload,
  formatCurrencyYuan,
  formatQueriesText,
  formatSignedPercent,
  isValidAShareCodeDraft,
  mergeImportedPortfolioHoldings,
  normalizePortfolioInput,
  parseQueriesText,
  patchPortfolioHolding,
  payloadFromSummary,
  resolveCustomTaskFormSections,
  roundMaxDecimals,
  sanitizeDecimalInput,
  switchCustomTaskFrequency,
  validateCustomTaskDraft,
} from './customTaskHelpers';

type PortfolioHoldingTableRow = CustomTaskPortfolioHolding & { _index: number };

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
  const [hintQueriesOpen, setHintQueriesOpen] = useState(false);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(
    null,
  );
  const [importAiOpen, setImportAiOpen] = useState(false);
  const [tradeOpen, setTradeOpen] = useState(false);
  const [contextAiOpen, setContextAiOpen] = useState(false);
  const [promptAiOpen, setPromptAiOpen] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const quoteRequestSeqRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    quoteRequestSeqRef.current += 1;
    const initial = editingTask
      ? payloadFromSummary(editingTask)
      : createEmptyCustomTaskPayload();
    setPayload(initial);
    setQueriesText(formatQueriesText(initial.inputs.webSearch.queries));
    setHintQueriesOpen(false);
    setSelectedTemplateId(null);
    setImportAiOpen(false);
    setTradeOpen(false);
    setContextAiOpen(false);
    setPromptAiOpen(false);
    setImportNotice(null);
    setSubmitError(null);
    setFieldErrors({});
    setQuoteLoading(false);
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
    quoteRequestSeqRef.current += 1;
    const cloned = structuredClone(template.payload);
    setSelectedTemplateId(template.id);
    setPayload(cloned);
    setQueriesText(formatQueriesText(cloned.inputs.webSearch.queries));
    setHintQueriesOpen(false);
    setImportNotice(null);
    setSubmitError(null);
    setFieldErrors({});
    setQuoteLoading(false);
    setQuoteError(null);
    setQuotePreview(null);
  };

  const { showPortfolio, showPrivateContext } = resolveCustomTaskFormSections({
    isCreate,
    selectedTemplateId,
    editingTask,
    payload,
  });

  const portfolio = useMemo(
    () => normalizePortfolioInput(payload.inputs.portfolio),
    [payload.inputs.portfolio],
  );

  const portfolioHoldingRows = useMemo<PortfolioHoldingTableRow[]>(
    () => portfolio.holdings.map((item, _index) => ({ ...item, _index })),
    [portfolio.holdings],
  );

  const updatePortfolio = (
    updater: (current: CustomTaskPortfolioInput) => CustomTaskPortfolioInput,
  ) => {
    quoteRequestSeqRef.current += 1;
    setPayload((prev) => ({
      ...prev,
      inputs: {
        ...prev.inputs,
        portfolio: updater(normalizePortfolioInput(prev.inputs.portfolio)),
      },
    }));
    setQuoteLoading(false);
    setQuotePreview(null);
    setQuoteError(null);
    setImportNotice(null);
  };

  const handleUpdateHolding = (
    index: number,
    patch: Partial<CustomTaskPortfolioHolding>,
  ) => {
    updatePortfolio((current) => ({
      ...current,
      holdings: current.holdings.map((item, idx) =>
        idx === index ? patchPortfolioHolding(item, patch) : item,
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

    const requestSeq = quoteRequestSeqRef.current + 1;
    quoteRequestSeqRef.current = requestSeq;
    setQuoteLoading(true);
    setQuoteError(null);
    try {
      const snapshot = await previewCustomTaskQuotes({
        holdings: portfolio.holdings.map((item) => {
          const rest = { ...item };
          delete rest.name;
          return rest;
        }),
        ...(portfolio.cashBalance !== undefined
          ? { cashBalance: portfolio.cashBalance }
          : {}),
        ...(portfolio.recentTrades && portfolio.recentTrades.length > 0
          ? { recentTrades: portfolio.recentTrades }
          : {}),
      });
      if (quoteRequestSeqRef.current !== requestSeq) return;
      setQuotePreview(snapshot);
      setPayload((prev) => {
        const currentPortfolio = normalizePortfolioInput(prev.inputs.portfolio);
        return {
          ...prev,
          inputs: {
            ...prev.inputs,
            portfolio: {
              ...currentPortfolio,
              holdings: applyPortfolioQuotePreviewNames(
                currentPortfolio.holdings,
                snapshot.holdings,
              ),
            },
          },
        };
      });
    } catch (error) {
      if (quoteRequestSeqRef.current !== requestSeq) return;
      setQuoteError(describeAdminError(error));
    } finally {
      if (quoteRequestSeqRef.current === requestSeq) {
        setQuoteLoading(false);
      }
    }
  };

  const holdingColumns: TableColumnsType<PortfolioHoldingTableRow> = [
    {
      title: '代码',
      key: 'code',
      width: 112,
      render: (_, row) => (
        <Input
          size="small"
          value={row.code}
          placeholder="如 600519"
          maxLength={16}
          onChange={(e) =>
            handleUpdateHolding(row._index, {
              code: e.target.value,
            })
          }
        />
      ),
    },
    {
      title: '名称',
      key: 'name',
      width: 112,
      render: (_, row) => {
        const displayName = row.name?.trim();
        return displayName ? (
          <Typography.Text
            strong
            ellipsis={{ tooltip: displayName }}
            style={{ maxWidth: 96 }}
          >
            {displayName}
          </Typography.Text>
        ) : (
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            试拉行情填充
          </Typography.Text>
        );
      },
    },
    {
      title: '市场',
      key: 'exchange',
      width: 86,
      render: (_, row) => (
        <Select<AShareExchange | 'AUTO'>
          size="small"
          value={row.exchange ?? 'AUTO'}
          style={{ width: '100%' }}
          options={[
            { value: 'AUTO', label: '自动' },
            { value: 'SH', label: '沪 SH' },
            { value: 'SZ', label: '深 SZ' },
            { value: 'BJ', label: '北 BJ' },
          ]}
          onChange={(val) =>
            handleUpdateHolding(row._index, {
              exchange: val === 'AUTO' ? undefined : val,
            })
          }
        />
      ),
    },
    {
      title: '持仓股数',
      key: 'shares',
      width: 100,
      render: (_, row) => (
        <InputNumber
          size="small"
          min={0}
          max={1_000_000_000}
          placeholder="可选"
          value={row.shares ?? null}
          style={{ width: '100%' }}
          onChange={(val) =>
            handleUpdateHolding(row._index, {
              shares:
                typeof val === 'number' && Number.isFinite(val)
                  ? val
                  : undefined,
            })
          }
        />
      ),
    },
    {
      title: '成本价(元)',
      key: 'costPrice',
      width: 100,
      render: (_, row) => (
        <InputNumber<number | string>
          size="small"
          min={0.001}
          max={1_000_000}
          step={0.1}
          placeholder="可选"
          value={row.costPrice ?? null}
          formatter={(val, info) =>
            sanitizeDecimalInput(
              info.userTyping ? info.input : val,
              MAX_COST_PRICE_DECIMALS,
            )
          }
          parser={(raw) => sanitizeDecimalInput(raw, MAX_COST_PRICE_DECIMALS)}
          style={{ width: '100%' }}
          onChange={(val) => {
            const parsed =
              typeof val === 'number'
                ? val
                : typeof val === 'string' && val.trim()
                  ? Number(val)
                  : Number.NaN;
            handleUpdateHolding(row._index, {
              costPrice: Number.isFinite(parsed)
                ? roundMaxDecimals(parsed, MAX_COST_PRICE_DECIMALS)
                : undefined,
            });
          }}
        />
      ),
    },
    {
      title: '观察价(止损/止盈)',
      key: 'discipline',
      width: 152,
      render: (_, row) => (
        <Space size={4}>
          <InputNumber
            size="small"
            min={0.001}
            max={1_000_000}
            step={0.1}
            placeholder="止损"
            value={row.stopLossPrice ?? null}
            style={{ width: 66 }}
            onChange={(val) =>
              handleUpdateHolding(row._index, {
                stopLossPrice:
                  typeof val === 'number' && Number.isFinite(val)
                    ? val
                    : undefined,
              })
            }
          />
          <InputNumber
            size="small"
            min={0.001}
            max={1_000_000}
            step={0.1}
            placeholder="止盈"
            value={row.takeProfitPrice ?? null}
            style={{ width: 66 }}
            onChange={(val) =>
              handleUpdateHolding(row._index, {
                takeProfitPrice:
                  typeof val === 'number' && Number.isFinite(val)
                    ? val
                    : undefined,
              })
            }
          />
        </Space>
      ),
    },
    {
      title: '备注',
      key: 'note',
      render: (_, row) => (
        <Input
          size="small"
          value={row.note ?? ''}
          placeholder="如 核心底仓 / 关注批价"
          maxLength={120}
          onChange={(e) =>
            handleUpdateHolding(row._index, {
              note: e.target.value || undefined,
            })
          }
        />
      ),
    },
    {
      title: '操作',
      key: 'action',
      width: 48,
      align: 'center',
      render: (_, row) => (
        <Button
          size="small"
          danger
          type="text"
          aria-label="删除标的"
          icon={<DeleteOutlined />}
          onClick={() => handleRemoveHolding(row._index)}
        />
      ),
    },
  ];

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
    const localError = validateCustomTaskDraft(nextPayload, {
      includePortfolioAndContext: showPortfolio || showPrivateContext,
    });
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
  const aiConfigured = Boolean(capabilities?.providers.aiConfigured);
  const aiDisabledTooltip = aiConfigured
    ? undefined
    : '请先在「配置 → 运行时配置」配置 OPENAI_API_KEY';
  const holdingNames = useMemo(
    () =>
      portfolio.holdings
        .map((item) => item.name?.trim() || item.code.trim())
        .filter(Boolean),
    [portfolio.holdings],
  );

  return (
    <Drawer
      title={isCreate ? '新建自定义定时任务' : `编辑任务 · ${editingTask.name}`}
      open={open}
      width={940}
      onClose={onClose}
      destroyOnHidden
      footer={
        <Flex justify="space-between" align="center" wrap gap={8}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            保存后可在列表点击「试跑预览」测试效果（不会发送推送）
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
              {capabilities?.templates.map((tpl) => {
                const isSelected = selectedTemplateId === tpl.id;
                return (
                  <Card
                    key={tpl.id}
                    size="small"
                    hoverable
                    onClick={() => applyTemplate(tpl)}
                    style={{
                      cursor: 'pointer',
                      ...(isSelected
                        ? {
                            borderColor: '#1677ff',
                            background: 'rgba(22, 119, 255, 0.04)',
                          }
                        : undefined),
                    }}
                  >
                    <Flex vertical gap={4}>
                      <Flex justify="space-between" align="center" gap={6}>
                        <Typography.Text strong>{tpl.name}</Typography.Text>
                        {isSelected && (
                          <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                            已选
                          </Tag>
                        )}
                      </Flex>
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                      >
                        {tpl.description}
                      </Typography.Text>
                    </Flex>
                  </Card>
                );
              })}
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
            {showPrivateContext ? '2. 数据采集与个人上下文' : '2. 数据来源'}
          </Typography.Title>
          {showPrivateContext && (
            <div>
              <Flex justify="space-between" align="center" wrap gap={8}>
                <Typography.Text strong>
                  {showPortfolio
                    ? '个人私有上下文（可选，如持仓明细 / 关注清单）'
                    : '个人私有上下文（可选，如关注方向 / 偏好约束）'}
                </Typography.Text>
                <Space size={8}>
                  {showPortfolio &&
                    portfolio.enabled &&
                    portfolio.holdings.length > 0 && (
                      <Tooltip title={aiDisabledTooltip}>
                        <span>
                          <Button
                            size="small"
                            type="link"
                            icon={<BulbOutlined />}
                            disabled={!aiConfigured}
                            onClick={() => setContextAiOpen(true)}
                            style={{ paddingInline: 4 }}
                          >
                            AI 根据持仓生成关注点
                          </Button>
                        </span>
                      </Tooltip>
                    )}
                  <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                    仅后台可见 · 永不公开
                  </Tag>
                </Space>
              </Flex>
              <Input.TextArea
                rows={4}
                maxLength={8000}
                value={payload.inputs.privateContext}
                placeholder={
                  showPortfolio
                    ? '例如：\n- 贵州茅台 (600519)：仓位 30%，长期核心底仓\n- 英伟达 (NVDA)：仓位 20%，关注 AI 算力订单与政策动态'
                    : '例如：\n- 重点关注 AI 基础设施、开源模型与开发者工具\n- 跳过融资公关通稿与纯概念营销文章'
                }
                onChange={(e) =>
                  setPayload((prev) => ({
                    ...prev,
                    inputs: { ...prev.inputs, privateContext: e.target.value },
                  }))
                }
                style={{ marginTop: 6 }}
              />
            </div>
          )}

          {showPortfolio && (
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
                      <Space size={8} wrap>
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
                                ...current,
                                enabled: current.enabled,
                                holdings: current.holdings,
                              };
                              if (
                                typeof val === 'number' &&
                                Number.isFinite(val)
                              ) {
                                next.cashBalance = val;
                              } else {
                                delete next.cashBalance;
                              }
                              return next;
                            })
                          }
                          style={{ width: 130 }}
                        />
                        <Tooltip title="开启后，定时调度在法定节假日等 A 股休市日会自动跳过推送，避免浪费额度">
                          <Space size={4}>
                            <Switch
                              size="small"
                              checked={Boolean(portfolio.skipNonTradingDays)}
                              onChange={(skipNonTradingDays) =>
                                updatePortfolio((current) => ({
                                  ...current,
                                  skipNonTradingDays,
                                }))
                              }
                            />
                            <Typography.Text
                              type="secondary"
                              style={{ fontSize: 12 }}
                            >
                              仅交易日自动执行
                            </Typography.Text>
                          </Space>
                        </Tooltip>
                      </Space>
                      <Space wrap>
                        <Button
                          size="small"
                          icon={<SwapOutlined />}
                          onClick={() => setTradeOpen(true)}
                        >
                          记一笔调仓
                        </Button>
                        <Tooltip title={aiDisabledTooltip}>
                          <span>
                            <Button
                              size="small"
                              icon={<RobotOutlined />}
                              disabled={!aiConfigured}
                              onClick={() => setImportAiOpen(true)}
                            >
                              AI 文本导入
                            </Button>
                          </span>
                        </Tooltip>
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

                    {importNotice && (
                      <Alert
                        type="warning"
                        showIcon
                        closable
                        title={importNotice}
                        onClose={() => setImportNotice(null)}
                      />
                    )}

                    {portfolio.holdings.length === 0 ? (
                      <Alert
                        type="info"
                        showIcon
                        title="暂无持仓标的，点击「添加标的」录入 6 位 A 股代码（如 600519、300750、510300）。"
                      />
                    ) : (
                      <Table<PortfolioHoldingTableRow>
                        rowKey="_index"
                        size="small"
                        bordered
                        pagination={false}
                        scroll={{ x: 880 }}
                        columns={holdingColumns}
                        dataSource={portfolioHoldingRows}
                      />
                    )}

                    {portfolio.recentTrades &&
                      portfolio.recentTrades.length > 0 && (
                        <Collapse
                          ghost
                          size="small"
                          items={[
                            {
                              key: 'recent-trades',
                              label: (
                                <Typography.Text
                                  type="secondary"
                                  style={{ fontSize: 12 }}
                                >
                                  近期调仓记录（{portfolio.recentTrades.length}{' '}
                                  条，盘后复盘自动参考）
                                </Typography.Text>
                              ),
                              children: (
                                <Flex vertical gap={4}>
                                  {portfolio.recentTrades
                                    .slice(0, 6)
                                    .map((t) => (
                                      <Typography.Text
                                        key={t.id}
                                        type="secondary"
                                        style={{ fontSize: 12 }}
                                      >
                                        [{t.date}]{' '}
                                        {TRADE_ACTION_LABELS[t.action]}{' '}
                                        {t.name || t.code || ''}
                                        {t.shares !== undefined
                                          ? ` ${t.shares}股`
                                          : ''}
                                        {t.price !== undefined
                                          ? ` @¥${t.price}`
                                          : ''}
                                        {t.amount !== undefined
                                          ? ` ¥${t.amount}`
                                          : ''}
                                        {t.note ? `（${t.note}）` : ''}
                                      </Typography.Text>
                                    ))}
                                  <div>
                                    <Button
                                      size="small"
                                      type="link"
                                      danger
                                      style={{ padding: 0, height: 'auto' }}
                                      onClick={() =>
                                        updatePortfolio((current) => {
                                          const next = { ...current };
                                          delete next.recentTrades;
                                          return next;
                                        })
                                      }
                                    >
                                      清空调仓记录
                                    </Button>
                                  </div>
                                </Flex>
                              ),
                            },
                          ]}
                        />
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
                        {quotePreview.disciplineAlerts &&
                          quotePreview.disciplineAlerts.length > 0 && (
                            <Alert
                              type="error"
                              showIcon
                              title="触发持仓观察位纪律预警"
                              description={quotePreview.disciplineAlerts
                                .map((a) => a.message)
                                .join('；')}
                            />
                          )}
                        {quotePreview.benchmarks &&
                          quotePreview.benchmarks.length > 0 && (
                            <Space wrap size={6}>
                              <Typography.Text
                                type="secondary"
                                style={{ fontSize: 12 }}
                              >
                                大盘基准：
                              </Typography.Text>
                              {quotePreview.benchmarks.map((b) => (
                                <Tag
                                  key={b.symbol}
                                  color={
                                    b.changePercent === undefined ||
                                    b.changePercent === 0
                                      ? 'default'
                                      : b.changePercent > 0
                                        ? 'red'
                                        : 'green'
                                  }
                                >
                                  {b.name}{' '}
                                  {formatSignedPercent(b.changePercent)}
                                </Tag>
                              ))}
                              {quotePreview.excessDayReturnVsHs300 !==
                                undefined && (
                                <Tag color="blue">
                                  相对沪深300{' '}
                                  {formatSignedPercent(
                                    quotePreview.excessDayReturnVsHs300,
                                  )}
                                </Tag>
                              )}
                            </Space>
                          )}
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
          )}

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

                  {payload.inputs.webSearch.mode === 'ai_planned' ? (
                    <Flex vertical gap={4}>
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                      >
                        {showPortfolio
                          ? '执行前 AI 会自动结合持仓标的、个人上下文、分析指令与上期摘要生成搜索词，通常无需手动填写。'
                          : '执行前 AI 会自动结合热榜内容、分析指令与历史记忆动态生成搜索词，通常无需手动填写。'}
                      </Typography.Text>
                      <Collapse
                        ghost
                        size="small"
                        activeKey={
                          hintQueriesOpen ||
                          Boolean(fieldErrors['inputs.webSearch.queries'])
                            ? ['hint-queries']
                            : []
                        }
                        onChange={(keys) =>
                          setHintQueriesOpen(
                            Array.isArray(keys)
                              ? keys.includes('hint-queries')
                              : keys === 'hint-queries',
                          )
                        }
                        items={[
                          {
                            key: 'hint-queries',
                            label: (() => {
                              const hintCount =
                                parseQueriesText(queriesText).length;
                              return (
                                <Typography.Text
                                  type="secondary"
                                  style={{ fontSize: 12 }}
                                >
                                  {hintCount > 0
                                    ? `参考关键词 / 兜底词（可选，已填 ${hintCount} 条）`
                                    : '高级可选：补充参考关键词 / 兜底词（默认留空即可）'}
                                </Typography.Text>
                              );
                            })(),
                            styles: {
                              header: { padding: '2px 0' },
                              body: { padding: '4px 0 0' },
                            },
                            children: (
                              <div>
                                <Typography.Text
                                  type="secondary"
                                  style={{ fontSize: 12 }}
                                >
                                  每行一条（最多 {MAX_WEB_SEARCH_QUERIES}{' '}
                                  条，支持 {'{{today}}'} / {'{{yesterday}}'}
                                  ）。用于提示额外关注方向，并在 AI
                                  拆词失败时自动兜底。
                                </Typography.Text>
                                <Input.TextArea
                                  rows={2}
                                  value={queriesText}
                                  status={
                                    fieldErrors['inputs.webSearch.queries']
                                      ? 'error'
                                      : undefined
                                  }
                                  placeholder={
                                    portfolio.enabled
                                      ? '可选，例如：半导体行业最新动态 {{today}}'
                                      : '可选，例如：AI 科技重大新闻 {{today}}'
                                  }
                                  onChange={(e) =>
                                    setQueriesText(e.target.value)
                                  }
                                  style={{ marginTop: 4 }}
                                />
                                {fieldErrors['inputs.webSearch.queries'] && (
                                  <Typography.Text
                                    type="danger"
                                    style={{ fontSize: 12 }}
                                  >
                                    {fieldErrors['inputs.webSearch.queries']}
                                  </Typography.Text>
                                )}
                              </div>
                            ),
                          },
                        ]}
                      />
                    </Flex>
                  ) : (
                    <div>
                      <Typography.Text
                        type="secondary"
                        style={{ fontSize: 12 }}
                      >
                        搜索关键词（每行一条，支持 {'{{today}}'} /{' '}
                        {'{{yesterday}}'} 变量，最多 {MAX_WEB_SEARCH_QUERIES}{' '}
                        条）
                      </Typography.Text>
                      <Input.TextArea
                        rows={3}
                        value={queriesText}
                        status={
                          fieldErrors['inputs.webSearch.queries']
                            ? 'error'
                            : undefined
                        }
                        placeholder="例如：AI 科技重大新闻 {{today}}"
                        onChange={(e) => setQueriesText(e.target.value)}
                        style={{ marginTop: 4 }}
                      />
                      {fieldErrors['inputs.webSearch.queries'] && (
                        <Typography.Text type="danger" style={{ fontSize: 12 }}>
                          {fieldErrors['inputs.webSearch.queries']}
                        </Typography.Text>
                      )}
                    </div>
                  )}

                  <Space wrap size={16}>
                    <Space size={6}>
                      <Typography.Text type="secondary">
                        最多搜索
                      </Typography.Text>
                      <InputNumber
                        min={1}
                        max={MAX_WEB_SEARCH_QUERIES}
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
            <Flex justify="space-between" align="center" wrap gap={8}>
              <Typography.Text strong>分析指令（Prompt）</Typography.Text>
              <Tooltip title={aiDisabledTooltip}>
                <span>
                  <Button
                    size="small"
                    type="link"
                    icon={<BulbOutlined />}
                    disabled={!aiConfigured}
                    onClick={() => setPromptAiOpen(true)}
                    style={{ paddingInline: 4 }}
                  >
                    AI 定制指令
                  </Button>
                </span>
              </Tooltip>
            </Flex>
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
                {showPortfolio
                  ? '自动参考上期报告摘要（连续追踪持仓与事件演变，避免重复上期结论）'
                  : '自动参考上期报告摘要（连续追踪事件与主题演变，避免重复上期结论）'}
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

      <PortfolioImportAiModal
        open={importAiOpen}
        existingCount={portfolio.holdings.length}
        modelOverride={payload.ai.model}
        onClose={() => setImportAiOpen(false)}
        onApply={({ holdings, mode, cashBalance }) => {
          let truncatedCount = 0;
          updatePortfolio((current) => {
            const merged = mergeImportedPortfolioHoldings(
              current.holdings,
              holdings,
              mode,
            );
            truncatedCount = merged.truncatedCount;
            const next: CustomTaskPortfolioInput = {
              ...current,
              enabled: true,
              holdings: merged.holdings,
            };
            const resolvedCash =
              cashBalance !== undefined ? cashBalance : current.cashBalance;
            if (resolvedCash !== undefined) {
              next.cashBalance = resolvedCash;
            }
            return next;
          });
          if (truncatedCount > 0) {
            setImportNotice(
              `最多支持 ${MAX_PORTFOLIO_HOLDINGS} 个持仓标的，已截断超出部分的 ${truncatedCount} 条记录。`,
            );
          }
        }}
      />

      <PortfolioContextAiModal
        open={contextAiOpen}
        taskName={payload.name}
        currentPrivateContext={payload.inputs.privateContext}
        portfolio={portfolio}
        modelOverride={payload.ai.model}
        onClose={() => setContextAiOpen(false)}
        onApply={({
          applyContext,
          privateContext,
          applyNotes,
          overwriteNotes,
          holdingNotes,
        }) => {
          setPayload((prev) => {
            const currentPortfolio = normalizePortfolioInput(
              prev.inputs.portfolio,
            );
            return {
              ...prev,
              inputs: {
                ...prev.inputs,
                ...(applyContext ? { privateContext } : {}),
                ...(applyNotes
                  ? {
                      portfolio: {
                        ...currentPortfolio,
                        holdings: applySuggestedHoldingNotes(
                          currentPortfolio.holdings,
                          holdingNotes,
                          overwriteNotes,
                        ),
                      },
                    }
                  : {}),
              },
            };
          });
        }}
      />

      <PortfolioTradeModal
        open={tradeOpen}
        portfolio={portfolio}
        aiConfigured={aiConfigured}
        modelOverride={payload.ai.model}
        onClose={() => setTradeOpen(false)}
        onApply={(nextPortfolio, summary) => {
          updatePortfolio(() => ({ ...nextPortfolio, enabled: true }));
          if (summary) {
            setImportNotice(
              `已应用调仓（记得点击底部「保存修改」）：${summary}`,
            );
          }
        }}
      />

      <PromptCraftAiModal
        open={promptAiOpen}
        taskName={payload.name}
        currentPrompt={payload.ai.prompt}
        privateContext={showPrivateContext ? payload.inputs.privateContext : ''}
        hasPortfolio={showPortfolio && portfolio.enabled}
        holdingNames={showPortfolio && portfolio.enabled ? holdingNames : []}
        hasHotSources={payload.inputs.hotSources.enabled}
        hasWebSearch={payload.inputs.webSearch.enabled}
        includePreviousSummary={Boolean(payload.ai.includePreviousSummary)}
        modelOverride={payload.ai.model}
        onClose={() => setPromptAiOpen(false)}
        onApply={(prompt) =>
          setPayload((prev) => ({
            ...prev,
            ai: { ...prev.ai, prompt },
          }))
        }
      />
    </Drawer>
  );
}
