import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type {
  MonitorDispatchChannelReceipt,
  MonitorDispatchKind,
  MonitorDispatchStatus,
  MonitorNotificationChannel,
} from '../../monitors/monitors.types';
import { MonitorDispatch } from '../schemas/monitor-dispatch.schema';

export interface ListMonitorDispatchesQuery {
  ruleId?: string;
  status?: MonitorDispatchStatus;
  page?: number;
  limit?: number;
}

export interface CreateDispatchInput {
  _id: string;
  ruleId: string;
  ruleName: string;
  kind: MonitorDispatchKind;
  hitIds: string[];
  maxItems: number;
  channels: MonitorNotificationChannel[];
  emailTo: string;
  scheduledSendAt: Date;
  status?: MonitorDispatchStatus;
  leaseUntil?: Date | null;
}

@Injectable()
export class MonitorDispatchRepository {
  constructor(
    @InjectModel(MonitorDispatch.name)
    private readonly model: Model<MonitorDispatch>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  async create(input: CreateDispatchInput): Promise<MonitorDispatch> {
    const created = await this.model.create({
      ...input,
      status: input.status ?? 'collecting',
      sentAt: null,
      leaseUntil: input.leaseUntil ?? null,
      overviewSummary: '',
      subject: '',
      text: '',
      html: '',
      results: [],
      error: null,
    });
    return created.toObject();
  }

  async appendHitToCollectingOrCreate(input: {
    newId: string;
    ruleId: string;
    ruleName: string;
    hitId: string;
    kind: MonitorDispatchKind;
    maxItems: number;
    channels: MonitorNotificationChannel[];
    emailTo: string;
    scheduledSendAt: Date;
    now?: Date;
  }): Promise<MonitorDispatch> {
    const now = input.now ?? new Date();
    const updated = await this.model
      .findOneAndUpdate(
        {
          ruleId: input.ruleId,
          status: 'collecting',
          kind: input.kind,
        },
        {
          $addToSet: { hitIds: input.hitId },
          $set: {
            ruleName: input.ruleName,
            channels: input.channels,
            emailTo: input.emailTo,
            maxItems: input.maxItems,
          },
          $min: { scheduledSendAt: input.scheduledSendAt },
        },
        { new: true, sort: { createdAt: 1 } },
      )
      .lean<MonitorDispatch>()
      .exec();

    if (updated) {
      // 攒满 maxItems 且不是静音汇总时立即触发发送。
      if (
        updated.kind !== 'quiet_digest' &&
        updated.hitIds.length >= updated.maxItems &&
        updated.scheduledSendAt.getTime() > now.getTime()
      ) {
        await this.model
          .updateOne(
            { _id: updated._id, status: 'collecting' },
            { $set: { scheduledSendAt: now } },
          )
          .exec();
        return { ...updated, scheduledSendAt: now };
      }
      return updated;
    }

    return this.create({
      _id: input.newId,
      ruleId: input.ruleId,
      ruleName: input.ruleName,
      kind: input.kind,
      hitIds: [input.hitId],
      maxItems: input.maxItems,
      channels: input.channels,
      emailTo: input.emailTo,
      scheduledSendAt: input.scheduledSendAt,
    });
  }

  async reclaimExpiredSending(now: Date): Promise<number> {
    const res = await this.model
      .updateMany(
        { status: 'sending', leaseUntil: { $lt: now } },
        {
          $set: {
            status: 'collecting',
            leaseUntil: null,
          },
        },
      )
      .exec();
    return res.modifiedCount;
  }

  async claimNextDue(
    now: Date,
    leaseMs: number,
  ): Promise<MonitorDispatch | null> {
    const leaseUntil = new Date(now.getTime() + leaseMs);
    return this.model
      .findOneAndUpdate(
        { status: 'collecting', scheduledSendAt: { $lte: now } },
        { $set: { status: 'sending', leaseUntil } },
        { new: true, sort: { scheduledSendAt: 1 } },
      )
      .lean<MonitorDispatch>()
      .exec();
  }

  async deferDispatch(
    id: string,
    scheduledSendAt: Date,
    kind: MonitorDispatchKind = 'quiet_digest',
  ): Promise<void> {
    await this.model
      .updateOne(
        { _id: id, status: 'sending' },
        {
          $set: {
            status: 'collecting',
            kind,
            scheduledSendAt,
            leaseUntil: null,
          },
        },
      )
      .exec();
  }

  async markSent(
    id: string,
    snapshot: {
      overviewSummary: string;
      subject: string;
      text: string;
      html: string;
      results: MonitorDispatchChannelReceipt[];
      sentAt: Date;
    },
  ): Promise<void> {
    await this.model
      .updateOne(
        { _id: id },
        {
          $set: {
            status: 'sent',
            leaseUntil: null,
            error: null,
            ...snapshot,
          },
        },
      )
      .exec();
  }

  async markFailed(
    id: string,
    snapshot: {
      overviewSummary: string;
      subject: string;
      text: string;
      html: string;
      results: MonitorDispatchChannelReceipt[];
      error: string;
    },
  ): Promise<void> {
    await this.model
      .updateOne(
        { _id: id },
        {
          $set: {
            status: 'failed',
            leaseUntil: null,
            ...snapshot,
          },
        },
      )
      .exec();
  }

  async findById(id: string): Promise<MonitorDispatch | null> {
    return this.model.findById(id).lean<MonitorDispatch>().exec();
  }

  async findRecent(limit = 5): Promise<MonitorDispatch[]> {
    return this.model
      .find()
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean<MonitorDispatch[]>()
      .exec();
  }

  async list(query: ListMonitorDispatchesQuery): Promise<{
    items: MonitorDispatch[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.floor(query.limit ?? 20)));
    const filter: Record<string, unknown> = {};
    if (query.ruleId) filter.ruleId = query.ruleId;
    if (query.status) filter.status = query.status;

    const [items, total] = await Promise.all([
      this.model
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<MonitorDispatch[]>()
        .exec(),
      this.model.countDocuments(filter).exec(),
    ]);

    return { items, total, page, limit };
  }
}
