import { describeAdminError, isRetryableAdminError } from '../../../api/admin';

/**
 * 轮询的有限退避重试策略。
 *
 * 单次轮询请求失败（网络抖动、网关 5xx、请求超时）不应该立刻永久停止轮询：
 * 前 3 次失败按 1s 退避，之后每次 2s，连续 5 次失败才终止并给出可重试提示。
 * 401/409 等明确错误保持立即终止，由调用方按现有行为提示。
 */
export const MAX_POLLING_CONSECUTIVE_FAILURES = 5;

/** 连续第 `failureCount` 次失败后，下一次轮询前的等待毫秒数。 */
export function pollingRetryDelay(failureCount: number): number {
  // 第 1–3 次失败用 1s，后续统一 2s；调用方保证 failureCount ≥ 1。
  return failureCount <= 3 ? 1_000 : 2_000;
}

/** 本次轮询错误是否值得自动重试。 */
export function shouldRetryPolling(error: unknown): boolean {
  return isRetryableAdminError(error);
}

/** 达到重试上限后的提示：说明自动刷新已暂停，并指出可重试入口。 */
export function describePollingAbort(error: unknown): string {
  return `已连续 ${MAX_POLLING_CONSECUTIVE_FAILURES} 次获取失败，已暂停自动刷新。${describeAdminError(error)}。可点击「重试获取」继续。`;
}
