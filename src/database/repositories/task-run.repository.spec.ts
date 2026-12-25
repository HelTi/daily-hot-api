import { Model } from 'mongoose';
import { TaskRunDocument } from '../schemas/task-run.schema';
import { TaskRunConflictError, TaskRunRepository } from './task-run.repository';

/** 现有 repository spec 的写法：直接 mock Mongo Model 链式调用。 */
describe('TaskRunRepository', () => {
  const create = jest.fn();
  const findOne = jest.fn();
  const findOneAndUpdate = jest.fn();
  const find = jest.fn();
  const countDocuments = jest.fn();
  const updateMany = jest.fn();
  const repository = new TaskRunRepository({
    create,
    findOne,
    findOneAndUpdate,
    find,
    countDocuments,
    updateMany,
  } as unknown as Model<TaskRunDocument>);

  /** `findOne(...).lean()` / `findOneAndUpdate(...).lean()` 的返回。 */
  const leanResult = (value: unknown) => ({
    lean: () => Promise.resolve(value),
  });

  /** `findOne(...).sort(...).lean()` 的返回。 */
  const sortedLeanResult = (value: unknown) => {
    const query = { sort: jest.fn(() => leanResult(value)) };
    return query;
  };

  /** `find(...).sort().skip().limit().lean()` 的链式 mock，保留参数断言。 */
  const findQuery = (docs: unknown[]) => {
    const query = {
      sort: jest.fn(),
      skip: jest.fn(),
      limit: jest.fn(),
      lean: jest.fn(() => Promise.resolve(docs)),
    };
    query.sort.mockReturnValue(query);
    query.skip.mockReturnValue(query);
    query.limit.mockReturnValue(query);
    return query;
  };

  const startedAt = new Date('2026-11-29T00:00:00.000Z');
  const finishedAt = new Date('2026-11-29T00:05:00.000Z');

  const storedRun = (overrides: Record<string, unknown> = {}) => ({
    _id: 'run-1',
    taskKey: 'hot-data-fetch',
    trigger: 'cron',
    status: 'success',
    startedAt,
    finishedAt,
    durationMs: 300_000,
    actor: 'scheduler',
    ...overrides,
  });

  const startInput = () => ({
    id: 'run-1',
    taskKey: 'hot-data-fetch',
    trigger: 'cron' as const,
    actor: 'scheduler',
    startedAt,
  });

  beforeEach(() => {
    create.mockReset();
    findOne.mockReset();
    findOneAndUpdate.mockReset();
    find.mockReset();
    countDocuments.mockReset();
    updateMany.mockReset();
  });

  it('inserts a running record and returns it without mongo fields', async () => {
    create.mockResolvedValue({ _id: 'run-1' });

    await expect(repository.insertRunning(startInput())).resolves.toEqual({
      id: 'run-1',
      taskKey: 'hot-data-fetch',
      trigger: 'cron',
      status: 'running',
      startedAt,
      actor: 'scheduler',
    });
    expect(create).toHaveBeenCalledWith({
      _id: 'run-1',
      taskKey: 'hot-data-fetch',
      trigger: 'cron',
      status: 'running',
      startedAt,
      actor: 'scheduler',
    });
  });

  it('maps a duplicate key error to TaskRunConflictError without leaking mongo details', async () => {
    create.mockRejectedValue(
      Object.assign(
        new Error(
          'E11000 duplicate key error collection: task_runs index: taskKey_1',
        ),
        { code: 11000 },
      ),
    );

    const error = await repository
      .insertRunning(startInput())
      .then(() => null)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(TaskRunConflictError);
    expect((error as Error).message).not.toContain('E11000');
    expect((error as Error).message).not.toContain('task_runs');
  });

  it('rethrows unexpected insert errors untouched', async () => {
    const failure = Object.assign(new Error('boom'), { code: 99 });
    create.mockRejectedValue(failure);

    await expect(repository.insertRunning(startInput())).rejects.toBe(failure);
  });

  it('finishes only a running record and $sets the result fields', async () => {
    findOneAndUpdate.mockReturnValue(leanResult(storedRun()));

    const record = await repository.finish('run-1', {
      status: 'success',
      finishedAt,
      durationMs: 300_000,
      summary: { succeeded: 2 },
    });

    const [filter, update, options] = findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ _id: 'run-1', status: 'running' });
    expect(update.$set).toEqual({
      status: 'success',
      finishedAt,
      durationMs: 300_000,
      summary: { succeeded: 2 },
    });
    expect(options).toEqual({ new: true });
    expect(record).toEqual({
      id: 'run-1',
      taskKey: 'hot-data-fetch',
      trigger: 'cron',
      status: 'success',
      startedAt,
      finishedAt,
      durationMs: 300_000,
      actor: 'scheduler',
    });
  });

  it('omits optional summary/error fields and reports a lost running record', async () => {
    findOneAndUpdate.mockReturnValue(leanResult(null));

    await expect(
      repository.finish('run-1', {
        status: 'failed',
        finishedAt,
        durationMs: 1_000,
      }),
    ).resolves.toBeNull();

    const [, update] = findOneAndUpdate.mock.calls[0];
    expect(update.$set).toEqual({
      status: 'failed',
      finishedAt,
      durationMs: 1_000,
    });
    expect(update.$set).not.toHaveProperty('summary');
    expect(update.$set).not.toHaveProperty('error');
  });

  it('lists records with task/status filters, newest first and server-side paging', async () => {
    const query = findQuery([
      storedRun(),
      storedRun({ _id: 'run-0', status: 'running', finishedAt: undefined }),
    ]);
    find.mockReturnValue(query);
    countDocuments.mockResolvedValue(7);

    const result = await repository.list({
      page: 3,
      limit: 2,
      taskKey: 'hot-data-fetch',
      status: 'success',
    });

    expect(find).toHaveBeenCalledWith({
      taskKey: 'hot-data-fetch',
      status: 'success',
    });
    expect(query.sort).toHaveBeenCalledWith({ startedAt: -1 });
    expect(query.skip).toHaveBeenCalledWith(4);
    expect(query.limit).toHaveBeenCalledWith(2);
    // count 用的是同一个过滤条件，不能用分页后的结果数
    expect(countDocuments).toHaveBeenCalledWith({
      taskKey: 'hot-data-fetch',
      status: 'success',
    });
    expect(result.total).toBe(7);
    expect(result.items.map((item) => item.id)).toEqual(['run-1', 'run-0']);
  });

  it('filters by trigger so the UI can show only automatic runs', async () => {
    const query = findQuery([]);
    find.mockReturnValue(query);
    countDocuments.mockResolvedValue(0);

    await repository.list({ page: 1, limit: 20, trigger: 'cron' });

    expect(find).toHaveBeenCalledWith({ trigger: 'cron' });
    expect(countDocuments).toHaveBeenCalledWith({ trigger: 'cron' });
  });

  it('lists without filters when neither task nor status is given', async () => {
    const query = findQuery([]);
    find.mockReturnValue(query);
    countDocuments.mockResolvedValue(0);

    await expect(repository.list({ page: 1, limit: 20 })).resolves.toEqual({
      items: [],
      total: 0,
    });
    expect(find).toHaveBeenCalledWith({});
    expect(query.skip).toHaveBeenCalledWith(0);
  });

  it('returns the latest record per task key and skips tasks without records', async () => {
    const queries = [
      sortedLeanResult(storedRun()),
      sortedLeanResult(null),
      sortedLeanResult(storedRun({ _id: 'run-news' })),
    ];
    findOne
      .mockReturnValueOnce(queries[0])
      .mockReturnValueOnce(queries[1])
      .mockReturnValueOnce(queries[2]);

    const result = await repository.findLatestByTaskKeys([
      'hot-data-fetch',
      'daily-brief',
      'news-brief',
    ]);

    expect(findOne.mock.calls.map((call: unknown[]) => call[0])).toEqual([
      { taskKey: 'hot-data-fetch' },
      { taskKey: 'daily-brief' },
      { taskKey: 'news-brief' },
    ]);
    // 每个任务取最近一条：按 startedAt 倒序，不加 status 过滤（running 也要能展示）
    for (const query of queries) {
      expect(query.sort).toHaveBeenCalledWith({ startedAt: -1 });
    }
    expect(result.size).toBe(2);
    expect(result.has('daily-brief')).toBe(false);
    expect(result.get('hot-data-fetch')?.id).toBe('run-1');
    expect(result.get('news-brief')?.id).toBe('run-news');
  });

  it('finds the current running record and maps it', async () => {
    findOne.mockReturnValue(
      leanResult(storedRun({ status: 'running', finishedAt: undefined })),
    );

    const record = await repository.findRunning('hot-data-fetch');

    expect(findOne).toHaveBeenCalledWith({
      taskKey: 'hot-data-fetch',
      status: 'running',
    });
    expect(record).toMatchObject({ id: 'run-1', status: 'running' });
  });

  it('finds previous terminal record excluding manual failures by default', async () => {
    const query = sortedLeanResult(
      storedRun({ _id: 'run-prev', taskKey: 'x-posts-sync', status: 'failed' }),
    );
    findOne.mockReturnValueOnce(query);

    const record = await repository.findPreviousTerminal(
      'x-posts-sync',
      'run-current',
    );

    expect(findOne).toHaveBeenCalledWith({
      taskKey: 'x-posts-sync',
      _id: { $ne: 'run-current' },
      $or: [{ status: 'success' }, { status: 'failed', trigger: 'cron' }],
    });
    expect(query.sort).toHaveBeenCalledWith({ startedAt: -1 });
    expect(record).toMatchObject({ id: 'run-prev', status: 'failed' });
  });

  it('includes manual failures when includeManualFailures is true', async () => {
    const query = sortedLeanResult(
      storedRun({
        _id: 'run-manual-fail',
        taskKey: 'x-posts-sync',
        trigger: 'manual',
        status: 'failed',
      }),
    );
    findOne.mockReturnValueOnce(query);

    const record = await repository.findPreviousTerminal(
      'x-posts-sync',
      'run-current',
      { includeManualFailures: true },
    );

    expect(findOne).toHaveBeenCalledWith({
      taskKey: 'x-posts-sync',
      _id: { $ne: 'run-current' },
      status: { $in: ['success', 'failed'] },
    });
    expect(query.sort).toHaveBeenCalledWith({ startedAt: -1 });
    expect(record).toMatchObject({ id: 'run-manual-fail', status: 'failed' });
  });

  it('reclaims only stale running records and returns the modified count', async () => {
    updateMany.mockResolvedValue({ modifiedCount: 2 });
    const staleBefore = new Date('2026-11-29T00:15:00.000Z');
    const finished = new Date('2026-11-29T01:00:00.000Z');

    await expect(
      repository.reclaimStale('hot-data-fetch', staleBefore, finished),
    ).resolves.toBe(2);

    expect(updateMany).toHaveBeenCalledWith(
      {
        taskKey: 'hot-data-fetch',
        status: 'running',
        startedAt: { $lt: staleBefore },
      },
      {
        $set: {
          status: 'failed',
          finishedAt: finished,
          error: '任务超时或进程中断，已自动标记为失败',
        },
      },
    );
  });

  it('treats a missing modifiedCount as zero reclaimed records', async () => {
    updateMany.mockResolvedValue({});

    await expect(
      repository.reclaimStale('hot-data-fetch', startedAt, finishedAt),
    ).resolves.toBe(0);
  });
});
