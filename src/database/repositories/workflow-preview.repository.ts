import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  WorkflowPreviewTrace,
  WorkflowSpecV1,
  WorkflowTraceDetails,
  WorkflowTraceStep,
} from '../../workflows/workflow.types';
import { isMongoDuplicate } from '../mongo-error';
import {
  WorkflowPreview,
  WorkflowPreviewInputMode,
} from '../schemas/workflow-preview.schema';
import type { WorkflowRunUsage } from '../schemas/workflow-result.schema';

export const WORKFLOW_PREVIEW_TTL_MS = 7 * 24 * 60 * 60_000;

export interface EnqueueWorkflowPreviewInput {
  previewId: string;
  workflowId: string;
  requestKey: string;
  requestHash: string;
  draftHash: string;
  inputMode: WorkflowPreviewInputMode;
  sourceSnapshotId?: string | null;
  specSnapshotVersion?: number | null;
  specSnapshot?: WorkflowSpecV1 | null;
  windowStart?: Date | null;
  asOf?: Date | null;
  createdBy: string;
  now?: Date;
}

export type EnqueueWorkflowPreviewResult =
  | { ok: true; created: boolean; preview: WorkflowPreview }
  | { ok: false; reason: 'idempotency_conflict'; existingPreviewId: string };

export interface CompleteWorkflowPreviewInput {
  previewId: string;
  state: 'success' | 'failed';
  payload?: unknown;
  provenance?: Record<string, string[]> | null;
  diff?: unknown;
  nodeTrace?: WorkflowPreviewTrace;
  snapshotId?: string | null;
  usage?: WorkflowRunUsage | null;
  usedModel?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
  now?: Date;
}

@Injectable()
export class WorkflowPreviewRepository {
  constructor(
    @InjectModel(WorkflowPreview.name)
    private readonly model: Model<WorkflowPreview>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  async enqueueIdempotent(
    input: EnqueueWorkflowPreviewInput,
  ): Promise<EnqueueWorkflowPreviewResult> {
    const now = input.now ?? new Date();
    const expiresAt = new Date(now.getTime() + WORKFLOW_PREVIEW_TTL_MS);

    try {
      const created = await this.model.create({
        _id: input.previewId,
        workflowId: input.workflowId,
        requestKey: input.requestKey,
        requestHash: input.requestHash,
        draftHash: input.draftHash,
        inputMode: input.inputMode,
        sourceSnapshotId: input.sourceSnapshotId ?? null,
        specSnapshotVersion: input.specSnapshotVersion ?? null,
        specSnapshot: input.specSnapshot ?? null,
        windowStart: input.windowStart ?? null,
        asOf: input.asOf ?? null,
        usedModel: null,
        state: 'queued',
        payload: null,
        provenance: null,
        diff: null,
        snapshotId: null,
        usage: null,
        errorCode: null,
        errorMessage: null,
        createdBy: input.createdBy,
        createdAt: now,
        finishedAt: null,
        expiresAt,
      });
      return {
        ok: true,
        created: true,
        preview: created.toObject<WorkflowPreview>(),
      };
    } catch (error) {
      if (!isMongoDuplicate(error)) throw error;

      const existing = await this.model
        .findOne({
          workflowId: input.workflowId,
          requestKey: input.requestKey,
        })
        .lean<WorkflowPreview>()
        .exec();

      if (!existing) throw error;
      if (existing.requestHash !== input.requestHash) {
        return {
          ok: false,
          reason: 'idempotency_conflict',
          existingPreviewId: existing._id,
        };
      }
      return { ok: true, created: false, preview: existing };
    }
  }

  findByWorkflowAndRequestKey(
    workflowId: string,
    requestKey: string,
  ): Promise<WorkflowPreview | null> {
    return this.model
      .findOne({ workflowId, requestKey })
      .lean<WorkflowPreview>()
      .exec();
  }

  findByWorkflowAndId(
    workflowId: string,
    previewId: string,
  ): Promise<WorkflowPreview | null> {
    return this.model
      .findOne({ _id: previewId, workflowId })
      .select('-nodeTrace.data')
      .lean<WorkflowPreview>()
      .exec();
  }

  async findNodeTraceDetails(
    workflowId: string,
    previewId: string,
    nodeId: string,
  ): Promise<WorkflowTraceDetails | null> {
    const preview = await this.model
      .findOne({ _id: previewId, workflowId })
      .select({ [`nodeTrace.data.${nodeId}`]: 1 })
      .lean<Pick<WorkflowPreview, 'nodeTrace'>>()
      .exec();
    return preview?.nodeTrace?.data?.[nodeId] ?? null;
  }

  findLatestByWorkflow(workflowId: string): Promise<WorkflowPreview | null> {
    return this.model
      .findOne({ workflowId })
      .select('-nodeTrace.data')
      .sort({ createdAt: -1, _id: -1 })
      .lean<WorkflowPreview>()
      .exec();
  }

  findLatestSuccessBySnapshot(
    workflowId: string,
    snapshotId: string,
  ): Promise<WorkflowPreview | null> {
    return this.model
      .findOne({ workflowId, state: 'success', snapshotId })
      .select('-nodeTrace.data')
      .sort({ createdAt: -1, _id: -1 })
      .lean<WorkflowPreview>()
      .exec();
  }

  claimNextQueued(): Promise<WorkflowPreview | null> {
    return this.model
      .findOneAndUpdate(
        { state: 'queued' },
        { $set: { state: 'running', nodeTrace: { steps: [] } } },
        { new: true, sort: { createdAt: 1, _id: 1 } },
      )
      .lean<WorkflowPreview>()
      .exec();
  }

  async recordTraceProgress(
    previewId: string,
    steps: WorkflowTraceStep[],
    details?: { nodeId: string; value: WorkflowTraceDetails },
  ): Promise<void> {
    await this.model
      .updateOne(
        { _id: previewId, state: 'running' },
        {
          $set: {
            'nodeTrace.steps': steps,
            ...(details
              ? { [`nodeTrace.data.${details.nodeId}`]: details.value }
              : {}),
          },
        },
      )
      .exec();
  }

  completePreview(
    input: CompleteWorkflowPreviewInput,
  ): Promise<WorkflowPreview | null> {
    const now = input.now ?? new Date();
    return this.model
      .findOneAndUpdate(
        { _id: input.previewId, state: { $in: ['queued', 'running'] } },
        {
          $set: {
            state: input.state,
            payload: input.payload ?? null,
            provenance: input.provenance ?? null,
            diff: input.diff ?? null,
            nodeTrace: input.nodeTrace ?? null,
            snapshotId: input.snapshotId ?? null,
            usage: input.usage ?? null,
            usedModel: input.usedModel ?? null,
            errorCode: input.errorCode ?? null,
            errorMessage: input.errorMessage ?? null,
            finishedAt: now,
          },
        },
        { new: true },
      )
      .lean<WorkflowPreview>()
      .exec();
  }

  async deleteByWorkflow(workflowId: string): Promise<void> {
    await this.model.deleteMany({ workflowId }).exec();
  }
}
