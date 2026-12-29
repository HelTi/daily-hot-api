import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Flex,
  Input,
  InputNumber,
  Modal,
  Radio,
  Select,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { TableColumnsType } from 'antd';
import { RobotOutlined } from '@ant-design/icons';
import type {
  CustomTaskAiAssistTradeDraft,
  CustomTaskPortfolioInput,
  CustomTaskPortfolioTradeAction,
} from '@contracts';
import { assistCustomTaskForm, describeAdminError } from '../../api/admin';
import {
  MAX_COST_PRICE_DECIMALS,
  normalizeDraftAShareSymbol,
  roundMaxDecimals,
  sanitizeDecimalInput,
} from './customTaskHelpers';
import {
  TRADE_ACTION_LABELS,
  applyPortfolioTrades,
} from './portfolioTradeHelpers';

export interface PortfolioTradeModalProps {
  open: boolean;
  portfolio: CustomTaskPortfolioInput;
  aiConfigured: boolean;
  modelOverride?: string;
  confirmText?: string;
  onClose: () => void;
  onApply: (nextPortfolio: CustomTaskPortfolioInput, summary: string) => void;
}

function getTodayYmd(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Shanghai',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
    return `${get('year')}-${get('month')}-${get('day')}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function PortfolioTradeModal({
  open,
  portfolio,
  aiConfigured,
  modelOverride,
  confirmText = '应用调仓',
  onClose,
  onApply,
}: PortfolioTradeModalProps) {
  const [mode, setMode] = useState<'ai' | 'manual'>(
    aiConfigured ? 'ai' : 'manual',
  );
  const [rawText, setRawText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiWarnings, setAiWarnings] = useState<string[]>([]);
  const [parsedTrades, setParsedTrades] = useState<
    CustomTaskAiAssistTradeDraft[]
  >([]);

  const [manualAction, setManualAction] =
    useState<CustomTaskPortfolioTradeAction>('buy');
  const [manualCode, setManualCode] = useState('');
  const [manualShares, setManualShares] = useState<number | null>(null);
  const [manualPrice, setManualPrice] = useState<number | null>(null);
  const [manualAmount, setManualAmount] = useState<number | null>(null);
  const [manualNote, setManualNote] = useState('');

  useEffect(() => {
    if (!open) return;
    setMode(aiConfigured ? 'ai' : 'manual');
    setRawText('');
    setLoading(false);
    setError(null);
    setAiWarnings([]);
    setParsedTrades([]);
    setManualAction('buy');
    setManualCode(portfolio.holdings[0]?.code ?? '');
    setManualShares(null);
    setManualPrice(null);
    setManualAmount(null);
    setManualNote('');
  }, [aiConfigured, open, portfolio.holdings]);

  const todayYmd = useMemo(() => getTodayYmd(), []);

  const manualDrafts = useMemo<CustomTaskAiAssistTradeDraft[]>(() => {
    if (mode !== 'manual') return [];
    const matched = portfolio.holdings.find(
      (h) =>
        normalizeDraftAShareSymbol(h.code, h.exchange) ===
        normalizeDraftAShareSymbol(manualCode),
    );
    const isCashOnly =
      manualAction === 'cash_in' || manualAction === 'cash_out';
    const isDividend = manualAction === 'dividend';
    return [
      {
        action: manualAction,
        ...(!isCashOnly && manualCode.trim()
          ? { code: manualCode.trim() }
          : {}),
        ...(matched?.exchange ? { exchange: matched.exchange } : {}),
        ...(matched?.name ? { name: matched.name } : {}),
        ...(!isCashOnly && !isDividend && manualShares && manualShares > 0
          ? { shares: manualShares }
          : {}),
        ...(!isCashOnly && !isDividend && manualPrice && manualPrice > 0
          ? { price: manualPrice }
          : {}),
        ...(isCashOnly || isDividend
          ? manualAmount && manualAmount > 0
            ? { amount: manualAmount }
            : {}
          : {}),
        date: todayYmd,
        ...(manualNote.trim() ? { note: manualNote.trim() } : {}),
      },
    ];
  }, [
    manualAction,
    manualAmount,
    manualCode,
    manualNote,
    manualPrice,
    manualShares,
    mode,
    portfolio.holdings,
    todayYmd,
  ]);

  const activeTrades = mode === 'ai' ? parsedTrades : manualDrafts;
  const preview = useMemo(
    () =>
      activeTrades.length > 0
        ? applyPortfolioTrades(portfolio, activeTrades, todayYmd)
        : null,
    [activeTrades, portfolio, todayYmd],
  );

  const handleParse = async () => {
    if (!rawText.trim()) {
      setError('请先输入调仓描述，例如：今天 158 卖了 200 股乐鑫科技');
      return;
    }
    setLoading(true);
    setError(null);
    setAiWarnings([]);
    try {
      const response = await assistCustomTaskForm({
        scope: 'trade',
        rawText: rawText.trim(),
        portfolio: {
          ...(portfolio.cashBalance !== undefined
            ? { cashBalance: portfolio.cashBalance }
            : {}),
          holdings: portfolio.holdings,
        },
        ...(modelOverride?.trim() ? { model: modelOverride.trim() } : {}),
      });
      if (response.scope !== 'trade') {
        throw new Error('接口返回的数据范围与预期不符');
      }
      setParsedTrades(response.trades);
      setAiWarnings(response.warnings);
    } catch (err) {
      setError(describeAdminError(err));
    } finally {
      setLoading(false);
    }
  };

  const tradeColumns: TableColumnsType<CustomTaskAiAssistTradeDraft> = [
    {
      title: '动作',
      dataIndex: 'action',
      width: 100,
      render: (action: CustomTaskPortfolioTradeAction) => (
        <Tag
          color={
            action === 'buy'
              ? 'red'
              : action === 'sell'
                ? 'green'
                : action === 'dividend'
                  ? 'gold'
                  : 'blue'
          }
        >
          {TRADE_ACTION_LABELS[action]}
        </Tag>
      ),
    },
    {
      title: '标的',
      key: 'target',
      render: (_, row) =>
        row.verifiedName || row.name || row.code || '现金账户',
    },
    {
      title: '股数',
      dataIndex: 'shares',
      width: 80,
      render: (val: number | undefined) => val ?? '—',
    },
    {
      title: '价格 / 金额',
      key: 'price',
      width: 120,
      render: (_, row) =>
        row.amount !== undefined
          ? `¥${row.amount}`
          : row.price !== undefined
            ? `¥${row.price}`
            : '—',
    },
    {
      title: '提示',
      dataIndex: 'warning',
      render: (val: string | undefined) =>
        val ? (
          <Typography.Text type="warning" style={{ fontSize: 12 }}>
            {val}
          </Typography.Text>
        ) : (
          '—'
        ),
    },
  ];

  const isCashFlow =
    manualAction === 'cash_in' ||
    manualAction === 'cash_out' ||
    manualAction === 'dividend';

  return (
    <Modal
      title="记一笔调仓（自动重算股数 / 成本价 / 现金）"
      open={open}
      width={680}
      onCancel={onClose}
      destroyOnHidden
      footer={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button
            type="primary"
            disabled={!preview || preview.appliedCount === 0}
            onClick={() => {
              if (!preview || preview.appliedCount === 0) return;
              onApply(preview.nextPortfolio, preview.summaries.join('；'));
              onClose();
            }}
          >
            {confirmText}
          </Button>
        </Space>
      }
    >
      <Flex vertical gap={12}>
        <Radio.Group
          value={mode}
          optionType="button"
          buttonStyle="solid"
          onChange={(e) => {
            setMode(e.target.value as 'ai' | 'manual');
            setError(null);
          }}
        >
          <Radio value="ai" disabled={!aiConfigured}>
            AI 一句话记账
          </Radio>
          <Radio value="manual">手动记一笔</Radio>
        </Radio.Group>

        {mode === 'ai' ? (
          <Flex vertical gap={8}>
            <Input.TextArea
              rows={3}
              maxLength={2000}
              value={rawText}
              placeholder="例如：今天 158 卖了 200 股乐鑫科技，又转入 2 万现金，茅台分红 1500 元"
              onChange={(e) => setRawText(e.target.value)}
            />
            <Flex justify="space-between" align="center">
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                AI 仅负责拆解交易意图，最终股数、摊薄成本与现金由程序精确计算。
              </Typography.Text>
              <Button
                type="primary"
                ghost
                icon={<RobotOutlined />}
                loading={loading}
                onClick={() => void handleParse()}
              >
                AI 解析交易
              </Button>
            </Flex>
            {error && (
              <Alert
                type="error"
                showIcon
                title="解析失败"
                description={error}
              />
            )}
            {aiWarnings.length > 0 && (
              <Alert
                type="warning"
                showIcon
                title="解析提示"
                description={aiWarnings.join('；')}
              />
            )}
            {parsedTrades.length > 0 && (
              <Table<CustomTaskAiAssistTradeDraft>
                rowKey={(_row, idx) => `trade-${idx}`}
                size="small"
                bordered
                pagination={false}
                columns={tradeColumns}
                dataSource={parsedTrades}
              />
            )}
          </Flex>
        ) : (
          <Flex vertical gap={10}>
            <Space wrap>
              <Select<CustomTaskPortfolioTradeAction>
                value={manualAction}
                style={{ width: 130 }}
                options={Object.entries(TRADE_ACTION_LABELS).map(
                  ([value, label]) => ({ value, label }),
                )}
                onChange={(val) => setManualAction(val)}
              />
              {manualAction !== 'cash_in' && manualAction !== 'cash_out' && (
                <Input
                  value={manualCode}
                  placeholder="代码 如 688018"
                  style={{ width: 150 }}
                  onChange={(e) => setManualCode(e.target.value)}
                />
              )}
              {isCashFlow ? (
                <InputNumber
                  min={0.01}
                  placeholder="金额(元)"
                  value={manualAmount}
                  style={{ width: 140 }}
                  onChange={(val) =>
                    setManualAmount(typeof val === 'number' ? val : null)
                  }
                />
              ) : (
                <>
                  <InputNumber
                    min={1}
                    placeholder="股数"
                    value={manualShares}
                    style={{ width: 120 }}
                    onChange={(val) =>
                      setManualShares(typeof val === 'number' ? val : null)
                    }
                  />
                  <InputNumber<number | string>
                    min={0.001}
                    max={1_000_000}
                    step={0.1}
                    placeholder="成交均价"
                    value={manualPrice}
                    formatter={(val, info) =>
                      sanitizeDecimalInput(
                        info.userTyping ? info.input : val,
                        MAX_COST_PRICE_DECIMALS,
                      )
                    }
                    parser={(raw) =>
                      sanitizeDecimalInput(raw, MAX_COST_PRICE_DECIMALS)
                    }
                    style={{ width: 120 }}
                    onChange={(val) => {
                      const parsed =
                        typeof val === 'number'
                          ? val
                          : typeof val === 'string' && val.trim()
                            ? Number(val)
                            : Number.NaN;
                      setManualPrice(
                        Number.isFinite(parsed)
                          ? roundMaxDecimals(parsed, MAX_COST_PRICE_DECIMALS)
                          : null,
                      );
                    }}
                  />
                </>
              )}
            </Space>
            <Input
              maxLength={120}
              value={manualNote}
              placeholder="备注（可选，例如：高抛减仓做 T）"
              onChange={(e) => setManualNote(e.target.value)}
            />
          </Flex>
        )}

        {preview &&
          (preview.appliedCount > 0 || preview.warnings.length > 0) && (
            <Flex vertical gap={8}>
              {preview.warnings.length > 0 && (
                <Alert
                  type="warning"
                  showIcon
                  title="核对提示"
                  description={preview.warnings.join('；')}
                />
              )}
              {preview.appliedCount > 0 && (
                <Alert
                  type="success"
                  showIcon
                  title={`将记录 ${preview.appliedCount} 笔变动`}
                  description={
                    <Flex vertical gap={4}>
                      {preview.changes.map((change, idx) => (
                        <Typography.Text key={idx} style={{ fontSize: 12 }}>
                          <strong>{change.label}</strong>：{change.before} →{' '}
                          <strong>{change.after}</strong>
                        </Typography.Text>
                      ))}
                    </Flex>
                  }
                />
              )}
            </Flex>
          )}
      </Flex>
    </Modal>
  );
}
