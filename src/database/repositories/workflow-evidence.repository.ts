import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { WorkflowEvidenceItem } from '../../workflows/workflow.types';
import {
  WorkflowEvidence,
  WorkflowSourceDiagnostic,
} from '../schemas/workflow-evidence.schema';
import type {
  WorkflowCoverageStatus,
  WorkflowPartialReason,
} from '../schemas/workflow-result.schema';

export const WORKFLOW_EVIDENCE_MAX_BYTES = 1024 * 1024;
export const WORKFLOW_EVIDENCE_TTL_MS = 30 * 24 * 60 * 60_000;

export interface SaveWorkflowEvidenceInput {
  snapshotId: string;
  workflowId: string;
  runId: string;
  attemptSeq: number;
  acquisitionHash: string;
  windowStart: Date;
  asOf: Date;
  coverage: WorkflowCoverageStatus;
  partialReasons?: WorkflowPartialReason[];
  sourcePolicySnapshot?: Record<string, string[]>;
  sourceDiagnostics?: WorkflowSourceDiagnostic[];
  items: WorkflowEvidenceItem[];
  now?: Date;
  ttlMs?: number;
}

export class WorkflowEvidenceTooLargeError extends Error {
  constructor(bytes: number) {
    super(`证据快照体积（${bytes} 字节）超过 1 MiB 上限`);
    this.name = 'WorkflowEvidenceTooLargeError';
  }
}

@Injectable()
export class WorkflowEvidenceRepository {
  constructor(
    @InjectModel(WorkflowEvidence.name)
    private readonly model: Model<WorkflowEvidence>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  async saveSnapshot(
    input: SaveWorkflowEvidenceInput,
  ): Promise<WorkflowEvidence> {
    const now = input.now ?? new Date();
    const expiresAt = new Date(
      now.getTime() + (input.ttlMs ?? WORKFLOW_EVIDENCE_TTL_MS),
    );
    const payload = {
      _id: input.snapshotId,
      workflowId: input.workflowId,
      runId: input.runId,
      attemptSeq: input.attemptSeq,
      acquisitionHash: input.acquisitionHash,
      windowStart: input.windowStart,
      asOf: input.asOf,
      coverage: input.coverage,
      partialReasons: input.partialReasons ?? [],
      sourcePolicySnapshot: input.sourcePolicySnapshot ?? {},
      sourceDiagnostics: input.sourceDiagnostics ?? [],
      items: input.items,
      createdAt: now,
      expiresAt,
    };

    const approxBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8');
    if (approxBytes > WORKFLOW_EVIDENCE_MAX_BYTES) {
      throw new WorkflowEvidenceTooLargeError(approxBytes);
    }

    const created = await this.model.create(payload);
    return created.toObject<WorkflowEvidence>();
  }

  findByWorkflowAndId(
    workflowId: string,
    snapshotId: string,
    now: Date = new Date(),
  ): Promise<WorkflowEvidence | null> {
    return this.model
      .findOne({
        _id: snapshotId,
        workflowId,
        expiresAt: { $gt: now },
      })
      .lean<WorkflowEvidence>()
      .exec();
  }

  /** 区分快照“不存在/跨栏目”与“已到期（410）”时用于后端诊断。 */
  findRawByWorkflowAndId(
    workflowId: string,
    snapshotId: string,
  ): Promise<WorkflowEvidence | null> {
    return this.model
      .findOne({ _id: snapshotId, workflowId })
      .lean<WorkflowEvidence>()
      .exec();
  }

  async deleteByWorkflow(workflowId: string): Promise<void> {
    await this.model.deleteMany({ workflowId }).exec();
  }
}
