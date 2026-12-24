import { Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { WorkflowEvidenceRepository } from '../../database/repositories/workflow-evidence.repository';
import type { WorkflowSourceDiagnostic } from '../../database/schemas/workflow-evidence.schema';
import type {
  WorkflowCoverageStatus,
  WorkflowPartialReason,
  WorkflowRunOutcome,
  WorkflowRunUsage,
} from '../../database/schemas/workflow-result.schema';
import type { WorkflowDailyLimits } from '../../database/schemas/workflow.schema';
import type { FetchResult } from '../../scheduler/tasks/fetch-hot-data.task';
import type { SearchProviderName } from '../../daily-brief/interfaces/search-provider.interface';
import { HotHistoryConnector } from '../connectors/hot-history.connector';
import { OfficialReadConnector } from '../connectors/official-read.connector';
import { WorkflowSearchConnector } from '../connectors/search.connector';
import {
  isUrlAllowedByPrefixes,
  normalizeCanonicalUrl,
} from '../connectors/url-normalizer';
import {
  type CompiledWorkflowSpec,
  WORKFLOW_HARD_LIMITS,
  WORKFLOW_OUTPUT_NODE_ID,
  compileWorkflowSpec,
  evidenceItemsToRows,
  projectOutput,
  sha256Canonical,
} from '../definition';
import type {
  WorkflowEvidenceItem,
  WorkflowExtractFieldsMap,
  WorkflowExtractedRow,
  WorkflowSpecV1,
  WorkflowStepArtifact,
} from '../workflow.types';
import {
  WorkflowRuntimeModelSnapshot,
  WorkflowsConfigService,
} from '../workflows.config';
import { AiWorkflowClient, WorkflowAiOutputError } from './ai-workflow.client';
import { QuotaLedgerService, RunBudgetTracker } from './quota-ledger.service';
import {
  resolveSearchQueryTemplates,
  resolveSearchTimeRange,
  resolveWorkflowTimezone,
  type WorkflowSearchTimeRange,
} from './time-context';
import type { WorkflowPreviewTraceRecorder } from './workflow-preview-trace';

export interface ExecuteWorkflowInput {
  workflowId: string;
  runId: string;
  attemptSeq: number;
  spec: WorkflowSpecV1;
  windowStart: Date;
  asOf: Date;
  timezone?: string;
  dailyLimits: WorkflowDailyLimits;
  /** 可选：来自已发布版本固化的来源策略前缀，运行时与当前服务端授权取交集。 */
  pinnedOfficialPrefixes?: Record<string, string[]>;
  /** 可选：已有快照时可从快照直接恢复下游提取（跳过采集）。 */
  resumeSnapshotId?: string | null;
  saveEvidenceSnapshot?: boolean;
  bypassSearchCache?: boolean;
  signal?: AbortSignal;
  now?: () => Date;
  modelSnapshot?: WorkflowRuntimeModelSnapshot;
  trace?: WorkflowPreviewTraceRecorder;
}

export interface ExecuteWorkflowResult {
  state: 'success' | 'failed';
  outcome: WorkflowRunOutcome | null;
  coverage: WorkflowCoverageStatus | null;
  partialReasons: WorkflowPartialReason[];
  checkedSourceNames: string[];
  validItemCount: number;
  payload: unknown;
  payloadHash: string | null;
  provenance: Record<string, string[]> | null;
  snapshotId: string | null;
  observedThrough: Date | null;
  usage: WorkflowRunUsage;
  diagnostics: WorkflowSourceDiagnostic[];
  errorCode: string | null;
  errorMessage: string | null;
  model?: string;
}

export interface JsonDiffEntry {
  path: string;
  before: unknown;
  after: unknown;
}

export type ReplayWorkflowResult =
  | {
      ok: true;
      execution: ExecuteWorkflowResult;
      diff: JsonDiffEntry[];
    }
  | {
      ok: false;
      httpStatus: 404 | 410 | 422 | 403;
      code:
        | 'workflow_snapshot_not_found'
        | 'workflow_snapshot_expired'
        | 'workflow_replay_incompatible'
        | 'workflow_source_policy_revoked'
        | 'workflow_spec_invalid';
      message: string;
    };

function readRowOrEvidenceValue(
  refPath: string,
  row: WorkflowExtractedRow,
  evidenceByRef: Readonly<Record<string, WorkflowEvidenceItem>>,
): unknown {
  const parts = refPath.split('.');
  const root = parts[0];
  if (root === 'row' && parts.length >= 2) {
    let current: unknown = row.fields;
    for (let idx = 1; idx < parts.length; idx += 1) {
      const seg = parts[idx];
      if (
        !current ||
        typeof current !== 'object' ||
        Array.isArray(current) ||
        !Object.prototype.hasOwnProperty.call(current, seg)
      ) {
        return null;
      }
      current = (current as Record<string, unknown>)[seg];
    }
    return current ?? null;
  }
  if (root === 'evidence' && parts.length === 2) {
    const ev = evidenceByRef[row.primaryRef];
    if (!ev) return null;
    return (ev as unknown as Record<string, unknown>)[parts[1]] ?? null;
  }
  return null;
}

function toScalarString(value: unknown): string {
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return String(value);
  }
  return '';
}

function compareSortValues(
  a: unknown,
  b: unknown,
  descending: boolean,
): number {
  const aEmpty = a === null || a === undefined || a === '';
  const bEmpty = b === null || b === undefined || b === '';
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1;
  if (bEmpty) return -1;

  let cmp = 0;
  if (typeof a === 'number' && typeof b === 'number') {
    cmp = a - b;
  } else {
    const sa = toScalarString(a);
    const sb = toScalarString(b);
    const ta = Date.parse(sa);
    const tb = Date.parse(sb);
    if (
      !Number.isNaN(ta) &&
      !Number.isNaN(tb) &&
      /\d{4}-\d{2}-\d{2}/.test(sa) &&
      /\d{4}-\d{2}-\d{2}/.test(sb)
    ) {
      cmp = ta - tb;
    } else {
      cmp = sa.localeCompare(sb);
    }
  }
  return descending ? -cmp : cmp;
}

function applyRowsSelect(
  rows: readonly WorkflowExtractedRow[],
  evidenceByRef: Readonly<Record<string, WorkflowEvidenceItem>>,
  params: {
    orderBy: string;
    descending?: boolean;
    distinctBy?: string;
    take: number;
  },
): WorkflowExtractedRow[] {
  const descending = params.descending ?? true;
  const sorted = [...rows].sort((a, b) => {
    const va = readRowOrEvidenceValue(params.orderBy, a, evidenceByRef);
    const vb = readRowOrEvidenceValue(params.orderBy, b, evidenceByRef);
    const cmp = compareSortValues(va, vb, descending);
    if (cmp !== 0) return cmp;

    // 排序键相同时按规范链接字典序稳定打破平局
    const urlA = evidenceByRef[a.primaryRef]?.canonicalUrl ?? '';
    const urlB = evidenceByRef[b.primaryRef]?.canonicalUrl ?? '';
    return urlA.localeCompare(urlB);
  });

  let filtered = sorted;
  if (params.distinctBy) {
    const seen = new Set<string>();
    filtered = [];
    for (const row of sorted) {
      const val = readRowOrEvidenceValue(params.distinctBy, row, evidenceByRef);
      const key = `${typeof val}:${toScalarString(val)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      filtered.push(row);
    }
  }

  return filtered.slice(0, params.take);
}

/** 计算两份 JSON 输出的逐路径差异，供后台回放并列对照。 */
export function diffJsonPayloads(
  before: unknown,
  after: unknown,
  basePath = '',
): JsonDiffEntry[] {
  if (Object.is(before, after)) return [];
  if (
    before === null ||
    after === null ||
    typeof before !== 'object' ||
    typeof after !== 'object' ||
    Array.isArray(before) !== Array.isArray(after)
  ) {
    return [{ path: basePath || '/', before, after }];
  }

  const diffs: JsonDiffEntry[] = [];
  if (Array.isArray(before) && Array.isArray(after)) {
    const maxLen = Math.max(before.length, after.length);
    for (let i = 0; i < maxLen; i += 1) {
      diffs.push(...diffJsonPayloads(before[i], after[i], `${basePath}/${i}`));
    }
    return diffs;
  }

  const bObj = before as Record<string, unknown>;
  const aObj = after as Record<string, unknown>;
  const keys = new Set([...Object.keys(bObj), ...Object.keys(aObj)]);
  for (const key of [...keys].sort()) {
    const escaped = key.replace(/~/g, '~0').replace(/\//g, '~1');
    diffs.push(
      ...diffJsonPayloads(bObj[key], aObj[key], `${basePath}/${escaped}`),
    );
  }
  return diffs;
}

@Injectable()
export class WorkflowExecutorService {
  constructor(
    private readonly config: WorkflowsConfigService,
    private readonly searchConnector: WorkflowSearchConnector,
    private readonly officialConnector: OfficialReadConnector,
    private readonly hotHistoryConnector: HotHistoryConnector,
    private readonly aiClient: AiWorkflowClient,
    private readonly quotaLedger: QuotaLedgerService,
    private readonly evidenceRepo: WorkflowEvidenceRepository,
  ) {}

  private resolveEffectiveOfficialPrefixes(
    policy: string,
    pinned?: Record<string, string[]>,
  ): string[] {
    const currentAllowed = this.config.getOfficialPrefixes(policy);
    if (!pinned || !pinned[policy]) {
      return currentAllowed;
    }
    // 运行时取发布版本固化范围与当前服务端授权的交集，确保撤销授权立即生效
    return pinned[policy].filter((prefix) =>
      isUrlAllowedByPrefixes(prefix, currentAllowed),
    );
  }

  async execute(input: ExecuteWorkflowInput): Promise<ExecuteWorkflowResult> {
    const nowFn = input.now ?? (() => new Date());
    const startMs = nowFn().getTime();

    const compiledRes = compileWorkflowSpec(input.spec, {
      deliveryMode: input.spec.output.deliveryMode ?? 'api_only',
    });
    if (!compiledRes.ok) {
      return this.failedResult({
        errorCode: 'spec_invalid',
        errorMessage: compiledRes.issues
          .map((i) => `${i.path}: ${i.message}`)
          .join('; '),
        startMs,
        nowFn,
      });
    }
    const compiled = compiledRes.compiled;
    const timezone = resolveWorkflowTimezone(input.timezone);
    input.trace?.plan(compiled);

    const budget = this.quotaLedger.createRunBudget({
      workflowId: input.workflowId,
      runId: input.runId,
      attemptSeq: input.attemptSeq,
      runLimits: compiled.spec.limits,
      dailyLimits: input.dailyLimits,
      now: nowFn,
    });

    const nodeMap = new Map(compiled.spec.nodes.map((n) => [n.id, n]));
    const artifacts = new Map<string, WorkflowStepArtifact>();
    const nodeAvailability = new Map<string, boolean>();
    const diagnostics: WorkflowSourceDiagnostic[] = [];
    const partialReasonSet = new Set<WorkflowPartialReason>();
    const checkedSourceNames = new Set<string>();
    const hotMemo = new Map<string, Promise<FetchResult>>();
    let observedThrough: Date | null = null;
    let savedSnapshotId: string | null = input.resumeSnapshotId ?? null;
    let promptTokens = 0;
    let completionTokens = 0;
    let usedModel: string | undefined;
    let modelCallSeq = 0;
    const recordAcquisition = (
      items: WorkflowEvidenceItem[],
      diagnostic: WorkflowSourceDiagnostic & {
        status: Exclude<WorkflowSourceDiagnostic['status'], 'disabled'>;
      },
    ) => {
      const { nodeId, status, detail } = diagnostic;
      artifacts.set(nodeId, { port: 'evidence', items });
      diagnostics.push(diagnostic);
      input.trace?.end(
        nodeId,
        status,
        { data: items, count: items.length },
        detail,
      );
    };

    // 0. 若携带 resumeSnapshotId（例如已撤回期次的快照更正稿），直接校验并复用原快照证据与诊断，跳过实时采集
    if (input.resumeSnapshotId) {
      const rawSnapshot = await this.evidenceRepo.findRawByWorkflowAndId(
        input.workflowId,
        input.resumeSnapshotId,
      );
      if (!rawSnapshot) {
        return this.failedResult({
          errorCode: 'workflow_snapshot_not_found',
          errorMessage: '原期证据快照不存在或不属于当前栏目',
          budget,
          startMs,
          nowFn,
        });
      }
      if (rawSnapshot.expiresAt <= nowFn()) {
        return this.failedResult({
          errorCode: 'workflow_snapshot_expired',
          errorMessage: '原期证据快照已超过保留期，无法基于原快照恢复执行',
          budget,
          startMs,
          nowFn,
        });
      }
      if (rawSnapshot.acquisitionHash !== compiled.hashes.acquisitionHash) {
        return this.failedResult({
          errorCode: 'workflow_replay_incompatible',
          errorMessage:
            '当前版本采集定义与原期证据快照不兼容，无法跳过采集执行',
          budget,
          startMs,
          nowFn,
        });
      }

      for (const node of compiled.spec.nodes) {
        if (node.kind === 'official.read') {
          const policy =
            typeof node.params.sourcePolicy === 'string'
              ? node.params.sourcePolicy
              : '';
          const effectivePrefixes = this.resolveEffectiveOfficialPrefixes(
            policy,
            input.pinnedOfficialPrefixes,
          );
          const snapPrefixes = rawSnapshot.sourcePolicySnapshot?.[policy] ?? [];
          const hasValidIntersection =
            effectivePrefixes.length > 0 &&
            (snapPrefixes.length === 0 ||
              snapPrefixes.some((p) =>
                isUrlAllowedByPrefixes(p, effectivePrefixes),
              ));
          if (!hasValidIntersection) {
            return this.failedResult({
              errorCode: 'workflow_source_policy_revoked',
              errorMessage: `官方来源策略 "${policy}" 授权已撤销，无法基于该快照执行`,
              budget,
              startMs,
              nowFn,
            });
          }
        }
      }

      input.trace?.reuseAcquisition();
      return this.runDownstreamPipeline({
        compiled,
        selectedEvidence: rawSnapshot.items,
        partialReasons: rawSnapshot.partialReasons,
        checkedSourceNames: [],
        diagnostics: rawSnapshot.sourceDiagnostics,
        budget,
        snapshotId: rawSnapshot._id,
        observedThrough: null,
        asOf: input.asOf,
        windowStart: input.windowStart,
        timezone,
        startMs,
        nowFn,
        signal: input.signal,
        modelSnapshot: input.modelSnapshot,
        trace: input.trace,
        getNextModelCallSeq: () => {
          modelCallSeq += 1;
          return modelCallSeq;
        },
        onUsage: (p, c, m) => {
          if (p) promptTokens += p;
          if (c) completionTokens += c;
          if (m) usedModel = m;
        },
        getUsageExtras: () => ({ promptTokens, completionTokens, usedModel }),
      });
    }

    // 1. 采集与选择阶段
    const extractNodeIndex = compiled.executionOrder.findIndex(
      (id) => nodeMap.get(id)?.kind === 'ai.extract',
    );
    const acquisitionOrder =
      extractNodeIndex === -1
        ? compiled.executionOrder.filter(
            (id) => nodeMap.get(id)?.kind !== 'rows.select',
          )
        : compiled.executionOrder.slice(0, extractNodeIndex);

    for (const nodeId of acquisitionOrder) {
      const node = nodeMap.get(nodeId)!;
      if (node.kind === 'web.search') {
        const params = node.params as {
          queries: string[];
          providers: SearchProviderName[];
          maxResultsPerQuery?: number;
          timeRange?: WorkflowSearchTimeRange;
          followUp?: {
            enabled: boolean;
            sourcePolicy?: string;
            maxQueries?: number;
          };
        };
        const resolvedQueries = resolveSearchQueryTemplates(params.queries, {
          asOf: input.asOf,
          windowStart: input.windowStart,
          timezone,
        });
        const resolvedTimeRange = resolveSearchTimeRange(
          params.timeRange,
          input.windowStart,
          input.asOf,
        );
        input.trace?.begin(
          nodeId,
          {
            ...params,
            resolvedQueries,
            ...(resolvedTimeRange ? { resolvedTimeRange } : {}),
            ...(input.bypassSearchCache ? { bypassCache: true } : {}),
          },
          node.inputs.flatMap((id) => {
            const artifact = artifacts.get(id);
            return artifact ? [{ nodeId: id, artifact }] : [];
          }),
        );
        const followUpPrefixes =
          params.followUp?.enabled && params.followUp.sourcePolicy
            ? this.resolveEffectiveOfficialPrefixes(
                params.followUp.sourcePolicy,
                input.pinnedOfficialPrefixes,
              )
            : undefined;

        const searchObservedAt = nowFn();
        let searchCallSeq = 0;
        const searchOut = await this.searchConnector.execute({
          queries: resolvedQueries,
          providers: params.providers,
          maxResultsPerQuery: params.maxResultsPerQuery,
          ...(resolvedTimeRange ? { timeRange: resolvedTimeRange } : {}),
          ...(input.bypassSearchCache ? { bypassCache: true } : {}),
          followUp: params.followUp?.enabled
            ? {
                enabled: true,
                allowedPrefixes: followUpPrefixes,
                maxQueries: params.followUp.maxQueries,
              }
            : undefined,
          now: searchObservedAt,
          signal: input.signal,
          reserveSearchCall: async () => {
            searchCallSeq += 1;
            const res = await budget.reserve('search', searchCallSeq);
            if (!res.allowed) return { allowed: false, scope: res.scope };
            return { allowed: true, release: res.release };
          },
        });

        nodeAvailability.set(nodeId, searchOut.available);
        if (
          compiled.spec.window.basis === 'observedAt' &&
          searchOut.items.length > 0 &&
          (!observedThrough || searchObservedAt > observedThrough)
        ) {
          observedThrough = searchObservedAt;
        }
        if (searchOut.budgetTruncated) {
          partialReasonSet.add('candidate_budget_truncated');
        }
        for (const p of params.providers) checkedSourceNames.add(p);
        const usedProviders = [
          ...new Set(
            searchOut.attempts
              .filter(
                (a) =>
                  a.status === 'ok' ||
                  a.status === 'empty' ||
                  a.status === 'cached',
              )
              .map((a) => a.provider),
          ),
        ];
        const baseSearchDetail = input.bypassSearchCache
          ? usedProviders.length > 0
            ? `实时检索（已绕过缓存，命中 ${usedProviders.join(' / ')}）`
            : '实时检索（已绕过缓存）'
          : searchOut.cacheHits > 0
            ? `命中搜索缓存 ${searchOut.cacheHits} 次`
            : undefined;
        const failureReasons: string[] = [];
        if (!searchOut.available) {
          const budgetExhaustedAttempts = searchOut.attempts.filter(
            (a) => a.status === 'budget_exhausted',
          );
          if (budgetExhaustedAttempts.length > 0) {
            const dailyCount = budgetExhaustedAttempts.filter(
              (a) => a.budgetScope === 'daily_limit',
            ).length;
            const runCount = budgetExhaustedAttempts.length - dailyCount;
            if (dailyCount > 0) {
              failureReasons.push(
                `有 ${dailyCount} 条搜索词超出栏目当日搜索调用配额上限（当日上限 ${input.dailyLimits.searchCalls} 次，请前往「排期、配额与接入设置」调高每日搜索上限）`,
              );
            }
            if (runCount > 0) {
              failureReasons.push(
                `有 ${runCount} 条搜索词超出单次运行搜索预算上限（单次上限 ${compiled.spec.limits.searchCalls} 次，请前往「流程设置」调高或精简关键词）`,
              );
            }
          }
          const failedAttempts = searchOut.attempts.filter(
            (a) => a.status === 'failed',
          );
          if (failedAttempts.length > 0) {
            const firstErr = failedAttempts.find((a) => a.error)?.error;
            failureReasons.push(
              `搜索供应商调用失败 ${failedAttempts.length} 次${firstErr ? `（${firstErr}）` : ''}`,
            );
          }
          if (
            failureReasons.length === 0 &&
            searchOut.attempts.some((a) => a.status === 'unconfigured')
          ) {
            failureReasons.push('所选搜索供应商均未配置 API 密钥');
          }
        }
        const searchDetail =
          [...failureReasons, baseSearchDetail].filter(Boolean).join('；') ||
          undefined;
        recordAcquisition(searchOut.items, {
          nodeId,
          kind: node.kind,
          status: !searchOut.available
            ? 'failed'
            : searchOut.items.length > 0
              ? 'ok'
              : 'empty',
          candidateCount: searchOut.items.length,
          ...(searchDetail ? { detail: searchDetail } : {}),
        });
        continue;
      }

      input.trace?.begin(
        nodeId,
        node.kind === 'history.read' || node.kind === 'evidence.select'
          ? {
              ...node.params,
              windowStart: input.windowStart.toISOString(),
              asOf: input.asOf.toISOString(),
              ...(node.kind === 'evidence.select'
                ? { basis: compiled.spec.window.basis }
                : {}),
            }
          : node.params,
        node.inputs.flatMap((id) => {
          const artifact = artifacts.get(id);
          return artifact ? [{ nodeId: id, artifact }] : [];
        }),
      );
      if (node.kind === 'official.read') {
        const params = node.params as {
          sourcePolicy: string;
          requirePublishedAt: boolean;
          maxCandidates: number;
        };
        const allowedPrefixes = this.resolveEffectiveOfficialPrefixes(
          params.sourcePolicy,
          input.pinnedOfficialPrefixes,
        );
        checkedSourceNames.add(params.sourcePolicy);

        if (allowedPrefixes.length === 0) {
          nodeAvailability.set(nodeId, false);
          recordAcquisition([], {
            nodeId,
            kind: node.kind,
            status: 'failed',
            detail: `官方来源策略 "${params.sourcePolicy}" 无有效授权前缀`,
          });
          continue;
        }

        const upstreamCandidates: WorkflowEvidenceItem[] = [];
        let upstreamAllAvailable = true;
        for (const depId of node.inputs) {
          if (nodeAvailability.get(depId) === false) {
            upstreamAllAvailable = false;
          }
          const depArt = artifacts.get(depId);
          if (depArt?.port === 'evidence') {
            upstreamCandidates.push(...depArt.items);
          }
        }

        // 上游搜索成功零命中时，原文节点以“无待核验条目”正常完成
        if (upstreamAllAvailable && upstreamCandidates.length === 0) {
          nodeAvailability.set(nodeId, true);
          recordAcquisition([], {
            nodeId,
            kind: node.kind,
            status: 'empty',
            candidateCount: 0,
            checkedCount: 0,
          });
          continue;
        }

        let articleCallSeq = 0;
        const officialOut = await this.officialConnector.execute({
          candidates: upstreamCandidates,
          sourcePolicy: params.sourcePolicy,
          allowedPrefixes,
          requirePublishedAt: params.requirePublishedAt,
          maxCandidates: params.maxCandidates,
          now: nowFn(),
          signal: input.signal,
          reserveArticleRead: async () => {
            articleCallSeq += 1;
            const res = await budget.reserve('articleRead', articleCallSeq);
            if (!res.allowed) return { allowed: false };
            return { allowed: true, release: res.release };
          },
        });

        const allAttemptedFailed =
          officialOut.candidateCount > 0 &&
          officialOut.checkedCount === 0 &&
          officialOut.failedCount > 0;
        nodeAvailability.set(nodeId, !allAttemptedFailed);

        if (
          officialOut.missingPublishedAtCount > 0 ||
          officialOut.conflictingPublishedAtCount > 0
        ) {
          partialReasonSet.add('missing_published_at');
        }
        if (officialOut.truncatedCount > 0 || officialOut.budgetTruncated) {
          partialReasonSet.add('candidate_budget_truncated');
        }
        if (officialOut.failedCount > 0 && officialOut.checkedCount > 0) {
          partialReasonSet.add('optional_source_unavailable');
        }

        recordAcquisition(officialOut.items, {
          nodeId,
          kind: node.kind,
          status: allAttemptedFailed
            ? 'failed'
            : officialOut.items.length === 0
              ? 'empty'
              : officialOut.missingPublishedAtCount > 0 ||
                  officialOut.failedCount > 0 ||
                  officialOut.truncatedCount > 0
                ? 'partial'
                : 'ok',
          candidateCount: officialOut.candidateCount,
          truncatedCount: officialOut.truncatedCount,
          checkedCount: officialOut.checkedCount,
        });
        continue;
      }

      if (node.kind === 'hot.list') {
        const params = node.params as {
          sources: string[];
          topPerSource: number;
          sampling: 'window' | 'live';
        };
        for (const s of params.sources) checkedSourceNames.add(s);
        const hotOut = await this.hotHistoryConnector.readHotLists({
          sources: params.sources,
          topPerSource: params.topPerSource,
          sampling: params.sampling,
          now: nowFn(),
          // window 采样按运行窗口截止归一观测时间；执行时刻晚于 asOf 时不丢条目
          windowAsOf: input.asOf,
          memo: hotMemo,
        });
        nodeAvailability.set(nodeId, hotOut.available);
        if (hotOut.partialSourceFailure) {
          partialReasonSet.add('optional_source_unavailable');
        }
        if (
          hotOut.observedThrough &&
          (!observedThrough || hotOut.observedThrough > observedThrough)
        ) {
          observedThrough = hotOut.observedThrough;
        }
        recordAcquisition(hotOut.items, {
          nodeId,
          kind: node.kind,
          status: !hotOut.available
            ? 'failed'
            : hotOut.partialSourceFailure
              ? 'partial'
              : hotOut.items.length > 0
                ? 'ok'
                : 'empty',
          checkedCount: hotOut.items.length,
        });
        continue;
      }

      if (node.kind === 'history.read') {
        const params = node.params as {
          sources: string[];
          topPerSource: number;
          timeField: 'createdAt' | 'timestamp';
        };
        for (const s of params.sources) checkedSourceNames.add(s);
        const histOut = await this.hotHistoryConnector.readHistory({
          sources: params.sources,
          topPerSource: params.topPerSource,
          timeField: params.timeField,
          windowStart: input.windowStart,
          asOf: input.asOf,
        });
        nodeAvailability.set(nodeId, histOut.available);
        if (histOut.partialSourceFailure) {
          partialReasonSet.add('optional_source_unavailable');
        }
        recordAcquisition(histOut.items, {
          nodeId,
          kind: node.kind,
          status: !histOut.available
            ? 'failed'
            : histOut.partialSourceFailure
              ? 'partial'
              : histOut.items.length > 0
                ? 'ok'
                : 'empty',
          checkedCount: histOut.items.length,
        });
        continue;
      }

      if (node.kind === 'evidence.select') {
        const params = node.params as {
          dedupeBy: 'canonicalUrl' | 'url';
          maxItems: number;
          requirePublishedAt?: boolean;
        };
        const merged: WorkflowEvidenceItem[] = [];
        for (const depId of node.inputs) {
          const depArt = artifacts.get(depId);
          if (depArt?.port === 'evidence') {
            merged.push(...depArt.items);
          }
        }

        const deduped: WorkflowEvidenceItem[] = [];
        const seenKeys = new Set<string>();
        const basis = compiled.spec.window.basis;
        const startMsWin = input.windowStart.getTime();
        const endMsWin =
          basis === 'observedAt' && observedThrough
            ? Math.max(input.asOf.getTime(), observedThrough.getTime())
            : input.asOf.getTime();

        for (const item of merged) {
          const key =
            params.dedupeBy === 'url'
              ? item.url
              : (normalizeCanonicalUrl(item.canonicalUrl || item.url) ??
                item.canonicalUrl);
          if (seenKeys.has(key)) continue;

          // 发布窗口以 asOf 截止，采集窗口可延长至实际观测时间。
          const rawTime =
            basis === 'publishedAt' ? item.publishedAt : item.observedAt;
          if (!rawTime) {
            if (params.requirePublishedAt || basis === 'publishedAt') {
              partialReasonSet.add('missing_published_at');
              continue;
            }
          } else {
            const ts = Date.parse(rawTime);
            if (Number.isNaN(ts) || ts <= startMsWin || ts > endMsWin) {
              continue;
            }
          }

          seenKeys.add(key);
          deduped.push({
            ...item,
            ref: `E${deduped.length + 1}`,
          });
        }

        const finalEvidence = deduped.slice(0, params.maxItems);
        nodeAvailability.set(nodeId, true);
        recordAcquisition(finalEvidence, {
          nodeId,
          kind: node.kind,
          status: finalEvidence.length > 0 ? 'ok' : 'empty',
          candidateCount: deduped.length,
          truncatedCount: Math.max(0, deduped.length - finalEvidence.length),
          checkedCount: finalEvidence.length,
        });
      }
    }

    // 2. 必查输入整体可用性判定（未核实输入整体不可用时绝不进入空刊或模型提取）；
    //    没有可用性记录的节点（如把处理节点误配为必查输入）一律按不可用处理。
    for (const reqId of compiled.spec.coverage.requiredInputs) {
      if (nodeAvailability.get(reqId) !== true) {
        return this.failedResult({
          errorCode: 'coverage_incomplete',
          errorMessage: `必查输入 "${reqId}" 不可用，已保留上期内容`,
          partialReasons: [...partialReasonSet],
          checkedSourceNames: [...checkedSourceNames],
          diagnostics,
          budget,
          startMs,
          nowFn,
          observedThrough,
        });
      }
    }

    // 获取最终送入下游的证据集合并执行采集出口统一归一化，再按需落盘证据快照
    const lastAcquisitionId = acquisitionOrder[acquisitionOrder.length - 1];
    const lastAcquisitionNode = lastAcquisitionId
      ? nodeMap.get(lastAcquisitionId)
      : undefined;
    const acquisitionArtifact = lastAcquisitionId
      ? artifacts.get(lastAcquisitionId)
      : undefined;
    const rawSelected =
      acquisitionArtifact?.port === 'evidence' ? acquisitionArtifact.items : [];
    const selectedEvidence = this.normalizeAcquisitionExit({
      items: rawSelected,
      alreadyWindowFiltered: lastAcquisitionNode?.kind === 'evidence.select',
      basis: compiled.spec.window.basis,
      windowStart: input.windowStart,
      asOf: input.asOf,
      observedThrough,
      maxEvidence: compiled.spec.limits.maxEvidence,
      partialReasonSet,
    });

    if (input.saveEvidenceSnapshot !== false) {
      const snapshotId = randomUUID();
      const sourcePolicySnapshot: Record<string, string[]> = {};
      for (const n of compiled.spec.nodes) {
        if (n.kind === 'official.read') {
          const policy =
            typeof n.params.sourcePolicy === 'string'
              ? n.params.sourcePolicy
              : '';
          if (policy) {
            sourcePolicySnapshot[policy] =
              this.resolveEffectiveOfficialPrefixes(
                policy,
                input.pinnedOfficialPrefixes,
              );
          }
        }
      }
      await this.evidenceRepo.saveSnapshot({
        snapshotId,
        workflowId: input.workflowId,
        runId: input.runId,
        attemptSeq: input.attemptSeq,
        acquisitionHash: compiled.hashes.acquisitionHash,
        windowStart: input.windowStart,
        asOf: input.asOf,
        coverage: partialReasonSet.size > 0 ? 'partial' : 'complete',
        partialReasons: [...partialReasonSet],
        sourcePolicySnapshot,
        sourceDiagnostics: diagnostics,
        items: selectedEvidence,
        now: nowFn(),
      });
      savedSnapshotId = snapshotId;
    }

    // 3. 执行下游（ai.extract + rows.select + output.shape + Ajv 校验 + 覆盖判定）
    return this.runDownstreamPipeline({
      compiled,
      selectedEvidence,
      partialReasons: [...partialReasonSet],
      checkedSourceNames: [...checkedSourceNames],
      diagnostics,
      budget,
      snapshotId: savedSnapshotId,
      observedThrough,
      asOf: input.asOf,
      windowStart: input.windowStart,
      timezone,
      startMs,
      nowFn,
      signal: input.signal,
      modelSnapshot: input.modelSnapshot,
      trace: input.trace,
      getNextModelCallSeq: () => {
        modelCallSeq += 1;
        return modelCallSeq;
      },
      onUsage: (p, c, m) => {
        if (p) promptTokens += p;
        if (c) completionTokens += c;
        if (m) usedModel = m;
      },
      getUsageExtras: () => ({ promptTokens, completionTokens, usedModel }),
    });
  }

  /**
   * 快照回放：固定原快照 `asOf`、覆盖状态与证据材料（零搜索、零官网抓取），
   * 仅重跑下游提取、排序、投影与校验，并与原结果计算逐路径差异。
   */
  async replayFromSnapshot(input: {
    workflowId: string;
    runId: string;
    attemptSeq: number;
    draftSpec: WorkflowSpecV1;
    snapshotId: string;
    previousPayload?: unknown;
    dailyLimits: WorkflowDailyLimits;
    timezone?: string;
    signal?: AbortSignal;
    now?: () => Date;
    modelSnapshot?: WorkflowRuntimeModelSnapshot;
    trace?: WorkflowPreviewTraceRecorder;
  }): Promise<ReplayWorkflowResult> {
    const nowFn = input.now ?? (() => new Date());
    const startMs = nowFn().getTime();
    const timezone = resolveWorkflowTimezone(input.timezone);

    const compiledRes = compileWorkflowSpec(input.draftSpec, {
      deliveryMode: input.draftSpec.output.deliveryMode ?? 'api_only',
    });
    if (!compiledRes.ok) {
      return {
        ok: false,
        httpStatus: 422,
        code: 'workflow_spec_invalid',
        message: compiledRes.issues
          .map((i) => `${i.path}: ${i.message}`)
          .join('; '),
      };
    }
    const compiled = compiledRes.compiled;
    input.trace?.plan(compiled);

    const rawSnapshot = await this.evidenceRepo.findRawByWorkflowAndId(
      input.workflowId,
      input.snapshotId,
    );
    if (!rawSnapshot) {
      return {
        ok: false,
        httpStatus: 404,
        code: 'workflow_snapshot_not_found',
        message: '证据快照不存在或不属于当前栏目',
      };
    }
    if (rawSnapshot.expiresAt <= nowFn()) {
      return {
        ok: false,
        httpStatus: 410,
        code: 'workflow_snapshot_expired',
        message: '证据快照已超过保留期，请改用实时试跑',
      };
    }
    if (rawSnapshot.acquisitionHash !== compiled.hashes.acquisitionHash) {
      return {
        ok: false,
        httpStatus: 422,
        code: 'workflow_replay_incompatible',
        message: '来源、采集参数或时间窗口已变更，请使用实时试跑验证',
      };
    }

    // 校验已撤销授权的材料不能再送入模型
    for (const node of compiled.spec.nodes) {
      if (node.kind === 'official.read') {
        const policy =
          typeof node.params.sourcePolicy === 'string'
            ? node.params.sourcePolicy
            : '';
        const currentPrefixes = this.config.getOfficialPrefixes(policy);
        const snapPrefixes = rawSnapshot.sourcePolicySnapshot?.[policy] ?? [];
        const hasValidIntersection =
          currentPrefixes.length > 0 &&
          (snapPrefixes.length === 0 ||
            snapPrefixes.some((p) =>
              isUrlAllowedByPrefixes(p, currentPrefixes),
            ));
        if (!hasValidIntersection) {
          return {
            ok: false,
            httpStatus: 403,
            code: 'workflow_source_policy_revoked',
            message: `官方来源策略 "${policy}" 授权已撤销，无法回放该快照`,
          };
        }
      }
    }

    const budget = this.quotaLedger.createRunBudget({
      workflowId: input.workflowId,
      runId: input.runId,
      attemptSeq: input.attemptSeq,
      runLimits: compiled.spec.limits,
      dailyLimits: input.dailyLimits,
      now: nowFn,
    });

    let modelCallSeq = 0;
    let promptTokens = 0;
    let completionTokens = 0;
    let usedModel: string | undefined;

    input.trace?.reuseAcquisition();
    const execution = await this.runDownstreamPipeline({
      compiled,
      selectedEvidence: rawSnapshot.items,
      partialReasons: rawSnapshot.partialReasons,
      checkedSourceNames: [],
      diagnostics: rawSnapshot.sourceDiagnostics,
      budget,
      snapshotId: rawSnapshot._id,
      observedThrough: null,
      asOf: rawSnapshot.asOf,
      windowStart: rawSnapshot.windowStart,
      timezone,
      startMs,
      nowFn,
      signal: input.signal,
      modelSnapshot: input.modelSnapshot,
      trace: input.trace,
      getNextModelCallSeq: () => {
        modelCallSeq += 1;
        return modelCallSeq;
      },
      onUsage: (p, c, m) => {
        if (p) promptTokens += p;
        if (c) completionTokens += c;
        if (m) usedModel = m;
      },
      getUsageExtras: () => ({ promptTokens, completionTokens, usedModel }),
    });

    const diff =
      execution.state === 'success' && input.previousPayload !== undefined
        ? diffJsonPayloads(input.previousPayload, execution.payload)
        : [];

    return { ok: true, execution, diff };
  }

  private async runDownstreamPipeline(ctx: {
    compiled: CompiledWorkflowSpec;
    selectedEvidence: WorkflowEvidenceItem[];
    partialReasons: WorkflowPartialReason[];
    checkedSourceNames: string[];
    diagnostics: WorkflowSourceDiagnostic[];
    budget: RunBudgetTracker;
    snapshotId: string | null;
    observedThrough: Date | null;
    asOf: Date;
    windowStart: Date;
    timezone: string;
    startMs: number;
    nowFn: () => Date;
    signal?: AbortSignal;
    modelSnapshot?: WorkflowRuntimeModelSnapshot;
    trace?: WorkflowPreviewTraceRecorder;
    getNextModelCallSeq: () => number;
    onUsage: (prompt?: number, completion?: number, model?: string) => void;
    getUsageExtras: () => {
      promptTokens: number;
      completionTokens: number;
      usedModel?: string;
    };
  }): Promise<ExecuteWorkflowResult> {
    const { compiled, selectedEvidence, partialReasons } = ctx;
    const nodeMap = new Map(compiled.spec.nodes.map((n) => [n.id, n]));
    const extractNode = compiled.executionOrder
      .map((id) => nodeMap.get(id)!)
      .find((n) => n.kind === 'ai.extract');
    const rowsSelectNodes = compiled.executionOrder
      .map((id) => nodeMap.get(id)!)
      .filter((n) => n.kind === 'rows.select');

    const evidenceByRef: Record<string, WorkflowEvidenceItem> =
      Object.fromEntries(selectedEvidence.map((item) => [item.ref, item]));
    const projectAndValidate = (
      rows: WorkflowExtractedRow[],
      attempt: number,
    ) => {
      ctx.trace?.begin(
        WORKFLOW_OUTPUT_NODE_ID,
        compiled.spec.output,
        [
          {
            nodeId: compiled.spec.output.rows,
            artifact: { port: 'rows', rows, evidenceByRef },
          },
        ],
        attempt,
      );
      const projected = projectOutput(
        compiled.spec.output.shape,
        rows,
        evidenceByRef,
      );
      const issues = compiled.validatePayload(projected.payload);
      ctx.trace?.end(
        WORKFLOW_OUTPUT_NODE_ID,
        issues.length > 0 ? 'failed' : rows.length > 0 ? 'ok' : 'empty',
        {
          data: projected.payload,
          count: Array.isArray(projected.payload)
            ? projected.payload.length
            : null,
        },
        issues.length > 0
          ? '输出未通过契约校验，请查看本次试跑错误'
          : undefined,
      );
      return { projected, issues };
    };

    // 情况 A：上游无任何有效证据 -> 无需调用模型，直接做空结果覆盖判定
    if (selectedEvidence.length === 0) {
      if (partialReasons.length > 0) {
        return this.failedResult({
          errorCode: 'coverage_incomplete',
          errorMessage: '存在核验缺口且零条合格内容，无法发行空刊，已保留上期',
          partialReasons,
          checkedSourceNames: ctx.checkedSourceNames,
          diagnostics: ctx.diagnostics,
          budget: ctx.budget,
          snapshotId: ctx.snapshotId,
          startMs: ctx.startMs,
          nowFn: ctx.nowFn,
          observedThrough: ctx.observedThrough,
        });
      }

      if (compiled.spec.coverage.onEmpty === 'retain_previous') {
        return {
          state: 'success',
          outcome: 'no_change',
          coverage: 'complete',
          partialReasons: [],
          checkedSourceNames: ctx.checkedSourceNames,
          validItemCount: 0,
          payload: null,
          payloadHash: null,
          provenance: null,
          snapshotId: ctx.snapshotId,
          observedThrough: ctx.observedThrough,
          usage: this.buildUsage(
            ctx.budget,
            ctx.startMs,
            ctx.nowFn,
            ctx.getUsageExtras(),
          ),
          diagnostics: ctx.diagnostics,
          errorCode: null,
          errorMessage: null,
        };
      }

      const { projected: emptyProjected, issues: emptyIssues } =
        projectAndValidate([], 1);
      if (emptyIssues.length > 0) {
        return this.failedResult({
          errorCode: 'output_invalid',
          errorMessage: emptyIssues
            .map((i) => `${i.path}: ${i.message}`)
            .join('; '),
          partialReasons,
          checkedSourceNames: ctx.checkedSourceNames,
          diagnostics: ctx.diagnostics,
          budget: ctx.budget,
          snapshotId: ctx.snapshotId,
          startMs: ctx.startMs,
          nowFn: ctx.nowFn,
          observedThrough: ctx.observedThrough,
        });
      }

      return {
        state: 'success',
        outcome: 'edition',
        coverage: 'complete',
        partialReasons: [],
        checkedSourceNames: ctx.checkedSourceNames,
        validItemCount: 0,
        payload: emptyProjected.payload,
        payloadHash: sha256Canonical(emptyProjected.payload),
        provenance: emptyProjected.provenance,
        snapshotId: ctx.snapshotId,
        observedThrough: ctx.observedThrough,
        usage: this.buildUsage(
          ctx.budget,
          ctx.startMs,
          ctx.nowFn,
          ctx.getUsageExtras(),
        ),
        diagnostics: ctx.diagnostics,
        errorCode: null,
        errorMessage: null,
      };
    }

    // 情况 B：存在有效证据，执行 AI 提取（若有）+ rows.select + output.shape + Ajv 校验（至多携带错误路径修复一次）
    let repairFeedback: string | undefined;
    let hasAttemptedRepair = false;

    for (let attempt = 0; attempt < 2; attempt += 1) {
      let currentRows: WorkflowExtractedRow[];

      if (extractNode) {
        ctx.trace?.begin(
          extractNode.id,
          extractNode.params,
          [
            {
              nodeId: extractNode.inputs[0],
              artifact: { port: 'evidence', items: selectedEvidence },
            },
          ],
          attempt + 1,
        );
        const reservation = await ctx.budget.reserve(
          'model',
          ctx.getNextModelCallSeq(),
        );
        if (!reservation.allowed) {
          ctx.trace?.end(
            extractNode.id,
            'failed',
            undefined,
            '模型调用额度已用完',
          );
          return this.failedResult({
            errorCode: 'budget_exhausted',
            errorMessage:
              reservation.scope === 'daily_limit'
                ? '栏目当日模型调用额度已耗尽'
                : '本次运行模型调用预算已耗尽',
            partialReasons,
            checkedSourceNames: ctx.checkedSourceNames,
            diagnostics: ctx.diagnostics,
            budget: ctx.budget,
            snapshotId: ctx.snapshotId,
            startMs: ctx.startMs,
            nowFn: ctx.nowFn,
            observedThrough: ctx.observedThrough,
            extras: ctx.getUsageExtras(),
          });
        }

        try {
          const extractParams = extractNode.params as {
            fields: WorkflowExtractFieldsMap;
            instruction: string;
            maxRows?: number;
          };
          const aiRes = await this.aiClient.extractRows({
            evidence: selectedEvidence,
            fields: extractParams.fields,
            instruction: extractParams.instruction,
            maxRows: extractParams.maxRows,
            timeContext: {
              asOf: ctx.asOf,
              windowStart: ctx.windowStart,
              timezone: ctx.timezone,
            },
            repairFeedback,
            signal: ctx.signal,
            modelSnapshot: ctx.modelSnapshot,
          });
          ctx.onUsage(aiRes.promptTokens, aiRes.completionTokens, aiRes.model);
          currentRows = aiRes.rows;
          ctx.trace?.end(extractNode.id, currentRows.length ? 'ok' : 'empty', {
            data: currentRows,
            count: currentRows.length,
          });
        } catch (err) {
          ctx.trace?.end(
            extractNode.id,
            'failed',
            undefined,
            err instanceof WorkflowAiOutputError
              ? `模型提取失败（${err.code}）`
              : '模型提取失败，请查看本次试跑错误',
          );
          if (
            err instanceof WorkflowAiOutputError &&
            err.code === 'ai_not_configured'
          ) {
            await reservation.release();
            return this.failedResult({
              errorCode: 'ai_not_configured',
              errorMessage: err.message,
              partialReasons,
              checkedSourceNames: ctx.checkedSourceNames,
              diagnostics: ctx.diagnostics,
              budget: ctx.budget,
              snapshotId: ctx.snapshotId,
              startMs: ctx.startMs,
              nowFn: ctx.nowFn,
              observedThrough: ctx.observedThrough,
              extras: ctx.getUsageExtras(),
            });
          }

          if (
            err instanceof WorkflowAiOutputError &&
            err.repairable &&
            !hasAttemptedRepair
          ) {
            hasAttemptedRepair = true;
            repairFeedback = err.message;
            continue;
          }

          return this.failedResult({
            errorCode: 'output_invalid',
            errorMessage: err instanceof Error ? err.message : String(err),
            partialReasons,
            checkedSourceNames: ctx.checkedSourceNames,
            diagnostics: ctx.diagnostics,
            budget: ctx.budget,
            snapshotId: ctx.snapshotId,
            startMs: ctx.startMs,
            nowFn: ctx.nowFn,
            observedThrough: ctx.observedThrough,
            extras: ctx.getUsageExtras(),
          });
        }
      } else {
        currentRows = evidenceItemsToRows(selectedEvidence).rows;
      }

      for (const selectNode of rowsSelectNodes) {
        const params = selectNode.params as {
          orderBy: string;
          descending?: boolean;
          distinctBy?: string;
          take: number;
        };
        ctx.trace?.begin(
          selectNode.id,
          params,
          [
            {
              nodeId: selectNode.inputs[0],
              artifact: { port: 'rows', rows: currentRows, evidenceByRef },
            },
          ],
          attempt + 1,
        );
        currentRows = applyRowsSelect(currentRows, evidenceByRef, params);
        ctx.trace?.end(selectNode.id, currentRows.length ? 'ok' : 'empty', {
          data: currentRows,
          count: currentRows.length,
        });
      }

      const { projected, issues: schemaIssues } = projectAndValidate(
        currentRows,
        attempt + 1,
      );
      if (schemaIssues.length > 0) {
        if (extractNode && !hasAttemptedRepair) {
          hasAttemptedRepair = true;
          repairFeedback = schemaIssues
            .map((issue) => `${issue.path}: ${issue.message}`)
            .join('\n');
          continue;
        }
        return this.failedResult({
          errorCode: 'output_invalid',
          errorMessage: schemaIssues
            .map((issue) => `${issue.path}: ${issue.message}`)
            .join('; '),
          partialReasons,
          checkedSourceNames: ctx.checkedSourceNames,
          diagnostics: ctx.diagnostics,
          budget: ctx.budget,
          snapshotId: ctx.snapshotId,
          startMs: ctx.startMs,
          nowFn: ctx.nowFn,
          observedThrough: ctx.observedThrough,
          extras: ctx.getUsageExtras(),
        });
      }

      // 覆盖策略判定：存在缺口时按 onIncomplete 决定发布已核实条目还是整期回退
      const hasGap = partialReasons.length > 0;
      if (hasGap && compiled.spec.coverage.onIncomplete === 'retain_previous') {
        return this.failedResult({
          errorCode: 'coverage_incomplete',
          errorMessage: '来源存在核验缺口，按严格策略保留上期内容',
          partialReasons,
          checkedSourceNames: ctx.checkedSourceNames,
          diagnostics: ctx.diagnostics,
          budget: ctx.budget,
          snapshotId: ctx.snapshotId,
          startMs: ctx.startMs,
          nowFn: ctx.nowFn,
          observedThrough: ctx.observedThrough,
          extras: ctx.getUsageExtras(),
        });
      }

      const extras = ctx.getUsageExtras();
      return {
        state: 'success',
        outcome: 'edition',
        coverage: hasGap ? 'partial' : 'complete',
        partialReasons,
        checkedSourceNames: ctx.checkedSourceNames,
        validItemCount: currentRows.length,
        payload: projected.payload,
        payloadHash: sha256Canonical(projected.payload),
        provenance: projected.provenance,
        snapshotId: ctx.snapshotId,
        observedThrough: ctx.observedThrough,
        usage: this.buildUsage(ctx.budget, ctx.startMs, ctx.nowFn, extras),
        diagnostics: ctx.diagnostics,
        errorCode: null,
        errorMessage: null,
        model: extras.usedModel,
      };
    }

    return this.failedResult({
      errorCode: 'output_invalid',
      errorMessage: '模型输出修复后仍未通过校验',
      partialReasons,
      checkedSourceNames: ctx.checkedSourceNames,
      diagnostics: ctx.diagnostics,
      budget: ctx.budget,
      snapshotId: ctx.snapshotId,
      startMs: ctx.startMs,
      nowFn: ctx.nowFn,
      observedThrough: ctx.observedThrough,
      extras: ctx.getUsageExtras(),
    });
  }

  private normalizeAcquisitionExit(input: {
    items: WorkflowEvidenceItem[];
    alreadyWindowFiltered: boolean;
    basis: 'publishedAt' | 'observedAt';
    windowStart: Date;
    asOf: Date;
    observedThrough: Date | null;
    maxEvidence?: number;
    partialReasonSet: Set<WorkflowPartialReason>;
  }): WorkflowEvidenceItem[] {
    let windowFiltered = input.items;
    if (!input.alreadyWindowFiltered) {
      const startMsWin = input.windowStart.getTime();
      const endMsWin =
        input.basis === 'observedAt' && input.observedThrough
          ? Math.max(input.asOf.getTime(), input.observedThrough.getTime())
          : input.asOf.getTime();
      const kept: WorkflowEvidenceItem[] = [];
      for (const item of input.items) {
        const rawTime =
          input.basis === 'publishedAt' ? item.publishedAt : item.observedAt;
        if (!rawTime) {
          if (input.basis === 'publishedAt') {
            input.partialReasonSet.add('missing_published_at');
            continue;
          }
        } else {
          const ts = Date.parse(rawTime);
          if (Number.isNaN(ts) || ts <= startMsWin || ts > endMsWin) {
            continue;
          }
        }
        kept.push(item);
      }
      windowFiltered = kept;
    }

    const maxEvidenceLimit = Math.min(
      input.maxEvidence ?? WORKFLOW_HARD_LIMITS.maxEvidence,
      WORKFLOW_HARD_LIMITS.maxEvidence,
    );
    let capped = windowFiltered;
    if (windowFiltered.length > maxEvidenceLimit) {
      input.partialReasonSet.add('candidate_budget_truncated');
      capped = windowFiltered.slice(0, maxEvidenceLimit);
    }

    return capped.map((item, idx) => ({
      ...item,
      ref: `E${idx + 1}`,
    }));
  }

  private buildUsage(
    budget: RunBudgetTracker | undefined,
    startMs: number,
    nowFn: () => Date,
    extras?: { promptTokens: number; completionTokens: number },
  ): WorkflowRunUsage {
    return {
      searchCalls: budget?.searchCalls ?? 0,
      articleReads: budget?.articleReads ?? 0,
      modelCalls: budget?.modelCalls ?? 0,
      ...(extras && extras.promptTokens > 0
        ? { promptTokens: extras.promptTokens }
        : {}),
      ...(extras && extras.completionTokens > 0
        ? { completionTokens: extras.completionTokens }
        : {}),
      durationMs: Math.max(0, nowFn().getTime() - startMs),
    };
  }

  private failedResult(params: {
    errorCode: string;
    errorMessage: string;
    partialReasons?: WorkflowPartialReason[];
    checkedSourceNames?: string[];
    diagnostics?: WorkflowSourceDiagnostic[];
    budget?: RunBudgetTracker;
    snapshotId?: string | null;
    observedThrough?: Date | null;
    startMs: number;
    nowFn: () => Date;
    extras?: {
      promptTokens: number;
      completionTokens: number;
      usedModel?: string;
    };
  }): ExecuteWorkflowResult {
    return {
      state: 'failed',
      outcome: null,
      coverage: null,
      partialReasons: params.partialReasons ?? [],
      checkedSourceNames: params.checkedSourceNames ?? [],
      validItemCount: 0,
      payload: null,
      payloadHash: null,
      provenance: null,
      snapshotId: params.snapshotId ?? null,
      observedThrough: params.observedThrough ?? null,
      usage: this.buildUsage(
        params.budget,
        params.startMs,
        params.nowFn,
        params.extras,
      ),
      diagnostics: params.diagnostics ?? [],
      errorCode: params.errorCode,
      errorMessage: params.errorMessage,
      model: params.extras?.usedModel,
    };
  }
}
