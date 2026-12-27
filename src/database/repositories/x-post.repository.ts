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

export interface InsertXPostsResult {
  insertedCount: number;
  insertedPosts: XPost[];
}

function extractInsertedPosts(
  posts: readonly XPost[],
  upsertedIds: unknown,
): XPost[] {
  if (!upsertedIds || typeof upsertedIds !== 'object') return [];
  const keys =
    upsertedIds instanceof Map
      ? Array.from(upsertedIds.keys())
      : Object.keys(upsertedIds);
  const indices: number[] = [];
  for (const key of keys) {
    const idx = Number(key);
    if (Number.isInteger(idx) && idx >= 0 && idx < posts.length) {
      indices.push(idx);
    }
  }
  indices.sort((a, b) => a - b);
  return indices.map((idx) => posts[idx]);
}

@Injectable()
export class XPostRepository {
  constructor(@InjectModel(XPost.name) private readonly model: Model<XPost>) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  async insertNewDetailed(posts: XPost[]): Promise<InsertXPostsResult> {
    if (posts.length === 0) return { insertedCount: 0, insertedPosts: [] };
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
    return {
      insertedCount: result.upsertedCount,
      insertedPosts: extractInsertedPosts(
        posts,
        (result as { upsertedIds?: unknown }).upsertedIds,
      ),
    };
  }

  async insertNew(posts: XPost[]): Promise<number> {
    const res = await this.insertNewDetailed(posts);
    return res.insertedCount;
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
