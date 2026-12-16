import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, SchemaTypes } from 'mongoose';
import type {
  CustomTaskDeliveryResult,
  CustomTaskEvidenceBrief,
  CustomTaskPortfolioSnapshot,
  CustomTaskPreviousSummaryRef,
  CustomTaskRunStatus,
  CustomTaskRunTrigger,
  CustomTaskRunUsage,
} from '../../custom-tasks/custom-tasks.types';

const CUSTOM_TASK_RUN_RETENTION_SECONDS = 30 * 24 * 60 * 60;

@Schema({
  collection: 'custom_task_runs',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
  timestamps: false,
})
export class CustomTaskRun {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: String, required: true })
  taskId: string;

  @Prop({ type: String, required: true })
  taskName: string;

  @Prop({
    type: String,
    enum: ['cron', 'manual', 'preview'],
    required: true,
  })
  trigger: CustomTaskRunTrigger;

  @Prop({
    type: String,
    enum: ['running', 'success', 'failed'],
    required: true,
  })
  status: CustomTaskRunStatus;

  @Prop({ type: Boolean, required: true })
  sendDelivery: boolean;

  @Prop({ type: [String], default: [] })
  plannedQueries: string[];

  @Prop({ type: [String], default: [] })
  recentExcludedTitles: string[];

  @Prop({ type: Number, default: 0 })
  evidenceCount: number;

  @Prop({ type: [SchemaTypes.Mixed], default: [] })
  evidenceBriefs: CustomTaskEvidenceBrief[];

  @Prop({ type: String })
  reportTitle?: string;

  @Prop({ type: [String], default: [] })
  reportTopics: string[];

  @Prop({ type: String })
  reportSummary?: string;

  @Prop({ type: Boolean, default: false })
  previousSummaryUsed?: boolean;

  @Prop({ type: SchemaTypes.Mixed })
  previousRunSummary?: CustomTaskPreviousSummaryRef;

  @Prop({ type: String })
  reportMarkdown?: string;

  @Prop({ type: SchemaTypes.Mixed })
  portfolioSnapshot?: CustomTaskPortfolioSnapshot;

  @Prop({ type: [SchemaTypes.Mixed], default: [] })
  deliveryResults: CustomTaskDeliveryResult[];

  @Prop({
    type: SchemaTypes.Mixed,
    default: () => ({ searchCalls: 0, modelCalls: 0 }),
  })
  usage: CustomTaskRunUsage;

  @Prop({ type: String })
  error?: string;

  @Prop({ type: Date, required: true })
  startedAt: Date;

  @Prop({ type: Date })
  finishedAt?: Date;

  @Prop({ type: Number })
  durationMs?: number;
}

export type CustomTaskRunDocument = CustomTaskRun & Document<string>;

export const CustomTaskRunSchema = SchemaFactory.createForClass(CustomTaskRun);

CustomTaskRunSchema.index(
  { taskId: 1 },
  { unique: true, partialFilterExpression: { status: 'running' } },
);
CustomTaskRunSchema.index({ taskId: 1, startedAt: -1 });
CustomTaskRunSchema.index(
  { startedAt: 1 },
  { expireAfterSeconds: CUSTOM_TASK_RUN_RETENTION_SECONDS },
);
