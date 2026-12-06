import { Injectable, Logger } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { TaskSchedulePlan } from '../../admin/contracts';
import { isMongoDuplicate } from '../../database/mongo-error';
import { WorkflowEvidenceRepository } from '../../database/repositories/workflow-evidence.repository';
import { WorkflowPreviewRepository } from '../../database/repositories/workflow-preview.repository';
import { WorkflowQuotaUsageRepository } from '../../database/repositories/workflow-quota-usage.repository';
import {
  PublicWorkflowEdition,
  WorkflowResultRepository,
} from '../../database/repositories/workflow-result.repository';
import { WorkflowVersionRepository } from '../../database/repositories/workflow-version.repository';
import { WorkflowRepository } from '../../database/repositories/workflow.repository';
import type {
  Workflow,
  WorkflowPublicationBatch,
} from '../../database/schemas/workflow.schema';
import type { WorkflowVersion } from '../../database/schemas/workflow-version.schema';
import { TaskRunsService } from '../../task-runs/task-runs.service';
import { compileWorkflowSpec, getNodeDefinition } from '../definition';
import type {
  WorkflowDeliveryMode,
  WorkflowSpecV1,
  WorkflowValidationIssue,
} from '../workflow.types';

export type SaveReleaseActivation = 'active' | 'candidate';

export type SaveReleaseResult =
  | {
      ok: true;
      version: WorkflowVersion;
      activation: SaveReleaseActivation;
      editRevision: number;
    }
  | {
      ok: false;
      code:
        | 'not_found'
        | 'archived'
        | 'revision_conflict'
        | 'editor_draft_pending'
        | 'draft_hash_mismatch'
        | 'spec_invalid'
        | 'major_contract_mismatch';
      message: string;
      currentRevision?: number;
      currentEditorRevision?: number;
      currentLayoutRevision?: number;
      issues?: WorkflowValidationIssue[];
    };

export type PublishChannelResult =
  | {
      ok: true;
      workflow: Workflow;
    }
  | {
      ok: false;
      code:
        | 'not_found'
        | 'archived'
        | 'revision_conflict'
        | 'release_not_found'
        | 'issue_invalid'
        | 'major_contract_mismatch'
        | 'reader_view_invalid';
      message: string;
      currentRevision?: number;
      issues?: WorkflowValidationIssue[];
    };

export interface SaveReleaseInput {
  workflowId: string;
  baseRevision: number;
  draftHash: string;
  contractMajor: number;
  actor: string;
  now?: Date;
}

export interface RollbackVersionInput {
  workflowId: string;
  baseRevision: number;
  targetReleaseId: string;
  actor: string;
  now?: Date;
}

export interface PublishChannelInput {
  workflowId: string;
  baseRevision: number;
  releaseId: string;
  issueId: string;
  deliveryMode: WorkflowDeliveryMode;
  actor: string;
  schedule?: {
    scheduleEnabled: boolean;
    schedulePlan: TaskSchedulePlan | null;
    cronExpression: string | null;
    timezone: string;
    nextRunAt: Date | null;
  };
  now?: Date;
}

function extractDependencies(spec: WorkflowSpecV1): {
  nodeDependencies: string[];
  sourceDependencies: string[];
} {
  const nodeDeps = new Set<string>();
  const sourceDeps = new Set<string>();

  for (const node of spec.nodes) {
    const version = node.version ?? getNodeDefinition(node.kind).version;
    nodeDeps.add(`${node.kind}@${version}`);

    if (node.kind === 'official.read') {
      const policy = node.params.sourcePolicy;
      if (typeof policy === 'string' && policy) {
        sourceDeps.add(`official:${policy}`);
      }
    } else if (node.kind === 'hot.list' || node.kind === 'history.read') {
      const sources = node.params.sources;
      if (Array.isArray(sources)) {
        for (const source of sources) {
          if (typeof source === 'string' && source) {
            sourceDeps.add(`hot:${source}`);
          }
        }
      }
    } else if (node.kind === 'web.search') {
      const providers = node.params.providers;
      if (Array.isArray(providers)) {
        for (const provider of providers) {
          if (typeof provider === 'string' && provider) {
            sourceDeps.add(`search:${provider}`);
          }
        }
      }
    }
  }

  return {
    nodeDependencies: [...nodeDeps].sort(),
    sourceDependencies: [...sourceDeps].sort(),
  };
}

function checkMajorContractCompatibility(
  workflow: Workflow,
  contractMajor: number,
  schemaHash: string,
  semanticsHash: string,
): boolean {
  const recorded = workflow.majorContracts?.[String(contractMajor)];
  if (!recorded) return true;
  return (
    recorded.schemaHash === schemaHash &&
    recorded.semanticsHash === semanticsHash
  );
}

/**
 * 阶段 2 持久化门面：统一保障工作流六个集合与任务中心审计的原子边界、
 * 版本链一致性、首期选定与公开周期隔离。
 */
@Injectable()
export class WorkflowPersistenceService {
  private readonly logger = new Logger(WorkflowPersistenceService.name);

  constructor(
    private readonly workflows: WorkflowRepository,
    private readonly versions: WorkflowVersionRepository,
    private readonly results: WorkflowResultRepository,
    private readonly evidence: WorkflowEvidenceRepository,
    private readonly previews: WorkflowPreviewRepository,
    private readonly quotaUsage: WorkflowQuotaUsageRepository,
    private readonly taskRuns: TaskRunsService,
  ) {}

  async ensureAllIndexes(): Promise<void> {
    await Promise.all([
      this.workflows.ensureIndexes(),
      this.versions.ensureIndexes(),
      this.results.ensureIndexes(),
      this.evidence.ensureIndexes(),
      this.previews.ensureIndexes(),
      this.quotaUsage.ensureIndexes(),
    ]);
  }

  /**
   * 保存不可变执行版本并原子提交版本链头：
   * - 私有栏目或已公开栏目的同主版修订：直接生效（activation='active'）；
   * - 已公开栏目的跨主版变更：保存为待切换版本（activation='candidate'），
   *   保留原 activeReleaseId 继续服务既有计划。
   */
  async saveReleaseVersion(
    input: SaveReleaseInput,
  ): Promise<SaveReleaseResult> {
    const workflow = await this.workflows.findById(input.workflowId);
    if (!workflow) {
      return { ok: false, code: 'not_found', message: '工作流栏目不存在' };
    }
    if (workflow.archivedAt) {
      return { ok: false, code: 'archived', message: '已归档栏目无法发布版本' };
    }
    if (workflow.editRevision !== input.baseRevision) {
      return {
        ok: false,
        code: 'revision_conflict',
        message: '草稿已被其他修改更新，请刷新后重试',
        currentRevision: workflow.editRevision,
        currentEditorRevision: workflow.editorRevision ?? 0,
        currentLayoutRevision: workflow.layoutRevision ?? 0,
      };
    }
    if (workflow.editorDraft != null) {
      return {
        ok: false,
        code: 'editor_draft_pending',
        message: '存在待修复的画布编辑草稿，请先修复或重置后再保存执行版本',
        currentRevision: workflow.editRevision,
        currentEditorRevision: workflow.editorRevision ?? 0,
        currentLayoutRevision: workflow.layoutRevision ?? 0,
      };
    }
    if (workflow.draftHash !== input.draftHash) {
      return {
        ok: false,
        code: 'draft_hash_mismatch',
        message: '草稿摘要与当前已保存内容不一致，请先保存草稿',
        currentRevision: workflow.editRevision,
      };
    }

    const compiled = compileWorkflowSpec(workflow.draftSpec, {
      deliveryMode:
        workflow.publication.deliveryMode ??
        workflow.draftSpec.output.deliveryMode ??
        'api_only',
    });
    if (!compiled.ok) {
      return {
        ok: false,
        code: 'spec_invalid',
        message: '工作流定义未通过静态校验',
        issues: compiled.issues,
      };
    }

    const { schemaHash, semanticsHash, draftHash, acquisitionHash } =
      compiled.compiled.hashes;

    if (
      !checkMajorContractCompatibility(
        workflow,
        input.contractMajor,
        schemaHash,
        semanticsHash,
      )
    ) {
      return {
        ok: false,
        code: 'major_contract_mismatch',
        message: `主版本 v${input.contractMajor} 已有不同的契约或字段语义摘要，请升级新的主版本号`,
      };
    }

    // 检查是否需要跨主版本（若当前活跃版本已存在且主版一致但契约/语义改变，拒绝留在同主版）
    if (workflow.activeReleaseId) {
      const activeVersion = await this.versions.findByWorkflowAndId(
        workflow._id,
        workflow.activeReleaseId,
      );
      if (
        activeVersion &&
        activeVersion.contractMajor === input.contractMajor &&
        (activeVersion.schemaHash !== schemaHash ||
          activeVersion.semanticsHash !== semanticsHash)
      ) {
        return {
          ok: false,
          code: 'major_contract_mismatch',
          message: `输出结构或字段语义已发生变化，不能继续沿用主版本 v${input.contractMajor}，请递增主版本号`,
        };
      }
    }

    const isCrossMajorOnPublic =
      workflow.publication.visible &&
      workflow.publication.activeMajor !== null &&
      workflow.publication.activeMajor !== input.contractMajor;

    const activation: SaveReleaseActivation = isCrossMajorOnPublic
      ? 'candidate'
      : 'active';

    const releaseId = randomUUID();
    const releaseNo =
      (await this.versions.findLatestReleaseNo(workflow._id)) + 1;
    const deps = extractDependencies(compiled.compiled.spec);

    let version: WorkflowVersion;
    try {
      version = await this.versions.createImmutable({
        id: releaseId,
        workflowId: workflow._id,
        releaseNo,
        parentReleaseId: workflow.latestReleaseId,
        contractMajor: input.contractMajor,
        spec: compiled.compiled.spec,
        draftHash,
        schemaHash,
        semanticsHash,
        acquisitionHash,
        nodeDependencies: deps.nodeDependencies,
        sourceDependencies: deps.sourceDependencies,
        createdBy: input.actor,
        createdAt: input.now ?? new Date(),
      });
    } catch (error) {
      // 并发保存执行版本时两个请求可能拿到同一个 releaseNo（唯一索引兜底），
      // 应返回可重试的 409 而不是被统一映射成 503“存储不可用”。
      if (isMongoDuplicate(error)) {
        return {
          ok: false,
          code: 'revision_conflict',
          message: '保存执行版本时发生并发冲突，请刷新后重试',
          currentRevision: workflow.editRevision,
          currentEditorRevision: workflow.editorRevision ?? 0,
          currentLayoutRevision: workflow.layoutRevision ?? 0,
        };
      }
      throw error;
    }

    const committed = await this.workflows.commitReleaseHead({
      workflowId: workflow._id,
      baseRevision: input.baseRevision,
      expectedLatestReleaseId: workflow.latestReleaseId,
      releaseId,
      activateImmediately: activation === 'active',
      updatedBy: input.actor,
    });

    if (!committed.ok) {
      // 版本已写入但未能提交进链头：删除本次创建的孤儿版本，避免它出现在版本历史里。
      await this.versions.deleteById(version._id).catch((error: unknown) => {
        this.logger.warn(
          `清理未提交的执行版本失败（${version._id}）：${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
      if (committed.reason === 'editor_draft_pending') {
        return {
          ok: false,
          code: 'editor_draft_pending',
          message: '存在待修复的画布编辑草稿，请先修复或重置后再保存执行版本',
          currentRevision: committed.currentRevision,
          currentEditorRevision: committed.currentEditorRevision,
          currentLayoutRevision: committed.currentLayoutRevision,
        };
      }
      return {
        ok: false,
        code:
          committed.reason === 'not_found' ? 'not_found' : 'revision_conflict',
        message: '提交版本链头时发生并发冲突，请刷新后重试',
        currentRevision: committed.currentRevision,
        currentEditorRevision: committed.currentEditorRevision,
        currentLayoutRevision: committed.currentLayoutRevision,
      };
    }

    return {
      ok: true,
      version,
      activation,
      editRevision: committed.workflow.editRevision,
    };
  }

  /**
   * 回滚执行定义：校验目标属于本栏目的版本链，复制定义写入新递增版本并记录 restoredFromReleaseId。
   * 跨主版本回滚同样进入 candidate 状态，须先私下验证首期再切换主版本。
   */
  async rollbackVersion(
    input: RollbackVersionInput,
  ): Promise<SaveReleaseResult> {
    const workflow = await this.workflows.findById(input.workflowId);
    if (!workflow) {
      return { ok: false, code: 'not_found', message: '工作流栏目不存在' };
    }
    if (workflow.archivedAt) {
      return { ok: false, code: 'archived', message: '已归档栏目无法回滚' };
    }
    if (workflow.editRevision !== input.baseRevision) {
      return {
        ok: false,
        code: 'revision_conflict',
        message: '栏目配置已被其他修改更新',
        currentRevision: workflow.editRevision,
        currentEditorRevision: workflow.editorRevision ?? 0,
        currentLayoutRevision: workflow.layoutRevision ?? 0,
      };
    }
    if (workflow.editorDraft != null) {
      return {
        ok: false,
        code: 'editor_draft_pending',
        message: '存在待修复的画布编辑草稿，请先修复或重置后再回滚版本',
        currentRevision: workflow.editRevision,
        currentEditorRevision: workflow.editorRevision ?? 0,
        currentLayoutRevision: workflow.layoutRevision ?? 0,
      };
    }

    const target = await this.versions.findByWorkflowAndId(
      workflow._id,
      input.targetReleaseId,
    );
    if (!target) {
      return {
        ok: false,
        code: 'not_found',
        message: '目标版本不属于当前栏目或不存在',
      };
    }

    if (
      !checkMajorContractCompatibility(
        workflow,
        target.contractMajor,
        target.schemaHash,
        target.semanticsHash,
      )
    ) {
      return {
        ok: false,
        code: 'major_contract_mismatch',
        message: `目标版本的主版本 v${target.contractMajor} 契约摘要与历史发行记录不匹配`,
      };
    }

    const isCrossMajorOnPublic =
      workflow.publication.visible &&
      workflow.publication.activeMajor !== null &&
      workflow.publication.activeMajor !== target.contractMajor;
    const activation: SaveReleaseActivation = isCrossMajorOnPublic
      ? 'candidate'
      : 'active';

    const releaseId = randomUUID();
    const releaseNo =
      (await this.versions.findLatestReleaseNo(workflow._id)) + 1;

    let version: WorkflowVersion;
    try {
      version = await this.versions.createImmutable({
        id: releaseId,
        workflowId: workflow._id,
        releaseNo,
        parentReleaseId: workflow.latestReleaseId,
        restoredFromReleaseId: target._id,
        contractMajor: target.contractMajor,
        spec: target.spec,
        draftHash: target.draftHash,
        schemaHash: target.schemaHash,
        semanticsHash: target.semanticsHash,
        acquisitionHash: target.acquisitionHash,
        nodeDependencies: target.nodeDependencies,
        sourceDependencies: target.sourceDependencies,
        createdBy: input.actor,
        createdAt: input.now ?? new Date(),
      });
    } catch (error) {
      if (isMongoDuplicate(error)) {
        return {
          ok: false,
          code: 'revision_conflict',
          message: '回滚版本时发生并发冲突，请刷新后重试',
          currentRevision: workflow.editRevision,
          currentEditorRevision: workflow.editorRevision ?? 0,
          currentLayoutRevision: workflow.layoutRevision ?? 0,
        };
      }
      throw error;
    }

    const committed = await this.workflows.commitReleaseHead({
      workflowId: workflow._id,
      baseRevision: input.baseRevision,
      expectedLatestReleaseId: workflow.latestReleaseId,
      releaseId,
      activateImmediately: activation === 'active',
      updatedBy: input.actor,
    });

    if (!committed.ok) {
      await this.versions.deleteById(version._id).catch((error: unknown) => {
        this.logger.warn(
          `清理未提交的回滚版本失败（${version._id}）：${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      });
      if (committed.reason === 'editor_draft_pending') {
        return {
          ok: false,
          code: 'editor_draft_pending',
          message: '存在待修复的画布编辑草稿，请先修复或重置后再回滚版本',
          currentRevision: committed.currentRevision,
          currentEditorRevision: committed.currentEditorRevision,
          currentLayoutRevision: committed.currentLayoutRevision,
        };
      }
      return {
        ok: false,
        code:
          committed.reason === 'not_found' ? 'not_found' : 'revision_conflict',
        message: '提交回滚版本时发生并发冲突，请刷新后重试',
        currentRevision: committed.currentRevision,
        currentEditorRevision: committed.currentEditorRevision,
        currentLayoutRevision: committed.currentLayoutRevision,
      };
    }

    return {
      ok: true,
      version,
      activation,
      editRevision: committed.workflow.editRevision,
    };
  }

  /**
   * 首次上线或切换主版本：
   * 1. 核对目标 releaseId 属于本栏目且满足所选 deliveryMode（如 reader_and_api 须有合法阅读映射）；
   * 2. 核对选定 issueId 属于本栏目、目标 releaseId、状态 success、outcome='edition' 且未被撤回；
   * 3. 一次原子条件更新写入公开周期、新主版批次（跨主版关闭旧批次）、activeReleaseId 与计划；
   * 4. 为选定首期补记 issuedAt（保留原 asOf）。
   */
  async publishOrSwitchMajor(
    input: PublishChannelInput,
  ): Promise<PublishChannelResult> {
    const now = input.now ?? new Date();
    const workflow = await this.workflows.findById(input.workflowId);
    if (!workflow) {
      return { ok: false, code: 'not_found', message: '工作流栏目不存在' };
    }
    if (workflow.archivedAt) {
      return { ok: false, code: 'archived', message: '已归档栏目无法上线' };
    }
    if (workflow.editRevision !== input.baseRevision) {
      return {
        ok: false,
        code: 'revision_conflict',
        message: '栏目配置已被其他修改更新',
        currentRevision: workflow.editRevision,
      };
    }

    const version = await this.versions.findByWorkflowAndId(
      workflow._id,
      input.releaseId,
    );
    if (!version) {
      return {
        ok: false,
        code: 'release_not_found',
        message: '指定的执行版本不存在或不属于当前栏目',
      };
    }

    // 校验阅读映射与目标 deliveryMode 匹配
    const compiled = compileWorkflowSpec(version.spec, {
      deliveryMode: input.deliveryMode,
    });
    if (!compiled.ok) {
      return {
        ok: false,
        code: 'reader_view_invalid',
        message: '目标版本不满足所选交付方式的阅读映射要求',
        issues: compiled.issues,
      };
    }

    if (
      !checkMajorContractCompatibility(
        workflow,
        version.contractMajor,
        version.schemaHash,
        version.semanticsHash,
      )
    ) {
      return {
        ok: false,
        code: 'major_contract_mismatch',
        message: `主版本 v${version.contractMajor} 的契约摘要与历史发行不一致`,
      };
    }

    // 严格核对选定首期：必须属于本栏目、同一执行版本、成功、edition、未撤回（拒绝试跑 ID / 跨栏目期次 / no_change）
    const firstIssue = await this.results.findByWorkflowAndId(
      workflow._id,
      input.issueId,
    );
    if (
      !firstIssue ||
      firstIssue.releaseId !== version._id ||
      firstIssue.state !== 'success' ||
      firstIssue.outcome !== 'edition' ||
      firstIssue.withdrawnAt !== null
    ) {
      return {
        ok: false,
        code: 'issue_invalid',
        message:
          '所选首期必须是当前栏目目标版本已成功生成且未撤回的正式期次（不能使用试跑、跨栏目或已撤回记录）',
      };
    }

    // 跨主版切换沿用原 cycleId 并关闭旧活跃批次；首次上线或下架后重上线开启新 cycleId
    const isSwitchingWithinCycle =
      workflow.publication.visible && workflow.publication.cycleId !== null;
    const cycleId = isSwitchingWithinCycle
      ? workflow.publication.cycleId!
      : randomUUID();
    const existingBatches: WorkflowPublicationBatch[] = isSwitchingWithinCycle
      ? workflow.publication.batches.map((batch) => ({
          ...batch,
          closedAt: batch.closedAt ?? now,
        }))
      : [];

    const newBatch: WorkflowPublicationBatch = {
      major: version.contractMajor,
      batchId: randomUUID(),
      releaseId: version._id,
      firstIssueId: firstIssue._id,
      openedAt: now,
      closedAt: null,
      schemaHash: version.schemaHash,
      semanticsHash: version.semanticsHash,
    };

    const committed = await this.workflows.publishOrSwitchMajor({
      workflowId: workflow._id,
      baseRevision: input.baseRevision,
      cycleId,
      deliveryMode: input.deliveryMode,
      activeMajor: version.contractMajor,
      activeReleaseId: version._id,
      batches: [...existingBatches, newBatch],
      majorContract: {
        major: version.contractMajor,
        schemaHash: version.schemaHash,
        semanticsHash: version.semanticsHash,
      },
      schedule: input.schedule,
      updatedBy: input.actor,
    });

    if (!committed.ok) {
      return {
        ok: false,
        code:
          committed.reason === 'not_found' ? 'not_found' : 'revision_conflict',
        message: '上线操作与其他修改冲突，原对外状态未受影响',
        currentRevision: committed.currentRevision,
      };
    }

    // 公开状态已经原子提交；首期 issuedAt 属于展示元数据的补写，
    // 失败不应让客户端收到 503 后重试（重试会得到 409 的自相矛盾状态）。
    try {
      await this.results.stampFirstIssuePublished(
        workflow._id,
        firstIssue._id,
        now,
      );
    } catch (error) {
      this.logger.warn(
        `补写首期 issuedAt 失败（${firstIssue._id}）：${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }

    return { ok: true, workflow: committed.workflow };
  }

  /**
   * 后台幂等补齐任务中心终态审计：按 runId + attemptSeq 写入 `task_runs`，
   * 成功后清除 `auditPendingAttemptSeq`；旧尝试绝不覆盖新尝试；超出 30 天保留期跳过回填。
   */
  async backfillPendingAudits(
    limit = 50,
    now: Date = new Date(),
  ): Promise<{ processed: number; written: number; skipped: number }> {
    const pending = await this.results.findAuditPending(limit);
    let written = 0;
    let skipped = 0;

    for (const run of pending) {
      const attemptSeq = run.auditPendingAttemptSeq;
      if (attemptSeq === null) continue;
      if (run.state !== 'success' && run.state !== 'failed') continue;

      const workflow = await this.workflows.findById(run.workflowId);
      const startedAt = run.startedAt ?? run.createdAt ?? now;
      const finishedAt = run.finishedAt ?? now;

      const outcome = await this.taskRuns.recordWorkflowTerminalAudit(
        {
          id: run._id,
          taskKey: `workflow/${run.workflowId}`,
          trigger: run.trigger,
          status: run.state,
          startedAt,
          finishedAt,
          durationMs: Math.max(0, finishedAt.getTime() - startedAt.getTime()),
          actor: run.actor,
          attemptSeq,
          summary: {
            workflowId: run.workflowId,
            workflowName: workflow?.name ?? run.workflowId,
            releaseId: run.releaseId,
            contractMajor: run.contractMajor,
            runKind: run.runKind,
            outcome: run.outcome,
            asOf: run.asOf.toISOString(),
            validItemCount: run.validItemCount,
            coverage: run.coverage,
          },
          ...(run.errorMessage ? { error: run.errorMessage } : {}),
        },
        now,
      );

      if (outcome === 'written') {
        written += 1;
      } else {
        skipped += 1;
      }
      await this.results.clearAuditPending(run._id, attemptSeq);
    }

    return { processed: pending.length, written, skipped };
  }

  findLatestPublicEdition(
    workflow: Pick<Workflow, '_id' | 'publication'>,
    major: number,
  ): Promise<PublicWorkflowEdition | null> {
    return this.results.findLatestPublicEdition(workflow, major);
  }

  listRecentPublicEditions(
    workflow: Pick<Workflow, '_id' | 'publication'>,
    major: number,
    limit = 10,
  ): Promise<PublicWorkflowEdition[]> {
    return this.results.listRecentPublicEditions(workflow, major, limit);
  }

  findPublicEditionByIssueId(
    workflow: Pick<Workflow, '_id' | 'publication'>,
    issueId: string,
  ): Promise<PublicWorkflowEdition | null> {
    return this.results.findPublicEditionByIssueId(workflow, issueId);
  }
}
