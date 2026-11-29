import { Model } from 'mongoose';
import { AdminSessionDocument } from '../schemas/admin-session.schema';
import { AdminSessionRepository } from './admin-session.repository';

describe('AdminSessionRepository', () => {
  const create = jest.fn();
  const findById = jest.fn();
  const deleteOne = jest.fn();
  const repository = new AdminSessionRepository({
    create,
    findById,
    deleteOne,
  } as unknown as Model<AdminSessionDocument>);

  const lean = (value: unknown) => ({
    lean: () => Promise.resolve(value),
  });

  beforeEach(() => {
    create.mockReset();
    findById.mockReset();
    deleteOne.mockReset();
  });

  it('stores the digest as _id with the credential label and expiry', async () => {
    create.mockResolvedValue({});
    const expiresAt = new Date('2026-11-29T10:00:00.000Z');

    await repository.insert({
      id: 'sha256-digest',
      credentialLabel: 'label-1',
      expiresAt,
    });

    expect(create).toHaveBeenCalledTimes(1);
    const [document] = create.mock.calls[0];
    expect(document).toMatchObject({
      _id: 'sha256-digest',
      credentialLabel: 'label-1',
      expiresAt,
    });
    expect(document.createdAt).toBeInstanceOf(Date);
  });

  it('returns the session by digest', async () => {
    const createdAt = new Date('2026-11-29T02:00:00.000Z');
    const expiresAt = new Date('2026-11-29T10:00:00.000Z');
    findById.mockReturnValue(
      lean({
        _id: 'sha256-digest',
        credentialLabel: 'label-1',
        createdAt,
        expiresAt,
      }),
    );

    await expect(repository.findById('sha256-digest')).resolves.toEqual({
      id: 'sha256-digest',
      credentialLabel: 'label-1',
      createdAt,
      expiresAt,
    });
    expect(findById).toHaveBeenCalledWith('sha256-digest');
  });

  it('returns null for an unknown or already collected session', async () => {
    findById.mockReturnValue(lean(null));

    await expect(repository.findById('missing')).resolves.toBeNull();
  });

  it('deletes a session by digest', async () => {
    deleteOne.mockResolvedValue({ deletedCount: 1 });

    await expect(
      repository.deleteById('sha256-digest'),
    ).resolves.toBeUndefined();
    expect(deleteOne).toHaveBeenCalledWith({ _id: 'sha256-digest' });
  });
});
