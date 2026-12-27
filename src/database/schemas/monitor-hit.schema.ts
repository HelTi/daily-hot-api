import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type {
  MonitorDeliveryStatus,
  MonitorEvaluationSnapshot,
  MonitorFeedback,
  MonitorItemSnapshot,
  MonitorSourceType,
  MonitorWebSearchResult,
} from '../../monitors/monitors.types';

export const MONITOR_HIT_TTL_SECONDS = 90 * 24 * 60 * 60;

@Schema({
  collection: 'monitor_hits',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
  timestamps: true,
})
export class MonitorHit {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: String, required: true })
  ruleId: string;

  @Prop({ type: String, required: true })
  ruleName: string;

  @Prop({ type: String, enum: ['x_post', 'hot_item'], required: true })
  sourceType: MonitorSourceType;

  @Prop({ type: String, required: true })
  itemId: string;

  @Prop({ type: Object, required: true })
  item: MonitorItemSnapshot;

  @Prop({ type: Object, required: true })
  evaluation: MonitorEvaluationSnapshot;

  @Prop({ type: Object, required: true })
  webSearch: MonitorWebSearchResult;

  @Prop({
    type: String,
    enum: ['queued_batch', 'deferred_quiet', 'sent', 'failed', 'record_only'],
    required: true,
  })
  deliveryStatus: MonitorDeliveryStatus;

  @Prop({ type: String, default: null })
  dispatchId: string | null;

  @Prop({
    type: String,
    enum: ['accurate', 'false_positive', null],
    default: null,
  })
  feedback: MonitorFeedback;

  @Prop({ type: Date })
  createdAt?: Date;

  @Prop({ type: Date })
  updatedAt?: Date;
}

export const MonitorHitSchema = SchemaFactory.createForClass(MonitorHit);
MonitorHitSchema.index(
  { ruleId: 1, sourceType: 1, itemId: 1 },
  { unique: true },
);
MonitorHitSchema.index({ createdAt: -1 });
MonitorHitSchema.index({ ruleId: 1, createdAt: -1 });
MonitorHitSchema.index({ deliveryStatus: 1, createdAt: -1 });
MonitorHitSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: MONITOR_HIT_TTL_SECONDS },
);
