import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

export type WorkflowQuotaKind = 'search' | 'articleRead' | 'model';

@Schema({
  collection: 'workflow_quota_usage',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
})
export class WorkflowQuotaUsage {
  /** `${workflowId}:${dateUtc}` */
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: String, required: true })
  workflowId: string;

  /** UTC 自然日，格式 `YYYY-MM-DD`。 */
  @Prop({ type: String, required: true })
  dateUtc: string;

  @Prop({ type: Number, default: 0 })
  searchUsed: number;

  @Prop({ type: Number, default: 0 })
  articleReadUsed: number;

  @Prop({ type: Number, default: 0 })
  modelUsed: number;

  /** 有界幂等回执列表，防止网络抖动重试双倍扣减。 */
  @Prop({ type: [String], default: [] })
  receipts: string[];

  @Prop({ type: Date, required: true })
  expiresAt: Date;
}

export const WorkflowQuotaUsageSchema =
  SchemaFactory.createForClass(WorkflowQuotaUsage);

WorkflowQuotaUsageSchema.index({ workflowId: 1, dateUtc: 1 }, { unique: true });
WorkflowQuotaUsageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
