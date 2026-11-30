import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { AdminXPostFilters } from '../../admin/contracts';
import { escapeRegExp } from '../../utils/escape-regexp';
import { XPost } from '../schemas/x-post.schema';

export const X_POST_RETENTION_LIMIT = 200;
export type XPostPosition = Pick<XPost, '_id' | 'publishedAt'>;

function beforePosition(position: XPostPosition) {
  return {
    $or: [
      { publishedAt: { $lt: position.publishedAt } },
      { publishedAt: position.publishedAt, _id: { $lt: position._id } },
    ],
  };
}

@Injectable()
export class XPostRepository {
  constructor(@InjectModel(XPost.name) private readonly model: Model<XPost>) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  async insertNew(posts: XPost[]): Promise<number> {
    if (posts.length === 0) return 0;
    const result = await this.model.bulkWrite(
      posts.map((post) => ({
        updateOne: {
          filter: { _id: post._id },
          update: { $setOnInsert: post },
          upsert: true,
        },
      })),
      { ordered: false },
    );
    return result.upsertedCount;
  }

  list(
    xUserId: string | null,
    limit: number,
    before: XPostPosition | null,
    filters?: AdminXPostFilters,
  ): Promise<XPost[]> {
    const q = filters?.q?.trim();
    return this.model
      .find({
        ...(xUserId && { xUserId }),
        ...(before && beforePosition(before)),
        ...(q && { text: new RegExp(escapeRegExp(q), 'i') }),
        ...(filters?.type && { type: filters.type }),
        ...(filters?.media === 'with' && { 'media.0': { $exists: true } }),
      })
      .sort({ publishedAt: -1, _id: -1 })
      .limit(limit)
      .lean<XPost[]>()
      .exec();
  }

  count(xUserId: string): Promise<number> {
    return this.model.countDocuments({ xUserId }).exec();
  }

  async trim(xUserId: string): Promise<void> {
    const boundary = await this.model
      .findOne({ xUserId })
      .sort({ publishedAt: -1, _id: -1 })
      .skip(X_POST_RETENTION_LIMIT - 1)
      .select({ _id: 1, publishedAt: 1 })
      .lean<XPostPosition>()
      .exec();
    if (boundary) {
      await this.model.deleteMany({ xUserId, ...beforePosition(boundary) });
    }
  }
}
