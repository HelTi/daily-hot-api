import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  WorkflowOfficialSource,
  WorkflowOfficialSourceDocument,
} from '../schemas/workflow-official-source.schema';

export interface UpsertOfficialSourceInput {
  policy: string;
  prefixes: string[];
  description: string;
  updatedBy: string;
  now?: Date;
}

@Injectable()
export class WorkflowOfficialSourceRepository {
  constructor(
    @InjectModel(WorkflowOfficialSource.name)
    private readonly model: Model<WorkflowOfficialSourceDocument>,
  ) {}

  async findAll(): Promise<WorkflowOfficialSource[]> {
    return this.model
      .find({})
      .read('primary')
      .sort({ _id: 1 })
      .lean<WorkflowOfficialSource[]>()
      .exec();
  }

  async findByPolicy(policy: string): Promise<WorkflowOfficialSource | null> {
    return this.model
      .findOne({ _id: policy })
      .read('primary')
      .lean<WorkflowOfficialSource>()
      .exec();
  }

  async countAll(): Promise<number> {
    return this.model.countDocuments({}).exec();
  }

  async upsertPolicy(
    input: UpsertOfficialSourceInput,
  ): Promise<WorkflowOfficialSource> {
    const now = input.now ?? new Date();
    const doc = await this.model
      .findOneAndUpdate(
        { _id: input.policy },
        {
          $set: {
            prefixes: input.prefixes,
            description: input.description,
            updatedAt: now,
            updatedBy: input.updatedBy,
          },
          $setOnInsert: {
            createdAt: now,
          },
        },
        { upsert: true, new: true },
      )
      .lean<WorkflowOfficialSource>()
      .exec();

    return doc;
  }

  async deleteByPolicy(policy: string): Promise<boolean> {
    const res = await this.model.deleteOne({ _id: policy }).exec();
    return res.deletedCount > 0;
  }
}
