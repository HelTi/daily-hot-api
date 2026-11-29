import { Model } from 'mongoose';
import { AdminLoginWindowDocument } from '../schemas/admin-login-window.schema';
import { AdminLoginWindowRepository } from './admin-login-window.repository';

describe('AdminLoginWindowRepository', () => {
  const findOneAndUpdate = jest.fn();
  const repository = new AdminLoginWindowRepository({
    findOneAndUpdate,
  } as unknown as Model<AdminLoginWindowDocument>);

  const lean = (value: unknown) => ({
    lean: () => Promise.resolve(value),
  });
  const expiresAt = new Date('2026-11-29T10:15:00.000Z');
  const duplicateKeyError = () =>
    Object.assign(new Error('E11000 duplicate key error collection'), {
      code: 11000,
    });

  beforeEach(() => findOneAndUpdate.mockReset());

  it('atomically increments the window count and sets expiry only on insert', async () => {
    findOneAndUpdate.mockReturnValue(lean({ count: 3 }));

    await expect(repository.increment('window-1', expiresAt)).resolves.toBe(3);

    expect(findOneAndUpdate).toHaveBeenCalledTimes(1);
    const [filter, update, options] = findOneAndUpdate.mock.calls[0];
    expect(filter).toEqual({ _id: 'window-1' });
    expect(update).toEqual({
      $inc: { count: 1 },
      $setOnInsert: { expiresAt },
    });
    expect(options).toMatchObject({
      upsert: true,
      new: true,
      setDefaultsOnInsert: false,
    });
  });

  it('retries exactly once when concurrent first upserts collide', async () => {
    findOneAndUpdate
      .mockImplementationOnce(() => {
        throw duplicateKeyError();
      })
      .mockReturnValueOnce(lean({ count: 2 }));

    await expect(repository.increment('window-1', expiresAt)).resolves.toBe(2);

    expect(findOneAndUpdate).toHaveBeenCalledTimes(2);
    expect(findOneAndUpdate.mock.calls[1][1]).toEqual({
      $inc: { count: 1 },
      $setOnInsert: { expiresAt },
    });
  });

  it('rethrows when the retry also fails instead of looping forever', async () => {
    findOneAndUpdate.mockImplementation(() => {
      throw duplicateKeyError();
    });

    await expect(
      repository.increment('window-1', expiresAt),
    ).rejects.toMatchObject({ code: 11000 });
    expect(findOneAndUpdate).toHaveBeenCalledTimes(2);
  });

  it('does not retry unexpected write errors', async () => {
    const failure = Object.assign(new Error('boom'), { code: 121 });
    findOneAndUpdate.mockImplementation(() => {
      throw failure;
    });

    await expect(repository.increment('window-1', expiresAt)).rejects.toBe(
      failure,
    );
    expect(findOneAndUpdate).toHaveBeenCalledTimes(1);
  });

  it('reports zero when the upsert returns no document', async () => {
    findOneAndUpdate.mockReturnValue(lean(null));

    await expect(repository.increment('window-1', expiresAt)).resolves.toBe(0);
  });
});
