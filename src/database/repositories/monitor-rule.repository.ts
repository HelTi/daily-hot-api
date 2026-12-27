import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { MonitorRule } from '../schemas/monitor-rule.schema';

@Injectable()
export class MonitorRuleRepository {
  constructor(
    @InjectModel(MonitorRule.name)
    private readonly model: Model<MonitorRule>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  async findAll(): Promise<MonitorRule[]> {
    return this.model
      .find()
      .sort({ createdAt: -1 })
      .lean<MonitorRule[]>()
      .exec();
  }

  async findEnabled(): Promise<MonitorRule[]> {
    return this.model
      .find({ enabled: true })
      .sort({ updatedAt: -1 })
      .lean<MonitorRule[]>()
      .exec();
  }

  async findById(id: string): Promise<MonitorRule | null> {
    return this.model.findById(id).lean<MonitorRule>().exec();
  }

  async create(
    doc: Omit<MonitorRule, 'createdAt' | 'updatedAt'>,
  ): Promise<MonitorRule> {
    const created = await this.model.create(doc);
    return created.toObject();
  }

  async updateWithRevision(
    id: string,
    baseRevision: number,
    updates: Partial<
      Pick<
        MonitorRule,
        | 'name'
        | 'description'
        | 'enabled'
        | 'updatedBy'
        | 'sources'
        | 'filter'
        | 'ai'
        | 'delivery'
      >
    >,
  ): Promise<MonitorRule | null> {
    return this.model
      .findOneAndUpdate(
        { _id: id, revision: baseRevision },
        {
          $set: updates,
          $inc: { revision: 1 },
        },
        { new: true },
      )
      .lean<MonitorRule>()
      .exec();
  }

  async deleteWithRevision(
    id: string,
    baseRevision: number,
  ): Promise<'deleted' | 'not_found' | 'conflict'> {
    const existing = await this.model
      .findById(id, { revision: 1 })
      .lean()
      .exec();
    if (!existing) return 'not_found';
    const result = await this.model
      .deleteOne({ _id: id, revision: baseRevision })
      .exec();
    if (result.deletedCount > 0) return 'deleted';
    return 'conflict';
  }
}
