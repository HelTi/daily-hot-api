import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model } from 'mongoose';
import type { TaskSchedulePlan } from '../../admin/contracts';
import type {
  WorkflowDeliveryMode,
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowSpecV1,
} from '../../workflows/workflow.types';
import { isMongoDuplicate } from '../mongo-error';
import {
  Workflow,
  WorkflowDailyLimits,
  WorkflowPendingSlot,
  WorkflowPublicationBatch,
} from '../schemas/workflow.schema';

export type WorkflowCasResult<T = Workflow> =
  | { ok: true; workflow: T }
  | {
      ok: false;
      reason: 'not_found' | 'revision_conflict' | 'editor_draft_pending';
      currentRevision?: number;
      currentEditorRevision?: number;
      currentLayoutRevision?: number;
    };

export interface SaveWorkflowEditorDraftInput {
  workflowId: string;
  baseRevision: number;
  baseEditorRevision: number;
  baseLayoutRevision?: number;
  mode: 'promote' | 'pending';
  draftSpec?: WorkflowSpecV1;
  draftHash?: string;
  incrementEditRevision?: boolean;
  editorDraft: WorkflowEditorDraft | null;
  editorBaseDraftHash: string | null;
  editorLayout?: WorkflowEditorLayout | null;
  now?: Date;
  updatedBy: string;
}

export interface SaveWorkflowEditorLayoutInput {
  workflowId: string;
  baseEditorRevision: number;
  baseLayoutRevision: number;
  editorLayout: WorkflowEditorLayout;
  now?: Date;
}

export interface ResetWorkflowEditorDraftInput {
  workflowId: string;
  baseRevision: number;
  baseEditorRevision: number;
  editorLayout?: WorkflowEditorLayout | null;
  updatedBy: string;
}

function revisionZeroCompatibleFilter(
  field: 'editorRevision' | 'layoutRevision',
  expected: number,
): FilterQuery<Workflow> {
  if (expected === 0) {
    return {
      $or: [{ [field]: 0 }, { [field]: null }, { [field]: { $exists: false } }],
    };
  }
  return { [field]: expected };
}

function noPendingEditorDraftFilter(): FilterQuery<Workflow> {
  return {
    $or: [{ editorDraft: null }, { editorDraft: { $exists: false } }],
  };
}

export interface CreateWorkflowInput {
  id: string;
  slug: string;
  name: string;
  purpose?: string;
  maintenanceNote?: string;
  draftSpec: WorkflowSpecV1;
  draftHash: string;
  timezone?: string;
  dailyLimits?: Partial<WorkflowDailyLimits>;
  updatedBy: string;
}

export interface UpdateWorkflowDraftInput {
  workflowId: string;
  baseRevision: number;
  draftSpec: WorkflowSpecV1;
  draftHash: string;
  updatedBy: string;
}

export interface UpdateWorkflowSettingsInput {
  workflowId: string;
  baseRevision: number;
  name?: string;
  purpose?: string;
  maintenanceNote?: string;
  dailyLimits?: WorkflowDailyLimits;
  updatedBy: string;
}

export interface UpdateWorkflowScheduleInput {
  workflowId: string;
  baseRevision: number;
  scheduleEnabled: boolean;
  schedulePlan: TaskSchedulePlan | null;
  cronExpression: string | null;
  timezone: string;
  nextRunAt: Date | null;
  updatedBy: string;
}

export interface CommitReleaseHeadInput {
  workflowId: string;
  baseRevision: number;
  expectedLatestReleaseId: string | null;
  releaseId: string;
  activateImmediately: boolean;
  updatedBy: string;
}

export interface PublishOrSwitchMajorInput {
  workflowId: string;
  baseRevision: number;
  cycleId: string;
  deliveryMode: WorkflowDeliveryMode;
  activeMajor: number;
  activeReleaseId: string;
  batches: WorkflowPublicationBatch[];
  majorContract: {
    major: number;
    schemaHash: string;
    semanticsHash: string;
  };
  schedule?: {
    scheduleEnabled: boolean;
    schedulePlan: TaskSchedulePlan | null;
    cronExpression: string | null;
    timezone: string;
    nextRunAt: Date | null;
  };
  updatedBy: string;
}

export interface ReservePendingSlotInput {
  workflowId: string;
  scheduleRevision: number;
  expectedNextRunAt: Date;
  expectedActiveReleaseId: string;
  expectedCycleId: string | null;
  expectedBatchId: string | null;
  slot: WorkflowPendingSlot;
}

export class WorkflowSlugConflictError extends Error {
  constructor(slug: string) {
    super(`栏目标识 "${slug}" 已被占用`);
    this.name = 'WorkflowSlugConflictError';
  }
}

@Injectable()
export class WorkflowRepository {
  constructor(
    @InjectModel(Workflow.name)
    private readonly model: Model<Workflow>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  async create(input: CreateWorkflowInput): Promise<Workflow> {
    try {
      const created = await this.model.create({
        _id: input.id,
        slug: input.slug,
        name: input.name,
        purpose: input.purpose ?? '',
        maintenanceNote: input.maintenanceNote ?? '',
        draftSpec: input.draftSpec,
        draftHash: input.draftHash,
        editRevision: 1,
        editorDraft: null,
        editorRevision: 0,
        editorBaseDraftHash: null,
        editorLayout: null,
        layoutRevision: 0,
        layoutUpdatedAt: null,
        scheduleRevision: 0,
        latestReleaseId: null,
        activeReleaseId: null,
        everPublished: false,
        archivedAt: null,
        scheduleEnabled: false,
        schedulePlan: null,
        cronExpression: null,
        timezone: input.timezone ?? 'Asia/Shanghai',
        nextRunAt: null,
        pendingSlot: null,
        dailyLimits: {
          searchCalls: input.dailyLimits?.searchCalls ?? 20,
          articleReads: input.dailyLimits?.articleReads ?? 40,
          modelCalls: input.dailyLimits?.modelCalls ?? 10,
        },
        publication: {
          visible: false,
          cycleId: null,
          deliveryMode: null,
          activeMajor: null,
          batches: [],
        },
        majorContracts: {},
        updatedBy: input.updatedBy,
      });
      return created.toObject<Workflow>();
    } catch (error) {
      if (isMongoDuplicate(error)) {
        throw new WorkflowSlugConflictError(input.slug);
      }
      throw error;
    }
  }

  findById(id: string): Promise<Workflow | null> {
    return this.model.findById(id).lean<Workflow>().exec();
  }

  findBySlug(slug: string): Promise<Workflow | null> {
    return this.model.findOne({ slug }).lean<Workflow>().exec();
  }

  async existsPublicReaderWorkflow(): Promise<boolean> {
    const found = await this.model.exists({
      'publication.visible': true,
      'publication.deliveryMode': 'reader_and_api',
      archivedAt: null,
    });
    return Boolean(found);
  }

  listPublicReaderWorkflows(): Promise<Workflow[]> {
    return this.model
      .find({
        'publication.visible': true,
        'publication.deliveryMode': 'reader_and_api',
        archivedAt: null,
      })
      .sort({ slug: 1 })
      .lean<Workflow[]>()
      .exec();
  }

  async listAdmin(options?: {
    includeArchived?: boolean;
    workflowIds?: string[];
  }): Promise<Workflow[]> {
    const filter: FilterQuery<Workflow> = {};
    if (!options?.includeArchived) {
      filter.archivedAt = null;
    }
    if (options?.workflowIds) {
      filter._id = { $in: options.workflowIds };
    }
    return this.model
      .find(filter)
      .sort({ updatedAt: -1, _id: 1 })
      .lean<Workflow[]>()
      .exec();
  }

  async updateDraft(
    input: UpdateWorkflowDraftInput,
  ): Promise<WorkflowCasResult> {
    const updated = await this.model
      .findOneAndUpdate(
        {
          _id: input.workflowId,
          editRevision: input.baseRevision,
          archivedAt: null,
          $and: [noPendingEditorDraftFilter()],
        },
        {
          $set: {
            draftSpec: input.draftSpec,
            draftHash: input.draftHash,
            updatedBy: input.updatedBy,
          },
          $inc: { editRevision: 1 },
        },
        { new: true },
      )
      .lean<Workflow>()
      .exec();

    return this.resolveCasResult(input.workflowId, updated, {
      checkPendingEditorDraft: true,
    });
  }

  async saveEditorDraft(
    input: SaveWorkflowEditorDraftInput,
  ): Promise<WorkflowCasResult> {
    const andConditions: FilterQuery<Workflow>[] = [
      revisionZeroCompatibleFilter('editorRevision', input.baseEditorRevision),
    ];
    if (input.baseLayoutRevision !== undefined) {
      andConditions.push(
        revisionZeroCompatibleFilter(
          'layoutRevision',
          input.baseLayoutRevision,
        ),
      );
    }

    const setFields: Record<string, unknown> = {
      editorDraft: input.editorDraft,
      editorBaseDraftHash: input.editorBaseDraftHash,
      editorRevision: input.baseEditorRevision + 1,
      updatedBy: input.updatedBy,
    };
    if (
      input.mode === 'promote' &&
      input.draftSpec !== undefined &&
      input.draftHash !== undefined
    ) {
      setFields.draftSpec = input.draftSpec;
      setFields.draftHash = input.draftHash;
    }
    if (input.editorLayout !== undefined) {
      setFields.editorLayout = input.editorLayout;
    }
    if (input.baseLayoutRevision !== undefined) {
      setFields.layoutRevision = input.baseLayoutRevision + 1;
      setFields.layoutUpdatedAt = input.now ?? new Date();
    }

    const updateDoc: Record<string, unknown> = { $set: setFields };
    if (input.mode === 'promote' && input.incrementEditRevision) {
      updateDoc.$inc = { editRevision: 1 };
    }

    const updated = await this.model
      .findOneAndUpdate(
        {
          _id: input.workflowId,
          editRevision: input.baseRevision,
          archivedAt: null,
          $and: andConditions,
        },
        updateDoc,
        { new: true },
      )
      .lean<Workflow>()
      .exec();

    return this.resolveCasResult(input.workflowId, updated);
  }

  async saveEditorLayout(
    input: SaveWorkflowEditorLayoutInput,
  ): Promise<WorkflowCasResult> {
    const updated = await this.model
      .findOneAndUpdate(
        {
          _id: input.workflowId,
          archivedAt: null,
          $and: [
            revisionZeroCompatibleFilter(
              'editorRevision',
              input.baseEditorRevision,
            ),
            revisionZeroCompatibleFilter(
              'layoutRevision',
              input.baseLayoutRevision,
            ),
          ],
        },
        {
          $set: {
            editorLayout: input.editorLayout,
            layoutRevision: input.baseLayoutRevision + 1,
            layoutUpdatedAt: input.now ?? new Date(),
          },
        },
        { new: true, timestamps: false },
      )
      .lean<Workflow>()
      .exec();

    return this.resolveCasResult(input.workflowId, updated);
  }

  async resetEditorDraft(
    input: ResetWorkflowEditorDraftInput,
  ): Promise<WorkflowCasResult> {
    const setFields: Record<string, unknown> = {
      editorDraft: null,
      editorBaseDraftHash: null,
      editorRevision: input.baseEditorRevision + 1,
      updatedBy: input.updatedBy,
    };
    if (input.editorLayout !== undefined) {
      setFields.editorLayout = input.editorLayout;
    }

    const updated = await this.model
      .findOneAndUpdate(
        {
          _id: input.workflowId,
          editRevision: input.baseRevision,
          archivedAt: null,
          $and: [
            revisionZeroCompatibleFilter(
              'editorRevision',
              input.baseEditorRevision,
            ),
          ],
        },
        { $set: setFields },
        { new: true },
      )
      .lean<Workflow>()
      .exec();

    return this.resolveCasResult(input.workflowId, updated);
  }

  async updateSettings(
    input: UpdateWorkflowSettingsInput,
  ): Promise<WorkflowCasResult> {
    const setFields: Record<string, unknown> = {
      updatedBy: input.updatedBy,
    };
    if (input.name !== undefined) setFields.name = input.name;
    if (input.purpose !== undefined) setFields.purpose = input.purpose;
    if (input.maintenanceNote !== undefined) {
      setFields.maintenanceNote = input.maintenanceNote;
    }
    if (input.dailyLimits !== undefined) {
      setFields.dailyLimits = input.dailyLimits;
    }

    const updated = await this.model
      .findOneAndUpdate(
        {
          _id: input.workflowId,
          editRevision: input.baseRevision,
          archivedAt: null,
        },
        {
          $set: setFields,
          $inc: { editRevision: 1 },
        },
        { new: true },
      )
      .lean<Workflow>()
      .exec();

    return this.resolveCasResult(input.workflowId, updated);
  }

  async updateSchedule(
    input: UpdateWorkflowScheduleInput,
  ): Promise<WorkflowCasResult> {
    const updated = await this.model
      .findOneAndUpdate(
        {
          _id: input.workflowId,
          editRevision: input.baseRevision,
          archivedAt: null,
        },
        {
          $set: {
            scheduleEnabled: input.scheduleEnabled,
            schedulePlan: input.schedulePlan,
            cronExpression: input.cronExpression,
            timezone: input.timezone,
            nextRunAt: input.nextRunAt,
            updatedBy: input.updatedBy,
          },
          $inc: { editRevision: 1, scheduleRevision: 1 },
        },
        { new: true },
      )
      .lean<Workflow>()
      .exec();

    return this.resolveCasResult(input.workflowId, updated);
  }

  async commitReleaseHead(
    input: CommitReleaseHeadInput,
  ): Promise<WorkflowCasResult> {
    const setFields: Record<string, unknown> = {
      latestReleaseId: input.releaseId,
      updatedBy: input.updatedBy,
    };
    if (input.activateImmediately) {
      setFields.activeReleaseId = input.releaseId;
    }

    const updated = await this.model
      .findOneAndUpdate(
        {
          _id: input.workflowId,
          editRevision: input.baseRevision,
          latestReleaseId: input.expectedLatestReleaseId,
          archivedAt: null,
          $and: [noPendingEditorDraftFilter()],
        },
        {
          $set: setFields,
          $inc: { editRevision: 1 },
        },
        { new: true },
      )
      .lean<Workflow>()
      .exec();

    return this.resolveCasResult(input.workflowId, updated, {
      checkPendingEditorDraft: true,
    });
  }

  async publishOrSwitchMajor(
    input: PublishOrSwitchMajorInput,
  ): Promise<WorkflowCasResult> {
    const setFields: Record<string, unknown> = {
      everPublished: true,
      activeReleaseId: input.activeReleaseId,
      'publication.visible': true,
      'publication.cycleId': input.cycleId,
      'publication.deliveryMode': input.deliveryMode,
      'publication.activeMajor': input.activeMajor,
      'publication.batches': input.batches,
      [`majorContracts.${input.majorContract.major}`]: {
        schemaHash: input.majorContract.schemaHash,
        semanticsHash: input.majorContract.semanticsHash,
      },
      updatedBy: input.updatedBy,
    };

    const incFields: Record<string, number> = { editRevision: 1 };
    if (input.schedule) {
      setFields.scheduleEnabled = input.schedule.scheduleEnabled;
      setFields.schedulePlan = input.schedule.schedulePlan;
      setFields.cronExpression = input.schedule.cronExpression;
      setFields.timezone = input.schedule.timezone;
      setFields.nextRunAt = input.schedule.nextRunAt;
      incFields.scheduleRevision = 1;
    }

    const updated = await this.model
      .findOneAndUpdate(
        {
          _id: input.workflowId,
          editRevision: input.baseRevision,
          archivedAt: null,
        },
        {
          $set: setFields,
          $inc: incFields,
        },
        { new: true },
      )
      .lean<Workflow>()
      .exec();

    return this.resolveCasResult(input.workflowId, updated);
  }

  /**
   * 下架：使整个公开周期失效。保留 everPublished=true 与 majorContracts 历史，
   * 下次重新上线必须重选首期并开启新周期。
   */
  async unpublish(
    workflowId: string,
    baseRevision: number,
    updatedBy: string,
    now: Date = new Date(),
  ): Promise<WorkflowCasResult> {
    const current = await this.findById(workflowId);
    if (!current) return { ok: false, reason: 'not_found' };
    if (current.editRevision !== baseRevision) {
      return {
        ok: false,
        reason: 'revision_conflict',
        currentRevision: current.editRevision,
      };
    }

    const closedBatches = current.publication.batches.map((batch) => ({
      ...batch,
      closedAt: batch.closedAt ?? now,
    }));

    const updated = await this.model
      .findOneAndUpdate(
        {
          _id: workflowId,
          editRevision: baseRevision,
          archivedAt: null,
        },
        {
          $set: {
            'publication.visible': false,
            'publication.cycleId': null,
            'publication.deliveryMode': null,
            'publication.activeMajor': null,
            'publication.batches': closedBatches,
            updatedBy,
          },
          $inc: { editRevision: 1 },
        },
        { new: true },
      )
      .lean<Workflow>()
      .exec();

    return this.resolveCasResult(workflowId, updated);
  }

  /** 归档：同一写入中关闭公开可见性、关闭自动计划并写入 archivedAt。 */
  async archive(
    workflowId: string,
    baseRevision: number,
    updatedBy: string,
    now: Date = new Date(),
  ): Promise<WorkflowCasResult> {
    const current = await this.findById(workflowId);
    if (!current) return { ok: false, reason: 'not_found' };
    if (current.editRevision !== baseRevision) {
      return {
        ok: false,
        reason: 'revision_conflict',
        currentRevision: current.editRevision,
      };
    }

    const closedBatches = current.publication.batches.map((batch) => ({
      ...batch,
      closedAt: batch.closedAt ?? now,
    }));

    const updated = await this.model
      .findOneAndUpdate(
        {
          _id: workflowId,
          editRevision: baseRevision,
          archivedAt: null,
        },
        {
          $set: {
            archivedAt: now,
            scheduleEnabled: false,
            nextRunAt: null,
            pendingSlot: null,
            'publication.visible': false,
            'publication.cycleId': null,
            'publication.deliveryMode': null,
            'publication.activeMajor': null,
            'publication.batches': closedBatches,
            updatedBy,
          },
          $inc: { editRevision: 1, scheduleRevision: 1 },
        },
        { new: true },
      )
      .lean<Workflow>()
      .exec();

    return this.resolveCasResult(workflowId, updated);
  }

  /** 恢复归档：回到私有、暂停状态，不恢复之前公开周期。 */
  async restoreFromArchive(
    workflowId: string,
    baseRevision: number,
    updatedBy: string,
  ): Promise<WorkflowCasResult> {
    const updated = await this.model
      .findOneAndUpdate(
        {
          _id: workflowId,
          editRevision: baseRevision,
          archivedAt: { $ne: null },
        },
        {
          $set: {
            archivedAt: null,
            scheduleEnabled: false,
            nextRunAt: null,
            'publication.visible': false,
            'publication.cycleId': null,
            'publication.deliveryMode': null,
            'publication.activeMajor': null,
            updatedBy,
          },
          $inc: { editRevision: 1 },
        },
        { new: true },
      )
      .lean<Workflow>()
      .exec();

    return this.resolveCasResult(workflowId, updated);
  }

  /**
   * 仅允许物理删除从未对外公开过的私有草稿并释放 slug。
   */
  async deleteUnpublishedDraft(
    workflowId: string,
    baseRevision: number,
  ): Promise<
    | { ok: true }
    | {
        ok: false;
        reason: 'not_found' | 'revision_conflict' | 'already_published';
        currentRevision?: number;
      }
  > {
    const deleted = await this.model
      .findOneAndDelete({
        _id: workflowId,
        editRevision: baseRevision,
        everPublished: false,
        'publication.visible': false,
      })
      .lean<Workflow>()
      .exec();

    if (deleted) return { ok: true };

    const existing = await this.findById(workflowId);
    if (!existing) return { ok: false, reason: 'not_found' };
    if (existing.everPublished || existing.publication.visible) {
      return {
        ok: false,
        reason: 'already_published',
        currentRevision: existing.editRevision,
      };
    }
    return {
      ok: false,
      reason: 'revision_conflict',
      currentRevision: existing.editRevision,
    };
  }

  /**
   * 管理员显式确认强制删除栏目（无论是否曾公开上线），按 editRevision 做并发保护并释放 slug。
   */
  async deleteAnyWorkflow(
    workflowId: string,
    baseRevision: number,
  ): Promise<
    | { ok: true }
    | {
        ok: false;
        reason: 'not_found' | 'revision_conflict';
        currentRevision?: number;
      }
  > {
    const deleted = await this.model
      .findOneAndDelete({
        _id: workflowId,
        editRevision: baseRevision,
      })
      .lean<Workflow>()
      .exec();

    if (deleted) return { ok: true };

    const existing = await this.findById(workflowId);
    if (!existing) return { ok: false, reason: 'not_found' };
    return {
      ok: false,
      reason: 'revision_conflict',
      currentRevision: existing.editRevision,
    };
  }

  /** 扫描待恢复的 pendingSlot。 */
  findWithPendingSlots(limit = 50): Promise<Workflow[]> {
    return this.model
      .find({ pendingSlot: { $ne: null } })
      .sort({ 'pendingSlot.reservedAt': 1 })
      .limit(limit)
      .lean<Workflow[]>()
      .exec();
  }

  /** 扫描到期且无 pendingSlot 的已启用工作流。 */
  findDueForDispatch(now: Date, limit = 50): Promise<Workflow[]> {
    return this.model
      .find({
        scheduleEnabled: true,
        archivedAt: null,
        pendingSlot: null,
        activeReleaseId: { $ne: null },
        nextRunAt: { $lte: now },
      })
      .sort({ nextRunAt: 1, _id: 1 })
      .limit(limit)
      .lean<Workflow[]>()
      .exec();
  }

  /** 阶段 4 调度预留：原子写入 pendingSlot，防止双实例重复受理。 */
  reservePendingSlot(input: ReservePendingSlotInput): Promise<Workflow | null> {
    const filter: FilterQuery<Workflow> = {
      _id: input.workflowId,
      scheduleEnabled: true,
      archivedAt: null,
      scheduleRevision: input.scheduleRevision,
      nextRunAt: input.expectedNextRunAt,
      activeReleaseId: input.expectedActiveReleaseId,
      'publication.cycleId': input.expectedCycleId,
      pendingSlot: null,
    };

    return this.model
      .findOneAndUpdate(
        filter,
        { $set: { pendingSlot: input.slot } },
        { new: true, timestamps: false },
      )
      .lean<Workflow>()
      .exec();
  }

  /**
   * 投递进 workflow_results 后清除 pendingSlot 并推进 nextRunAt。
   * 若管理员期间修改了计划（scheduleRevision 变化），仅清除匹配的 pendingSlot，
   * 绝不覆盖新计划算出的 nextRunAt。
   */
  async clearPendingSlotAndAdvance(
    workflowId: string,
    slot: Pick<
      WorkflowPendingSlot,
      'scheduledFor' | 'scheduleRevision' | 'nextRunAt'
    >,
  ): Promise<boolean> {
    // 情况 1：计划未变，同步推进 nextRunAt
    const advanced = await this.model.updateOne(
      {
        _id: workflowId,
        scheduleRevision: slot.scheduleRevision,
        'pendingSlot.scheduledFor': slot.scheduledFor,
        'pendingSlot.scheduleRevision': slot.scheduleRevision,
      },
      {
        $set: {
          pendingSlot: null,
          nextRunAt: slot.nextRunAt,
        },
      },
      { timestamps: false },
    );
    if (advanced.modifiedCount === 1) return true;

    // 情况 2：计划已被修改，只清匹配的 pendingSlot，保留新计划游标
    const clearedOnly = await this.model.updateOne(
      {
        _id: workflowId,
        'pendingSlot.scheduledFor': slot.scheduledFor,
        'pendingSlot.scheduleRevision': slot.scheduleRevision,
      },
      {
        $set: { pendingSlot: null },
      },
      { timestamps: false },
    );
    return clearedOnly.modifiedCount === 1;
  }

  private async resolveCasResult(
    workflowId: string,
    updated: Workflow | null,
    options?: { checkPendingEditorDraft?: boolean },
  ): Promise<WorkflowCasResult> {
    if (updated) return { ok: true, workflow: updated };
    const existing = await this.findById(workflowId);
    if (!existing) return { ok: false, reason: 'not_found' };
    if (
      options?.checkPendingEditorDraft &&
      existing.editorDraft != null &&
      existing.archivedAt === null
    ) {
      return {
        ok: false,
        reason: 'editor_draft_pending',
        currentRevision: existing.editRevision,
        currentEditorRevision: existing.editorRevision ?? 0,
        currentLayoutRevision: existing.layoutRevision ?? 0,
      };
    }
    return {
      ok: false,
      reason: 'revision_conflict',
      currentRevision: existing.editRevision,
      currentEditorRevision: existing.editorRevision ?? 0,
      currentLayoutRevision: existing.layoutRevision ?? 0,
    };
  }
}
