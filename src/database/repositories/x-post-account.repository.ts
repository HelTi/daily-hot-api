import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { FilterQuery, Model } from 'mongoose';
import type { AdminXPostAccountFilters } from '../../admin/contracts';
import { escapeRegExp } from '../../utils/escape-regexp';
import { XPostAccount } from '../schemas/x-post-account.schema';

type NewAccount = Pick<
  XPostAccount,
  | '_id'
  | 'username'
  | 'usernameKey'
  | 'displayName'
  | 'avatarUrl'
  | 'enabled'
  | 'visible'
  | 'intervalMinutes'
  | 'nextSyncAt'
  | 'lastProfileCheckedAt'
  | 'updatedBy'
>;

const monitoredAccount = { removedAt: null } as const;
const enabledAccount = {
  ...monitoredAccount,
  enabled: true,
  availability: 'public',
} as const;
const publicAccount = {
  ...monitoredAccount,
  visible: true,
  availability: 'public',
} as const;

export interface XPostAccountUpdateOptions {
  bumpRevision: boolean;
  runId?: string;
  expectedNextSyncAt?: Date | null;
}

@Injectable()
export class XPostAccountRepository {
  constructor(
    @InjectModel(XPostAccount.name)
    private readonly model: Model<XPostAccount>,
  ) {}

  async ensureIndexes(): Promise<void> {
    await this.model.createIndexes();
  }

  findById(id: string): Promise<XPostAccount | null> {
    return this.model.findById(id).lean<XPostAccount>().exec();
  }

  findByIds(ids: string[]): Promise<XPostAccount[]> {
    return this.model
      .find({ _id: { $in: ids } })
      .lean<XPostAccount[]>()
      .exec();
  }

  async create(input: NewAccount): Promise<XPostAccount> {
    return (await this.model.create(input)).toObject<XPostAccount>();
  }

  restore({ _id, ...settings }: NewAccount): Promise<XPostAccount | null> {
    return this.model
      .findOneAndUpdate(
        { _id, removedAt: { $ne: null } },
        {
          $set: { ...settings, removedAt: null, availability: 'public' },
          $inc: { revision: 1 },
        },
        { new: true },
      )
      .lean<XPostAccount>()
      .exec();
  }

  findPublic(usernameKey: string): Promise<XPostAccount | null> {
    return this.model
      .findOne({ ...publicAccount, usernameKey })
      .lean<XPostAccount>()
      .exec();
  }

  listPublic(after: string | null, limit: number): Promise<XPostAccount[]> {
    return this.model
      .find({
        ...publicAccount,
        ...(after === null ? {} : { usernameKey: { $gt: after } }),
      })
      .sort({ usernameKey: 1 })
      .limit(limit)
      .lean<XPostAccount[]>()
      .exec();
  }

  async list(
    page: number,
    limit: number,
    query: AdminXPostAccountFilters & { usernameKey?: string },
  ) {
    const q = query.q?.trim().replace(/^@/, '');
    const filter: FilterQuery<XPostAccount> = {
      ...(query.scope === 'all' ? {} : monitoredAccount),
      ...(query.usernameKey && { usernameKey: query.usernameKey }),
    };
    if (q) {
      const match = new RegExp(escapeRegExp(q), 'i');
      filter.$or = [{ usernameKey: match }, { displayName: match }];
    }
    if (query.state === 'review_required') {
      filter.availability = 'review_required';
    } else if (query.state) {
      filter.availability = 'public';
      filter.enabled = query.state === 'enabled';
    }
    if (query.visibility === 'public') {
      filter.$and = [publicAccount];
    } else if (query.visibility === 'hidden') {
      filter.$nor = [publicAccount];
    }
    const [items, total] = await Promise.all([
      this.model
        .find(filter)
        .sort({ usernameKey: 1, _id: 1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean<XPostAccount[]>()
        .exec(),
      this.model.countDocuments(filter).exec(),
    ]);
    return { items, total };
  }

  async hasDue(now: Date): Promise<boolean> {
    return !!(await this.model.exists({
      ...enabledAccount,
      nextSyncAt: { $lte: now },
    }));
  }

  async dueIds(now: Date, limit: number): Promise<string[]> {
    const rows = await this.model
      .find({ ...enabledAccount, nextSyncAt: { $lte: now } })
      .sort({ nextSyncAt: 1, _id: 1 })
      .limit(limit)
      .select('_id')
      .lean<Pick<XPostAccount, '_id'>[]>()
      .exec();
    return rows.map((row) => row._id);
  }

  claim(id: string, runId: string, dueBy?: Date): Promise<XPostAccount | null> {
    return this.model
      .findOneAndUpdate(
        {
          _id: id,
          ...enabledAccount,
          ...(dueBy && { nextSyncAt: { $lte: dueBy } }),
        },
        { $set: { activeRunId: runId, lastAttemptAt: new Date() } },
        { new: true, timestamps: false },
      )
      .lean<XPostAccount>()
      .exec();
  }

  /**
   * 配置编辑与抓取竞争时，只提交对应版本。抓取还需要持有当前账号的执行 ID。
   */
  compareUpdate(
    account: Pick<XPostAccount, '_id' | 'revision'>,
    changes: Partial<Omit<XPostAccount, '_id' | 'revision'>>,
    options: XPostAccountUpdateOptions,
  ): Promise<XPostAccount | null> {
    return this.model
      .findOneAndUpdate(
        {
          _id: account._id,
          revision: account.revision,
          ...(options.runId
            ? { ...enabledAccount, activeRunId: options.runId }
            : monitoredAccount),
          ...(options.expectedNextSyncAt !== undefined && {
            nextSyncAt: options.expectedNextSyncAt,
          }),
        },
        {
          $set: changes,
          ...(options.bumpRevision && { $inc: { revision: 1 } }),
        },
        { new: true, timestamps: options.bumpRevision },
      )
      .lean<XPostAccount>()
      .exec();
  }

  async ownsSync(account: XPostAccount, runId: string): Promise<boolean> {
    return !!(await this.model.exists({
      _id: account._id,
      ...enabledAccount,
      revision: account.revision,
      activeRunId: runId,
    }));
  }

  /** 管理后台总览统计（严格排除已移出账号 `removedAt !== null`）。 */
  async getDashboardStats(): Promise<{
    monitoredAccounts: number;
    publicAccounts: number;
    reviewRequiredAccounts: number;
    lastSuccessAt: Date | null;
  }> {
    const [monitoredAccounts, publicAccounts, reviewRequiredAccounts, latest] =
      await Promise.all([
        this.model.countDocuments(monitoredAccount).exec(),
        this.model.countDocuments(publicAccount).exec(),
        this.model
          .countDocuments({
            ...monitoredAccount,
            availability: 'review_required',
          })
          .exec(),
        this.model
          .findOne({ ...monitoredAccount, lastSuccessAt: { $ne: null } })
          .sort({ lastSuccessAt: -1 })
          .select({ lastSuccessAt: 1 })
          .lean<Pick<XPostAccount, 'lastSuccessAt'>>()
          .exec(),
      ]);

    return {
      monitoredAccounts,
      publicAccounts,
      reviewRequiredAccounts,
      lastSuccessAt: latest?.lastSuccessAt ?? null,
    };
  }
}
