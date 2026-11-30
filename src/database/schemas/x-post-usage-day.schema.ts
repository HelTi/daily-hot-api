import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

@Schema({
  collection: 'x_post_usage_days',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
})
export class XPostUsageDay {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ default: 0 })
  requests: number;

  @Prop({ default: 0 })
  returnedPosts: number;

  @Prop({ default: 0 })
  profileRequests: number;

  @Prop({ default: 0 })
  emptySearches: number;

  @Prop({ type: Date, default: null })
  blockedUntil: Date | null;

  @Prop({ type: String, default: null })
  blockCode: string | null;

  @Prop({ required: true })
  expiresAt: Date;
}

export const XPostUsageDaySchema = SchemaFactory.createForClass(XPostUsageDay);
XPostUsageDaySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
