import { useEffect, useMemo, useState } from 'react';
import {
  AimOutlined,
  CheckOutlined,
  CopyOutlined,
  ExclamationCircleOutlined,
  PlayCircleOutlined,
  RobotOutlined,
} from '@ant-design/icons';
import {
  Alert,
  App as AntdApp,
  Button,
  Card,
  Descriptions,
  Empty,
  Input,
  Space,
  Tabs,
  Tag,
  Typography,
} from 'antd';
import type {
  AdminWorkflowDetail,
  AdminWorkflowPreviewItem,
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowNodeCapabilityInfo,
  WorkflowSpecV1,
} from '@contracts';
import {
  compileWorkflowDraft,
  describeAdminError,
} from '../../../../api/admin';
import {
  DIAGNOSTIC_STATUS_META,
  formatInTimezone,
  formatNodeKind,
  formatRunState,
} from '../../utils/workflowLabels';
import { WorkflowReaderPreview } from '../WorkflowReaderPreview';
import { WorkflowPreviewNodeData } from './WorkflowPreviewNodeData';

/** 当画布存在待修复草稿或未生效改动时，正式运行确认弹窗使用的统一提示语。 */
export const DRAFT_PENDING_FORMAL_RUN_WARNING =
  '当前画布存在未保存修改或待修复草稿。本次正式运行将使用已发布版本，不包含画布未生效修改。';

export interface WorkflowPreviewPanelProps {
  workflowId: string;
  server: AdminWorkflowDetail | null;
  draft: WorkflowEditorDraft;
  layout: WorkflowEditorLayout | null;
  capabilities: readonly WorkflowNodeCapabilityInfo[];
  hotSourceTitleMap: ReadonlyMap<string, string>;
  preview: AdminWorkflowPreviewItem | null;
  isPreviewStale: boolean;
  previewRunning?: boolean;
  animateNodeStatuses: boolean;
  onTriggerLivePreview?: () => void;
  onApplyCompiledSuggestion: (spec: WorkflowSpecV1) => void;
  onApplyScheduleSuggestion?: (
    plan: Record<string, unknown>,
    timezone: string,
  ) => void;
  onLocateNode?: (nodeId: string) => void;
}

interface CompileResultState {
  summary: string;
  spec: WorkflowSpecV1 | null;
  draftHash: string;
  issues: Array<{ path: string; code: string; message: string }>;
  scheduleSuggestion?: {
    plan: Record<string, unknown>;
    timezone: string;
  } | null;
}

export function WorkflowPreviewPanel({
  workflowId,
  server,
  draft,
  layout,
  capabilities,
  hotSourceTitleMap,
  preview,
  isPreviewStale,
  previewRunning = false,
  animateNodeStatuses,
  onTriggerLivePreview,
  onApplyCompiledSuggestion,
  onApplyScheduleSuggestion,
  onLocateNode,
}: WorkflowPreviewPanelProps) {
  const [activeTab, setActiveTab] = useState('nodes');
  useEffect(() => {
    if (previewRunning) setActiveTab('nodes');
  }, [previewRunning]);
  const { message } = AntdApp.useApp();
  const [instruction, setInstruction] = useState('');
  const [compiling, setCompiling] = useState(false);
  const [compileResult, setCompileResult] = useState<CompileResultState | null>(
    null,
  );

  const nodeDisplayNameMap = useMemo(() => {
    const capMap = new Map(
      capabilities.map((cap) => [cap.kind as string, cap.label]),
    );
    const map = new Map<string, string>();
    for (const node of draft.nodes) {
      map.set(
        node.id,
        layout?.nodes?.[node.id]?.displayName ||
          capMap.get(node.kind) ||
          node.kind,
      );
    }
    return map;
  }, [capabilities, draft.nodes, layout]);

  const compiledDiffSummary = useMemo(() => {
    if (!compileResult?.spec) return null;
    const currentIds = new Set(draft.nodes.map((n) => n.id));
    const nextIds = new Set(compileResult.spec.nodes.map((n) => n.id));
    const added = compileResult.spec.nodes
      .filter((n) => !currentIds.has(n.id))
      .map((n) => `${formatNodeKind(n.kind)}（#${n.id}）`);
    const removed = draft.nodes
      .filter((n) => !nextIds.has(n.id))
      .map((n) => `${nodeDisplayNameMap.get(n.id) ?? n.id}（#${n.id}）`);
    const keptCount = compileResult.spec.nodes.filter((n) =>
      currentIds.has(n.id),
    ).length;
    return { added, removed, keptCount };
  }, [compileResult, draft.nodes, nodeDisplayNameMap]);

  const handleCopyPayload = async () => {
    if (!preview) return;
    try {
      await navigator.clipboard.writeText(
        JSON.stringify(preview.payload, null, 2),
      );
      message.success('已复制返回 JSON');
    } catch {
      message.warning('当前浏览器不支持自动复制，请手动选择复制');
    }
  };

  const handleCompileSuggestion = async () => {
    if (!server || !instruction.trim()) return;
    setCompiling(true);
    try {
      const res = await compileWorkflowDraft(workflowId, {
        instruction: instruction.trim(),
        baseRevision: server.editRevision,
        baseEditorRevision: server.editorRevision,
      });
      setCompileResult({
        summary: res.summary,
        spec: res.spec,
        draftHash: res.draftHash,
        issues: res.issues,
        scheduleSuggestion: res.scheduleSuggestion,
      });
    } catch (error) {
      message.error(describeAdminError(error));
    } finally {
      setCompiling(false);
    }
  };

  const timezone = server?.timezone ?? 'Asia/Shanghai';

  const previewTabs = [
    {
      key: 'nodes',
      label: '节点数据',
      children: (
        <WorkflowPreviewNodeData
          key={preview?.previewId ?? 'waiting'}
          workflowId={workflowId}
          preview={preview}
          previewRunning={previewRunning}
          animateNodeStatuses={animateNodeStatuses}
          nodeDisplayNames={nodeDisplayNameMap}
          onLocateNode={onLocateNode}
        />
      ),
    },
    {
      key: 'reader',
      label: '简报预览',
      children: !preview ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={previewRunning ? '正在等待试跑结果' : '尚无试跑记录'}
        />
      ) : preview.state === 'failed' ? (
        <Alert
          type="error"
          showIcon
          message={`试跑失败（${preview.errorCode ?? 'error'}）`}
          description={preview.errorMessage ?? '请结合来源诊断与校验问题排查'}
        />
      ) : (
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          {preview.readerPreviewUnavailableReason ? (
            <Alert
              type="info"
              showIcon
              message="阅读卡片暂不可用"
              description={preview.readerPreviewUnavailableReason}
            />
          ) : null}
          <WorkflowReaderPreview
            readerView={preview.readerPreview}
            provenance={preview.provenance}
            evidenceMap={preview.evidenceMap}
            diagnostics={preview.diagnostics}
            diff={preview.diff}
            payload={preview.payload}
            timezone={timezone}
            sourceTitleMap={hotSourceTitleMap}
          />
        </Space>
      ),
    },
    {
      key: 'json',
      label: '返回数据',
      children: !preview ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description="暂无返回数据"
        />
      ) : (
        <Space direction="vertical" size={8} style={{ width: '100%' }}>
          <Space>
            <Button
              size="small"
              icon={<CopyOutlined />}
              onClick={() => void handleCopyPayload()}
            >
              复制 JSON
            </Button>
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              快照模型：{preview.usedModel ?? '未使用 AI / 未记录'}
            </Typography.Text>
          </Space>
          <pre className="wf-preview-json-pre">
            {JSON.stringify(preview.payload, null, 2)}
          </pre>
        </Space>
      ),
    },
    {
      key: 'diagnostics',
      label: `来源诊断${preview?.diagnostics?.length ? ` (${preview.diagnostics.length})` : ''}`,
      children:
        !preview || preview.diagnostics.length === 0 ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="暂无节点诊断数据"
          />
        ) : (
          <div className="wf-diag-grid">
            {preview.diagnostics.map((diag, idx) => {
              const meta = DIAGNOSTIC_STATUS_META[diag.status] ?? {
                label: diag.status,
                color: 'default',
              };
              return (
                <Card key={`${diag.nodeId}-${idx}`} size="small">
                  <Space
                    style={{ width: '100%', justifyContent: 'space-between' }}
                  >
                    <Space size={6}>
                      <Typography.Text strong>
                        {nodeDisplayNameMap.get(diag.nodeId) ??
                          formatNodeKind(diag.kind)}
                      </Typography.Text>
                      <Typography.Text code style={{ fontSize: 11 }}>
                        #{diag.nodeId}
                      </Typography.Text>
                    </Space>
                    {onLocateNode ? (
                      <Button
                        size="small"
                        type="link"
                        icon={<AimOutlined />}
                        onClick={() => onLocateNode(diag.nodeId)}
                      >
                        定位
                      </Button>
                    ) : null}
                  </Space>
                  <Space wrap size={6} style={{ marginTop: 6 }}>
                    <Tag color={meta.color}>{meta.label}</Tag>
                    {diag.candidateCount !== undefined ? (
                      <Tag>候选 {diag.candidateCount} 条</Tag>
                    ) : null}
                    {diag.checkedCount !== undefined ? (
                      <Tag>核验 {diag.checkedCount} 条</Tag>
                    ) : null}
                    {diag.truncatedCount !== undefined &&
                    diag.truncatedCount > 0 ? (
                      <Tag color="orange">截断 {diag.truncatedCount} 条</Tag>
                    ) : null}
                  </Space>
                  {diag.detail ? (
                    <Typography.Text
                      type="secondary"
                      style={{ display: 'block', fontSize: 12, marginTop: 6 }}
                    >
                      {diag.detail}
                    </Typography.Text>
                  ) : null}
                </Card>
              );
            })}
          </div>
        ),
    },
    {
      key: 'evidence',
      label: `证据快照${preview?.evidenceMap ? ` (${Object.keys(preview.evidenceMap).length})` : ''}`,
      children:
        !preview || !preview.evidenceMap ? (
          <Empty
            image={Empty.PRESENTED_IMAGE_SIMPLE}
            description="暂无证据快照"
          />
        ) : (
          <Space direction="vertical" size={8} style={{ width: '100%' }}>
            <Descriptions size="small" column={2} bordered>
              <Descriptions.Item label="快照 ID">
                {preview.snapshotId ?? '—'}
              </Descriptions.Item>
              <Descriptions.Item label="固化窗口">
                {preview.windowStart
                  ? `${formatInTimezone(preview.windowStart, timezone)} ~ ${formatInTimezone(preview.asOf, timezone)}`
                  : '—'}
              </Descriptions.Item>
            </Descriptions>
            <div className="wf-evidence-list">
              {Object.values(preview.evidenceMap).map((item) => (
                <div key={item.ref} className="wf-evidence-item">
                  <Space wrap size={6}>
                    <Tag color="blue">{item.ref}</Tag>
                    <Tag>{item.sourceName ?? item.source}</Tag>
                    <Typography.Text strong>{item.title}</Typography.Text>
                  </Space>
                  {item.excerpt ? (
                    <Typography.Text
                      type="secondary"
                      style={{ display: 'block', fontSize: 12, marginTop: 4 }}
                    >
                      {item.excerpt}
                    </Typography.Text>
                  ) : null}
                  <div className="wf-evidence-meta">
                    <span>
                      发布：{formatInTimezone(item.publishedAt, timezone)}
                    </span>
                    <span>
                      收录：{formatInTimezone(item.observedAt, timezone)}
                    </span>
                    {item.canonicalUrl.startsWith('http://') ||
                    item.canonicalUrl.startsWith('https://') ? (
                      <a
                        href={item.canonicalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        查看出处 ↗
                      </a>
                    ) : null}
                  </div>
                </div>
              ))}
            </div>
          </Space>
        ),
    },
    {
      key: 'ai-compile',
      label: (
        <Space size={4}>
          <RobotOutlined />
          <span>AI 辅助修改</span>
        </Space>
      ),
      children: (
        <Space direction="vertical" size={10} style={{ width: '100%' }}>
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            用自然语言描述流程修改要求（例如：“增加 36氪
            热榜来源，并将最终输出调整为前 6
            条”）。生成建议不会自动改写画布或执行计划，需你确认后作为一次编辑事务应用。
          </Typography.Text>
          <Space.Compact style={{ width: '100%' }}>
            <Input
              placeholder="描述你想如何调整当前工作流…"
              value={instruction}
              disabled={!server || compiling}
              onChange={(event) => setInstruction(event.target.value)}
              onPressEnter={() => void handleCompileSuggestion()}
            />
            <Button
              type="primary"
              icon={<RobotOutlined />}
              loading={compiling}
              disabled={!server || !instruction.trim()}
              onClick={() => void handleCompileSuggestion()}
            >
              生成修改建议
            </Button>
          </Space.Compact>

          {compileResult ? (
            <Card size="small" title="AI 修改建议预览">
              <Space direction="vertical" size={8} style={{ width: '100%' }}>
                <Typography.Text>{compileResult.summary}</Typography.Text>
                {compiledDiffSummary ? (
                  <Space wrap size={6}>
                    <Tag color="green">
                      保留/更新 {compiledDiffSummary.keptCount} 个节点
                    </Tag>
                    {compiledDiffSummary.added.length > 0 ? (
                      <Tag color="blue">
                        新增：{compiledDiffSummary.added.join('、')}
                      </Tag>
                    ) : null}
                    {compiledDiffSummary.removed.length > 0 ? (
                      <Tag color="red">
                        移除：{compiledDiffSummary.removed.join('、')}
                      </Tag>
                    ) : null}
                  </Space>
                ) : null}
                {compileResult.issues.length > 0 ? (
                  <Alert
                    type="warning"
                    showIcon
                    message="编译建议仍包含以下待确认问题"
                    description={
                      <ul className="wf-inspector-issue-list">
                        {compileResult.issues.map((item, idx) => (
                          <li key={`${item.code}-${idx}`}>
                            {item.path}：{item.message}
                          </li>
                        ))}
                      </ul>
                    }
                  />
                ) : null}
                {compileResult.scheduleSuggestion ? (
                  <Alert
                    type="info"
                    showIcon
                    message="AI 附带了执行计划建议（不会随画布自动覆盖）"
                    description={
                      onApplyScheduleSuggestion ? (
                        <Button
                          size="small"
                          onClick={() =>
                            onApplyScheduleSuggestion(
                              compileResult.scheduleSuggestion!.plan,
                              compileResult.scheduleSuggestion!.timezone,
                            )
                          }
                        >
                          显式采用此执行计划建议
                        </Button>
                      ) : null
                    }
                  />
                ) : null}
                <Space>
                  <Button
                    type="primary"
                    size="small"
                    icon={<CheckOutlined />}
                    disabled={!compileResult.spec}
                    onClick={() => {
                      if (!compileResult.spec) return;
                      onApplyCompiledSuggestion(compileResult.spec);
                      setCompileResult(null);
                      setInstruction('');
                      message.success(
                        '已将建议应用到画布（按 Ctrl/Cmd+Z 可一步撤销）',
                      );
                    }}
                  >
                    确认并应用到画布
                  </Button>
                  <Button size="small" onClick={() => setCompileResult(null)}>
                    取消建议
                  </Button>
                </Space>
              </Space>
            </Card>
          ) : null}
        </Space>
      ),
    },
  ];

  return (
    <div className="wf-preview-panel">
      <div className="wf-preview-meta-bar">
        <Space wrap size={8}>
          {preview && (
            <>
              <Tag color="blue">试跑 {preview.previewId.slice(-8)}</Tag>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                定义摘要：<code>{preview.draftHash.slice(0, 12)}</code>
              </Typography.Text>
              <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                状态：{formatRunState(preview.state)}
              </Typography.Text>
            </>
          )}
          {previewRunning && <Tag color="processing">试跑进行中</Tag>}
        </Space>
        {onTriggerLivePreview ? (
          <Button
            size="small"
            type="primary"
            ghost
            icon={<PlayCircleOutlined />}
            loading={previewRunning}
            onClick={onTriggerLivePreview}
          >
            {preview ? '重新实时试跑' : '立即测试运行'}
          </Button>
        ) : null}
      </div>

      {preview && isPreviewStale ? (
        <Alert
          type="warning"
          showIcon
          icon={<ExclamationCircleOutlined />}
          style={{ marginBottom: 10 }}
          message="当前试跑结果对应较早版本"
          description="画布业务内容已调整或存在待修复草稿；保存并通过校验后重新测试运行即可刷新为最新版本（仅拖动节点位置不会使试跑过期）。"
        />
      ) : null}

      <Tabs
        size="small"
        items={previewTabs}
        activeKey={activeTab}
        onChange={setActiveTab}
      />
    </div>
  );
}
