import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({
  collection: 'monitor_quota_usage',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
})
export class MonitorQuotaUsage {
  /** 格式：`${dateKey}:${scope}`（如 `2026-12-27:global` 或 `2026-12-27:rule:<uuid>`） */
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: String, required: true })
  dateKey: string;

  @Prop({ type: String, required: true })
  scope: string;

  @Prop({ type: Number, default: 0 })
  ingested: number;

  @Prop({ type: Number, default: 0 })
  prefiltered: number;

  @Prop({ type: Number, default: 0 })
  evaluated: number;

  @Prop({ type: Number, default: 0 })
  matched: number;

  @Prop({ type: Number, default: 0 })
  searched: number;

  @Prop({ type: Number, default: 0 })
  dispatched: number;

  @Prop({ type: Date, required: true })
  expiresAt: Date;
}

export const MonitorQuotaUsageSchema =
  SchemaFactory.createForClass(MonitorQuotaUsage);
MonitorQuotaUsageSchema.index({ dateKey: 1, scope: 1 });
MonitorQuotaUsageSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
