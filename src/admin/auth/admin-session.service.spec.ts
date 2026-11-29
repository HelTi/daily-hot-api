import { createHash, randomBytes } from 'crypto';
import { mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import { AdminSessionService } from './admin-session.service';
import {
  PreparedAdminRuntime,
  prepareAdminRuntime,
  resetAdminRuntimeForTests,
} from './admin-credentials';

/**
 * 管理会话：CSRF、会话校验与登录限流。
 * 凭据只从临时 .env 文件加载，用 `prepareAdminRuntime` 走一遍真实启动路径。
 */
describe('AdminSessionService', () => {
  let tempDir: string;
  let runtime: PreparedAdminRuntime;
  let sessionRepository: {
    insert: jest.Mock;
    findById: jest.Mock;
    deleteById: jest.Mock;
  };
  let loginWindowRepository: { increment: jest.Mock };
  let service: AdminSessionService;

  const sessionHash = (token: string) =>
    createHash('sha256').update(token).digest('hex');

  beforeAll(async () => {
    tempDir = await mkdtemp(join(tmpdir(), 'dha-admin-session-'));
    const envFile = join(tempDir, '.env');
    await writeFile(
      envFile,
      [
        'ADMIN_USERNAME=admin',
        'ADMIN_PASSWORD=test-admin-password-0123456789abcd',
      ].join('\n'),
    );
    runtime = await prepareAdminRuntime({
      envFile,
      cwd: process.cwd(),
      origin: 'http://127.0.0.1:5173',
      sessionSecret: randomBytes(32).toString('base64url'),
    });
  });

  afterAll(async () => {
    resetAdminRuntimeForTests();
    await rm(tempDir, { recursive: true, force: true });
  });

  beforeEach(() => {
    sessionRepository = {
      insert: jest.fn(),
      findById: jest.fn(),
      deleteById: jest.fn(),
    };
    loginWindowRepository = { increment: jest.fn() };
    service = new AdminSessionService(
      sessionRepository as never,
      loginWindowRepository as never,
    );
  });

  it('stores a session under the hashed token and the current credential label', async () => {
    const created = await service.createSession();

    expect(created.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(sessionRepository.insert).toHaveBeenCalledTimes(1);
    const [input] = sessionRepository.insert.mock.calls[0] as [
      {
        id: string;
        credentialLabel: string;
        expiresAt: Date;
      },
    ];
    expect(input.id).toBe(sessionHash(created.token));
    expect(input.id).toBe(created.sessionId);
    // 数据库只存摘要与凭据版本标签，泄露数据库也拿不到可用 Cookie
    expect(input.credentialLabel).toBe(runtime.credentialLabel);
    expect(input.expiresAt).toBeInstanceOf(Date);
    expect(input.expiresAt.getTime()).toBeGreaterThan(Date.now());
  });

  it('derives a stable CSRF token bound to the session identifier', () => {
    const token = service.csrfTokenFor('session-a');

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(service.csrfTokenFor('session-a')).toBe(token);
    expect(service.csrfTokenFor('session-b')).not.toBe(token);
  });

  it('rejects a CSRF token for another session or a wrong value', () => {
    const token = service.csrfTokenFor('session-a');

    expect(service.verifyCsrfToken('session-a', token)).toBe(true);
    expect(service.verifyCsrfToken('session-a', 'wrong-token')).toBe(false);
    expect(service.verifyCsrfToken('session-b', token)).toBe(false);
  });

  it('returns the record for a live session with the current credentials', async () => {
    const record = {
      id: sessionHash('token-a'),
      credentialLabel: runtime.credentialLabel,
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    };
    sessionRepository.findById.mockResolvedValue(record);

    await expect(service.findValidSession('token-a')).resolves.toBe(record);
    expect(sessionRepository.findById).toHaveBeenCalledWith(
      sessionHash('token-a'),
    );
    expect(sessionRepository.deleteById).not.toHaveBeenCalled();
  });

  it('drops an expired session and deletes the record', async () => {
    sessionRepository.findById.mockResolvedValue({
      id: sessionHash('token-expired'),
      credentialLabel: runtime.credentialLabel,
      createdAt: new Date(Date.now() - 9 * 60 * 60 * 1000),
      expiresAt: new Date(Date.now() - 60_000),
    });

    await expect(service.findValidSession('token-expired')).resolves.toBeNull();
    expect(sessionRepository.deleteById).toHaveBeenCalledWith(
      sessionHash('token-expired'),
    );
  });

  it('drops a session issued for rotated credentials and deletes the record', async () => {
    sessionRepository.findById.mockResolvedValue({
      id: sessionHash('token-rotated'),
      // 换账号 / 换密码 / 换会话密钥后 credentialLabel 会变
      credentialLabel: 'previous-credential-label',
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });

    await expect(service.findValidSession('token-rotated')).resolves.toBeNull();
    expect(sessionRepository.deleteById).toHaveBeenCalledWith(
      sessionHash('token-rotated'),
    );
  });

  it('ignores a missing token or a missing session record', async () => {
    await expect(service.findValidSession(undefined)).resolves.toBeNull();
    expect(sessionRepository.findById).not.toHaveBeenCalled();

    sessionRepository.findById.mockResolvedValue(null);
    await expect(service.findValidSession('token-unknown')).resolves.toBeNull();
    expect(sessionRepository.deleteById).not.toHaveBeenCalled();
  });

  it('blocks the 11th login attempt inside the 15-minute window', async () => {
    let count = 0;
    loginWindowRepository.increment.mockImplementation(() =>
      Promise.resolve(++count),
    );

    for (let attempt = 1; attempt <= 10; attempt++) {
      await expect(service.consumeLoginAttempt('203.0.113.9')).resolves.toEqual(
        {
          allowed: true,
          retryAfterSeconds: 0,
        },
      );
    }

    await expect(service.consumeLoginAttempt('203.0.113.9')).resolves.toEqual({
      allowed: false,
      retryAfterSeconds: expect.any(Number),
    });
    const blocked = await service.consumeLoginAttempt('203.0.113.9');
    // 第 12 次仍然被挡（计数继续累加），Retry-After 在 (0, 15 分钟] 内
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(15 * 60);
    expect(loginWindowRepository.increment).toHaveBeenCalledTimes(12);

    const [windowId, expiresAt] = loginWindowRepository.increment.mock
      .calls[0] as [string, Date];
    // 窗口 id = IP 的 SHA-256 + 窗口起点；expiresAt 是窗口结束 + 宽限
    expect(windowId).toMatch(/^[0-9a-f]{64}:\d+$/);
    expect(expiresAt).toBeInstanceOf(Date);
  });

  it('counts login attempts with a storage failure as 503', async () => {
    loginWindowRepository.increment.mockRejectedValue(new Error('mongo down'));

    await expect(
      service.consumeLoginAttempt('203.0.113.9'),
    ).rejects.toMatchObject({ status: 503 });
  });
});
