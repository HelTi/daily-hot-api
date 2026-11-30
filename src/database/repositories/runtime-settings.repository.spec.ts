import { Model } from 'mongoose';
import { RuntimeSettingsDocument } from '../schemas/runtime-settings.schema';
import {
  RUNTIME_SETTINGS_ID,
  RUNTIME_SETTINGS_SCHEMA_VERSION,
  RuntimeSettingsRepository,
  RuntimeSettingsRevisionConflictError,
} from './runtime-settings.repository';

describe('RuntimeSettingsRepository', () => {
  const findOne = jest.fn();
  const read = jest.fn();
  const create = jest.fn();
  const findOneAndUpdate = jest.fn();
  const repository = new RuntimeSettingsRepository({
    findOne,
    create,
    findOneAndUpdate,
  } as unknown as Model<RuntimeSettingsDocument>);

  const lean = (value: unknown) => ({
    read,
    lean: () => Promise.resolve(value),
  });

  const change = (revision: number) => ({
    revision,
    at: new Date(`2026-11-29T00:00:0${revision}.000Z`),
    actor: 'admin',
    setKeys: [`KEY_${revision}`],
    resetKeys: [] as string[],
  });

  const duplicateKeyError = () =>
    Object.assign(
      new Error(
        'E11000 duplicate key error collection: runtime_settings index: _id_',
      ),
      { code: 11000 },
    );

  beforeEach(() => {
    findOne.mockReset();
    read.mockReset().mockReturnThis();
    create.mockReset();
    findOneAndUpdate.mockReset();
  });

  it('inserts the initial revision-1 document at the global key', async () => {
    create.mockResolvedValue({ _id: RUNTIME_SETTINGS_ID });
    const initialChange = change(1);

    const record = await repository.insertInitial({
      overrides: { CACHE_TTL: 60 },
      change: initialChange,
    });

    expect(create).toHaveBeenCalledTimes(1);
    const [document] = create.mock.calls[0];
    expect(document).toMatchObject({
      _id: RUNTIME_SETTINGS_ID,
      schemaVersion: RUNTIME_SETTINGS_SCHEMA_VERSION,
      revision: 1,
      overrides: { CACHE_TTL: 60 },
      changes: [initialChange],
    });
    expect(document.updatedAt).toBeInstanceOf(Date);
    expect(record).toEqual({
      schemaVersion: RUNTIME_SETTINGS_SCHEMA_VERSION,
      revision: 1,
      overrides: { CACHE_TTL: 60 },
      changes: [initialChange],
      updatedAt: document.updatedAt,
    });
  });

  it('maps a duplicate primary key to a revision conflict without leaking mongo details', async () => {
    create.mockRejectedValue(duplicateKeyError());

    const error = await repository
      .insertInitial({ overrides: {}, change: change(1) })
      .then(() => null)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(RuntimeSettingsRevisionConflictError);
    expect((error as Error).message).not.toContain('E11000');
    expect((error as Error).message).not.toContain('runtime_settings');
  });

  it('rethrows other insert errors untouched', async () => {
    const failure = Object.assign(new Error('boom'), { code: 121 });
    create.mockRejectedValue(failure);

    await expect(
      repository.insertInitial({ overrides: {}, change: change(1) }),
    ).rejects.toBe(failure);
  });

  it('returns null when the base revision no longer matches', async () => {
    findOneAndUpdate.mockReturnValue(lean(null));

    await expect(
      repository.replaceWithRevision({
        baseRevision: 4,
        overrides: {},
        change: change(5),
      }),
    ).resolves.toBeNull();

    expect(findOneAndUpdate.mock.calls[0][0]).toEqual({
      _id: RUNTIME_SETTINGS_ID,
      schemaVersion: RUNTIME_SETTINGS_SCHEMA_VERSION,
      revision: 4,
    });
  });

  it('replaces overrides, increments revision and keeps only the last 100 changes', async () => {
    const updatedAt = new Date('2026-11-29T01:00:00.000Z');
    findOneAndUpdate.mockReturnValue(
      lean({
        _id: RUNTIME_SETTINGS_ID,
        schemaVersion: RUNTIME_SETTINGS_SCHEMA_VERSION,
        revision: 5,
        overrides: { CACHE_TTL: 30 },
        changes: [change(5)],
        updatedAt,
      }),
    );
    const newChange = change(5);

    const record = await repository.replaceWithRevision({
      baseRevision: 4,
      overrides: { CACHE_TTL: 30 },
      change: newChange,
    });

    const [filter, update, options] = findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({
      _id: RUNTIME_SETTINGS_ID,
      schemaVersion: RUNTIME_SETTINGS_SCHEMA_VERSION,
      revision: 4,
    });
    expect(update.$set.overrides).toEqual({ CACHE_TTL: 30 });
    expect(update.$set.updatedAt).toBeInstanceOf(Date);
    expect(update.$inc).toEqual({ revision: 1 });
    expect(update.$push).toEqual({
      changes: { $each: [newChange], $slice: -100 },
    });
    expect(options).toEqual({ new: true });
    expect(record).toEqual({
      schemaVersion: RUNTIME_SETTINGS_SCHEMA_VERSION,
      revision: 5,
      overrides: { CACHE_TTL: 30 },
      changes: [newChange],
      updatedAt,
    });
  });

  it('reads history newest first and applies the limit itself', async () => {
    findOne.mockReturnValue(
      lean({ changes: [change(1), change(3), change(2)] }),
    );

    await expect(repository.findHistory(2)).resolves.toEqual([
      change(3),
      change(2),
    ]);
    expect(findOne).toHaveBeenCalledWith(
      { _id: RUNTIME_SETTINGS_ID },
      { changes: 1 },
    );
  });

  it('returns an empty history when the document does not exist', async () => {
    findOne.mockReturnValue(lean(null));

    await expect(repository.findHistory(20)).resolves.toEqual([]);
    await expect(repository.findHistory(0)).resolves.toEqual([]);
  });

  it('maps the stored document to a business record without mongo fields', async () => {
    const updatedAt = new Date('2026-11-29T02:00:00.000Z');
    findOne.mockReturnValue(
      lean({
        _id: RUNTIME_SETTINGS_ID,
        __v: 0,
        schemaVersion: RUNTIME_SETTINGS_SCHEMA_VERSION,
        revision: 3,
        overrides: { RSS_MODE: false },
        changes: [change(3)],
        updatedAt,
      }),
    );

    await expect(repository.findByKey()).resolves.toEqual({
      schemaVersion: RUNTIME_SETTINGS_SCHEMA_VERSION,
      revision: 3,
      overrides: { RSS_MODE: false },
      changes: [change(3)],
      updatedAt,
    });
  });

  it('returns null when no runtime settings document exists', async () => {
    findOne.mockReturnValue(lean(null));

    await expect(repository.findByKey()).resolves.toBeNull();
    expect(read).toHaveBeenCalledWith('primary');
  });
});
