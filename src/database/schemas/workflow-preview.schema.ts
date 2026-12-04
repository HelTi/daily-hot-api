import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { SchemaTypes } from 'mongoose';
import type {
  WorkflowPreviewTrace,
  WorkflowSpecV1,
} from '../../workflows/workflow.types';
import type { WorkflowRunUsage } from './workflow-result.schema';

export type WorkflowPreviewState = 'queued' | 'running' | 'success' | 'failed';
export type WorkflowPreviewInputMode = 'live' | 'replay';

@Schema({
  collection: 'workflow_previews',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
})
export class WorkflowPreview {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: String, required: true })
  workflowId: string;

  @Prop({ type: String, required: true })
  requestKey: string;

  @Prop({ type: String, required: true })
  requestHash: string;

  @Prop({ type: String, required: true })
  draftHash: string;

  @Prop({ type: String, enum: ['live', 'replay'], required: true })
  inputMode: WorkflowPreviewInputMode;

  @Prop({ type: String, default: null })
  sourceSnapshotId: string | null;

  @Prop({ type: Number, default: null })
  specSnapshotVersion: number | null;

  @Prop({ type: SchemaTypes.Mixed, default: null })
  specSnapshot: WorkflowSpecV1 | null;

  @Prop({ type: Date, default: null })
  windowStart: Date | null;

  @Prop({ type: Date, default: null })
  asOf: Date | null;

  @Prop({ type: String, default: null })
  usedModel: string | null;

  @Prop({
    type: String,
    enum: ['queued', 'running', 'success', 'failed'],
    default: 'queued',
  })
  state: WorkflowPreviewState;

  @Prop({ type: SchemaTypes.Mixed, default: null })
  payload: unknown;

  @Prop({ type: SchemaTypes.Mixed, default: null })
  provenance: Record<string, string[]> | null;

  @Prop({ type: SchemaTypes.Mixed, default: null })
  diff: unknown;

  @Prop({ type: SchemaTypes.Mixed, default: null })
  nodeTrace?: WorkflowPreviewTrace | null;

  @Prop({ type: String, default: null })
  snapshotId: string | null;

  @Prop({ type: SchemaTypes.Mixed, default: null })
  usage: WorkflowRunUsage | null;

  @Prop({ type: String, default: null })
  errorCode: string | null;

  @Prop({ type: String, default: null })
  errorMessage: string | null;

  @Prop({ type: String, required: true })
  createdBy: string;

  @Prop({ type: Date, required: true })
  createdAt: Date;

  @Prop({ type: Date, default: null })
  finishedAt: Date | null;

  @Prop({ type: Date, required: true })
  expiresAt: Date;
}

export const WorkflowPreviewSchema =
  SchemaFactory.createForClass(WorkflowPreview);

WorkflowPreviewSchema.index({ workflowId: 1, requestKey: 1 }, { unique: true });
WorkflowPreviewSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
