import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type {
  MonitorDispatchChannelReceipt,
  MonitorDispatchKind,
  MonitorDispatchStatus,
  MonitorNotificationChannel,
} from '../../monitors/monitors.types';

export const MONITOR_DISPATCH_TTL_SECONDS = 90 * 24 * 60 * 60;

@Schema({
  collection: 'monitor_dispatches',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
  timestamps: true,
})
export class MonitorDispatch {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ type: String, required: true })
  ruleId: string;

  @Prop({ type: String, required: true })
  ruleName: string;

  @Prop({
    type: String,
    enum: ['immediate', 'batch', 'quiet_digest', 'manual_resend'],
    required: true,
  })
  kind: MonitorDispatchKind;

  @Prop({
    type: String,
    enum: ['collecting', 'sending', 'sent', 'failed'],
    default: 'collecting',
  })
  status: MonitorDispatchStatus;

  @Prop({ type: [String], default: [] })
  hitIds: string[];

  @Prop({ type: Number, default: 10 })
  maxItems: number;

  @Prop({ type: [String], default: ['email'] })
  channels: MonitorNotificationChannel[];

  @Prop({ type: String, default: '' })
  emailTo: string;

  @Prop({ type: Date, required: true })
  scheduledSendAt: Date;

  @Prop({ type: Date, default: null })
  sentAt: Date | null;

  @Prop({ type: Date, default: null })
  leaseUntil: Date | null;

  @Prop({ type: String, default: '' })
  overviewSummary: string;

  @Prop({ type: String, default: '' })
  subject: string;

  @Prop({ type: String, default: '' })
  text: string;

  @Prop({ type: String, default: '' })
  html: string;

  @Prop({ type: [Object], default: [] })
  results: MonitorDispatchChannelReceipt[];

  @Prop({ type: String, default: null })
  error: string | null;

  @Prop({ type: Date })
  createdAt?: Date;

  @Prop({ type: Date })
  updatedAt?: Date;
}

export const MonitorDispatchSchema =
  SchemaFactory.createForClass(MonitorDispatch);
MonitorDispatchSchema.index({ ruleId: 1, status: 1 });
MonitorDispatchSchema.index({ status: 1, scheduledSendAt: 1 });
MonitorDispatchSchema.index({ createdAt: -1 });
MonitorDispatchSchema.index(
  { createdAt: 1 },
  { expireAfterSeconds: MONITOR_DISPATCH_TTL_SECONDS },
);
