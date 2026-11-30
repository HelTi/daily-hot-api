import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type {
  XPostItem,
  XPostMedia,
  XPostQuote,
} from '../../x-posts/x-posts.types';

@Schema({ _id: false })
export class XPostMediaRecord {
  @Prop({ type: String, enum: ['image', 'video'], required: true })
  kind: XPostMedia['kind'];

  @Prop({ required: true })
  previewUrl: string;
}

const mediaSchema = SchemaFactory.createForClass(XPostMediaRecord);

@Schema({ _id: false })
export class XPostQuoteAuthorRecord {
  @Prop({ required: true })
  username: string;

  @Prop({ required: true })
  displayName: string;

  @Prop({ type: String, default: null })
  avatarUrl: string | null;
}

const quoteAuthorSchema = SchemaFactory.createForClass(XPostQuoteAuthorRecord);

@Schema({ _id: false })
export class XPostQuoteRecord {
  @Prop({ required: true })
  tweetId: string;

  @Prop({ required: true })
  url: string;

  @Prop({ type: quoteAuthorSchema, default: null })
  author: XPostQuoteAuthorRecord | null;

  @Prop({ type: String, default: '' })
  text: string;

  @Prop({ type: [mediaSchema], default: [] })
  media: XPostMediaRecord[];
}

const quoteSchema = SchemaFactory.createForClass(XPostQuoteRecord);

@Schema({
  collection: 'x_posts',
  versionKey: false,
  bufferCommands: false,
  autoCreate: false,
  autoIndex: false,
})
export class XPost {
  @Prop({ type: String, required: true })
  _id: string;

  @Prop({ required: true })
  xUserId: string;

  @Prop({ required: true })
  publishedAt: Date;

  @Prop({ required: true })
  fetchedAt: Date;

  @Prop({ type: String, default: '' })
  text: string;

  @Prop({ type: String, required: true, enum: ['original', 'quote'] })
  type: XPostItem['type'];

  @Prop({ required: true })
  url: string;

  @Prop({ type: String, default: null })
  quoteUrl: string | null;

  /** 引用帖内容快照。功能上线前存档的帖子没有该字段。 */
  @Prop({ type: quoteSchema, default: null })
  quote?: XPostQuote | null;

  @Prop({ type: [mediaSchema], default: [] })
  media: XPostMedia[];
}

export const XPostSchema = SchemaFactory.createForClass(XPost);
XPostSchema.index({ xUserId: 1, publishedAt: -1, _id: -1 });
XPostSchema.index({ publishedAt: -1, _id: -1 });
