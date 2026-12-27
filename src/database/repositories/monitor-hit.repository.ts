import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { isMongoDuplicate } from '../mongo-error';
import { escapeRegExp } from '../../utils/escape-regexp';
import type {
  MonitorConfidence,
  MonitorDeliveryStatus,
  MonitorFeedback,
  MonitorSourceType,
} from '../../monitors/monitors.types';
import { MonitorHit } from '../schemas/monitor-hit.schema';

export interface ListMonitorHitsQuery {
  ruleId?: string;
  sourceType?: MonitorSourceType;
  confidence?: MonitorConfidence;
  deliveryStatus?: MonitorDeliveryStatus;
  q?: string;
  page?: number;
  limit?: number;
}

@Injectable()
export class MonitorHitRepository {
  constructor(
    @InjectModel(MonitorHit.name)
    private readonly model: Model<MonitorHit>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  async insertIdempotent(
    doc: Omit<MonitorHit, 'createdAt' | 'updatedAt'>,
  ): Promise<{ hit: MonitorHit; created: boolean }> {
    try {
      const created = await this.model.create(doc);
      return { hit: created.toObject(), created: true };
    } catch (error) {
      if (isMongoDuplicate(error)) {
        const existing = await this.model
          .findOne({
            ruleId: doc.ruleId,
            sourceType: doc.sourceType,
            itemId: doc.itemId,
          })
          .lean<MonitorHit>()
          .exec();
        if (existing) return { hit: existing, created: false };
      }
      throw error;
    }
  }

  async findById(id: string): Promise<MonitorHit | null> {
    return this.model.findById(id).lean<MonitorHit>().exec();
  }

  async findByIds(ids: string[]): Promise<MonitorHit[]> {
    if (ids.length === 0) return [];
    return this.model
      .find({ _id: { $in: ids } })
      .sort({ createdAt: 1 })
      .lean<MonitorHit[]>()
      .exec();
  }

  async list(query: ListMonitorHitsQuery): Promise<{
    items: MonitorHit[];
    total: number;
    page: number;
    limit: number;
  }> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const limit = Math.min(100, Math.max(1, Math.floor(query.limit ?? 20)));
    const filter: Record<string, unknown> = {};
    if (query.ruleId) filter.ruleId = query.ruleId;
    if (query.sourceType) filter.sourceType = query.sourceType;
    if (query.confidence) filter['evaluation.confidence'] = query.confidence;
    if (query.deliveryStatus) filter.deliveryStatus = query.deliveryStatus;
    const q = query.q?.trim();
    if (q) {
      const pattern = new RegExp(escapeRegExp(q), 'i');
      filter.$or = [
        { 'item.title': pattern },
        { 'item.text': pattern },
        { 'evaluation.headline': pattern },
        { 'evaluation.summaryZh': pattern },
        { ruleName: pattern },
      ];
    }

    const [items, total] = await Promise.all([
      this.model
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<MonitorHit[]>()
        .exec(),
      this.model.countDocuments(filter).exec(),
    ]);

    return { items, total, page, limit };
  }

  async updateDelivery(
    ids: string[],
    deliveryStatus: MonitorDeliveryStatus,
    dispatchId?: string | null,
  ): Promise<void> {
    if (ids.length === 0) return;
    const setFields: Record<string, unknown> = { deliveryStatus };
    if (dispatchId !== undefined) {
      setFields.dispatchId = dispatchId;
    }
    await this.model
      .updateMany({ _id: { $in: ids } }, { $set: setFields })
      .exec();
  }

  async updateFeedback(
    id: string,
    feedback: MonitorFeedback,
  ): Promise<MonitorHit | null> {
    return this.model
      .findByIdAndUpdate(id, { $set: { feedback } }, { new: true })
      .lean<MonitorHit>()
      .exec();
  }
}
