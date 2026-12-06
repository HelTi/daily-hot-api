import {
  AdminApiError,
  getWorkflowPreview,
  isRetryableAdminError,
} from '../src/api/admin';
import {
  MAX_POLLING_CONSECUTIVE_FAILURES,
  describePollingAbort,
  pollingRetryDelay,
  shouldRetryPolling,
} from '../src/pages/workflows/utils/workflowPolling';

describe('isRetryableAdminError', () => {
  it('网络层失败（status 0，含超时）可重试', () => {
    expect(isRetryableAdminError(new AdminApiError(0, '无法连接服务器'))).toBe(
      true,
    );
    expect(isRetryableAdminError(new AdminApiError(0, '请求超时（15 秒）'))).toBe(
      true,
    );
  });

  it('5xx 可重试', () => {
    expect(isRetryableAdminError(new AdminApiError(500, '内部错误'))).toBe(true);
    expect(isRetryableAdminError(new AdminApiError(503, '存储不可用'))).toBe(
      true,
    );
  });

  it('401/403/404/409/422 等明确错误不重试', () => {
    for (const status of [400, 401, 403, 404, 409, 410, 413, 422, 429]) {
      expect(isRetryableAdminError(new AdminApiError(status, 'x'))).toBe(false);
    }
  });

  it('非 AdminApiError 不重试', () => {
    expect(isRetryableAdminError(new Error('boom'))).toBe(false);
    expect(isRetryableAdminError(null)).toBe(false);
  });
});

describe('轮询退避策略', () => {
  it('前 3 次失败按 1s 退避，之后每 2s', () => {
    expect(pollingRetryDelay(1)).toBe(1_000);
    expect(pollingRetryDelay(2)).toBe(1_000);
    expect(pollingRetryDelay(3)).toBe(1_000);
    expect(pollingRetryDelay(4)).toBe(2_000);
    expect(pollingRetryDelay(5)).toBe(2_000);
  });

  it('连续 5 次失败为上限', () => {
    expect(MAX_POLLING_CONSECUTIVE_FAILURES).toBe(5);
  });

  it('shouldRetryPolling 复用错误分类', () => {
    expect(shouldRetryPolling(new AdminApiError(0, 'timeout'))).toBe(true);
    expect(shouldRetryPolling(new AdminApiError(502, 'bad gateway'))).toBe(
      true,
    );
    expect(shouldRetryPolling(new AdminApiError(401, 'unauthorized'))).toBe(
      false,
    );
    expect(shouldRetryPolling(new AdminApiError(409, 'conflict'))).toBe(false);
  });

  it('终止提示说明已暂停自动刷新并提供重试入口', () => {
    const message = describePollingAbort(
      new AdminApiError(503, '存储暂时不可用'),
    );
    expect(message).toContain('已连续 5 次');
    expect(message).toContain('暂停自动刷新');
    expect(message).toContain('重试获取');
    expect(message).toContain('存储暂时不可用');
  });
});

describe('request 超时', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('请求超时映射为可重试的 status 0 错误，避免 spinner 永转', async () => {
    const timeoutError = Object.assign(new Error('timed out'), {
      name: 'TimeoutError',
    });
    global.fetch = jest
      .fn()
      .mockRejectedValue(timeoutError) as unknown as typeof fetch;

    const error = await getWorkflowPreview('wf', 'preview').catch((err) => err);

    expect(error).toBeInstanceOf(AdminApiError);
    expect((error as AdminApiError).status).toBe(0);
    expect((error as AdminApiError).message).toContain('请求超时');
    expect(isRetryableAdminError(error)).toBe(true);
  });
});
