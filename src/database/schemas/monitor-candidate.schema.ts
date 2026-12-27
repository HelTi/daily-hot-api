import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type {
  MonitorCandidateStatus,
  MonitorItemSnapshot,
  MonitorSourceType,
} from '../../monitors/monitors.types';

export const MONITOR_CANDIDATE_TTL_SECONDS = 7 * 24 * 60 * 60;

@Schema({
  collection: 'monitor_candidates',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
  timestamps: true,
})
export class MonitorCandidate {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: String, required: true })
  ruleId: string;

  @Prop({ type: String, enum: ['x_post', 'hot_item'], required: true })
  sourceType: MonitorSourceType;

  /**
   * x_post 使用 tweetId；hot_item 使用 sha256(source + '\0' + url)，
   * 避免长 URL 超过 MongoDB 索引键长度上限。
   */
  @Prop({ type: String, required: true })
  itemId: string;

  @Prop({ type: Object, required: true })
  item: MonitorItemSnapshot;

  @Prop({
    type: String,
    enum: ['pending', 'evaluating', 'done', 'skipped', 'failed'],
    default: 'pending',
  })
  status: MonitorCandidateStatus;

  @Prop({ type: String, default: null })
  leaseOwner: string | null;

  @Prop({ type: Date, default: null })
  leaseUntil: Date | null;

  @Prop({ type: Number, default: 0 })
  attempts: number;

  @Prop({ type: String, default: null })
  lastError: string | null;

  @Prop({ type: String, default: null })
  skipReason: string | null;

  @Prop({ type: Date })
  createdAt?: Date;

  @Prop({ type: Date })
  updatedAt?: Date;
}

export const MonitorCandidateSchema =
  SchemaFactory.createForClass(MonitorCandidate);
MonitorCandidateSchema.index(
  { ruleId: 1, sourceType: 1, itemId: 1 },
  { unique: true },
);
MonitorCandidateSchema.index({ status: 1, ruleId: 1, createdAt: 1 });
MonitorCandidateSchema.index({ status: 1, leaseUntil: 1 });
MonitorCandidateSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: MONITOR_CANDIDATE_TTL_SECONDS },
);
