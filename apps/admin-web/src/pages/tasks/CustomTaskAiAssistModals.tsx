import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Button,
  Checkbox,
  Flex,
  Input,
  Modal,
  Radio,
  Space,
  Table,
  Tag,
  Typography,
} from 'antd';
import type { TableColumnsType } from 'antd';
import { BulbOutlined, RobotOutlined } from '@ant-design/icons';
import type {
  AdminCustomTaskAiAssistContextResponse,
  AdminCustomTaskAiAssistPortfolioResponse,
  AdminCustomTaskAiAssistPromptResponse,
  CustomTaskAiAssistHoldingNoteSuggestion,
  CustomTaskAiAssistPortfolioItem,
  CustomTaskPortfolioHolding,
  CustomTaskPortfolioInput,
  CustomTaskPromptStylePreset,
} from '@contracts';
import { assistCustomTaskForm, describeAdminError } from '../../api/admin';
import {
  formatCurrencyYuan,
  normalizeDraftAShareSymbol,
} from './customTaskHelpers';

interface PortfolioImportTableRow extends CustomTaskAiAssistPortfolioItem {
  rowKey: string;
}

export interface PortfolioImportAiModalProps {
  open: boolean;
  existingCount: number;
  modelOverride?: string;
  onClose: () => void;
  onApply: (data: {
    holdings: CustomTaskPortfolioHolding[];
    mode: 'append' | 'replace';
    cashBalance?: number;
  }) => void;
}

const IMPORT_STATUS_META: Record<
  CustomTaskAiAssistPortfolioItem['status'],
  { color: string; label: string }
> = {
  verified: { color: 'success', label: '已核验' },
  name_mismatch: { color: 'warning', label: '名称不符' },
  quote_missing: { color: 'default', label: '待核对' },
  invalid_code: { color: 'error', label: '代码无效' },
};

export function PortfolioImportAiModal({
  open,
  existingCount,
  modelOverride,
  onClose,
  onApply,
}: PortfolioImportAiModalProps) {
  const [rawText, setRawText] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] =
    useState<AdminCustomTaskAiAssistPortfolioResponse | null>(null);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [applyCash, setApplyCash] = useState(true);
  const [mergeMode, setMergeMode] = useState<'append' | 'replace'>('append');
  const reqSeqRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    reqSeqRef.current += 1;
    setLoading(false);
    setError(null);
    setResult(null);
    setSelectedKeys([]);
    setApplyCash(true);
    setMergeMode(existingCount > 0 ? 'append' : 'replace');
  }, [existingCount, open]);

  const rows = useMemo<PortfolioImportTableRow[]>(
    () =>
      (result?.items ?? []).map((item, idx) => ({
        ...item,
        rowKey: item.symbol || `${item.code || 'unknown'}-${idx}`,
      })),
    [result?.items],
  );

  const handleParse = async () => {
    const trimmed = rawText.trim();
    if (!trimmed) {
      setError('请先粘贴持仓文本（如备忘录、微信记录或表格内容）');
      return;
    }
    const seq = reqSeqRef.current + 1;
    reqSeqRef.current = seq;
    setLoading(true);
    setError(null);
    try {
      const response = await assistCustomTaskForm({
        scope: 'portfolio',
        rawText: trimmed,
        ...(modelOverride?.trim() ? { model: modelOverride.trim() } : {}),
      });
      if (reqSeqRef.current !== seq) return;
      if (response.scope !== 'portfolio') {
        throw new Error('接口返回的数据范围与预期不符');
      }
      setResult(response);
      setApplyCash(response.cashBalance !== undefined);
      setSelectedKeys(
        response.items
          .map((item, idx) => ({
            key: item.symbol || `${item.code || 'unknown'}-${idx}`,
            item,
          }))
          .filter(
            ({ item }) =>
              item.status === 'verified' || item.status === 'quote_missing',
          )
          .map(({ key }) => key),
      );
    } catch (err) {
      if (reqSeqRef.current !== seq) return;
      setError(describeAdminError(err));
    } finally {
      if (reqSeqRef.current === seq) {
        setLoading(false);
      }
    }
  };

  const selectedRows = useMemo(
    () => rows.filter((row) => selectedKeys.includes(row.rowKey)),
    [rows, selectedKeys],
  );

  const columns: TableColumnsType<PortfolioImportTableRow> = [
    {
      title: '代码 / 市场',
      key: 'code',
      width: 112,
      render: (_, row) => (
        <Space orientation="vertical" size={0}>
          <Typography.Text strong>{row.code || '—'}</Typography.Text>
          {row.exchange && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {row.exchange}
            </Typography.Text>
          )}
        </Space>
      ),
    },
    {
      title: '核验状态',
      dataIndex: 'status',
      width: 92,
      render: (status: CustomTaskAiAssistPortfolioItem['status']) => {
        const meta = IMPORT_STATUS_META[status];
        return <Tag color={meta.color}>{meta.label}</Tag>;
      },
    },
    {
      title: '名称 / 现价',
      key: 'name',
      width: 170,
      render: (_, row) => (
        <Space orientation="vertical" size={0}>
          <Typography.Text strong>
            {row.verifiedName || row.parsedName || '—'}
          </Typography.Text>
          {row.price !== undefined && (
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              现价 ¥{row.price}
            </Typography.Text>
          )}
          {row.warning && (
            <Typography.Text
              type={row.status === 'invalid_code' ? 'danger' : 'warning'}
              style={{ fontSize: 12 }}
            >
              {row.warning}
            </Typography.Text>
          )}
        </Space>
      ),
    },
    {
      title: '股数',
      dataIndex: 'shares',
      width: 80,
      render: (val: number | undefined) => val ?? '—',
    },
    {
      title: '成本价',
      dataIndex: 'costPrice',
      width: 86,
      render: (val: number | undefined) => (val !== undefined ? val : '—'),
    },
    {
      title: '备注',
      dataIndex: 'note',
      render: (val: string | undefined) => val || '—',
    },
  ];

  const handleConfirm = () => {
    const holdings: CustomTaskPortfolioHolding[] = selectedRows
      .filter((row) => row.status !== 'invalid_code')
      .map((row) => {
        const name = row.verifiedName || row.parsedName;
        return {
          code: row.code,
          ...(row.exchange ? { exchange: row.exchange } : {}),
          ...(name ? { name } : {}),
          ...(row.shares !== undefined ? { shares: row.shares } : {}),
          ...(row.costPrice !== undefined ? { costPrice: row.costPrice } : {}),
          ...(row.note ? { note: row.note } : {}),
        };
      });
    onApply({
      holdings,
      mode: mergeMode,
      ...(applyCash && result?.cashBalance !== undefined
        ? { cashBalance: result.cashBalance }
        : {}),
    });
    onClose();
  };

  return (
    <Modal
      title="AI 文本导入持仓"
      open={open}
      width={780}
      onCancel={onClose}
      destroyOnHidden
      footer={
        <Flex justify="space-between" align="center" wrap gap={8}>
          <Radio.Group
            value={mergeMode}
            onChange={(e) =>
              setMergeMode(e.target.value as 'append' | 'replace')
            }
          >
            <Radio value="append">追加到现有持仓（同代码自动合并）</Radio>
            <Radio value="replace">替换现有持仓</Radio>
          </Radio.Group>
          <Space>
            <Button onClick={onClose}>取消</Button>
            <Button
              type="primary"
              disabled={
                selectedRows.length === 0 &&
                !(applyCash && result?.cashBalance !== undefined)
              }
              onClick={handleConfirm}
            >
              应用所选（{selectedRows.length} 条）
            </Button>
          </Space>
        </Flex>
      }
    >
      <Flex vertical gap={12}>
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          粘贴备忘录、微信记录或券商表格文本，AI 将提取沪/深/北 A 股及场内 ETF
          持仓，并自动拉取实时行情核验股票简称。
        </Typography.Text>
        <Input.TextArea
          rows={4}
          maxLength={4000}
          value={rawText}
          placeholder={
            '例如：\n现金5万\n乐鑫科技 688018 1000股 成本165.31 核心底仓\n宁德时代 200股 成本220\n沪深300ETF 5000股'
          }
          onChange={(e) => setRawText(e.target.value)}
        />
        <Flex justify="space-between" align="center">
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            提示：名称不符项默认不勾选，请核对代码后再确认写入。
          </Typography.Text>
          <Button
            type="primary"
            ghost
            icon={<RobotOutlined />}
            loading={loading}
            onClick={() => void handleParse()}
          >
            AI 解析并核验行情
          </Button>
        </Flex>

        {error && (
          <Alert type="error" showIcon title="解析失败" description={error} />
        )}

        {result && (
          <Flex vertical gap={10}>
            {result.warnings.length > 0 && (
              <Alert
                type="warning"
                showIcon
                title="解析提示"
                description={result.warnings.join('；')}
              />
            )}
            {result.cashBalance !== undefined && (
              <Checkbox
                checked={applyCash}
                onChange={(e) => setApplyCash(e.target.checked)}
              >
                同时填入现金及货基（{formatCurrencyYuan(result.cashBalance)}）
              </Checkbox>
            )}
            {rows.length === 0 ? (
              <Alert
                type="info"
                showIcon
                title="未从文本中识别到可导入的 A 股持仓标的"
              />
            ) : (
              <Table<PortfolioImportTableRow>
                rowKey="rowKey"
                size="small"
                bordered
                pagination={false}
                scroll={{ x: 660 }}
                columns={columns}
                dataSource={rows}
                rowSelection={{
                  selectedRowKeys: selectedKeys,
                  onChange: (keys) => setSelectedKeys(keys.map(String)),
                  getCheckboxProps: (row) => ({
                    disabled: row.status === 'invalid_code',
                  }),
                }}
              />
            )}
          </Flex>
        )}
      </Flex>
    </Modal>
  );
}

export interface PortfolioContextAiModalProps {
  open: boolean;
  taskName: string;
  currentPrivateContext: string;
  portfolio: CustomTaskPortfolioInput;
  modelOverride?: string;
  onClose: () => void;
  onApply: (data: {
    applyContext: boolean;
    privateContext: string;
    applyNotes: boolean;
    overwriteNotes: boolean;
    holdingNotes: CustomTaskAiAssistHoldingNoteSuggestion[];
  }) => void;
}

export function PortfolioContextAiModal({
  open,
  taskName,
  currentPrivateContext,
  portfolio,
  modelOverride,
  onClose,
  onApply,
}: PortfolioContextAiModalProps) {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] =
    useState<AdminCustomTaskAiAssistContextResponse | null>(null);
  const [draftContext, setDraftContext] = useState('');
  const [applyContext, setApplyContext] = useState(true);
  const [applyNotes, setApplyNotes] = useState(true);
  const [overwriteNotes, setOverwriteNotes] = useState(false);
  const reqSeqRef = useRef(0);

  const generate = useCallback(async () => {
    const seq = reqSeqRef.current + 1;
    reqSeqRef.current = seq;
    setLoading(true);
    setError(null);
    try {
      const response = await assistCustomTaskForm({
        scope: 'context',
        ...(taskName.trim() ? { taskName: taskName.trim() } : {}),
        ...(currentPrivateContext.trim()
          ? { privateContext: currentPrivateContext.trim() }
          : {}),
        portfolio: {
          ...(portfolio.cashBalance !== undefined
            ? { cashBalance: portfolio.cashBalance }
            : {}),
          holdings: portfolio.holdings,
        },
        ...(modelOverride?.trim() ? { model: modelOverride.trim() } : {}),
      });
      if (reqSeqRef.current !== seq) return;
      if (response.scope !== 'context') {
        throw new Error('接口返回的数据范围与预期不符');
      }
      setResult(response);
      setDraftContext(response.privateContext);
      setApplyContext(true);
      setApplyNotes(response.holdingNotes.length > 0);
    } catch (err) {
      if (reqSeqRef.current !== seq) return;
      setError(describeAdminError(err));
    } finally {
      if (reqSeqRef.current === seq) {
        setLoading(false);
      }
    }
  }, [currentPrivateContext, modelOverride, portfolio, taskName]);

  useEffect(() => {
    if (!open) return;
    setResult(null);
    setDraftContext('');
    setOverwriteNotes(false);
    void generate();
    return () => {
      reqSeqRef.current += 1;
    };
    // 仅在弹窗打开瞬间触发一次自动生成
  }, [open]);

  const existingNoteBySymbol = useMemo(() => {
    const map = new Map<string, string>();
    for (const holding of portfolio.holdings) {
      const sym = normalizeDraftAShareSymbol(holding.code, holding.exchange);
      if (sym && holding.note?.trim()) map.set(sym, holding.note.trim());
    }
    return map;
  }, [portfolio.holdings]);

  const noteColumns: TableColumnsType<CustomTaskAiAssistHoldingNoteSuggestion> =
    [
      {
        title: '标的',
        key: 'name',
        width: 120,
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
        title: '当前备注',
        key: 'current',
        width: 160,
        render: (_, row) =>
          existingNoteBySymbol.get(row.symbol) || (
            <Typography.Text type="secondary">空</Typography.Text>
          ),
      },
      {
        title: 'AI 建议备注',
        dataIndex: 'note',
      },
    ];

  return (
    <Modal
      title="AI 根据持仓生成关注点"
      open={open}
      width={720}
      onCancel={onClose}
      destroyOnHidden
      footer={
        <Flex justify="space-between" align="center" wrap gap={8}>
          <Button
            icon={<BulbOutlined />}
            loading={loading}
            onClick={() => void generate()}
          >
            重新生成
          </Button>
          <Space>
            <Button onClick={onClose}>取消</Button>
            <Button
              type="primary"
              disabled={
                loading ||
                !result ||
                (!applyContext && !applyNotes) ||
                (applyContext && !draftContext.trim() && !applyNotes)
              }
              onClick={() => {
                if (!result) return;
                onApply({
                  applyContext: applyContext && Boolean(draftContext.trim()),
                  privateContext: draftContext.trim(),
                  applyNotes: applyNotes && result.holdingNotes.length > 0,
                  overwriteNotes,
                  holdingNotes: result.holdingNotes,
                });
                onClose();
              }}
            >
              应用到表单
            </Button>
          </Space>
        </Flex>
      }
    >
      <Flex vertical gap={12}>
        {error && (
          <Alert type="error" showIcon title="生成失败" description={error} />
        )}
        {loading && !result && (
          <Alert
            type="info"
            showIcon
            title="正在结合当前持仓结构生成个人关注点与标的备注..."
          />
        )}
        {result && (
          <Flex vertical gap={14}>
            <div>
              <Checkbox
                checked={applyContext}
                onChange={(e) => setApplyContext(e.target.checked)}
              >
                <Typography.Text strong>更新个人私有上下文</Typography.Text>
              </Checkbox>
              <Input.TextArea
                rows={5}
                maxLength={8000}
                disabled={!applyContext}
                value={draftContext}
                onChange={(e) => setDraftContext(e.target.value)}
                style={{ marginTop: 6 }}
              />
            </div>

            {result.holdingNotes.length > 0 && (
              <Flex vertical gap={8}>
                <Flex justify="space-between" align="center" wrap gap={8}>
                  <Checkbox
                    checked={applyNotes}
                    onChange={(e) => setApplyNotes(e.target.checked)}
                  >
                    <Typography.Text strong>更新持仓备注</Typography.Text>
                  </Checkbox>
                  <Radio.Group
                    disabled={!applyNotes}
                    value={overwriteNotes ? 'overwrite' : 'fill_empty'}
                    onChange={(e) =>
                      setOverwriteNotes(e.target.value === 'overwrite')
                    }
                  >
                    <Radio value="fill_empty">仅补全空白备注（推荐）</Radio>
                    <Radio value="overwrite">覆盖全部备注</Radio>
                  </Radio.Group>
                </Flex>
                <Table<CustomTaskAiAssistHoldingNoteSuggestion>
                  rowKey="symbol"
                  size="small"
                  bordered
                  pagination={false}
                  columns={noteColumns}
                  dataSource={result.holdingNotes}
                />
              </Flex>
            )}
          </Flex>
        )}
      </Flex>
    </Modal>
  );
}

const PORTFOLIO_PROMPT_STYLE_OPTIONS: Array<{
  value: CustomTaskPromptStylePreset;
  label: string;
}> = [
  { value: 'fundamental', label: '稳健基本面' },
  { value: 'short_term', label: '短线异动' },
  { value: 'concise', label: '极简 300 字' },
  { value: 'risk_first', label: '风控导向' },
  { value: 'custom', label: '润色当前指令' },
];

const GENERAL_PROMPT_STYLE_OPTIONS: Array<{
  value: CustomTaskPromptStylePreset;
  label: string;
}> = [
  { value: 'deep_read', label: '深度精读' },
  { value: 'digest', label: '要点速览' },
  { value: 'concise', label: '极简 300 字' },
  { value: 'trend_insight', label: '趋势洞察' },
  { value: 'custom', label: '润色当前指令' },
];

export interface PromptCraftAiModalProps {
  open: boolean;
  taskName: string;
  currentPrompt: string;
  privateContext: string;
  hasPortfolio: boolean;
  holdingNames: string[];
  hasHotSources: boolean;
  hasWebSearch: boolean;
  includePreviousSummary: boolean;
  modelOverride?: string;
  onClose: () => void;
  onApply: (prompt: string) => void;
}

export function PromptCraftAiModal({
  open,
  taskName,
  currentPrompt,
  privateContext,
  hasPortfolio,
  holdingNames,
  hasHotSources,
  hasWebSearch,
  includePreviousSummary,
  modelOverride,
  onClose,
  onApply,
}: PromptCraftAiModalProps) {
  const styleOptions = hasPortfolio
    ? PORTFOLIO_PROMPT_STYLE_OPTIONS
    : GENERAL_PROMPT_STYLE_OPTIONS;
  const [style, setStyle] = useState<CustomTaskPromptStylePreset>(
    hasPortfolio ? 'fundamental' : 'deep_read',
  );
  const [userInstruction, setUserInstruction] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] =
    useState<AdminCustomTaskAiAssistPromptResponse | null>(null);
  const [draftPrompt, setDraftPrompt] = useState('');
  const reqSeqRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    reqSeqRef.current += 1;
    setLoading(false);
    setError(null);
    setResult(null);
    setDraftPrompt('');
    setStyle(
      currentPrompt.trim()
        ? 'custom'
        : hasPortfolio
          ? 'fundamental'
          : 'deep_read',
    );
  }, [currentPrompt, hasPortfolio, open]);

  const handleGenerate = async () => {
    const seq = reqSeqRef.current + 1;
    reqSeqRef.current = seq;
    setLoading(true);
    setError(null);
    try {
      const response = await assistCustomTaskForm({
        scope: 'prompt',
        style,
        ...(userInstruction.trim()
          ? { userInstruction: userInstruction.trim() }
          : {}),
        ...(currentPrompt.trim()
          ? { currentPrompt: currentPrompt.trim() }
          : {}),
        ...(taskName.trim() ? { taskName: taskName.trim() } : {}),
        ...(privateContext.trim()
          ? { privateContext: privateContext.trim() }
          : {}),
        hasPortfolio,
        ...(holdingNames.length > 0 ? { holdingNames } : {}),
        hasHotSources,
        hasWebSearch,
        includePreviousSummary,
        ...(modelOverride?.trim() ? { model: modelOverride.trim() } : {}),
      });
      if (reqSeqRef.current !== seq) return;
      if (response.scope !== 'prompt') {
        throw new Error('接口返回的数据范围与预期不符');
      }
      setResult(response);
      setDraftPrompt(response.prompt);
    } catch (err) {
      if (reqSeqRef.current !== seq) return;
      setError(describeAdminError(err));
    } finally {
      if (reqSeqRef.current === seq) {
        setLoading(false);
      }
    }
  };

  return (
    <Modal
      title="AI 定制分析指令"
      open={open}
      width={680}
      onCancel={onClose}
      destroyOnHidden
      footer={
        <Space>
          <Button onClick={onClose}>取消</Button>
          <Button
            type="primary"
            disabled={!draftPrompt.trim()}
            onClick={() => {
              onApply(draftPrompt.trim());
              onClose();
            }}
          >
            应用到分析指令
          </Button>
        </Space>
      }
    >
      <Flex vertical gap={12}>
        <div>
          <Typography.Text strong>
            {hasPortfolio ? '选择复盘风格' : '选择简报风格'}
          </Typography.Text>
          <div style={{ marginTop: 8 }}>
            <Radio.Group
              value={style}
              options={styleOptions}
              optionType="button"
              buttonStyle="solid"
              onChange={(e) =>
                setStyle(e.target.value as CustomTaskPromptStylePreset)
              }
            />
          </div>
        </div>

        <div>
          <Typography.Text strong>补充要求（可选）</Typography.Text>
          <Input
            maxLength={500}
            value={userInstruction}
            placeholder={
              hasPortfolio
                ? '例如：少讲宏观，重点提示个股风险与次日观察点'
                : '例如：侧重 AI 工程实践与开源进展，减少公关通稿，控制在 800 字内'
            }
            onChange={(e) => setUserInstruction(e.target.value)}
            style={{ marginTop: 6 }}
          />
        </div>

        <Flex justify="space-between" align="center" wrap gap={8}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {hasPortfolio
              ? '会自动保留「不重复输出持仓表」「严禁编造股价」等核心约束。'
              : '会自动保留「仅引用真实材料与链接」等核心约束。'}
          </Typography.Text>
          <Button
            type="primary"
            ghost
            icon={<BulbOutlined />}
            loading={loading}
            onClick={() => void handleGenerate()}
          >
            生成建议指令
          </Button>
        </Flex>

        {error && (
          <Alert type="error" showIcon title="生成失败" description={error} />
        )}

        {result && (
          <Flex vertical gap={8}>
            <Alert type="success" showIcon title={result.summary} />
            <Input.TextArea
              rows={7}
              maxLength={4000}
              value={draftPrompt}
              onChange={(e) => setDraftPrompt(e.target.value)}
            />
          </Flex>
        )}
      </Flex>
    </Modal>
  );
}
