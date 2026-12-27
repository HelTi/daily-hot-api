import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { HotItem, HotItemDocument } from '../schemas/hot-item.schema';
import { HotListItem } from '../../host-lists/interfaces/hot-list.interface';

export interface SearchHistoryOptions {
  source?: string;
  keyword?: string;
  startDate?: Date;
  endDate?: Date;
  page?: number;
  limit?: number;
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
}

export interface SearchHistoryResult {
  data: HotItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

type HistoryStats = {
  totalCount: number;
  totalSources: number;
  sources: { _id: string; count: number; latestTimestamp: number }[];
};

export interface RecentIngestionSummary {
  count24h: number;
  previousCount24h: number;
  activeSources24h: string[];
  sparkline7d: number[];
  totalCount: number;
}

export interface IngestionTelemetryRaw {
  startMs: number;
  bucketMs: number;
  bucketCount: number;
  bucketCounts: number[];
  sourceCounts: Array<{ source: string; count: number }>;
}

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
const RECENT_INGESTION_CACHE_MS = 30_000;

const MIGRATION_DOC = 'docs/operations/hot-item-index-migration.md';

export interface SaveHotItemsResult {
  savedCount: number;
  insertedItems: Array<HotListItem & { timestamp: number; createdAt: Date }>;
}

function extractInsertedByIndex<T>(
  source: readonly T[],
  upsertedIds: unknown,
): T[] {
  if (!upsertedIds || typeof upsertedIds !== 'object') return [];
  const entries =
    upsertedIds instanceof Map
      ? Array.from(upsertedIds.keys())
      : Object.keys(upsertedIds);
  const indices: number[] = [];
  for (const key of entries) {
    const idx = Number(key);
    if (Number.isInteger(idx) && idx >= 0 && idx < source.length) {
      indices.push(idx);
    }
  }
  indices.sort((a, b) => a - b);
  return indices.map((idx) => source[idx]);
}

@Injectable()
export class HotItemRepository implements OnApplicationBootstrap {
  private readonly logger = new Logger(HotItemRepository.name);
  private statsCache?: { value: HistoryStats; expiresAt: number };
  private statsInFlight?: Promise<HistoryStats>;
  private ingestionCache?: {
    value: RecentIngestionSummary;
    expiresAt: number;
  };
  private ingestionInFlight?: Promise<RecentIngestionSummary>;
  private telemetryCache = new Map<
    '24h' | '7d',
    { value: IngestionTelemetryRaw; expiresAt: number }
  >();
  private telemetryInFlight = new Map<
    '24h' | '7d',
    Promise<IngestionTelemetryRaw>
  >();
  private statsVersion = 0;

  constructor(
    @InjectModel(HotItem.name) private hotItemModel: Model<HotItemDocument>,
  ) {}

  onApplicationBootstrap() {
    // MongoDB 可以缺席且连接是懒加载的，校验不能阻塞启动。
    void this.verifyUniqueIndex();
  }

  /**
   * `saveHotItems` 依靠 `{source,url}` 唯一索引兜住并发 upsert。
   * 旧库上已有同名的非唯一索引时，Mongoose 建唯一索引会冲突并静默失败，
   * 因此这里显式读一次实际索引状态并告警，否则去重会悄无声息地失效。
   */
  private async verifyUniqueIndex(): Promise<void> {
    const collection = this.hotItemModel.collection.collectionName;

    try {
      // 等 autoIndex 结束；与已有非唯一索引冲突时会在这里抛错。
      await this.hotItemModel.init();
    } catch (error) {
      this.logger.warn(
        `${collection} 索引创建失败：${error instanceof Error ? error.message : String(error)}`,
      );
    }

    try {
      const indexes = await this.hotItemModel.collection.indexes();
      const ready = indexes.some(
        (index) =>
          this.isSourceUrlIndex(index.key as Record<string, unknown>) &&
          index.unique === true,
      );
      if (ready) {
        this.logger.log(`${collection} 的 {source,url} 唯一索引已就绪`);
        return;
      }

      this.logger.warn(
        `${collection} 的 {source,url} 不是唯一索引，并发抓取仍可能写入重复历史记录。` +
          `请按 ${MIGRATION_DOC} 清理重复数据并重建 source_1_url_1 唯一索引。`,
      );
    } catch (error) {
      this.logger.warn(
        `无法读取 ${collection} 的索引状态：${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  private isSourceUrlIndex(key?: Record<string, unknown>): boolean {
    const fields = Object.keys(key ?? {});
    return fields.length === 2 && fields[0] === 'source' && fields[1] === 'url';
  }

  // 检查是否存在重复数据
  async isDuplicate(source: string, url: string): Promise<boolean> {
    const existing = await this.hotItemModel.findOne({ source, url });
    return !!existing;
  }

  // 批量检查重复数据
  async getDuplicateUrls(source: string, urls: string[]): Promise<Set<string>> {
    const existingItems = await this.hotItemModel.find(
      { source, url: { $in: urls } },
      { url: 1 },
    );
    return new Set(existingItems.map((item) => item.url));
  }

  // 验证和清理数据
  private validateAndCleanItem(item: HotListItem): HotListItem | null {
    // 检查必填字段
    if (
      !item.title ||
      typeof item.title !== 'string' ||
      item.title.trim() === ''
    ) {
      return null;
    }

    if (!item.url || typeof item.url !== 'string' || !item.url.trim()) {
      return null;
    }

    return {
      ...item,
      title: item.title.trim(),
      desc: item.desc?.trim() || '',
      url: item.url.trim(),
      mobileUrl: item.mobileUrl,
      author: item.author?.trim() || '',
      hot: item.hot || 0,
    };
  }

  // 批量保存数据（去重）并返回本次新插入的条目明细
  async saveHotItemsDetailed(
    items: HotListItem[],
    source: string,
  ): Promise<SaveHotItemsResult> {
    if (items.length === 0) return { savedCount: 0, insertedItems: [] };

    const originalCount = items.length;

    // 1. 验证和清理数据
    const validItems = items
      .map((item) => this.validateAndCleanItem(item))
      .filter((item): item is HotListItem => item !== null);

    const validCount = validItems.length;
    const invalidCount = originalCount - validCount;

    if (invalidCount > 0) {
      this.logger.warn(
        `Filtered out ${invalidCount} invalid items for source: ${source}`,
      );
    }

    if (validItems.length === 0) {
      this.logger.warn(`No valid items to save for source: ${source}`);
      return { savedCount: 0, insertedItems: [] };
    }

    // 同一批次同一 URL 只保留排名靠前的条目，避免重复 upsert 计数失真。
    const seenUrls = new Set<string>();
    const uniqueItems = validItems.filter((item) => {
      if (seenUrls.has(item.url)) return false;
      seenUrls.add(item.url);
      return true;
    });
    const now = new Date();
    const preparedItems = uniqueItems.map((item) => ({
      ...item,
      timestamp: item.timestamp || now.getTime(),
      createdAt: now,
    }));
    const operations = preparedItems.map((item) => ({
      updateOne: {
        filter: { source, url: item.url },
        update: {
          $setOnInsert: {
            ...item,
            source,
            updatedAt: now,
          },
        },
        upsert: true,
        // 必须逐条关闭：bulkWrite 的全局 timestamps 选项不生效，Mongoose 会额外
        // 注入 `$set: { updatedAt }`，与上面的 $setOnInsert 撞成 MongoDB 错误 40
        // （ConflictingUpdateOperators），整批写入全部失败。
        timestamps: false,
      },
    }));

    try {
      const result = await this.hotItemModel.bulkWrite(operations, {
        ordered: false,
      });
      // 三个数都要报：抓取条数、批次内去重后的条数、真正新插入的条数。
      // 只报「新增/抓取」会让重复抓取看起来像写入失败。
      this.logger.log(
        `${source}: ${originalCount} fetched → ${uniqueItems.length} unique → ${result.upsertedCount} new`,
      );
      if (result.upsertedCount > 0) this.invalidateStats();
      return {
        savedCount: result.upsertedCount,
        insertedItems: extractInsertedByIndex(
          preparedItems,
          (result as { upsertedIds?: unknown }).upsertedIds,
        ),
      };
    } catch (error: unknown) {
      const result = (
        error as { result?: { upsertedCount?: number; upsertedIds?: unknown } }
      ).result;
      if ((result?.upsertedCount ?? 0) > 0) this.invalidateStats();
      // 并发 upsert 可能撞上另一写入者刚插入的唯一键。仅忽略这些竞争错误。
      const writeErrors = (error as { writeErrors?: Array<{ code: number }> })
        ?.writeErrors;
      if (
        writeErrors?.length &&
        writeErrors.every((item) => item.code === 11000)
      ) {
        return {
          savedCount: result?.upsertedCount ?? 0,
          insertedItems: extractInsertedByIndex(
            preparedItems,
            result?.upsertedIds,
          ),
        };
      }
      this.logger.error(`Failed to save items for source ${source}:`, error);
      throw error;
    }
  }

  // 批量保存数据（去重）
  async saveHotItems(items: HotListItem[], source: string): Promise<number> {
    const res = await this.saveHotItemsDetailed(items, source);
    return res.savedCount;
  }

  // 搜索历史数据
  async searchHistory(
    options: SearchHistoryOptions,
  ): Promise<SearchHistoryResult> {
    const {
      source,
      keyword,
      startDate,
      endDate,
      page = 1,
      limit = 20,
      sortBy = 'timestamp',
      sortOrder = 'desc',
    } = options;

    // 构建查询条件
    const query: any = {};

    if (source) {
      query.source = source;
    }

    if (keyword) {
      if (keyword.length > 100) {
        throw new Error('keyword must be at most 100 characters');
      }
      const literalKeyword = keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      // 将用户输入作为普通文本匹配，避免正则语法错误和模式注入。
      query.$or = [
        { title: { $regex: literalKeyword, $options: 'i' } },
        { desc: { $regex: literalKeyword, $options: 'i' } },
      ];
    }

    if (startDate || endDate) {
      query.timestamp = {};
      if (startDate) {
        query.timestamp.$gte = startDate.getTime();
      }
      if (endDate) {
        query.timestamp.$lte = endDate.getTime();
      }
    }

    // 构建排序条件
    const sort: any = {};
    sort[sortBy] = sortOrder === 'desc' ? -1 : 1;

    // 计算分页
    const skip = (page - 1) * limit;

    // 执行查询
    const [data, total] = await Promise.all([
      this.hotItemModel.find(query).sort(sort).skip(skip).limit(limit).lean(),
      this.hotItemModel.countDocuments(query),
    ]);

    return {
      data,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    };
  }

  // 获取数据源列表
  async getSources(): Promise<string[]> {
    const sources: string[] = await this.hotItemModel.distinct('source');
    return sources.sort();
  }

  // 获取数据统计
  async getStats(): Promise<HistoryStats> {
    if (this.statsCache && this.statsCache.expiresAt > Date.now()) {
      return this.statsCache.value;
    }
    if (this.statsInFlight !== undefined) return this.statsInFlight;

    const version = this.statsVersion;
    const pending = this.loadStats();
    this.statsInFlight = pending;
    try {
      const stats = await pending;
      if (version === this.statsVersion) {
        this.statsCache = { value: stats, expiresAt: Date.now() + 30_000 };
      }
      return stats;
    } finally {
      if (this.statsInFlight === pending) this.statsInFlight = undefined;
    }
  }

  private invalidateStats(): void {
    this.statsVersion++;
    this.statsCache = undefined;
    this.statsInFlight = undefined;
    this.ingestionCache = undefined;
    this.ingestionInFlight = undefined;
    this.telemetryCache.clear();
    this.telemetryInFlight.clear();
  }

  /**
   * 后台 Dashboard 用的 24h / 7d 采集脉搏时间桶与来源写入排行（30 秒短缓存）。
   */
  async getIngestionTelemetry(
    range: '24h' | '7d',
    now: Date = new Date(),
    options?: { bypassCache?: boolean },
  ): Promise<IngestionTelemetryRaw> {
    if (!options?.bypassCache) {
      const cached = this.telemetryCache.get(range);
      if (cached && cached.expiresAt > Date.now()) {
        return cached.value;
      }
      const pending = this.telemetryInFlight.get(range);
      if (pending) return pending;
    }

    const version = this.statsVersion;
    const pending = this.loadIngestionTelemetry(range, now);
    this.telemetryInFlight.set(range, pending);
    try {
      const result = await pending;
      if (version === this.statsVersion) {
        this.telemetryCache.set(range, {
          value: result,
          expiresAt: Date.now() + RECENT_INGESTION_CACHE_MS,
        });
      }
      return result;
    } finally {
      if (this.telemetryInFlight.get(range) === pending) {
        this.telemetryInFlight.delete(range);
      }
    }
  }

  private async loadIngestionTelemetry(
    range: '24h' | '7d',
    now: Date,
  ): Promise<IngestionTelemetryRaw> {
    const endMs = now.getTime();
    const bucketMs = range === '24h' ? HOUR_MS : DAY_MS;
    const bucketCount = range === '24h' ? 24 : 7;
    const startMs =
      range === '24h'
        ? Math.floor(endMs / bucketMs) * bucketMs - 23 * bucketMs
        : endMs - 7 * DAY_MS;

    const facetRows = await this.hotItemModel.aggregate<{
      buckets: Array<{ _id: number; count: number }>;
      sources: Array<{ _id: string; count: number }>;
    }>([
      {
        $match: {
          timestamp: { $gte: startMs, $lte: endMs },
        },
      },
      {
        $facet: {
          buckets: [
            {
              $group: {
                _id: {
                  $floor: {
                    $divide: [{ $subtract: ['$timestamp', startMs] }, bucketMs],
                  },
                },
                count: { $sum: 1 },
              },
            },
          ],
          sources: [
            { $group: { _id: '$source', count: { $sum: 1 } } },
            { $sort: { count: -1 } },
          ],
        },
      },
    ]);

    const facet = facetRows[0];
    const bucketCounts = Array<number>(bucketCount).fill(0);
    for (const row of facet?.buckets ?? []) {
      if (typeof row._id !== 'number' || !Number.isFinite(row._id)) continue;
      const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor(row._id)));
      bucketCounts[idx] += row.count || 0;
    }

    const sourceCounts = (facet?.sources ?? [])
      .filter((row) => typeof row._id === 'string' && row.count > 0)
      .map((row) => ({ source: row._id, count: row.count }));

    return {
      startMs,
      bucketMs,
      bucketCount,
      bucketCounts,
      sourceCounts,
    };
  }

  /**
   * 后台 Dashboard 用的近 24h / 前 24h / 7 日入库脉冲汇总（30 秒短缓存）。
   * 先通过 `$match: { timestamp: { $gte, $lte } }` 命中 `{ timestamp: -1 }` 索引，
   * 总量走 O(1) `estimatedDocumentCount()`，避免对历史大表做全表扫描。
   */
  async getRecentIngestionSummary(
    now: Date = new Date(),
    options?: { bypassCache?: boolean },
  ): Promise<RecentIngestionSummary> {
    if (
      !options?.bypassCache &&
      this.ingestionCache &&
      this.ingestionCache.expiresAt > Date.now()
    ) {
      return this.ingestionCache.value;
    }
    if (!options?.bypassCache && this.ingestionInFlight !== undefined) {
      return this.ingestionInFlight;
    }

    const version = this.statsVersion;
    const pending = this.loadRecentIngestionSummary(now);
    this.ingestionInFlight = pending;
    try {
      const summary = await pending;
      if (version === this.statsVersion) {
        this.ingestionCache = {
          value: summary,
          expiresAt: Date.now() + RECENT_INGESTION_CACHE_MS,
        };
      }
      return summary;
    } finally {
      if (this.ingestionInFlight === pending) {
        this.ingestionInFlight = undefined;
      }
    }
  }

  private async loadRecentIngestionSummary(
    now: Date,
  ): Promise<RecentIngestionSummary> {
    const endMs = now.getTime();
    const last24hMs = endMs - DAY_MS;
    const prev48hMs = endMs - 2 * DAY_MS;
    const sevenDaysStartMs = endMs - 7 * DAY_MS;

    const [facetRows, totalCount] = await Promise.all([
      this.hotItemModel.aggregate<{
        last24h: Array<{ _id: string; count: number }>;
        prev24h: Array<{ _id: null; count: number }>;
        daily7d: Array<{ _id: number; count: number }>;
      }>([
        {
          $match: {
            timestamp: { $gte: sevenDaysStartMs, $lte: endMs },
          },
        },
        {
          $facet: {
            last24h: [
              { $match: { timestamp: { $gte: last24hMs } } },
              { $group: { _id: '$source', count: { $sum: 1 } } },
            ],
            prev24h: [
              { $match: { timestamp: { $gte: prev48hMs, $lt: last24hMs } } },
              { $group: { _id: null, count: { $sum: 1 } } },
            ],
            daily7d: [
              {
                $group: {
                  _id: {
                    $floor: {
                      $divide: [
                        { $subtract: ['$timestamp', sevenDaysStartMs] },
                        DAY_MS,
                      ],
                    },
                  },
                  count: { $sum: 1 },
                },
              },
            ],
          },
        },
      ]),
      this.hotItemModel.estimatedDocumentCount(),
    ]);

    const facet = facetRows[0];
    const last24hRows = facet?.last24h ?? [];
    const count24h = last24hRows.reduce(
      (sum, row) => sum + (row.count || 0),
      0,
    );
    const activeSources24h = last24hRows
      .filter((row) => typeof row._id === 'string' && row.count > 0)
      .map((row) => row._id);
    const previousCount24h = facet?.prev24h?.[0]?.count ?? 0;

    const sparkline7d = Array<number>(7).fill(0);
    for (const bucket of facet?.daily7d ?? []) {
      const idx = Math.min(6, Math.max(0, Math.floor(bucket._id)));
      sparkline7d[idx] += bucket.count || 0;
    }

    return {
      count24h,
      previousCount24h,
      activeSources24h,
      sparkline7d,
      totalCount,
    };
  }

  private async loadStats(): Promise<HistoryStats> {
    const stats = await this.hotItemModel.aggregate([
      {
        $group: {
          _id: '$source',
          count: { $sum: 1 },
          latestTimestamp: { $max: '$timestamp' },
        },
      },
      {
        $sort: { count: -1 },
      },
    ]);

    const totalCount = await this.hotItemModel.countDocuments();
    const totalSources = stats.length;

    return {
      totalCount,
      totalSources,
      sources: stats,
    };
  }

  // 根据时间范围获取数据
  /**
   * 时间窗内的历史热点，按时间倒序。
   *
   * `limit` 可选：调用方只需要每源前 N 条时务必传入，否则一个 24 小时窗口
   * 会把该来源窗口内的全部文档读进内存再丢掉。`{ source: 1, timestamp: -1 }`
   * 索引已覆盖该排序，sort + limit 在数据库侧完成。
   */
  async getDataByTimeRange(
    source: string,
    startTime: number,
    endTime: number,
    limit?: number,
  ): Promise<HotItem[]> {
    const query = this.hotItemModel
      .find({
        source,
        timestamp: { $gte: startTime, $lte: endTime },
      })
      .sort({ timestamp: -1 });

    if (typeof limit === 'number' && Number.isFinite(limit) && limit > 0) {
      query.limit(Math.floor(limit));
    }

    return query.lean();
  }

  /**
   * 工作流按需创建的 `{ source: 1, createdAt: -1, _id: -1 }` 索引。
   * 仅在 `WORKFLOWS_ENABLED=true && ADMIN_MODE !== 'off'` 的工作流索引初始化阶段调用，
   * 避免未启用工作流的老部署在历史大表上被动建索引。
   */
  async ensureWorkflowFirstSeenIndex(): Promise<void> {
    await this.hotItemModel.collection.createIndex(
      { source: 1, createdAt: -1, _id: -1 },
      { name: 'workflow_source_createdAt_desc' },
    );
  }

  /**
   * 按首次入库时间 `createdAt` 查询严格时间窗 `(startTime, endTime]` 内的历史热点。
   * 缺少 `createdAt` 的旧记录不会被纳入严格窗口。
   */
  async getFirstSeenByTimeRange(
    source: string,
    startTime: Date,
    endTime: Date,
    limit?: number,
  ): Promise<HotItem[]> {
    const query = this.hotItemModel
      .find({
        source,
        createdAt: { $gt: startTime, $lte: endTime },
      })
      .sort({ createdAt: -1, _id: -1 });

    if (typeof limit === 'number' && Number.isFinite(limit) && limit > 0) {
      query.limit(Math.floor(limit));
    }

    return query.lean();
  }
}
