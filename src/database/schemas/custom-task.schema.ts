import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, SchemaTypes } from 'mongoose';
import type {
  CustomTaskAiConfig,
  CustomTaskDelivery,
  CustomTaskInputs,
  CustomTaskSchedulePlan,
} from '../../custom-tasks/custom-tasks.types';

export interface CustomTaskScheduleDocument {
  plan: CustomTaskSchedulePlan;
  cronExpression: string;
  timezone: string;
  nextRunAt: Date | null;
}

@Schema({
  collection: 'custom_tasks',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
  timestamps: true,
})
export class CustomTask {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: String, required: true })
  name: string;

  @Prop({ type: String, default: '' })
  description: string;

  @Prop({ type: Boolean, default: true })
  enabled: boolean;

  @Prop({ type: Number, default: 1 })
  revision: number;

  @Prop({ type: SchemaTypes.Mixed, required: true })
  schedule: CustomTaskScheduleDocument;

  @Prop({ type: SchemaTypes.Mixed, required: true })
  inputs: CustomTaskInputs;

  @Prop({ type: SchemaTypes.Mixed, required: true })
  ai: CustomTaskAiConfig;

  @Prop({ type: SchemaTypes.Mixed, required: true })
  delivery: CustomTaskDelivery;

  @Prop({ type: Date, default: null })
  lastRunAt: Date | null;

  @Prop({ type: String, enum: ['success', 'failed', null], default: null })
  lastRunStatus: 'success' | 'failed' | null;

  @Prop({ type: String, default: null })
  lastRunId: string | null;

  @Prop({ type: String, default: null })
  lastReportTitle: string | null;

  @Prop({ type: Date })
  createdAt?: Date;

  @Prop({ type: Date })
  updatedAt?: Date;
}

export type CustomTaskDocument = CustomTask & Document<string>;

export const CustomTaskSchema = SchemaFactory.createForClass(CustomTask);

CustomTaskSchema.index({ enabled: 1, 'schedule.nextRunAt': 1 });
