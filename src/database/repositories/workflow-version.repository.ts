import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import type { WorkflowSpecV1 } from '../../workflows/workflow.types';
import { WorkflowVersion } from '../schemas/workflow-version.schema';

export interface CreateWorkflowVersionInput {
  id: string;
  workflowId: string;
  releaseNo: number;
  parentReleaseId: string | null;
  restoredFromReleaseId?: string | null;
  contractMajor: number;
  spec: WorkflowSpecV1;
  draftHash: string;
  schemaHash: string;
  semanticsHash: string;
  acquisitionHash: string;
  nodeDependencies: string[];
  sourceDependencies: string[];
  createdBy: string;
  createdAt?: Date;
}

@Injectable()
export class WorkflowVersionRepository {
  constructor(
    @InjectModel(WorkflowVersion.name)
    private readonly model: Model<WorkflowVersion>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  async createImmutable(
    input: CreateWorkflowVersionInput,
  ): Promise<WorkflowVersion> {
    const doc = await this.model.create({
      _id: input.id,
      workflowId: input.workflowId,
      releaseNo: input.releaseNo,
      parentReleaseId: input.parentReleaseId,
      restoredFromReleaseId: input.restoredFromReleaseId ?? null,
      contractMajor: input.contractMajor,
      spec: input.spec,
      draftHash: input.draftHash,
      schemaHash: input.schemaHash,
      semanticsHash: input.semanticsHash,
      acquisitionHash: input.acquisitionHash,
      nodeDependencies: input.nodeDependencies,
      sourceDependencies: input.sourceDependencies,
      createdBy: input.createdBy,
      createdAt: input.createdAt ?? new Date(),
    });
    return doc.toObject<WorkflowVersion>();
  }

  findById(releaseId: string): Promise<WorkflowVersion | null> {
    return this.model.findById(releaseId).lean<WorkflowVersion>().exec();
  }

  findByWorkflowAndId(
    workflowId: string,
    releaseId: string,
  ): Promise<WorkflowVersion | null> {
    return this.model
      .findOne({ _id: releaseId, workflowId })
      .lean<WorkflowVersion>()
      .exec();
  }

  findByWorkflowAndDraftHash(
    workflowId: string,
    draftHash: string,
  ): Promise<WorkflowVersion | null> {
    return this.model
      .findOne({ workflowId, draftHash })
      .sort({ releaseNo: -1 })
      .lean<WorkflowVersion>()
      .exec();
  }

  async findLatestReleaseNo(workflowId: string): Promise<number> {
    const latest = await this.model
      .findOne({ workflowId })
      .sort({ releaseNo: -1 })
      .select({ releaseNo: 1 })
      .lean<Pick<WorkflowVersion, 'releaseNo'>>()
      .exec();
    return latest?.releaseNo ?? 0;
  }

  listByWorkflow(workflowId: string, limit = 50): Promise<WorkflowVersion[]> {
    return this.model
      .find({ workflowId })
      .sort({ releaseNo: -1 })
      .limit(limit)
      .lean<WorkflowVersion[]>()
      .exec();
  }

  /** 按来源依赖反查受影响版本（如 `official:tool-official`、`hot:cls`）。 */
  findBySourceDependency(sourceDep: string): Promise<WorkflowVersion[]> {
    return this.model
      .find({ sourceDependencies: sourceDep })
      .sort({ createdAt: -1 })
      .lean<WorkflowVersion[]>()
      .exec();
  }

  /** 按节点版本依赖反查受影响版本（如 `official.read@1`）。 */
  findByNodeDependency(nodeDep: string): Promise<WorkflowVersion[]> {
    return this.model
      .find({ nodeDependencies: nodeDep })
      .sort({ createdAt: -1 })
      .lean<WorkflowVersion[]>()
      .exec();
  }

  /** 删除刚创建但未能提交进版本链头的孤儿版本（并发冲突补偿）。 */
  async deleteById(releaseId: string): Promise<void> {
    await this.model.deleteOne({ _id: releaseId }).exec();
  }

  async deleteByWorkflow(workflowId: string): Promise<void> {
    await this.model.deleteMany({ workflowId }).exec();
  }
}
