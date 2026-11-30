import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import {
  RuntimeSettings,
  RuntimeSettingsChange,
  RuntimeSettingsDocument,
} from '../schemas/runtime-settings.schema';

/** 单文档运行时配置的固定主键。 */
export const RUNTIME_SETTINGS_ID = 'global';

/** 本程序能理解的配置文档结构版本。 */
export const RUNTIME_SETTINGS_SCHEMA_VERSION = 1;

/** 一条变更记录（历史接口按此形状返回）。 */
export type RuntimeSettingsChangeRecord = RuntimeSettingsChange;

/** 业务层使用的运行时配置快照，不含 Mongo 的 `_id` / `__v`。 */
export interface RuntimeSettingsRecord {
  schemaVersion: number;
  revision: number;
  overrides: Record<string, unknown>;
  changes: RuntimeSettingsChangeRecord[];
  updatedAt: Date;
}

export interface InsertInitialRuntimeSettingsInput {
  overrides: Record<string, unknown>;
  /** 与首写同一文档原子落库的审计记录，revision 由调用方置为 1。 */
  change: RuntimeSettingsChangeRecord;
}

export interface ReplaceRuntimeSettingsInput {
  baseRevision: number;
  overrides: Record<string, unknown>;
  /** 与覆盖集替换同一文档原子落库的审计记录。 */
  change: RuntimeSettingsChangeRecord;
}

/**
 * 首次写入失败时的版本冲突。
 *
 * 只在并发首写（另一个请求已经创建了 `global` 文档）时抛出；调用方映射为
 * `409 revision_conflict` 并重新读取主库版本。错误消息里不带 Mongo 原始错误，
 * 避免把索引名、键值等数据库细节泄露给客户端。
 */
export class RuntimeSettingsRevisionConflictError extends Error {
  constructor() {
    super('运行时配置版本冲突');
    this.name = 'RuntimeSettingsRevisionConflictError';
  }
}

@Injectable()
export class RuntimeSettingsRepository {
  constructor(
    @InjectModel(RuntimeSettings.name)
    private readonly runtimeSettingsModel: Model<RuntimeSettingsDocument>,
  ) {}

  /** 读取当前覆盖集；文档不存在代表版本 0（完全继承启动配置）。 */
  async findByKey(): Promise<RuntimeSettingsRecord | null> {
    const doc = await this.runtimeSettingsModel
      .findOne({ _id: RUNTIME_SETTINGS_ID })
      .read('primary')
      .lean();

    return doc ? toRuntimeSettingsRecord(doc) : null;
  }

  /**
   * 首次修改：创建版本 1 的文档。
   *
   * 并发首写只有一个 `insertOne` 能成功，另一个抛重复主键错误，这里统一映射为
   * `RuntimeSettingsRevisionConflictError`。
   */
  async insertInitial(
    input: InsertInitialRuntimeSettingsInput,
  ): Promise<RuntimeSettingsRecord> {
    const record: RuntimeSettingsRecord = {
      schemaVersion: RUNTIME_SETTINGS_SCHEMA_VERSION,
      revision: 1,
      overrides: input.overrides,
      changes: [input.change],
      updatedAt: new Date(),
    };

    try {
      await this.runtimeSettingsModel.create({
        _id: RUNTIME_SETTINGS_ID,
        ...record,
      });
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        throw new RuntimeSettingsRevisionConflictError();
      }
      throw error;
    }

    return record;
  }

  /**
   * 同时匹配文档结构版本与提交基于的 revision，防止升级期间覆盖新结构。
   *
   * 覆盖集、递增版本和最近 100 条审计在同一文档内一次写入，未匹配（被别人先
   * 提交）返回 `null`，由调用方映射为 409。
   */
  async replaceWithRevision(
    input: ReplaceRuntimeSettingsInput,
  ): Promise<RuntimeSettingsRecord | null> {
    const updated = await this.runtimeSettingsModel
      .findOneAndUpdate(
        {
          _id: RUNTIME_SETTINGS_ID,
          schemaVersion: RUNTIME_SETTINGS_SCHEMA_VERSION,
          revision: input.baseRevision,
        },
        {
          $set: {
            overrides: input.overrides,
            updatedAt: new Date(),
          },
          $inc: { revision: 1 },
          $push: {
            changes: {
              $each: [input.change],
              $slice: -100,
            },
          },
        },
        { new: true },
      )
      .lean();

    return updated ? toRuntimeSettingsRecord(updated) : null;
  }

  /** 最近变更记录，按 revision 倒序。文档不存在时返回空数组。 */
  async findHistory(limit: number): Promise<RuntimeSettingsChangeRecord[]> {
    const doc = await this.runtimeSettingsModel
      .findOne({ _id: RUNTIME_SETTINGS_ID }, { changes: 1 })
      .lean();
    if (!doc?.changes?.length) return [];

    const safeLimit = Number.isFinite(limit)
      ? Math.max(0, Math.floor(limit))
      : 0;

    // 数组最多 100 条（$slice: -100 保证），在进程内排序比聚合管道简单。
    return [...doc.changes]
      .sort((left, right) => right.revision - left.revision)
      .slice(0, safeLimit);
  }
}

function toRuntimeSettingsRecord(
  doc: Pick<
    RuntimeSettings,
    'schemaVersion' | 'revision' | 'overrides' | 'changes' | 'updatedAt'
  >,
): RuntimeSettingsRecord {
  return {
    // schemaVersion 不做兜底：缺失说明文档结构不兼容，交给业务层拒绝。
    schemaVersion: doc.schemaVersion,
    revision: doc.revision,
    overrides: doc.overrides ?? {},
    changes: doc.changes ?? [],
    updatedAt: doc.updatedAt,
  };
}

function isDuplicateKeyError(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 11000
  );
}
