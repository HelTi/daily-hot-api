import {
  BadRequestException,
  ConflictException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  Optional,
  PayloadTooLargeException,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import {
  WORKFLOW_OFFICIAL_DESCRIPTION_MAX_LENGTH,
  WORKFLOW_OFFICIAL_MAX_MANAGED_POLICIES,
  validateOfficialSourcePolicyName,
  validateOfficialSourcePrefixes,
} from '../../config/validation.schema';
import { DeepseekSearchClient } from '../../daily-brief/clients/deepseek-search.client';
import { TavilySearchClient } from '../../daily-brief/clients/tavily-search.client';
import { WorkflowEvidenceRepository } from '../../database/repositories/workflow-evidence.repository';
import { WorkflowOfficialSourceRepository } from '../../database/repositories/workflow-official-source.repository';
import { WorkflowPreviewRepository } from '../../database/repositories/workflow-preview.repository';
import {
  WorkflowQuotaUsageRepository,
  workflowQuotaUtcWindow,
} from '../../database/repositories/workflow-quota-usage.repository';
import { WorkflowResultRepository } from '../../database/repositories/workflow-result.repository';
import { WorkflowVersionRepository } from '../../database/repositories/workflow-version.repository';
import {
  WorkflowRepository,
  WorkflowSlugConflictError,
} from '../../database/repositories/workflow.repository';
import type { Workflow } from '../../database/schemas/workflow.schema';
import type { WorkflowPreview } from '../../database/schemas/workflow-preview.schema';
import type { WorkflowResult } from '../../database/schemas/workflow-result.schema';
import type { WorkflowVersion } from '../../database/schemas/workflow-version.schema';
import { HotListsService } from '../../host-lists/hot-lists.service';
import { computeNextRunAt } from '../../task-schedules/cron-next-run';
import {
  BUILTIN_WORKFLOW_TEMPLATES,
  WORKFLOW_HARD_LIMITS,
  WORKFLOW_MAX_AI_EXTRACT_NODES,
  WORKFLOW_MAX_DEPTH,
  WORKFLOW_MAX_EDITOR_DRAFT_BYTES,
  WORKFLOW_MAX_EDITOR_LAYOUT_BYTES,
  WORKFLOW_MAX_FIELDS,
  WORKFLOW_MAX_NODES,
  WORKFLOW_MAX_SCHEMA_BYTES,
  WORKFLOW_NODE_ID_PATTERN,
  WORKFLOW_OUTPUT_NODE_ID,
  compileWorkflowSpec,
  computeWorkflowHashes,
  getWorkflowTemplate,
  isSafePropertyName,
  isValidWorkflowSlug,
  listNodeCapabilities,
  pruneEditorLayout,
  renderReaderView,
  sha256Canonical,
  validateEditorDraftStructure,
  validateEditorLayoutStructure,
} from '../../workflows/definition';
import {
  AiWorkflowClient,
  WorkflowAiOutputError,
} from '../../workflows/execution/ai-workflow.client';
import { QuotaLedgerService } from '../../workflows/execution/quota-ledger.service';
import {
  compileWorkflowSchedulePlan,
  computeWorkflowWindow,
  isValidIanaTimeZone,
  previewScheduleWindows,
} from '../../workflows/execution/window';
import { WorkflowRunnerService } from '../../workflows/execution/workflow-runner.service';
import { FeedsPublicService } from '../../workflows/feeds-public.service';
import { WorkflowPersistenceService } from '../../workflows/persistence/workflow-persistence.service';
import type {
  WorkflowDeliveryMode,
  WorkflowEditorStatus,
  WorkflowReaderViewModel,
  WorkflowSpecV1,
  WorkflowTraceDetails,
  WorkflowValidationIssue,
  WorkflowWindowSpec,
} from '../../workflows/workflow.types';
import { WorkflowsConfigService } from '../../workflows/workflows.config';
import type {
  AdminFieldError,
  AdminWorkflowAssistNodeRequest,
  AdminWorkflowAssistNodeResponse,
  AdminWorkflowAttentionLevel,
  AdminWorkflowCapabilitiesResponse,
  AdminWorkflowDailyUsage,
  AdminWorkflowDetail,
  AdminWorkflowDiagnosticItem,
  AdminWorkflowEvidenceBrief,
  AdminWorkflowOfficialSourceOrigin,
  AdminWorkflowOfficialSourcePolicy,
  AdminWorkflowOfficialSourceReference,
  AdminWorkflowOfficialSourcesResponse,
  AdminWorkflowPreviewItem,
  AdminWorkflowRunDetail,
  AdminWorkflowRunItem,
  AdminWorkflowSaveEditorDraftResponse,
  AdminWorkflowSaveEditorLayoutResponse,
  AdminWorkflowSchedulePreviewResponse,
  AdminWorkflowSummary,
  AdminWorkflowValidateResponse,
  AdminWorkflowVersionItem,
  TaskSchedulePlan,
} from '../contracts';

function toVersionDto(version: WorkflowVersion): AdminWorkflowVersionItem {
  return {
    releaseId: version._id,
    releaseNo: version.releaseNo,
    parentReleaseId: version.parentReleaseId,
    restoredFromReleaseId: version.restoredFromReleaseId,
    contractMajor: version.contractMajor,
    draftHash: version.draftHash,
    schemaHash: version.schemaHash,
    semanticsHash: version.semanticsHash,
    acquisitionHash: version.acquisitionHash,
    nodeDependencies: version.nodeDependencies,
    sourceDependencies: version.sourceDependencies,
    createdBy: version.createdBy,
    createdAt: version.createdAt.toISOString(),
  };
}

function toRunDto(run: WorkflowResult): AdminWorkflowRunItem {
  return {
    runId: run._id,
    workflowId: run.workflowId,
    releaseId: run.releaseId,
    contractMajor: run.contractMajor,
    occurrenceKey: run.occurrenceKey,
    trigger: run.trigger,
    runKind: run.runKind,
    actor: run.actor,
    state: run.state,
    outcome: run.outcome,
    attemptSeq: run.attemptSeq,
    windowStart: run.windowStart.toISOString(),
    asOf: run.asOf.toISOString(),
    issuedAt: run.issuedAt?.toISOString() ?? null,
    lastCheckedAt: run.lastCheckedAt?.toISOString() ?? null,
    coverage: run.coverage,
    partialReasons: run.partialReasons ?? [],
    validItemCount: run.validItemCount ?? 0,
    snapshotId: run.snapshotId,
    payloadHash: run.payloadHash,
    withdrawnAt: run.withdrawnAt?.toISOString() ?? null,
    withdrawReason: run.withdrawReason,
    correctsIssueId: run.correctsIssueId,
    correctionConfirmedAt: run.correctionConfirmedAt?.toISOString() ?? null,
    errorCode: run.errorCode,
    errorMessage: run.errorMessage,
    usage: run.usage,
    createdAt: run.createdAt?.toISOString() ?? null,
    finishedAt: run.finishedAt?.toISOString() ?? null,
  };
}

@Injectable()
export class AdminWorkflowsService {
  constructor(
    private readonly config: WorkflowsConfigService,
    private readonly workflows: WorkflowRepository,
    private readonly versions: WorkflowVersionRepository,
    private readonly results: WorkflowResultRepository,
    private readonly evidence: WorkflowEvidenceRepository,
    private readonly previews: WorkflowPreviewRepository,
    private readonly quotaUsage: WorkflowQuotaUsageRepository,
    private readonly persistence: WorkflowPersistenceService,
    private readonly runner: WorkflowRunnerService,
    private readonly feedsPublic: FeedsPublicService,
    private readonly aiClient: AiWorkflowClient,
    private readonly quotaLedger: QuotaLedgerService,
    private readonly hotListsService: HotListsService,
    private readonly tavilyClient: TavilySearchClient,
    private readonly deepseekClient: DeepseekSearchClient,
    @Optional()
    private readonly officialSourcesRepo?: WorkflowOfficialSourceRepository,
  ) {}

  assertManageEnabled(): void {
    if (!this.config.manageEnabled) {
      throw new NotFoundException({
        code: 'not_found',
        message: '自定义简报工作流未启用',
      });
    }
  }

  private requireNonNegativeInt(value: unknown, field: string): number {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: `${field} 必须是非负整数`,
        fieldErrors: [{ field, message: '必须是非负整数' }],
      });
    }
    return value;
  }

  private requireOptionalTrimmedString(
    value: unknown,
    field: string,
    maxLength: number,
  ): string | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'string') {
      throw new BadRequestException({
        code: 'invalid_request',
        message: `${field} 必须是字符串`,
        fieldErrors: [{ field, message: '必须是字符串' }],
      });
    }
    const trimmed = value.trim();
    if (trimmed.length > maxLength) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: `${field} 不能超过 ${maxLength} 个字符`,
        fieldErrors: [{ field, message: `不能超过 ${maxLength} 个字符` }],
      });
    }
    return trimmed;
  }

  /**
   * 校验每日额度。管理端请求体是内联对象（无 DTO 校验），若把 `dailyLimits`
   * 写成 null/字符串会直接落库，随后栏目列表与详情读取 `dailyLimits.modelCalls`
   * 时抛 TypeError，整个工作流后台 500。这里在写库前拒绝非法结构。
   */
  private validateDailyLimits(
    value: unknown,
  ):
    | { searchCalls: number; articleReads: number; modelCalls: number }
    | undefined {
    if (value === undefined) return undefined;
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new BadRequestException({
        code: 'invalid_request',
        message:
          'dailyLimits 必须是包含 searchCalls/articleReads/modelCalls 的对象',
        fieldErrors: [{ field: 'dailyLimits', message: '必须是对象' }],
      });
    }
    const record = value as Record<string, unknown>;
    const limits = { searchCalls: 0, articleReads: 0, modelCalls: 0 };
    for (const key of ['searchCalls', 'articleReads', 'modelCalls'] as const) {
      const raw = record[key];
      if (
        typeof raw !== 'number' ||
        !Number.isInteger(raw) ||
        raw < 0 ||
        raw > 1_000_000
      ) {
        throw new BadRequestException({
          code: 'invalid_request',
          message: `dailyLimits.${key} 必须是 0–1000000 的整数`,
          fieldErrors: [
            {
              field: `dailyLimits.${key}`,
              message: '必须是 0–1000000 的整数',
            },
          ],
        });
      }
      limits[key] = raw;
    }
    return limits;
  }

  private requireContractMajor(value: unknown): number {
    if (
      typeof value !== 'number' ||
      !Number.isInteger(value) ||
      value < 1 ||
      value > 99
    ) {
      throw new UnprocessableEntityException({
        code: 'workflow_invalid_contract_major',
        message: 'contractMajor 必须是 1–99 的整数',
        fieldErrors: [
          { field: 'contractMajor', message: '必须是 1–99 的整数' },
        ],
      });
    }
    return value;
  }

  /** 计划预览直接接收窗口定义；非法结构会让窗口计算抛 RangeError → 500。 */
  private validateScheduleWindow(value: unknown): void {
    const invalid = (message: string): never => {
      throw new BadRequestException({
        code: 'invalid_request',
        message,
        fieldErrors: [{ field: 'window', message }],
      });
    };
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      invalid('window 参数不合法');
    }
    const record = value as Record<string, unknown>;
    const isInt = (raw: unknown, min: number, max: number): boolean =>
      typeof raw === 'number' &&
      Number.isInteger(raw) &&
      raw >= min &&
      raw <= max;
    const basisOk =
      record.basis === 'publishedAt' || record.basis === 'observedAt';
    if (record.mode === 'previous_slot') {
      if (
        !isInt(record.initialHours, 1, 168) ||
        !isInt(record.maxHours, 1, 336) ||
        (record.maxHours as number) < (record.initialHours as number) ||
        !basisOk
      ) {
        invalid('previous_slot 窗口参数不合法');
      }
      return;
    }
    if (record.mode === undefined || record.mode === 'fixed') {
      if (!isInt(record.hours, 1, 168) || !basisOk) {
        invalid('固定窗口参数不合法');
      }
      return;
    }
    invalid('仅支持固定窗口与上一档窗口');
  }

  private requireOptionalNonEmptyString(
    value: unknown,
    field: string,
  ): string | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'string' || value.trim() === '') {
      throw new BadRequestException({
        code: 'invalid_request',
        message: `${field} 必须是非空字符串`,
        fieldErrors: [{ field, message: '必须是非空字符串' }],
      });
    }
    return value.trim();
  }

  async getCapabilities(): Promise<AdminWorkflowCapabilitiesResponse> {
    this.assertManageEnabled();
    await this.config.refreshOfficialSources?.();
    const officialPolicies = Object.entries(this.config.officialSources).map(
      ([policy, prefixes]) => ({ policy, prefixes }),
    );
    return {
      nodes: listNodeCapabilities(),
      templates: [...BUILTIN_WORKFLOW_TEMPLATES],
      officialPolicies,
      hotSources: this.hotListsService.getAllSources(),
      hotSourceCatalog: this.hotListsService.getAllSourcesWithMetadata(),
      providers: {
        openaiConfigured: this.config.openaiConfigured,
        tavilyConfigured: this.tavilyClient.isConfigured(),
        deepseekSearchConfigured: this.deepseekClient.isConfigured(),
      },
      editorFeatures: {
        canvas: true,
      },
      graphLimits: {
        maxNodes: WORKFLOW_MAX_NODES,
        maxFields: WORKFLOW_MAX_FIELDS,
        maxDepth: WORKFLOW_MAX_DEPTH,
        maxAiExtractNodes: WORKFLOW_MAX_AI_EXTRACT_NODES,
        maxDraftBytes: WORKFLOW_MAX_EDITOR_DRAFT_BYTES,
        maxLayoutBytes: WORKFLOW_MAX_EDITOR_LAYOUT_BYTES,
        maxSchemaBytes: WORKFLOW_MAX_SCHEMA_BYTES,
        outputNodeId: WORKFLOW_OUTPUT_NODE_ID,
      },
    };
  }

  private collectOfficialPolicyReferences(
    workflows: readonly Workflow[],
  ): Map<string, AdminWorkflowOfficialSourceReference[]> {
    const refsByPolicy = new Map<
      string,
      AdminWorkflowOfficialSourceReference[]
    >();
    const addRef = (policy: string, wf: Workflow) => {
      const list = refsByPolicy.get(policy) ?? [];
      if (!list.some((item) => item.workflowId === wf._id)) {
        list.push({
          workflowId: wf._id,
          slug: wf.slug,
          name: wf.name,
          archived: Boolean(wf.archivedAt),
        });
        refsByPolicy.set(policy, list);
      }
    };

    for (const wf of workflows) {
      const nodeSets = [wf.draftSpec?.nodes ?? [], wf.editorDraft?.nodes ?? []];
      for (const nodes of nodeSets) {
        for (const node of nodes) {
          if (node.kind === 'official.read') {
            const policy =
              typeof node.params?.sourcePolicy === 'string'
                ? node.params.sourcePolicy.trim()
                : '';
            if (policy) addRef(policy, wf);
          } else if (node.kind === 'web.search') {
            const followUp = node.params?.followUp as
              { enabled?: unknown; sourcePolicy?: unknown } | undefined;
            if (
              followUp?.enabled === true &&
              typeof followUp.sourcePolicy === 'string' &&
              followUp.sourcePolicy.trim()
            ) {
              addRef(followUp.sourcePolicy.trim(), wf);
            }
          }
        }
      }
    }
    return refsByPolicy;
  }

  async listOfficialSources(): Promise<AdminWorkflowOfficialSourcesResponse> {
    this.assertManageEnabled();

    const envMap =
      this.config.getEnvOfficialSources?.() ?? this.config.officialSources;
    const managedDocs = this.officialSourcesRepo
      ? await this.withStorage(() => this.officialSourcesRepo!.findAll())
      : null;

    if (managedDocs) {
      await this.config.refreshOfficialSources?.();
    }

    const managedByPolicy = new Map<
      string,
      {
        prefixes: string[];
        description: string;
        updatedAt: string | null;
        updatedBy: string | null;
      }
    >();

    if (managedDocs) {
      for (const doc of managedDocs) {
        managedByPolicy.set(doc._id, {
          prefixes: [...doc.prefixes],
          description:
            typeof doc.description === 'string' ? doc.description : '',
          updatedAt:
            doc.updatedAt instanceof Date
              ? doc.updatedAt.toISOString()
              : doc.updatedAt
                ? new Date(doc.updatedAt).toISOString()
                : null,
          updatedBy: doc.updatedBy ?? null,
        });
      }
    } else {
      const fallbackManaged = this.config.getManagedOfficialSources?.() ?? {};
      for (const [policy, entry] of Object.entries(fallbackManaged)) {
        managedByPolicy.set(policy, {
          prefixes: [...entry.prefixes],
          description: entry.description,
          updatedAt: entry.updatedAt.toISOString(),
          updatedBy: entry.updatedBy,
        });
      }
    }

    const allWorkflows = await this.withStorage(() =>
      this.workflows.listAdmin({ includeArchived: true }),
    );
    const refsByPolicy = this.collectOfficialPolicyReferences(allWorkflows);

    const allPolicies = new Set<string>([
      ...Object.keys(envMap),
      ...managedByPolicy.keys(),
    ]);
    const items: AdminWorkflowOfficialSourcePolicy[] = [...allPolicies]
      .sort((a, b) => a.localeCompare(b))
      .map((policy) => {
        const hasEnv = Object.prototype.hasOwnProperty.call(envMap, policy);
        const managed = managedByPolicy.get(policy);
        const origin: AdminWorkflowOfficialSourceOrigin =
          managed && hasEnv ? 'override' : managed ? 'managed' : 'env';
        return {
          policy,
          prefixes: managed ? managed.prefixes : [...envMap[policy]],
          description: managed?.description ?? '',
          origin,
          ...(hasEnv ? { envPrefixes: [...envMap[policy]] } : {}),
          updatedAt: managed?.updatedAt ?? null,
          updatedBy: managed?.updatedBy ?? null,
          referencedWorkflows: refsByPolicy.get(policy) ?? [],
        };
      });

    return { items };
  }

  async upsertOfficialSource(
    rawPolicy: string,
    input: { prefixes?: unknown; description?: unknown },
    actor: string,
  ): Promise<AdminWorkflowOfficialSourcesResponse> {
    this.assertManageEnabled();
    if (!this.officialSourcesRepo) {
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message: '官网白名单存储服务未就绪',
      });
    }

    const policyCheck = validateOfficialSourcePolicyName(rawPolicy);
    if (!policyCheck.ok) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: policyCheck.message,
        fieldErrors: [{ field: 'policy', message: policyCheck.message }],
      });
    }

    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '请求体必须是 JSON 对象',
      });
    }

    const prefixCheck = validateOfficialSourcePrefixes(input.prefixes);
    if (!prefixCheck.ok) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: prefixCheck.message,
        fieldErrors: [{ field: 'prefixes', message: prefixCheck.message }],
      });
    }

    let description = '';
    if (input.description !== undefined && input.description !== null) {
      if (typeof input.description !== 'string') {
        throw new BadRequestException({
          code: 'invalid_request',
          message: '备注说明必须是字符串',
          fieldErrors: [
            { field: 'description', message: '备注说明必须是字符串' },
          ],
        });
      }
      description = input.description.trim();
      if (description.length > WORKFLOW_OFFICIAL_DESCRIPTION_MAX_LENGTH) {
        const msg = `备注说明最多 ${WORKFLOW_OFFICIAL_DESCRIPTION_MAX_LENGTH} 字`;
        throw new BadRequestException({
          code: 'invalid_request',
          message: msg,
          fieldErrors: [{ field: 'description', message: msg }],
        });
      }
    }

    const existing = await this.withStorage(() =>
      this.officialSourcesRepo!.findByPolicy(policyCheck.policy),
    );
    if (!existing) {
      const total = await this.withStorage(() =>
        this.officialSourcesRepo!.countAll(),
      );
      if (total >= WORKFLOW_OFFICIAL_MAX_MANAGED_POLICIES) {
        throw new UnprocessableEntityException({
          code: 'workflow_official_source_limit_exceeded',
          message: `后台最多管理 ${WORKFLOW_OFFICIAL_MAX_MANAGED_POLICIES} 组官网白名单策略`,
        });
      }
    }

    await this.withStorage(() =>
      this.officialSourcesRepo!.upsertPolicy({
        policy: policyCheck.policy,
        prefixes: prefixCheck.prefixes,
        description,
        updatedBy: actor,
      }),
    );

    await this.config.refreshOfficialSources?.();
    return this.listOfficialSources();
  }

  async deleteOfficialSource(
    rawPolicy: string,
  ): Promise<AdminWorkflowOfficialSourcesResponse> {
    this.assertManageEnabled();
    if (!this.officialSourcesRepo) {
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message: '官网白名单存储服务未就绪',
      });
    }

    const policyCheck = validateOfficialSourcePolicyName(rawPolicy);
    if (!policyCheck.ok) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: policyCheck.message,
        fieldErrors: [{ field: 'policy', message: policyCheck.message }],
      });
    }

    const deleted = await this.withStorage(() =>
      this.officialSourcesRepo!.deleteByPolicy(policyCheck.policy),
    );
    if (!deleted) {
      const envMap = this.config.getEnvOfficialSources?.() ?? {};
      if (Object.prototype.hasOwnProperty.call(envMap, policyCheck.policy)) {
        throw new BadRequestException({
          code: 'official_source_env_readonly',
          message:
            '该策略来自服务端环境变量 WORKFLOWS_OFFICIAL_SOURCES，请在部署环境中修改或移除',
        });
      }
      throw new NotFoundException({
        code: 'not_found',
        message: `未找到官网白名单策略 "${policyCheck.policy}"`,
      });
    }

    await this.config.refreshOfficialSources?.();
    return this.listOfficialSources();
  }

  previewSchedule(input: {
    plan: TaskSchedulePlan;
    timezone: string;
    window: WorkflowWindowSpec;
  }): AdminWorkflowSchedulePreviewResponse {
    this.assertManageEnabled();
    if (!input?.plan || !input?.timezone || !input?.window) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '请提供 plan、timezone 与 window',
      });
    }
    this.validateScheduleWindow(input.window);
    const preview = previewScheduleWindows({
      plan: input.plan,
      timezone: input.timezone,
      window: input.window,
    });
    if (!preview) {
      throw new UnprocessableEntityException({
        code: 'workflow_invalid_schedule',
        message:
          '计划参数或时区不合法（工作流仅支持按小时/按天/按周/按月，禁用分钟级高频）',
      });
    }
    return preview;
  }

  async createWorkflow(
    input: {
      slug: string;
      name: string;
      purpose?: string;
      maintenanceNote?: string;
      templateId?: string;
      copyFromReleaseId?: string;
      timezone?: string;
    },
    actor: string,
  ): Promise<AdminWorkflowDetail> {
    this.assertManageEnabled();
    await this.runner.ensureIndexesReady();

    const slug = String(input.slug ?? '').trim();
    const name = String(input.name ?? '').trim();
    if (!isValidWorkflowSlug(slug)) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'slug 不符合规范或命中系统保留字',
        fieldErrors: [
          {
            field: 'slug',
            message: '仅限 2–48 位小写字母、数字与连字符，且不能使用保留词',
          },
        ],
      });
    }
    if (!name || name.length > 64) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '栏目名称不能为空且不超过 64 字',
        fieldErrors: [{ field: 'name', message: '请输入 1–64 字的栏目名称' }],
      });
    }

    const timezone = input.timezone?.trim() || 'Asia/Shanghai';
    if (!isValidIanaTimeZone(timezone)) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '不支持的 IANA 时区',
        fieldErrors: [{ field: 'timezone', message: '请选择有效的时区' }],
      });
    }

    let draftSpec: WorkflowSpecV1;
    if (input.copyFromReleaseId) {
      const sourceVersion = await this.withStorage(() =>
        this.versions.findById(input.copyFromReleaseId!),
      );
      if (!sourceVersion) {
        throw new NotFoundException({
          code: 'not_found',
          message: '要复制的已保存版本不存在',
        });
      }
      draftSpec = sourceVersion.spec;
    } else {
      const tpl = getWorkflowTemplate(input.templateId || 'hot-ai-brief');
      if (!tpl) {
        throw new BadRequestException({
          code: 'invalid_request',
          message: `未知的工作流模板: ${String(input.templateId)}`,
        });
      }
      draftSpec = tpl.spec;
    }

    const hashes = computeWorkflowHashes(draftSpec);

    let created: Workflow;
    try {
      created = await this.withStorage(() =>
        this.workflows.create({
          id: randomUUID(),
          slug,
          name,
          purpose: input.purpose?.trim() ?? '',
          maintenanceNote: input.maintenanceNote?.trim() ?? '',
          draftSpec,
          draftHash: hashes.draftHash,
          timezone,
          updatedBy: actor,
        }),
      );
    } catch (error) {
      if (error instanceof WorkflowSlugConflictError) {
        throw new ConflictException({
          code: 'workflow_slug_conflict',
          message: error.message,
          fieldErrors: [{ field: 'slug', message: error.message }],
        });
      }
      throw error;
    }

    return this.buildWorkflowDetail(created);
  }

  async listWorkflows(query?: {
    includeArchived?: boolean;
    sourceDependency?: string;
  }): Promise<{ items: AdminWorkflowSummary[] }> {
    this.assertManageEnabled();

    let workflowIds: string[] | undefined;
    if (query?.sourceDependency) {
      const matched = await this.withStorage(() =>
        this.versions.findBySourceDependency(query.sourceDependency!),
      );
      workflowIds = [...new Set(matched.map((v) => v.workflowId))];
      if (workflowIds.length === 0) return { items: [] };
    }

    const list = await this.withStorage(() =>
      this.workflows.listAdmin({
        includeArchived: query?.includeArchived,
        workflowIds,
      }),
    );

    const summaries = await Promise.all(
      list.map((wf) => this.buildWorkflowSummary(wf)),
    );

    // “需要处理”分级排序：blocking > notice > none
    const rank: Record<AdminWorkflowAttentionLevel, number> = {
      blocking: 0,
      notice: 1,
      none: 2,
    };
    summaries.sort((a, b) => rank[a.attentionLevel] - rank[b.attentionLevel]);
    return { items: summaries };
  }

  async getWorkflowDetail(id: string): Promise<AdminWorkflowDetail> {
    this.assertManageEnabled();
    const wf = await this.requireWorkflow(id);
    return this.buildWorkflowDetail(wf);
  }

  async deleteDraft(id: string, baseRevisionRaw: number): Promise<void> {
    this.assertManageEnabled();
    const baseRevision = this.requireNonNegativeInt(
      baseRevisionRaw,
      'baseRevision',
    );
    // 产品不变量：曾公开上线的栏目只允许下架/归档，slug 永久保留；
    // 因此删除接口只处理从未公开的私有草稿，不提供 force 物理删除。
    const res = await this.withStorage(() =>
      this.workflows.deleteUnpublishedDraft(id, baseRevision),
    );

    if (res.ok) {
      await this.withStorage(() =>
        Promise.all([
          this.versions.deleteByWorkflow(id),
          this.results.deleteByWorkflow(id),
          this.previews.deleteByWorkflow(id),
          this.evidence.deleteByWorkflow(id),
          this.quotaUsage.deleteByWorkflow(id),
        ]),
      );
      this.feedsPublic.invalidateHomeDirectoryCache();
      return;
    }

    if (res.reason === 'not_found') {
      throw new NotFoundException({ code: 'not_found', message: '栏目不存在' });
    }
    if (res.reason === 'already_published') {
      throw new ConflictException({
        code: 'workflow_already_published',
        message: '已曾公开上线的栏目不可物理删除，请改用下线或归档',
        currentRevision: res.currentRevision,
      });
    }
    throw new ConflictException({
      code: 'revision_conflict',
      message: '栏目配置已被其他修改更新',
      currentRevision: res.currentRevision,
    });
  }

  async updateSettings(
    id: string,
    input: {
      baseRevision: number;
      name?: string;
      purpose?: string;
      maintenanceNote?: string;
      dailyLimits?: {
        searchCalls: number;
        articleReads: number;
        modelCalls: number;
      };
    },
    actor: string,
  ): Promise<AdminWorkflowDetail> {
    this.assertManageEnabled();
    const baseRevision = this.requireNonNegativeInt(
      input.baseRevision,
      'baseRevision',
    );
    const dailyLimits = this.validateDailyLimits(input.dailyLimits);
    const updated = await this.withStorage(() =>
      this.workflows.updateSettings({
        workflowId: id,
        baseRevision,
        name: this.requireOptionalTrimmedString(input.name, 'name', 64),
        purpose: this.requireOptionalTrimmedString(
          input.purpose,
          'purpose',
          500,
        ),
        maintenanceNote: this.requireOptionalTrimmedString(
          input.maintenanceNote,
          'maintenanceNote',
          2000,
        ),
        dailyLimits,
        updatedBy: actor,
      }),
    );
    return this.buildWorkflowDetail(this.unwrapCas(updated));
  }

  async saveDraft(
    id: string,
    input: { baseRevision: number; spec: unknown },
    actor: string,
  ): Promise<AdminWorkflowDetail> {
    this.assertManageEnabled();
    this.requireNonNegativeInt(input.baseRevision, 'baseRevision');
    const current = await this.requireWorkflow(id);
    if (current.editorDraft != null) {
      throw new ConflictException({
        code: 'workflow_editor_draft_pending',
        message: '存在待修复的画布编辑草稿，请先修复或重置后再使用此接口',
        currentRevision: current.editRevision,
        currentEditorRevision: current.editorRevision ?? 0,
        currentLayoutRevision: current.layoutRevision ?? 0,
      });
    }
    const compiled = compileWorkflowSpec(input.spec, {
      deliveryMode:
        (input.spec as { output?: { deliveryMode?: WorkflowDeliveryMode } })
          ?.output?.deliveryMode ??
        current.publication.deliveryMode ??
        'api_only',
    });
    if (!compiled.ok) {
      throw new UnprocessableEntityException({
        code: 'workflow_spec_invalid',
        message: '工作流定义未通过静态校验',
        fieldErrors: compiled.issues.map((i): AdminFieldError => ({
          field: i.path,
          message: i.message,
        })),
      });
    }

    const updated = await this.withStorage(() =>
      this.workflows.updateDraft({
        workflowId: id,
        baseRevision: input.baseRevision,
        draftSpec: compiled.compiled.spec,
        draftHash: compiled.compiled.hashes.draftHash,
        updatedBy: actor,
      }),
    );
    return this.buildWorkflowDetail(this.unwrapCas(updated));
  }

  async validateDraft(
    id: string,
    input: { draft: unknown },
  ): Promise<AdminWorkflowValidateResponse> {
    this.assertManageEnabled();
    const current = await this.requireWorkflow(id);
    const activeNodes = (current.editorDraft ?? current.draftSpec).nodes;
    const struct = validateEditorDraftStructure(input.draft, {
      existingNodes: activeNodes,
    });
    if (!struct.ok) {
      this.throwStructureError(struct);
    }

    const compiled = compileWorkflowSpec(struct.draft, {
      deliveryMode:
        struct.draft.output.deliveryMode ??
        current.publication.deliveryMode ??
        'api_only',
    });
    return compiled.ok
      ? { valid: true, issues: [] }
      : { valid: false, issues: compiled.issues };
  }

  async saveEditorDraft(
    id: string,
    input: {
      baseRevision: number;
      baseEditorRevision: number;
      draft: unknown;
      layout?: { baseLayoutRevision: number; value: unknown };
    },
    actor: string,
  ): Promise<AdminWorkflowSaveEditorDraftResponse> {
    this.assertManageEnabled();
    this.requireNonNegativeInt(input.baseRevision, 'baseRevision');
    this.requireNonNegativeInt(input.baseEditorRevision, 'baseEditorRevision');
    const current = await this.requireWorkflow(id);
    if (current.archivedAt) {
      throw new ConflictException({
        code: 'workflow_archived',
        message: '已归档栏目无法修改草稿',
      });
    }

    const activeNodes = (current.editorDraft ?? current.draftSpec).nodes;
    const struct = validateEditorDraftStructure(input.draft, {
      existingNodes: activeNodes,
    });
    if (!struct.ok) {
      this.throwStructureError(struct);
    }

    const allowedNodeIds = this.buildAllowedNodeIdSet(struct.draft);
    let incomingLayout: ReturnType<typeof pruneEditorLayout> | undefined;
    if (input.layout !== undefined) {
      if (
        typeof input.layout.baseLayoutRevision !== 'number' ||
        !Number.isInteger(input.layout.baseLayoutRevision) ||
        input.layout.baseLayoutRevision < 0
      ) {
        throw new BadRequestException({
          code: 'invalid_request',
          message: 'layout.baseLayoutRevision 必须是非负整数',
          fieldErrors: [
            {
              field: 'layout.baseLayoutRevision',
              message: '必须是非负整数',
            },
          ],
        });
      }
      const layoutCheck = validateEditorLayoutStructure(input.layout.value, {
        allowedNodeIds,
        strictKeys: true,
      });
      if (!layoutCheck.ok) {
        this.throwStructureError(layoutCheck);
      }
      incomingLayout = layoutCheck.layout;
    }

    const curEditorRev = current.editorRevision ?? 0;
    const curLayoutRev = current.layoutRevision ?? 0;
    if (
      current.editRevision !== input.baseRevision ||
      curEditorRev !== input.baseEditorRevision ||
      (input.layout !== undefined &&
        curLayoutRev !== input.layout.baseLayoutRevision)
    ) {
      throw new ConflictException({
        code: 'revision_conflict',
        message: '配置已被其他修改更新，请刷新后重试',
        currentRevision: current.editRevision,
        currentEditorRevision: curEditorRev,
        currentLayoutRevision: curLayoutRev,
      });
    }

    const compiled = compileWorkflowSpec(struct.draft, {
      deliveryMode:
        struct.draft.output.deliveryMode ??
        current.publication.deliveryMode ??
        'api_only',
    });

    const draftUnchanged = compiled.ok
      ? current.editorDraft == null &&
        compiled.compiled.hashes.draftHash === current.draftHash
      : current.editorDraft != null &&
        sha256Canonical(struct.draft) === sha256Canonical(current.editorDraft);

    const layoutUnchanged =
      incomingLayout != null &&
      current.editorLayout != null &&
      sha256Canonical(incomingLayout) === sha256Canonical(current.editorLayout);

    const prunedLayout =
      incomingLayout === undefined
        ? pruneEditorLayout(current.editorLayout, allowedNodeIds)
        : null;
    const layoutPrunedChanged =
      incomingLayout === undefined &&
      current.editorLayout != null &&
      prunedLayout != null &&
      sha256Canonical(prunedLayout) !== sha256Canonical(current.editorLayout);

    // 1. 内容与布局都未变：不写库、不递增修订号
    if (
      draftUnchanged &&
      (incomingLayout != null ? layoutUnchanged : !layoutPrunedChanged)
    ) {
      const detail = await this.buildWorkflowDetail(current);
      return {
        valid: compiled.ok,
        issues: compiled.ok ? [] : compiled.issues,
        ...(compiled.ok
          ? {
              normalizedSpec: compiled.compiled.spec,
              hashes: compiled.compiled.hashes,
            }
          : {}),
        workflow: detail,
      };
    }

    // 2. 只改变布局（内容未变）：只更新布局与 layoutRevision，不改 editRevision / editorRevision / updatedAt
    if (draftUnchanged && incomingLayout != null && !layoutUnchanged) {
      const layoutRes = await this.withStorage(() =>
        this.workflows.saveEditorLayout({
          workflowId: id,
          baseEditorRevision: input.baseEditorRevision,
          baseLayoutRevision: input.layout!.baseLayoutRevision,
          editorLayout: incomingLayout,
          now: new Date(),
        }),
      );
      const updatedWf = this.unwrapCas(layoutRes);
      const detail = await this.buildWorkflowDetail(updatedWf);
      return {
        valid: compiled.ok,
        issues: compiled.ok ? [] : compiled.issues,
        ...(compiled.ok
          ? {
              normalizedSpec: compiled.compiled.spec,
              hashes: compiled.compiled.hashes,
            }
          : {}),
        workflow: detail,
      };
    }

    // 3. 编辑内容变更（完整编译通过 -> 晋升为 draftSpec 并清空 editorDraft；未通过 -> 写入 editorDraft）
    const editorLayoutToSave =
      incomingLayout != null
        ? incomingLayout
        : layoutPrunedChanged
          ? prunedLayout
          : undefined;

    const saved = await this.withStorage(() =>
      this.workflows.saveEditorDraft({
        workflowId: id,
        baseRevision: input.baseRevision,
        baseEditorRevision: input.baseEditorRevision,
        ...(input.layout !== undefined
          ? { baseLayoutRevision: input.layout.baseLayoutRevision }
          : {}),
        mode: compiled.ok ? 'promote' : 'pending',
        ...(compiled.ok
          ? {
              draftSpec: compiled.compiled.spec,
              draftHash: compiled.compiled.hashes.draftHash,
              incrementEditRevision:
                compiled.compiled.hashes.draftHash !== current.draftHash,
            }
          : {}),
        editorDraft: compiled.ok ? null : struct.draft,
        editorBaseDraftHash: compiled.ok
          ? null
          : (current.editorBaseDraftHash ?? current.draftHash),
        ...(editorLayoutToSave !== undefined
          ? { editorLayout: editorLayoutToSave }
          : {}),
        now: new Date(),
        updatedBy: actor,
      }),
    );

    const updatedWf = this.unwrapCas(saved);
    const detail = await this.buildWorkflowDetail(updatedWf);
    return {
      valid: compiled.ok,
      issues: compiled.ok ? [] : compiled.issues,
      ...(compiled.ok
        ? {
            normalizedSpec: compiled.compiled.spec,
            hashes: compiled.compiled.hashes,
          }
        : {}),
      workflow: detail,
    };
  }

  async saveEditorLayout(
    id: string,
    input: {
      baseEditorRevision: number;
      baseLayoutRevision: number;
      layout: unknown;
    },
  ): Promise<AdminWorkflowSaveEditorLayoutResponse> {
    this.assertManageEnabled();
    this.requireNonNegativeInt(input.baseEditorRevision, 'baseEditorRevision');
    this.requireNonNegativeInt(input.baseLayoutRevision, 'baseLayoutRevision');
    const current = await this.requireWorkflow(id);
    if (current.archivedAt) {
      throw new ConflictException({
        code: 'workflow_archived',
        message: '已归档栏目无法修改画布布局',
      });
    }

    const activeDraft = current.editorDraft ?? current.draftSpec;
    const allowedNodeIds = this.buildAllowedNodeIdSet(activeDraft);
    const struct = validateEditorLayoutStructure(input.layout, {
      allowedNodeIds,
      strictKeys: true,
    });
    if (!struct.ok) {
      this.throwStructureError(struct);
    }

    const curEditorRev = current.editorRevision ?? 0;
    const curLayoutRev = current.layoutRevision ?? 0;
    if (
      curEditorRev !== input.baseEditorRevision ||
      curLayoutRev !== input.baseLayoutRevision
    ) {
      throw new ConflictException({
        code: 'revision_conflict',
        message: '画布状态或布局已被其他修改更新，请刷新后重试',
        currentRevision: current.editRevision,
        currentEditorRevision: curEditorRev,
        currentLayoutRevision: curLayoutRev,
      });
    }

    if (
      current.editorLayout != null &&
      sha256Canonical(struct.layout) === sha256Canonical(current.editorLayout)
    ) {
      return {
        editorLayout: current.editorLayout,
        layoutRevision: curLayoutRev,
        layoutUpdatedAt: current.layoutUpdatedAt
          ? new Date(current.layoutUpdatedAt).toISOString()
          : null,
      };
    }

    const saved = await this.withStorage(() =>
      this.workflows.saveEditorLayout({
        workflowId: id,
        baseEditorRevision: input.baseEditorRevision,
        baseLayoutRevision: input.baseLayoutRevision,
        editorLayout: struct.layout,
        now: new Date(),
      }),
    );
    const updated = this.unwrapCas(saved);
    return {
      editorLayout: updated.editorLayout ?? struct.layout,
      layoutRevision: updated.layoutRevision ?? curLayoutRev + 1,
      layoutUpdatedAt: updated.layoutUpdatedAt
        ? new Date(updated.layoutUpdatedAt).toISOString()
        : null,
    };
  }

  async resetEditorDraft(
    id: string,
    input: { baseRevision: number; baseEditorRevision: number },
    actor: string,
  ): Promise<AdminWorkflowDetail> {
    this.assertManageEnabled();
    this.requireNonNegativeInt(input.baseRevision, 'baseRevision');
    this.requireNonNegativeInt(input.baseEditorRevision, 'baseEditorRevision');
    const current = await this.requireWorkflow(id);
    if (current.archivedAt) {
      throw new ConflictException({
        code: 'workflow_archived',
        message: '已归档栏目无法重置草稿',
      });
    }

    const curEditorRev = current.editorRevision ?? 0;
    if (
      current.editRevision !== input.baseRevision ||
      curEditorRev !== input.baseEditorRevision
    ) {
      throw new ConflictException({
        code: 'revision_conflict',
        message: '草稿已被其他修改更新，请刷新后重试',
        currentRevision: current.editRevision,
        currentEditorRevision: curEditorRev,
        currentLayoutRevision: current.layoutRevision ?? 0,
      });
    }

    if (current.editorDraft == null && current.editorBaseDraftHash == null) {
      return this.buildWorkflowDetail(current);
    }

    const allowedNodeIds = this.buildAllowedNodeIdSet(current.draftSpec);
    const prunedLayout = pruneEditorLayout(
      current.editorLayout,
      allowedNodeIds,
    );
    const layoutChanged =
      current.editorLayout != null &&
      prunedLayout != null &&
      sha256Canonical(prunedLayout) !== sha256Canonical(current.editorLayout);

    const reset = await this.withStorage(() =>
      this.workflows.resetEditorDraft({
        workflowId: id,
        baseRevision: input.baseRevision,
        baseEditorRevision: input.baseEditorRevision,
        ...(layoutChanged ? { editorLayout: prunedLayout } : {}),
        updatedBy: actor,
      }),
    );
    return this.buildWorkflowDetail(this.unwrapCas(reset));
  }

  async compileNaturalLanguage(
    id: string,
    input: {
      instruction: string;
      baseRevision: number;
      baseEditorRevision?: number;
      sampleJson?: unknown;
    },
  ) {
    this.assertManageEnabled();
    const baseRevision = this.requireNonNegativeInt(
      input.baseRevision,
      'baseRevision',
    );
    if (input.baseEditorRevision !== undefined) {
      this.requireNonNegativeInt(
        input.baseEditorRevision,
        'baseEditorRevision',
      );
    }
    const instruction =
      typeof input.instruction === 'string' ? input.instruction.trim() : '';
    if (!instruction) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '请填写希望生成的自然语言描述',
        fieldErrors: [{ field: 'instruction', message: '不能为空' }],
      });
    }
    if (instruction.length > 2000) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'instruction 不能超过 2000 个字符',
        fieldErrors: [
          { field: 'instruction', message: '不能超过 2000 个字符' },
        ],
      });
    }
    if (!this.config.openaiConfigured) {
      throw new UnprocessableEntityException({
        code: 'workflow_model_unconfigured',
        message:
          '未配置 OPENAI_API_KEY，无法使用自然语言生成草稿；请前往「配置 → 运行时配置 → 共用模型」或环境变量中配置',
      });
    }
    const wf = await this.requireWorkflow(id);
    const curEditorRev = wf.editorRevision ?? 0;
    if (
      wf.editRevision !== baseRevision ||
      (input.baseEditorRevision !== undefined &&
        curEditorRev !== input.baseEditorRevision)
    ) {
      throw new ConflictException({
        code: 'revision_conflict',
        message: '草稿已被其他修改更新',
        currentRevision: wf.editRevision,
        currentEditorRevision: curEditorRev,
        currentLayoutRevision: wf.layoutRevision ?? 0,
      });
    }

    const budget = this.quotaLedger.createRunBudget({
      workflowId: wf._id,
      runId: `compile-${randomUUID()}`,
      attemptSeq: 1,
      runLimits: {
        searchCalls: 0,
        articleReads: 0,
        modelCalls: 2,
        deadlineMs: 60_000,
      },
      dailyLimits: wf.dailyLimits,
      now: () => new Date(),
    });
    const reservation = await budget.reserve('model', 1);
    if (!reservation.allowed) {
      throw new HttpException(
        {
          code: 'workflow_quota_exceeded',
          message: '栏目当日模型调用额度已耗尽',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    let result: Awaited<ReturnType<AiWorkflowClient['compileDraft']>>;
    try {
      result = await this.aiClient.compileDraft({
        instruction,
        sampleJson: input.sampleJson,
        allowedPolicies: Object.keys(this.config.officialSources),
        hotSources: this.hotListsService.getAllSources(),
        reserveRepairCall: async () => {
          const extra = await budget.reserve('model', 2);
          return extra.allowed;
        },
      });
    } catch (error) {
      // 失败必须归还本次额度预留，避免一次编译失败白耗当日模型额度。
      await reservation.release();
      if (
        error instanceof WorkflowAiOutputError &&
        error.code === 'ai_not_configured'
      ) {
        throw new UnprocessableEntityException({
          code: 'workflow_model_unconfigured',
          message: error.message,
        });
      }
      if (error instanceof WorkflowAiOutputError) {
        throw new UnprocessableEntityException({
          code: 'workflow_compile_failed',
          message: `自然语言草稿生成失败：${error.message}`,
        });
      }
      throw new ServiceUnavailableException({
        code: 'workflow_ai_unavailable',
        message: '模型服务暂不可用，请稍后重试',
      });
    }

    return {
      draftHash: wf.draftHash,
      baseDraftHash: wf.editorDraft
        ? sha256Canonical(wf.editorDraft)
        : wf.draftHash,
      editorRevision: curEditorRev,
      ...result,
    };
  }

  async assistNodeParams(
    id: string,
    input: AdminWorkflowAssistNodeRequest,
  ): Promise<AdminWorkflowAssistNodeResponse> {
    this.assertManageEnabled();

    if (input.nodeKind !== 'ai.extract' && input.nodeKind !== 'web.search') {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '仅支持对 ai.extract 与 web.search 节点使用 AI 修饰',
        fieldErrors: [
          {
            field: 'nodeKind',
            message: '仅支持 ai.extract 或 web.search',
          },
        ],
      });
    }

    const prompt = typeof input.prompt === 'string' ? input.prompt.trim() : '';
    if (!prompt) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '请填写希望 AI 生成或修饰的需求描述',
        fieldErrors: [{ field: 'prompt', message: '不能为空' }],
      });
    }
    if (prompt.length > 2000) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '需求描述不能超过 2000 个字符',
        fieldErrors: [{ field: 'prompt', message: '不能超过 2000 个字符' }],
      });
    }

    if (
      !input.currentParams ||
      typeof input.currentParams !== 'object' ||
      Array.isArray(input.currentParams)
    ) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'currentParams 必须是对象',
        fieldErrors: [{ field: 'currentParams', message: '必须是对象' }],
      });
    }

    const targetFields = input.targets?.fields !== false;
    const targetInstruction = input.targets?.instruction !== false;
    if (
      input.nodeKind === 'ai.extract' &&
      !targetFields &&
      !targetInstruction
    ) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '请至少选择一项需要优化的内容（提取字段或提取说明）',
        fieldErrors: [
          {
            field: 'targets',
            message: 'fields 与 instruction 不能同时关闭',
          },
        ],
      });
    }

    if (!this.config.openaiConfigured) {
      throw new UnprocessableEntityException({
        code: 'workflow_model_unconfigured',
        message:
          '未配置 OPENAI_API_KEY，无法使用节点 AI 修饰；请前往「配置 → 运行时配置 → 共用模型」或环境变量中配置',
      });
    }

    const wf = await this.requireWorkflow(id);
    if (wf.archivedAt) {
      throw new ConflictException({
        code: 'workflow_archived',
        message: '已归档栏目不支持继续编辑',
      });
    }

    const budget = this.quotaLedger.createRunBudget({
      workflowId: wf._id,
      runId: `assist-node-${randomUUID()}`,
      attemptSeq: 1,
      runLimits: {
        searchCalls: 0,
        articleReads: 0,
        modelCalls: 2,
        deadlineMs: 60_000,
      },
      dailyLimits: wf.dailyLimits,
      now: () => new Date(),
    });
    const reservation = await budget.reserve('model', 1);
    if (!reservation.allowed) {
      throw new HttpException(
        {
          code: 'workflow_quota_exceeded',
          message: '栏目当日模型调用额度已耗尽',
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const upstreamQueries = Array.isArray(input.context?.upstreamQueries)
      ? input.context.upstreamQueries
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter(Boolean)
          .slice(0, 12)
      : undefined;
    const outputMode =
      input.context?.outputMode === 'single_object' ||
      input.context?.outputMode === 'list'
        ? input.context.outputMode
        : undefined;
    const rawMaxSearchCalls = input.context?.maxSearchCalls;
    const maxSearchCalls =
      typeof rawMaxSearchCalls === 'number' &&
      Number.isInteger(rawMaxSearchCalls) &&
      rawMaxSearchCalls >= 1 &&
      rawMaxSearchCalls <= WORKFLOW_HARD_LIMITS.searchCalls
        ? rawMaxSearchCalls
        : undefined;

    try {
      return await this.aiClient.assistNodeParams({
        nodeKind: input.nodeKind,
        prompt,
        currentParams: input.currentParams,
        ...(input.nodeKind === 'ai.extract'
          ? {
              targets: {
                fields: targetFields,
                instruction: targetInstruction,
              },
            }
          : {}),
        workflowMeta: {
          name: wf.name,
          purpose: wf.purpose,
          timezone: wf.timezone,
        },
        ...(upstreamQueries?.length || outputMode || maxSearchCalls
          ? {
              context: {
                ...(upstreamQueries?.length ? { upstreamQueries } : {}),
                ...(outputMode ? { outputMode } : {}),
                ...(maxSearchCalls ? { maxSearchCalls } : {}),
              },
            }
          : {}),
        reserveRepairCall: async () => {
          const extra = await budget.reserve('model', 2);
          return extra.allowed;
        },
      });
    } catch (error) {
      await reservation.release();
      if (
        error instanceof WorkflowAiOutputError &&
        error.code === 'ai_not_configured'
      ) {
        throw new UnprocessableEntityException({
          code: 'workflow_model_unconfigured',
          message: error.message,
        });
      }
      if (error instanceof WorkflowAiOutputError) {
        throw new UnprocessableEntityException({
          code: 'workflow_assist_failed',
          message: `节点 AI 修饰失败：${error.message}`,
        });
      }
      throw new ServiceUnavailableException({
        code: 'workflow_ai_unavailable',
        message: '模型服务暂不可用，请稍后重试',
      });
    }
  }

  async triggerPreview(
    id: string,
    input: {
      draftHash: string;
      inputMode: 'live' | 'replay';
      snapshotId?: string;
    },
    idempotencyKey: string,
    actor: string,
  ): Promise<{ previewId: string; state: string }> {
    this.assertManageEnabled();
    await this.runner.ensureIndexesReady();
    const wf = await this.requireWorkflow(id);
    if (wf.archivedAt) {
      throw new ConflictException({
        code: 'workflow_archived',
        message: '已归档栏目停止受理新的试跑',
      });
    }
    if (input.inputMode !== 'live' && input.inputMode !== 'replay') {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'inputMode 仅支持 live 或 replay',
        fieldErrors: [{ field: 'inputMode', message: '仅支持 live 或 replay' }],
      });
    }
    if (typeof input.draftHash !== 'string' || input.draftHash.trim() === '') {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'draftHash 必须是非空字符串',
        fieldErrors: [{ field: 'draftHash', message: '必须是非空字符串' }],
      });
    }
    if (
      input.snapshotId !== undefined &&
      (typeof input.snapshotId !== 'string' || input.snapshotId.trim() === '')
    ) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'snapshotId 必须是非空字符串',
        fieldErrors: [{ field: 'snapshotId', message: '必须是非空字符串' }],
      });
    }
    const trimmedKey = idempotencyKey.trim();
    if (!trimmedKey) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '缺少 Idempotency-Key 请求头',
      });
    }

    const requestHash = sha256Canonical({
      draftHash: input.draftHash,
      inputMode: input.inputMode,
      snapshotId: input.snapshotId ?? null,
    });

    // 幂等优先：同一请求键与摘要返回原受理试跑，即使当前草稿随后已变更
    const existing = await this.withStorage(() =>
      this.previews.findByWorkflowAndRequestKey(wf._id, trimmedKey),
    );
    if (existing) {
      if (existing.requestHash !== requestHash) {
        throw new ConflictException({
          code: 'workflow_idempotency_conflict',
          message: '同一 Idempotency-Key 被复用于不同参数的试跑请求',
        });
      }
      return {
        previewId: existing._id,
        state: existing.state,
      };
    }

    if (wf.editorDraft != null) {
      throw new ConflictException({
        code: 'workflow_editor_draft_pending',
        message: '存在待修复的画布编辑草稿，请先修复使画布校验通过后再试跑',
        currentRevision: wf.editRevision,
        currentEditorRevision: wf.editorRevision ?? 0,
        currentLayoutRevision: wf.layoutRevision ?? 0,
      });
    }

    if (wf.draftHash !== input.draftHash) {
      throw new ConflictException({
        code: 'workflow_draft_hash_mismatch',
        message: '草稿已变更，请先保存最新草稿后再试跑',
        currentRevision: wf.editRevision,
      });
    }

    const compiledRes = compileWorkflowSpec(wf.draftSpec, {
      deliveryMode:
        wf.draftSpec.output.deliveryMode ??
        wf.publication.deliveryMode ??
        'api_only',
    });
    if (!compiledRes.ok) {
      throw new UnprocessableEntityException({
        code: 'workflow_spec_invalid',
        message: '工作流定义未通过静态校验',
        fieldErrors: compiledRes.issues.map((i): AdminFieldError => ({
          field: i.path,
          message: i.message,
        })),
      });
    }
    if (compiledRes.compiled.hashes.draftHash !== input.draftHash) {
      throw new ConflictException({
        code: 'workflow_draft_hash_mismatch',
        message: '草稿摘要与当前有效定义不一致，请先保存最新草稿后再试跑',
        currentRevision: wf.editRevision,
      });
    }

    const now = new Date();
    let windowStart: Date;
    let asOf: Date;

    if (input.inputMode === 'replay') {
      if (!input.snapshotId) {
        throw new BadRequestException({
          code: 'invalid_request',
          message: '回放模式必须提供 snapshotId',
        });
      }
      const rawSnap = await this.withStorage(() =>
        this.evidence.findRawByWorkflowAndId(wf._id, input.snapshotId!),
      );
      if (!rawSnap) {
        throw new NotFoundException({
          code: 'not_found',
          message: '证据快照不存在或不属于当前栏目',
        });
      }
      if (rawSnap.expiresAt <= now) {
        throw new GoneException({
          code: 'workflow_snapshot_expired',
          message: '证据快照已过期，请改用实时试跑',
        });
      }
      if (
        rawSnap.acquisitionHash !== compiledRes.compiled.hashes.acquisitionHash
      ) {
        throw new UnprocessableEntityException({
          code: 'workflow_replay_incompatible',
          message: '采集来源或时间窗口已变化，无法回放该快照，请使用实时试跑',
        });
      }
      windowStart = new Date(rawSnap.windowStart);
      asOf = new Date(rawSnap.asOf);
    } else {
      const computed = computeWorkflowWindow(
        compiledRes.compiled.spec.window,
        now,
        {
          cronExpression: wf.cronExpression,
          timezone: wf.timezone,
        },
      );
      windowStart = computed.windowStart;
      asOf = computed.asOf;
    }

    const enqueued = await this.withStorage(() =>
      this.previews.enqueueIdempotent({
        previewId: randomUUID(),
        workflowId: wf._id,
        requestKey: trimmedKey,
        requestHash,
        draftHash: input.draftHash,
        inputMode: input.inputMode,
        sourceSnapshotId: input.snapshotId ?? null,
        specSnapshotVersion: 1,
        specSnapshot: compiledRes.compiled.spec,
        windowStart,
        asOf,
        createdBy: actor,
        now,
      }),
    );

    if (!enqueued.ok) {
      throw new ConflictException({
        code: 'workflow_idempotency_conflict',
        message: '同一 Idempotency-Key 被复用于不同参数的试跑请求',
      });
    }

    if (enqueued.created) {
      this.runner.notifyWorkAvailable();
    }
    return {
      previewId: enqueued.preview._id,
      state: enqueued.preview.state,
    };
  }

  async getPreview(
    id: string,
    previewId: string,
  ): Promise<AdminWorkflowPreviewItem> {
    this.assertManageEnabled();
    const wf = await this.requireWorkflow(id);
    const preview = await this.withStorage(() =>
      this.previews.findByWorkflowAndId(wf._id, previewId),
    );
    if (!preview) {
      throw new NotFoundException({
        code: 'not_found',
        message: '试跑记录不存在',
      });
    }

    return this.buildPreviewDto(wf, preview);
  }

  async getPreviewNode(
    id: string,
    previewId: string,
    nodeId: string,
  ): Promise<WorkflowTraceDetails> {
    this.assertManageEnabled();
    const wf = await this.requireWorkflow(id);
    if (
      nodeId !== WORKFLOW_OUTPUT_NODE_ID &&
      (!WORKFLOW_NODE_ID_PATTERN.test(nodeId) || !isSafePropertyName(nodeId))
    ) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '节点 ID 无效',
      });
    }
    const details = await this.withStorage(() =>
      this.previews.findNodeTraceDetails(wf._id, previewId, nodeId),
    );
    if (!details) {
      throw new NotFoundException({
        code: 'not_found',
        message: '该节点没有试跑数据',
      });
    }
    return details;
  }

  async publishVersion(
    id: string,
    input: {
      baseRevision: number;
      draftHash: string;
      contractMajor: number;
    },
    actor: string,
  ) {
    this.assertManageEnabled();
    const baseRevision = this.requireNonNegativeInt(
      input.baseRevision,
      'baseRevision',
    );
    const contractMajor = this.requireContractMajor(input.contractMajor);
    if (typeof input.draftHash !== 'string' || input.draftHash.trim() === '') {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'draftHash 必须是非空字符串',
        fieldErrors: [{ field: 'draftHash', message: '必须是非空字符串' }],
      });
    }
    const res = await this.withStorage(() =>
      this.persistence.saveReleaseVersion({
        workflowId: id,
        baseRevision,
        draftHash: input.draftHash,
        contractMajor,
        actor,
      }),
    );

    if (!res.ok) {
      this.throwReleaseError(res);
    }

    return {
      releaseId: res.version._id,
      releaseNo: res.version.releaseNo,
      contractMajor: res.version.contractMajor,
      activation: res.activation,
      editRevision: res.editRevision,
    };
  }

  async listVersions(
    id: string,
  ): Promise<{ items: AdminWorkflowVersionItem[] }> {
    this.assertManageEnabled();
    await this.requireWorkflow(id);
    const list = await this.withStorage(() => this.versions.listByWorkflow(id));
    return { items: list.map(toVersionDto) };
  }

  async rollbackVersion(
    id: string,
    input: { baseRevision: number; targetReleaseId: string },
    actor: string,
  ) {
    this.assertManageEnabled();
    const baseRevision = this.requireNonNegativeInt(
      input.baseRevision,
      'baseRevision',
    );
    const targetReleaseId = this.requireOptionalNonEmptyString(
      input.targetReleaseId,
      'targetReleaseId',
    );
    if (!targetReleaseId) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '必须指定要回滚的目标版本',
        fieldErrors: [
          { field: 'targetReleaseId', message: '必须指定目标版本' },
        ],
      });
    }
    const res = await this.withStorage(() =>
      this.persistence.rollbackVersion({
        workflowId: id,
        baseRevision,
        targetReleaseId,
        actor,
      }),
    );
    if (!res.ok) {
      this.throwReleaseError(res);
    }
    return {
      releaseId: res.version._id,
      releaseNo: res.version.releaseNo,
      contractMajor: res.version.contractMajor,
      activation: res.activation,
      editRevision: res.editRevision,
    };
  }

  async updateVisibility(
    id: string,
    input: {
      baseRevision: number;
      visible: boolean;
      releaseId?: string;
      issueId?: string;
      deliveryMode?: WorkflowDeliveryMode;
      schedule?: {
        enabled: boolean;
        plan: TaskSchedulePlan | null;
        timezone: string;
      };
    },
    actor: string,
  ): Promise<AdminWorkflowDetail> {
    this.assertManageEnabled();
    const baseRevision = this.requireNonNegativeInt(
      input.baseRevision,
      'baseRevision',
    );
    if (typeof input.visible !== 'boolean') {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'visible 必须是布尔值',
      });
    }
    if (!input.visible) {
      const unpub = await this.withStorage(() =>
        this.workflows.unpublish(id, baseRevision, actor),
      );
      const wf = this.unwrapCas(unpub);
      this.feedsPublic.invalidateHomeDirectoryCache();
      return this.buildWorkflowDetail(wf);
    }

    if (!input.releaseId || !input.issueId || !input.deliveryMode) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '上线栏目必须明确指定 releaseId、issueId 与 deliveryMode',
      });
    }
    if (
      input.deliveryMode !== 'reader_and_api' &&
      input.deliveryMode !== 'api_only'
    ) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'deliveryMode 仅支持 reader_and_api 或 api_only',
      });
    }
    if (
      input.schedule !== undefined &&
      (!input.schedule ||
        typeof input.schedule !== 'object' ||
        Array.isArray(input.schedule))
    ) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'schedule 必须是对象',
      });
    }

    let schedulePayload:
      | {
          scheduleEnabled: boolean;
          schedulePlan: TaskSchedulePlan | null;
          cronExpression: string | null;
          timezone: string;
          nextRunAt: Date | null;
        }
      | undefined;

    if (input.schedule) {
      schedulePayload = this.buildScheduleFields(input.schedule);
    }

    const res = await this.withStorage(() =>
      this.persistence.publishOrSwitchMajor({
        workflowId: id,
        baseRevision,
        releaseId: input.releaseId!,
        issueId: input.issueId!,
        deliveryMode: input.deliveryMode!,
        actor,
        schedule: schedulePayload,
      }),
    );

    if (!res.ok) {
      if (res.code === 'not_found' || res.code === 'release_not_found') {
        throw new NotFoundException({
          code: 'not_found',
          message: res.message,
        });
      }
      if (res.code === 'revision_conflict') {
        throw new ConflictException({
          code: 'revision_conflict',
          message: res.message,
          currentRevision: res.currentRevision,
        });
      }
      throw new UnprocessableEntityException({
        code: `workflow_${res.code}`,
        message: res.message,
        ...(res.issues
          ? {
              fieldErrors: res.issues.map((i) => ({
                field: i.path,
                message: i.message,
              })),
            }
          : {}),
      });
    }

    this.feedsPublic.invalidateHomeDirectoryCache();
    return this.buildWorkflowDetail(res.workflow);
  }

  async updateSchedule(
    id: string,
    input: {
      baseRevision: number;
      enabled: boolean;
      plan: TaskSchedulePlan | null;
      timezone: string;
    },
    actor: string,
  ): Promise<AdminWorkflowDetail> {
    this.assertManageEnabled();
    const baseRevision = this.requireNonNegativeInt(
      input.baseRevision,
      'baseRevision',
    );
    const fields = this.buildScheduleFields(input);
    const updated = await this.withStorage(() =>
      this.workflows.updateSchedule({
        workflowId: id,
        baseRevision,
        ...fields,
        updatedBy: actor,
      }),
    );
    return this.buildWorkflowDetail(this.unwrapCas(updated));
  }

  async updateLifecycle(
    id: string,
    input: { baseRevision: number; action: 'archive' | 'restore' },
    actor: string,
  ): Promise<AdminWorkflowDetail> {
    this.assertManageEnabled();
    if (input.action !== 'archive' && input.action !== 'restore') {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'action 仅支持 archive 或 restore',
      });
    }
    const baseRevision = this.requireNonNegativeInt(
      input.baseRevision,
      'baseRevision',
    );
    const res =
      input.action === 'archive'
        ? await this.withStorage(() =>
            this.workflows.archive(id, baseRevision, actor),
          )
        : await this.withStorage(() =>
            this.workflows.restoreFromArchive(id, baseRevision, actor),
          );
    const wf = this.unwrapCas(res);
    this.feedsPublic.invalidateHomeDirectoryCache();
    return this.buildWorkflowDetail(wf);
  }

  async triggerFormalRun(
    id: string,
    input: {
      releaseId?: string;
      correctsIssueId?: string;
      snapshotId?: string;
      fromPreviewId?: string;
    },
    idempotencyKey: string,
    actor: string,
  ): Promise<{ runId: string; state: string }> {
    this.assertManageEnabled();
    await this.runner.ensureIndexesReady();
    const wf = await this.requireWorkflow(id);
    if (wf.archivedAt) {
      throw new ConflictException({
        code: 'workflow_archived',
        message: '已归档栏目停止受理新运行',
      });
    }
    if (!idempotencyKey.trim()) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '缺少 Idempotency-Key 请求头',
      });
    }

    for (const field of [
      'releaseId',
      'correctsIssueId',
      'snapshotId',
      'fromPreviewId',
    ] as const) {
      const value = input[field];
      if (
        value !== undefined &&
        (typeof value !== 'string' || value.trim() === '')
      ) {
        return Promise.reject(
          new BadRequestException({
            code: 'invalid_request',
            message: `${field} 必须是非空字符串`,
            fieldErrors: [{ field, message: '必须是非空字符串' }],
          }),
        );
      }
    }

    const targetReleaseId = input.releaseId ?? wf.activeReleaseId;
    if (!targetReleaseId) {
      throw new UnprocessableEntityException({
        code: 'workflow_no_release',
        message: '请先保存可执行版本再触发正式运行',
      });
    }
    const version = await this.withStorage(() =>
      this.versions.findByWorkflowAndId(wf._id, targetReleaseId),
    );
    if (!version) {
      throw new NotFoundException({
        code: 'not_found',
        message: '指定的执行版本不存在',
      });
    }

    const now = new Date();
    const isCorrection = Boolean(input.correctsIssueId);
    const isCandidate = Boolean(
      input.releaseId && input.releaseId !== wf.activeReleaseId,
    );

    // 路径 A：从已成功验证的同草稿摘要试跑直接晋升为正式期次（零额外搜索与模型消耗）
    if (input.fromPreviewId) {
      if (isCorrection) {
        throw new BadRequestException({
          code: 'invalid_request',
          message: '试跑晋升不能与更正稿参数同时使用',
        });
      }
      const preview = await this.withStorage(() =>
        this.previews.findByWorkflowAndId(wf._id, input.fromPreviewId!),
      );
      if (!preview) {
        throw new NotFoundException({
          code: 'not_found',
          message: '指定的试跑记录不存在或不属于当前栏目',
        });
      }
      if (
        preview.state !== 'success' ||
        preview.payload === null ||
        preview.payload === undefined
      ) {
        throw new UnprocessableEntityException({
          code: 'workflow_preview_not_promotable',
          message:
            '仅可将已成功产出有效内容的试跑记录晋升为正式期次（核查无新增不可晋升为首期）',
        });
      }
      if (preview.draftHash !== version.draftHash) {
        throw new ConflictException({
          code: 'workflow_draft_hash_mismatch',
          message:
            '试跑结果对应的草稿与当前发布版本不一致，请重新试跑或运行正式期次',
        });
      }

      const compiledRes = compileWorkflowSpec(version.spec, {
        deliveryMode:
          version.spec.output.deliveryMode ??
          wf.publication.deliveryMode ??
          'api_only',
      });
      if (!compiledRes.ok) {
        throw new UnprocessableEntityException({
          code: 'workflow_spec_invalid',
          message: '目标版本定义未通过静态校验',
        });
      }

      for (const node of version.spec.nodes) {
        if (node.kind === 'official.read') {
          const policy =
            typeof node.params.sourcePolicy === 'string'
              ? node.params.sourcePolicy
              : '';
          if (this.config.getOfficialPrefixes(policy).length === 0) {
            throw new UnprocessableEntityException({
              code: 'workflow_source_policy_revoked',
              message: `官方来源策略 "${policy}" 当前无有效授权前缀，无法晋升该试跑结果`,
            });
          }
        }
      }

      const payloadIssues = compiledRes.compiled.validatePayload(
        preview.payload,
      );
      if (payloadIssues.length > 0) {
        throw new UnprocessableEntityException({
          code: 'workflow_output_invalid',
          message: `试跑输出不符合版本契约: ${payloadIssues
            .map((i) => `${i.path}: ${i.message}`)
            .join('; ')}`,
        });
      }

      const effectiveSnapshotId =
        preview.snapshotId ?? preview.sourceSnapshotId;
      const rawSnap = effectiveSnapshotId
        ? await this.withStorage(() =>
            this.evidence.findRawByWorkflowAndId(wf._id, effectiveSnapshotId),
          )
        : null;

      const computed = computeWorkflowWindow(version.spec.window, now, {
        cronExpression: wf.cronExpression,
        timezone: wf.timezone,
      });
      const windowStart = preview.windowStart
        ? new Date(preview.windowStart)
        : (rawSnap?.windowStart ?? computed.windowStart);
      const asOf = preview.asOf
        ? new Date(preview.asOf)
        : (rawSnap?.asOf ?? preview.finishedAt ?? now);

      let cycleId: string | null = null;
      let batchId: string | null = null;
      if (
        !isCandidate &&
        wf.publication.visible &&
        wf.publication.cycleId &&
        wf.publication.activeMajor === version.contractMajor
      ) {
        const activeBatch = wf.publication.batches.find(
          (b) => b.major === version.contractMajor && b.closedAt === null,
        );
        if (activeBatch) {
          cycleId = wf.publication.cycleId;
          batchId = activeBatch.batchId;
        }
      }

      let validItemCount = 0;
      if (Array.isArray(preview.payload)) {
        validItemCount = preview.payload.length;
      } else if (version.spec.output.readerView) {
        const rv = renderReaderView(
          version.spec.output.readerView,
          preview.payload,
        );
        validItemCount =
          rv.layout === 'list'
            ? rv.items.length
            : rv.groups.reduce((acc, g) => acc + g.items.length, 0);
      } else if (preview.payload && typeof preview.payload === 'object') {
        const firstArray = Object.values(
          preview.payload as Record<string, unknown>,
        ).find(Array.isArray);
        validItemCount = Array.isArray(firstArray) ? firstArray.length : 1;
      }

      const occurrenceKey = `promote/${idempotencyKey.trim()}`;
      const requestHash = sha256Canonical({
        releaseId: version._id,
        fromPreviewId: preview._id,
      });

      const promoted = await this.withStorage(() =>
        this.results.createPromotedIdempotent({
          runId: randomUUID(),
          workflowId: wf._id,
          releaseId: version._id,
          contractMajor: version.contractMajor,
          occurrenceKey,
          requestHash,
          runKind: isCandidate ? 'candidate' : 'manual',
          actor,
          cycleId,
          batchId,
          windowStart,
          asOf,
          now,
          coverage: rawSnap?.coverage ?? 'complete',
          partialReasons: rawSnap?.partialReasons ?? [],
          validItemCount,
          payload: preview.payload,
          payloadHash: sha256Canonical(preview.payload),
          provenance: preview.provenance,
          snapshotId: effectiveSnapshotId ?? null,
        }),
      );

      if (!promoted.ok) {
        throw new ConflictException({
          code: 'workflow_idempotency_conflict',
          message: '同一 Idempotency-Key 被复用于不同参数的运行请求',
        });
      }

      try {
        await this.persistence.backfillPendingAudits(5, now);
      } catch {
        // 审计异步兜底
      }
      return { runId: promoted.result._id, state: promoted.result.state };
    }

    let windowStart: Date;
    let asOf: Date;
    let cycleId: string | null = null;
    let batchId: string | null = null;

    if (isCorrection) {
      if (!input.snapshotId) {
        throw new BadRequestException({
          code: 'invalid_request',
          message: '生成更正稿必须指定原期 snapshotId',
        });
      }
      const orig = await this.withStorage(() =>
        this.results.findByWorkflowAndId(wf._id, input.correctsIssueId!),
      );
      if (!orig || !orig.withdrawnAt) {
        throw new UnprocessableEntityException({
          code: 'workflow_invalid_correction_target',
          message: '只能为已撤回的正式期次生成更正稿',
        });
      }
      windowStart = orig.windowStart;
      asOf = orig.asOf;
    } else {
      const computed = computeWorkflowWindow(version.spec.window, now, {
        cronExpression: wf.cronExpression,
        timezone: wf.timezone,
      });
      windowStart = computed.windowStart;
      asOf = computed.asOf;

      if (
        !isCandidate &&
        wf.publication.visible &&
        wf.publication.cycleId &&
        wf.publication.activeMajor === version.contractMajor
      ) {
        const activeBatch = wf.publication.batches.find(
          (b) => b.major === version.contractMajor && b.closedAt === null,
        );
        if (activeBatch) {
          cycleId = wf.publication.cycleId;
          batchId = activeBatch.batchId;
        }
      }
    }

    const occurrenceKey = isCorrection
      ? `correction/${idempotencyKey.trim()}`
      : `manual/${idempotencyKey.trim()}`;
    const requestHash = sha256Canonical({
      releaseId: version._id,
      correctsIssueId: input.correctsIssueId ?? null,
      snapshotId: input.snapshotId ?? null,
    });

    const enqueued = await this.withStorage(() =>
      this.results.enqueueIdempotent({
        runId: randomUUID(),
        workflowId: wf._id,
        releaseId: version._id,
        contractMajor: version.contractMajor,
        occurrenceKey,
        requestHash,
        trigger: 'manual',
        runKind: isCorrection
          ? 'correction'
          : isCandidate
            ? 'candidate'
            : 'manual',
        actor,
        cycleId,
        batchId,
        windowStart,
        asOf,
        availableAt: now,
        correctsIssueId: input.correctsIssueId ?? null,
        snapshotId: input.snapshotId ?? null,
      }),
    );

    if (!enqueued.ok) {
      throw new ConflictException({
        code: 'workflow_idempotency_conflict',
        message: '同一 Idempotency-Key 被复用于不同参数的运行请求',
      });
    }

    if (enqueued.created) {
      this.runner.notifyWorkAvailable();
    }
    return { runId: enqueued.result._id, state: enqueued.result.state };
  }

  async listRuns(
    id: string,
    query: { page?: number; limit?: number },
  ): Promise<{
    items: AdminWorkflowRunItem[];
    total: number;
    page: number;
    limit: number;
  }> {
    this.assertManageEnabled();
    await this.requireWorkflow(id);
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(query.limit) || 20));
    const res = await this.withStorage(() =>
      this.results.listByWorkflow({ workflowId: id, page, limit }),
    );
    return {
      items: res.items.map(toRunDto),
      total: res.total,
      page,
      limit,
    };
  }

  async getRunDetail(
    id: string,
    runId: string,
  ): Promise<AdminWorkflowRunDetail> {
    this.assertManageEnabled();
    await this.requireWorkflow(id);
    const run = await this.withStorage(() =>
      this.results.findByWorkflowAndId(id, runId),
    );
    if (!run) {
      throw new NotFoundException({
        code: 'not_found',
        message: '运行记录不存在',
      });
    }
    const [version, snapCtx] = await Promise.all([
      this.withStorage(() => this.versions.findById(run.releaseId)),
      this.loadSnapshotContext(id, run.snapshotId),
    ]);
    let readerPreview: WorkflowReaderViewModel | null = null;
    if (
      run.state === 'success' &&
      run.outcome === 'edition' &&
      version?.spec.output.readerView
    ) {
      readerPreview = renderReaderView(
        version.spec.output.readerView,
        run.payload,
      );
    }

    return {
      ...toRunDto(run),
      payload: run.payload,
      provenance: run.provenance,
      readerPreview,
      evidenceMap: snapCtx.evidenceMap,
      diagnostics: snapCtx.diagnostics,
      snapshotExpiresAt: snapCtx.snapshotExpiresAt,
    };
  }

  async retryRun(
    id: string,
    runId: string,
    input: { expectedAttempt: number; reason?: string },
    idempotencyKey: string,
    actor: string,
  ): Promise<AdminWorkflowRunItem> {
    this.assertManageEnabled();
    if (!idempotencyKey.trim()) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '缺少 Idempotency-Key 请求头',
      });
    }
    const wf = await this.requireWorkflow(id);
    if (wf.archivedAt) {
      throw new ConflictException({
        code: 'workflow_archived',
        message: '已归档栏目停止受理运行重试',
      });
    }
    if (
      typeof input.expectedAttempt !== 'number' ||
      !Number.isInteger(input.expectedAttempt) ||
      input.expectedAttempt < 1
    ) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'expectedAttempt 必须是正整数',
        fieldErrors: [{ field: 'expectedAttempt', message: '必须是正整数' }],
      });
    }
    const retryReason = this.requireOptionalTrimmedString(
      input.reason,
      'reason',
      500,
    );
    const res = await this.withStorage(() =>
      this.results.retryFailedRun({
        workflowId: id,
        runId,
        expectedAttempt: input.expectedAttempt,
        retryKey: idempotencyKey.trim(),
        actor,
        reason: retryReason,
      }),
    );
    if (!res.ok) {
      if (res.reason === 'not_found') {
        throw new NotFoundException({
          code: 'not_found',
          message: '运行记录不存在',
        });
      }
      throw new ConflictException({
        code: 'workflow_retry_conflict',
        message: '仅可对匹配尝试序号的失败期次重试',
      });
    }
    if (!res.idempotentReplay) {
      this.runner.notifyWorkAvailable();
    }
    return toRunDto(res.result);
  }

  async withdrawRun(
    id: string,
    runId: string,
    input: { reason: string },
    actor: string,
  ): Promise<AdminWorkflowRunItem> {
    this.assertManageEnabled();
    const reason = String(input.reason ?? '').trim();
    if (!reason) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '撤回期次必须填写内部原因',
        fieldErrors: [{ field: 'reason', message: '请填写内部撤回原因' }],
      });
    }
    const res = await this.withStorage(() =>
      this.results.withdrawIssue({
        workflowId: id,
        issueId: runId,
        reason,
        actor,
      }),
    );
    if (!res.ok) {
      if (res.reason === 'not_found') {
        throw new NotFoundException({
          code: 'not_found',
          message: '期次不存在',
        });
      }
      throw new ConflictException({
        code: 'workflow_not_withdrawable',
        message: '仅可撤回已成功发行的期次',
      });
    }
    return toRunDto(res.result);
  }

  async confirmCorrection(
    id: string,
    runId: string,
    input: { payloadHash: string },
    actor: string,
  ): Promise<AdminWorkflowRunItem> {
    this.assertManageEnabled();
    const wf = await this.requireWorkflow(id);
    if (
      !wf.publication.visible ||
      !wf.publication.cycleId ||
      wf.publication.activeMajor === null
    ) {
      throw new ConflictException({
        code: 'workflow_not_public',
        message: '栏目当前未处于公开状态，无法确认发行更正稿',
      });
    }
    const run = await this.withStorage(() =>
      this.results.findByWorkflowAndId(id, runId),
    );
    if (!run || !run.correctsIssueId) {
      throw new NotFoundException({
        code: 'not_found',
        message: '更正稿记录不存在',
      });
    }
    const activeBatch = wf.publication.batches.find(
      (b) => b.major === wf.publication.activeMajor && b.closedAt === null,
    );
    if (!activeBatch || run.contractMajor !== activeBatch.major) {
      throw new ConflictException({
        code: 'workflow_major_changed',
        message: '栏目已切换主版本，无法确认旧主版的更正稿',
      });
    }

    const confirmed = await this.withStorage(() =>
      this.results.confirmCorrection({
        workflowId: id,
        runId,
        correctsIssueId: run.correctsIssueId!,
        payloadHash: input.payloadHash,
        cycleId: wf.publication.cycleId!,
        batchId: activeBatch.batchId,
        actor,
      }),
    );
    if (!confirmed.ok) {
      if (confirmed.reason === 'not_found') {
        throw new NotFoundException({
          code: 'not_found',
          message: '更正稿不存在',
        });
      }
      throw new ConflictException({
        code: `workflow_${confirmed.reason}`,
        message:
          confirmed.reason === 'payload_mismatch'
            ? '待确认内容摘要与审阅版本不一致'
            : '该原期已确认过直接更正或当前状态不可确认',
      });
    }
    return toRunDto(confirmed.result);
  }

  private buildScheduleFields(input: {
    enabled: boolean;
    plan: TaskSchedulePlan | null;
    timezone: string;
  }) {
    if (typeof input.enabled !== 'boolean') {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'enabled 必须是布尔值',
      });
    }
    if (
      input.plan !== null &&
      (typeof input.plan !== 'object' || Array.isArray(input.plan))
    ) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'plan 必须是对象或 null',
        fieldErrors: [{ field: 'plan', message: '必须是对象或 null' }],
      });
    }
    if (input.timezone !== undefined && typeof input.timezone !== 'string') {
      throw new BadRequestException({
        code: 'invalid_request',
        message: 'timezone 必须是字符串',
        fieldErrors: [{ field: 'timezone', message: '必须是字符串' }],
      });
    }
    const timezone = input.timezone?.trim() || 'Asia/Shanghai';
    if (!isValidIanaTimeZone(timezone)) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '不支持的 IANA 时区',
        fieldErrors: [{ field: 'timezone', message: '请选择有效的时区' }],
      });
    }
    let cronExpression: string | null = null;
    let nextRunAt: Date | null = null;
    if (input.plan) {
      cronExpression = compileWorkflowSchedulePlan(input.plan);
      if (!cronExpression) {
        throw new UnprocessableEntityException({
          code: 'workflow_invalid_schedule',
          message: '工作流禁用分钟级高频计划，请选择按小时/天/周/月',
        });
      }
      if (input.enabled) {
        const nextIso = computeNextRunAt(cronExpression, timezone, new Date());
        nextRunAt = nextIso ? new Date(nextIso) : null;
      }
    } else if (input.enabled) {
      throw new BadRequestException({
        code: 'invalid_request',
        message: '开启自动计划必须提供有效的执行计划',
      });
    }
    return {
      scheduleEnabled: input.enabled,
      schedulePlan: input.plan,
      cronExpression,
      timezone,
      nextRunAt,
    };
  }

  private async buildWorkflowSummary(
    wf: Workflow,
  ): Promise<AdminWorkflowSummary> {
    const now = new Date();
    const major = wf.publication.activeMajor;
    const [latestEdition, runsPage, usageDoc] = await Promise.all([
      wf.publication.visible && major !== null
        ? this.results.findLatestPublicEdition(wf, major)
        : Promise.resolve(null),
      this.results.listByWorkflow({ workflowId: wf._id, page: 1, limit: 1 }),
      this.quotaUsage.getUsageForDate(wf._id, now),
    ]);

    const latestRun = runsPage.items[0] ?? null;

    // 分级“需要处理”判定：阻塞异常 vs 可折叠一般提醒
    let attentionLevel: AdminWorkflowAttentionLevel = 'none';
    let attentionReason: string | null = null;

    const quotaExhausted =
      usageDoc !== null &&
      ((wf.dailyLimits.modelCalls > 0 &&
        usageDoc.modelUsed >= wf.dailyLimits.modelCalls) ||
        (wf.dailyLimits.searchCalls > 0 &&
          usageDoc.searchUsed >= wf.dailyLimits.searchCalls) ||
        (wf.dailyLimits.articleReads > 0 &&
          usageDoc.articleReadUsed >= wf.dailyLimits.articleReads));

    if (!wf.archivedAt) {
      if (wf.publication.visible && !latestEdition) {
        attentionLevel = 'blocking';
        attentionReason = '已公开但暂无可读期次（全部期次可能已被撤回）';
      } else if (latestRun?.state === 'failed') {
        attentionLevel = 'blocking';
        attentionReason = latestRun.errorMessage || '最近一次执行失败';
      } else if (quotaExhausted) {
        attentionLevel = 'blocking';
        attentionReason = '当日调用额度已耗尽';
      } else if (latestEdition?.coverage === 'partial') {
        attentionLevel = 'notice';
        attentionReason = '最近一期存在部分覆盖缺口（策略允许已核实出刊）';
      }
    }

    return {
      id: wf._id,
      slug: wf.slug,
      name: wf.name,
      purpose: wf.purpose,
      maintenanceNote: wf.maintenanceNote,
      editRevision: wf.editRevision,
      scheduleRevision: wf.scheduleRevision,
      draftHash: wf.draftHash,
      latestReleaseId: wf.latestReleaseId,
      activeReleaseId: wf.activeReleaseId,
      everPublished: wf.everPublished,
      archivedAt: wf.archivedAt?.toISOString() ?? null,
      scheduleEnabled: wf.scheduleEnabled,
      schedulePlan: wf.schedulePlan,
      cronExpression: wf.cronExpression,
      timezone: wf.timezone,
      nextRunAt: wf.nextRunAt?.toISOString() ?? null,
      visible: wf.publication.visible,
      deliveryMode: wf.publication.deliveryMode,
      activeMajor: wf.publication.activeMajor,
      attentionLevel,
      attentionReason,
      latestIssueId: latestEdition?._id ?? null,
      latestIssueAsOf: latestEdition?.asOf?.toISOString() ?? null,
      latestRunState: latestRun?.state ?? null,
      latestRunAt:
        latestRun?.finishedAt?.toISOString() ??
        latestRun?.createdAt?.toISOString() ??
        null,
      updatedBy: wf.updatedBy,
      updatedAt: wf.updatedAt?.toISOString() ?? null,
    };
  }

  private resolveDisplaySourceName(
    source: string,
    sourceName?: string | null,
  ): string | null {
    if (sourceName) {
      return this.hotListsService.getSourceTitle(sourceName);
    }
    const mapped = this.hotListsService.getSourceTitle(source);
    return mapped !== source ? mapped : null;
  }

  private async loadSnapshotContext(
    workflowId: string,
    snapshotId: string | null | undefined,
  ): Promise<{
    evidenceMap: Record<string, AdminWorkflowEvidenceBrief> | null;
    diagnostics: AdminWorkflowDiagnosticItem[];
    snapshotExpiresAt: string | null;
  }> {
    if (!snapshotId) {
      return { evidenceMap: null, diagnostics: [], snapshotExpiresAt: null };
    }
    const snap = await this.withStorage(() =>
      this.evidence.findRawByWorkflowAndId(workflowId, snapshotId),
    );
    if (!snap) {
      return { evidenceMap: null, diagnostics: [], snapshotExpiresAt: null };
    }
    const evidenceMap: Record<string, AdminWorkflowEvidenceBrief> = {};
    for (const item of snap.items ?? []) {
      evidenceMap[item.ref] = {
        ref: item.ref,
        source: item.source,
        sourceName: this.resolveDisplaySourceName(item.source, item.sourceName),
        canonicalUrl: item.canonicalUrl || item.url,
        title: item.title,
        excerpt: item.excerpt ?? null,
        publishedAt: item.publishedAt ?? null,
        observedAt: item.observedAt,
      };
    }
    const diagnostics: AdminWorkflowDiagnosticItem[] = (
      snap.sourceDiagnostics ?? []
    ).map((d) => ({
      nodeId: d.nodeId,
      kind: d.kind,
      status: d.status,
      candidateCount: d.candidateCount,
      truncatedCount: d.truncatedCount,
      checkedCount: d.checkedCount,
      detail: d.detail,
    }));
    return {
      evidenceMap,
      diagnostics,
      snapshotExpiresAt: snap.expiresAt ? snap.expiresAt.toISOString() : null,
    };
  }

  private async buildPreviewDto(
    wf: Workflow,
    preview: WorkflowPreview,
  ): Promise<AdminWorkflowPreviewItem> {
    let resolvedSpec: WorkflowSpecV1 | null = preview.specSnapshot ?? null;
    if (!resolvedSpec) {
      if (wf.draftHash === preview.draftHash) {
        resolvedSpec = wf.draftSpec;
      } else {
        const matchedVersion = await this.withStorage(() =>
          this.versions.findByWorkflowAndDraftHash(wf._id, preview.draftHash),
        );
        resolvedSpec = matchedVersion?.spec ?? null;
      }
    }

    let readerPreview: WorkflowReaderViewModel | null = null;
    let readerPreviewUnavailableReason: string | null = null;
    if (preview.state === 'success' && preview.payload !== null) {
      if (!resolvedSpec) {
        readerPreviewUnavailableReason =
          '历史试跑缺少定义快照且草稿已变更，仅展示原始返回数据';
      } else if (resolvedSpec.output.readerView) {
        readerPreview = renderReaderView(
          resolvedSpec.output.readerView,
          preview.payload,
        );
      }
    }
    const effectiveSnapshotId = preview.snapshotId ?? preview.sourceSnapshotId;
    const snapCtx = await this.loadSnapshotContext(wf._id, effectiveSnapshotId);

    return {
      previewId: preview._id,
      workflowId: preview.workflowId,
      draftHash: preview.draftHash,
      inputMode: preview.inputMode,
      sourceSnapshotId: preview.sourceSnapshotId,
      windowStart: preview.windowStart
        ? new Date(preview.windowStart).toISOString()
        : null,
      asOf: preview.asOf ? new Date(preview.asOf).toISOString() : null,
      state: preview.state,
      payload: preview.payload,
      provenance: preview.provenance,
      diff: Array.isArray(preview.diff)
        ? (preview.diff as Array<{
            path: string;
            before: unknown;
            after: unknown;
          }>)
        : null,
      snapshotId: preview.snapshotId,
      snapshotExpiresAt: snapCtx.snapshotExpiresAt,
      readerPreview,
      readerPreviewUnavailableReason,
      evidenceMap: snapCtx.evidenceMap,
      diagnostics: snapCtx.diagnostics,
      nodeSteps: preview.nodeTrace?.steps ?? null,
      usage: preview.usage,
      usedModel: preview.usedModel ?? null,
      errorCode: preview.errorCode,
      errorMessage: preview.errorMessage,
      createdAt: preview.createdAt.toISOString(),
      finishedAt: preview.finishedAt?.toISOString() ?? null,
    };
  }

  private async buildWorkflowDetail(
    wf: Workflow,
  ): Promise<AdminWorkflowDetail> {
    const now = new Date();
    const [summary, versionList, usageDoc, runningRuns, latestPreviewDoc] =
      await Promise.all([
        this.buildWorkflowSummary(wf),
        this.versions.listByWorkflow(wf._id, 20),
        this.quotaUsage.getUsageForDate(wf._id, now),
        this.results.listByWorkflow({
          workflowId: wf._id,
          page: 1,
          limit: 1,
          state: 'running',
        }),
        this.previews.findLatestByWorkflow(wf._id),
      ]);

    const latestPreview = latestPreviewDoc
      ? await this.buildPreviewDto(wf, latestPreviewDoc)
      : null;

    const { dateUtc, resetsAt } = workflowQuotaUtcWindow(now);
    const dailyUsage: AdminWorkflowDailyUsage = {
      dateUtc,
      resetsAt: resetsAt.toISOString(),
      searchUsed: usageDoc?.searchUsed ?? 0,
      searchLimit: wf.dailyLimits.searchCalls,
      articleReadUsed: usageDoc?.articleReadUsed ?? 0,
      articleReadLimit: wf.dailyLimits.articleReads,
      modelUsed: usageDoc?.modelUsed ?? 0,
      modelLimit: wf.dailyLimits.modelCalls,
    };

    const major = wf.publication.activeMajor;
    const isVisible = wf.publication.visible && major !== null;
    const editorDraft = wf.editorDraft ?? null;
    const editorRevision = wf.editorRevision ?? 0;
    const editorBaseDraftHash = wf.editorBaseDraftHash ?? null;
    const editorLayout = wf.editorLayout ?? null;
    const layoutRevision = wf.layoutRevision ?? 0;
    const layoutUpdatedAt = wf.layoutUpdatedAt
      ? new Date(wf.layoutUpdatedAt).toISOString()
      : null;
    const editorStatus: WorkflowEditorStatus =
      editorDraft === null
        ? 'ready'
        : editorBaseDraftHash && editorBaseDraftHash !== wf.draftHash
          ? 'conflict'
          : 'pending';
    const activeEditingSpec = editorDraft ?? wf.draftSpec;
    const compileCheck = compileWorkflowSpec(activeEditingSpec, {
      deliveryMode:
        activeEditingSpec.output.deliveryMode ??
        wf.publication.deliveryMode ??
        'api_only',
    });
    const validationIssues: WorkflowValidationIssue[] = compileCheck.ok
      ? []
      : compileCheck.issues;

    return {
      ...summary,
      draftSpec: wf.draftSpec,
      editorDraft,
      editorRevision,
      editorBaseDraftHash,
      editorLayout,
      layoutRevision,
      layoutUpdatedAt,
      editorStatus,
      validationIssues,
      dailyUsage,
      versions: versionList.map(toVersionDto),
      hasRunningTask: runningRuns.total > 0,
      latestPreview,
      publicEndpoints: {
        readerUrl:
          isVisible && wf.publication.deliveryMode === 'reader_and_api'
            ? `/feeds/${wf.slug}`
            : null,
        schemaUrl: isVisible ? `/api/feeds/${wf.slug}/v${major}/schema` : null,
        latestUrl: isVisible ? `/api/feeds/${wf.slug}/v${major}/latest` : null,
        statusUrl: isVisible ? `/api/feeds/${wf.slug}/v${major}/status` : null,
      },
    };
  }

  private throwStructureError(
    res:
      | {
          ok: false;
          reason: 'payload_too_large';
          message: string;
        }
      | {
          ok: false;
          reason: 'invalid_structure';
          message: string;
          fieldErrors: AdminFieldError[];
        },
  ): never {
    if (res.reason === 'payload_too_large') {
      throw new PayloadTooLargeException({
        code: 'workflow_payload_too_large',
        message: res.message,
      });
    }
    throw new BadRequestException({
      code: 'invalid_request',
      message: res.message,
      fieldErrors: res.fieldErrors,
    });
  }

  private buildAllowedNodeIdSet(draft: {
    nodes: Array<{ id: string }>;
  }): Set<string> {
    return new Set([
      ...draft.nodes.map((node) => node.id),
      WORKFLOW_OUTPUT_NODE_ID,
    ]);
  }

  private async requireWorkflow(id: string): Promise<Workflow> {
    const wf = await this.withStorage(() => this.workflows.findById(id));
    if (!wf) {
      throw new NotFoundException({ code: 'not_found', message: '栏目不存在' });
    }
    return wf;
  }

  private unwrapCas(res: {
    ok: boolean;
    workflow?: Workflow;
    reason?: 'not_found' | 'revision_conflict' | 'editor_draft_pending';
    currentRevision?: number;
    currentEditorRevision?: number;
    currentLayoutRevision?: number;
  }): Workflow {
    if (res.ok && res.workflow) return res.workflow;
    if (res.reason === 'not_found') {
      throw new NotFoundException({ code: 'not_found', message: '栏目不存在' });
    }
    if (res.reason === 'editor_draft_pending') {
      throw new ConflictException({
        code: 'workflow_editor_draft_pending',
        message: '存在待修复的画布编辑草稿，请先修复或重置后再操作',
        currentRevision: res.currentRevision,
        currentEditorRevision: res.currentEditorRevision,
        currentLayoutRevision: res.currentLayoutRevision,
      });
    }
    throw new ConflictException({
      code: 'revision_conflict',
      message: '配置已被其他修改更新，请刷新后重试',
      currentRevision: res.currentRevision,
      ...(res.currentEditorRevision !== undefined
        ? { currentEditorRevision: res.currentEditorRevision }
        : {}),
      ...(res.currentLayoutRevision !== undefined
        ? { currentLayoutRevision: res.currentLayoutRevision }
        : {}),
    });
  }

  private throwReleaseError(res: {
    code: string;
    message: string;
    currentRevision?: number;
    currentEditorRevision?: number;
    currentLayoutRevision?: number;
    issues?: Array<{ path: string; message: string }>;
  }): never {
    if (res.code === 'not_found') {
      throw new NotFoundException({ code: 'not_found', message: res.message });
    }
    if (res.code === 'editor_draft_pending') {
      throw new ConflictException({
        code: 'workflow_editor_draft_pending',
        message: res.message,
        currentRevision: res.currentRevision,
        currentEditorRevision: res.currentEditorRevision,
        currentLayoutRevision: res.currentLayoutRevision,
      });
    }
    if (
      res.code === 'revision_conflict' ||
      res.code === 'draft_hash_mismatch'
    ) {
      throw new ConflictException({
        code:
          res.code === 'revision_conflict'
            ? 'revision_conflict'
            : 'workflow_draft_hash_mismatch',
        message: res.message,
        currentRevision: res.currentRevision,
        ...(res.currentEditorRevision !== undefined
          ? { currentEditorRevision: res.currentEditorRevision }
          : {}),
        ...(res.currentLayoutRevision !== undefined
          ? { currentLayoutRevision: res.currentLayoutRevision }
          : {}),
      });
    }
    throw new UnprocessableEntityException({
      code: `workflow_${res.code}`,
      message: res.message,
      ...(res.issues
        ? {
            fieldErrors: res.issues.map((i) => ({
              field: i.path,
              message: i.message,
            })),
          }
        : {}),
    });
  }

  private async withStorage<T>(op: () => Promise<T>): Promise<T> {
    try {
      return await op();
    } catch (error) {
      if (
        error instanceof HttpException ||
        error instanceof WorkflowSlugConflictError
      ) {
        throw error;
      }
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message: '工作流存储暂不可用，请稍后重试',
      });
    }
  }
}
