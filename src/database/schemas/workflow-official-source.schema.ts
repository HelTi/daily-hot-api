import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export type WorkflowOfficialSourceDocument = WorkflowOfficialSource & Document;

/**
 * 简报工作流官网白名单策略（`_id` 即策略名，如 `tool-official`）。
 */
@Schema({
  collection: 'workflow_official_sources',
  versionKey: false,
  bufferCommands: false,
})
export class WorkflowOfficialSource {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: [String], required: true })
  prefixes: string[];

  @Prop({ type: String, default: '' })
  description: string;

  @Prop({ type: Date, required: true })
  createdAt: Date;

  @Prop({ type: Date, required: true })
  updatedAt: Date;

  @Prop({ type: String, default: 'admin' })
  updatedBy: string;
}

export const WorkflowOfficialSourceSchema = SchemaFactory.createForClass(
  WorkflowOfficialSource,
);
