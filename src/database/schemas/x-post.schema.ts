import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { XPostItem, XPostMedia } from '../../x-posts/x-posts.types';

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

  @Prop({
    type: [
      {
        _id: false,
        kind: { type: String, enum: ['image', 'video'], required: true },
        previewUrl: { type: String, required: true },
      },
    ],
    default: [],
  })
  media: XPostMedia[];
}

export const XPostSchema = SchemaFactory.createForClass(XPost);
XPostSchema.index({ xUserId: 1, publishedAt: -1, _id: -1 });
XPostSchema.index({ publishedAt: -1, _id: -1 });
