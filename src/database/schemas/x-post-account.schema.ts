import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

export type XPostAccountAvailability = 'public' | 'review_required';

@Schema({ _id: false })
export class XPostPendingScan {
  @Prop({ required: true })
  query: string;

  @Prop({ type: String, default: null })
  nextCursor: string | null;

  @Prop({ required: true })
  newestId: string;

  @Prop({ required: true })
  oldestId: string;
}

const pendingScanSchema = SchemaFactory.createForClass(XPostPendingScan);

@Schema({
  collection: 'x_post_accounts',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
  timestamps: true,
})
export class XPostAccount {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ required: true })
  username: string;

  @Prop({ required: true })
  usernameKey: string;

  @Prop({ required: true })
  displayName: string;

  @Prop({ type: String, default: null })
  avatarUrl: string | null;

  @Prop({ required: true })
  enabled: boolean;

  @Prop({ required: true })
  visible: boolean;

  @Prop({ type: Date, default: null })
  removedAt?: Date | null;

  @Prop({ required: true })
  intervalMinutes: number;

  @Prop({
    type: String,
    enum: ['public', 'review_required'],
    default: 'public',
  })
  availability: XPostAccountAvailability;

  @Prop({ default: 1 })
  revision: number;

  @Prop({ required: true })
  updatedBy: string;

  @Prop({ type: Date, default: null })
  nextSyncAt: Date | null;

  @Prop({ type: Date, default: null })
  lastAttemptAt: Date | null;

  @Prop({ type: Date, default: null })
  lastSuccessAt: Date | null;

  @Prop({ required: true })
  lastProfileCheckedAt: Date;

  @Prop({ type: String, default: null })
  lastSeenTweetId: string | null;

  @Prop({ type: pendingScanSchema, default: null })
  pendingScan: XPostPendingScan | null;

  @Prop({ type: String, default: null })
  activeRunId: string | null;

  @Prop({ default: 0 })
  consecutiveFailures: number;

  @Prop({ type: String, default: null })
  lastErrorCode: string | null;
}

export const XPostAccountSchema = SchemaFactory.createForClass(XPostAccount);

XPostAccountSchema.index(
  { usernameKey: 1 },
  { unique: true, partialFilterExpression: { visible: true } },
);
XPostAccountSchema.index({
  enabled: 1,
  availability: 1,
  nextSyncAt: 1,
  _id: 1,
});
