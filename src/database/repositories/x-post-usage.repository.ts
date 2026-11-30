import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { isMongoDuplicate } from '../mongo-error';
import { XPostUsageDay } from '../schemas/x-post-usage-day.schema';

const DAY_MS = 24 * 60 * 60_000;
const SHANGHAI_OFFSET_MS = 8 * 60 * 60_000;

export function xPostsUsageWindow(now: Date) {
  const day = new Date(now.getTime() + SHANGHAI_OFFSET_MS)
    .toISOString()
    .slice(0, 10);
  const start = Date.parse(day + 'T00:00:00+08:00');
  return {
    day,
    resetsAt: new Date(start + DAY_MS),
    expiresAt: new Date(start + 30 * DAY_MS),
  };
}

export interface XPostUsageBlock {
  code: string;
  retryAt: Date;
}

type XPostUsageReservation = { day: string } | XPostUsageBlock;

@Injectable()
export class XPostUsageRepository {
  constructor(
    @InjectModel(XPostUsageDay.name)
    private readonly model: Model<XPostUsageDay>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  findDay(day: string): Promise<XPostUsageDay | null> {
    return this.model.findById(day).lean<XPostUsageDay>().exec();
  }

  async findBlock(now: Date): Promise<XPostUsageBlock | null> {
    // 跨过上海午夜后，昨天收到的 Retry-After 仍可能生效。
    const record = await this.model
      .findOne({ blockedUntil: { $gt: now } })
      .sort({ blockedUntil: -1 })
      .lean<XPostUsageDay>()
      .exec();
    return record?.blockedUntil && record.blockCode
      ? { code: record.blockCode, retryAt: record.blockedUntil }
      : null;
  }

  async reserve(limit: number, now: Date): Promise<XPostUsageReservation> {
    const block = await this.findBlock(now);
    if (block) return block;

    const { day, resetsAt, expiresAt } = xPostsUsageWindow(now);
    try {
      await this.model.updateOne(
        { _id: day },
        { $setOnInsert: { expiresAt } },
        { upsert: true },
      );
    } catch (error) {
      if (!isMongoDuplicate(error)) throw error;
    }
    const updated = await this.model.updateOne(
      {
        _id: day,
        requests: { $lt: limit },
        $or: [{ blockedUntil: null }, { blockedUntil: { $lte: now } }],
      },
      { $inc: { requests: 1 } },
    );
    if (updated.matchedCount === 1) return { day };
    return (
      (await this.findBlock(now)) ?? {
        code: 'x_request_budget_exhausted',
        retryAt: resetsAt,
      }
    );
  }

  async recordSuccess(day: string, posts: number | null): Promise<void> {
    await this.model.updateOne(
      { _id: day },
      {
        $inc:
          posts === null
            ? { profileRequests: 1 }
            : { returnedPosts: posts, emptySearches: posts === 0 ? 1 : 0 },
      },
    );
  }

  async block(day: string, block: XPostUsageBlock): Promise<void> {
    await this.model.updateOne(
      {
        _id: day,
        $or: [{ blockedUntil: null }, { blockedUntil: { $lt: block.retryAt } }],
      },
      { $set: { blockedUntil: block.retryAt, blockCode: block.code } },
    );
  }
}
