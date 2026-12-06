import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { SchemaTypes } from 'mongoose';
import type { WorkflowEvidenceItem } from '../../workflows/workflow.types';
import type {
  WorkflowCoverageStatus,
  WorkflowPartialReason,
} from './workflow-result.schema';

export interface WorkflowSourceDiagnostic {
  nodeId: string;
  kind: string;
  status: 'ok' | 'empty' | 'partial' | 'failed' | 'disabled';
  candidateCount?: number;
  truncatedCount?: number;
  checkedCount?: number;
  detail?: string;
}

@Schema({
  collection: 'workflow_evidence',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
})
export class WorkflowEvidence {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: String, required: true })
  workflowId: string;

  @Prop({ type: String, required: true })
  runId: string;

  @Prop({ type: Number, required: true })
  attemptSeq: number;

  @Prop({ type: String, required: true })
  acquisitionHash: string;

  @Prop({ type: Date, required: true })
  windowStart: Date;

  @Prop({ type: Date, required: true })
  asOf: Date;

  @Prop({ type: String, enum: ['complete', 'partial'], required: true })
  coverage: WorkflowCoverageStatus;

  @Prop({ type: [String], default: [] })
  partialReasons: WorkflowPartialReason[];

  @Prop({ type: SchemaTypes.Mixed, default: () => ({}) })
  sourcePolicySnapshot: Record<string, string[]>;

  @Prop({ type: [SchemaTypes.Mixed], default: [] })
  sourceDiagnostics: WorkflowSourceDiagnostic[];

  @Prop({ type: [SchemaTypes.Mixed], default: [] })
  items: WorkflowEvidenceItem[];

  @Prop({ type: Date, required: true })
  createdAt: Date;

  @Prop({ type: Date, required: true })
  expiresAt: Date;
}

export const WorkflowEvidenceSchema =
  SchemaFactory.createForClass(WorkflowEvidence);

WorkflowEvidenceSchema.index({ workflowId: 1, runId: 1, attemptSeq: -1 });
WorkflowEvidenceSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
