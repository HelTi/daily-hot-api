import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { SchemaTypes } from 'mongoose';
import type { WorkflowSpecV1 } from '../../workflows/workflow.types';

@Schema({
  collection: 'workflow_versions',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
})
export class WorkflowVersion {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: String, required: true })
  workflowId: string;

  @Prop({ type: Number, required: true })
  releaseNo: number;

  @Prop({ type: String, default: null })
  parentReleaseId: string | null;

  @Prop({ type: String, default: null })
  restoredFromReleaseId: string | null;

  @Prop({ type: Number, required: true })
  contractMajor: number;

  @Prop({ type: SchemaTypes.Mixed, required: true })
  spec: WorkflowSpecV1;

  @Prop({ type: String, required: true })
  draftHash: string;

  @Prop({ type: String, required: true })
  schemaHash: string;

  @Prop({ type: String, required: true })
  semanticsHash: string;

  @Prop({ type: String, required: true })
  acquisitionHash: string;

  @Prop({ type: [String], default: [] })
  nodeDependencies: string[];

  @Prop({ type: [String], default: [] })
  sourceDependencies: string[];

  @Prop({ type: String, required: true })
  createdBy: string;

  @Prop({ type: Date, required: true })
  createdAt: Date;
}

export const WorkflowVersionSchema =
  SchemaFactory.createForClass(WorkflowVersion);

WorkflowVersionSchema.index({ workflowId: 1, releaseNo: -1 }, { unique: true });
WorkflowVersionSchema.index({ workflowId: 1, parentReleaseId: 1 });
WorkflowVersionSchema.index({ sourceDependencies: 1 });
WorkflowVersionSchema.index({ nodeDependencies: 1 });
