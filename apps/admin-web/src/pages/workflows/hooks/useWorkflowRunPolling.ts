import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AdminWorkflowPreviewItem,
  AdminWorkflowRunDetail,
} from '@contracts';
import {
  describeAdminError,
  getWorkflowPreview,
  getWorkflowRunDetail,
  triggerWorkflowPreview,
  triggerWorkflowRun,
} from '../../../api/admin';
import { createIdempotencyKey } from '../navigation';
import {
  MAX_POLLING_CONSECUTIVE_FAILURES,
  describePollingAbort,
  pollingRetryDelay,
  shouldRetryPolling,
} from '../utils/workflowPolling';

/**
 * 轮询 Hook 的公共约定：
 * - 单次失败若是网络错误 / 5xx / 超时，按 `workflowPolling.ts` 的有限退避继续；
 *   连续 5 次才终止并给出可重试提示。
 * - 401/409 等明确错误立即终止，保持原有提示行为。
 * - 卸载、`workflowId` 变化或手动停止时清掉计时器并中断请求。
 */
export function useWorkflowPreviewPolling(
  workflowId: string,
  initialPreview?: AdminWorkflowPreviewItem | null,
) {
  const [preview, setPreview] = useState<AdminWorkflowPreviewItem | null>(
    initialPreview ?? null,
  );
  const [polling, setPolling] = useState(false);
  const [trackedPreviewId, setTrackedPreviewId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hydratedPreviewIdRef = useRef<string | null>(null);
  const lastPreviewIdRef = useRef<string | null>(null);

  const stop = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setTrackedPreviewId(null);
    setPolling(false);
  }, []);

  // 卸载或切换栏目时停止轮询；同时丢弃上一栏目的可重试目标。
  useEffect(() => {
    lastPreviewIdRef.current = null;
    return stop;
  }, [stop, workflowId]);

  const pollExistingPreview = useCallback(
    (previewId: string, onTerminal?: () => void) => {
      stop();
      setError(null);
      setCanRetry(false);
      lastPreviewIdRef.current = previewId;
      setTrackedPreviewId(previewId);
      setPolling(true);
      const controller = new AbortController();
      abortRef.current = controller;
      const deadline = Date.now() + 180_000;
      let consecutiveFailures = 0;

      const poll = async () => {
        if (controller.signal.aborted) return;
        try {
          const detail = await getWorkflowPreview(
            workflowId,
            previewId,
            controller.signal,
          );
          if (controller.signal.aborted) return;
          consecutiveFailures = 0;
          setPreview(detail);
          if (detail.state === 'success' || detail.state === 'failed') {
            if (detail.state === 'success') {
              setPolling(false);
              // 两次轮询之间完成的传递仍有时间播放一次。
              timerRef.current = setTimeout(() => {
                timerRef.current = null;
                setTrackedPreviewId(null);
              }, 900);
            } else {
              stop();
            }
            onTerminal?.();
            return;
          }
        } catch (err) {
          if (controller.signal.aborted) return;
          consecutiveFailures += 1;
          const retryable = shouldRetryPolling(err);
          if (
            retryable &&
            consecutiveFailures < MAX_POLLING_CONSECUTIVE_FAILURES
          ) {
            timerRef.current = setTimeout(
              () => void poll(),
              pollingRetryDelay(consecutiveFailures),
            );
            return;
          }
          if (retryable) {
            setCanRetry(true);
            setError(describePollingAbort(err));
          } else {
            setError(describeAdminError(err));
          }
          stop();
          return;
        }

        if (Date.now() >= deadline) {
          setCanRetry(true);
          setError('试跑等待超时，请稍后点击「重试获取」查看结果');
          stop();
          return;
        }
        timerRef.current = setTimeout(() => void poll(), 1200);
      };

      timerRef.current = setTimeout(() => void poll(), 400);
    },
    [stop, workflowId],
  );

  // 页面首次加载或切换栏目时自动回填服务端保存的最近一次试跑结果
  useEffect(() => {
    if (!initialPreview) return;
    if (hydratedPreviewIdRef.current === initialPreview.previewId) return;
    hydratedPreviewIdRef.current = initialPreview.previewId;
    setPreview((prev) => prev ?? initialPreview);
    if (
      initialPreview.state === 'queued' ||
      initialPreview.state === 'running'
    ) {
      pollExistingPreview(initialPreview.previewId);
    }
  }, [initialPreview, pollExistingPreview]);

  const start = useCallback(
    async (
      input: {
        draftHash: string;
        inputMode: 'live' | 'replay';
        snapshotId?: string;
      },
      onTerminal?: () => void,
    ) => {
      stop();
      // 触发请求本身失败时没有可恢复的预览目标，不展示「重试获取」。
      lastPreviewIdRef.current = null;
      setCanRetry(false);
      const controller = new AbortController();
      abortRef.current = controller;
      setError(null);
      setPolling(true);
      try {
        const key = createIdempotencyKey();
        const accepted = await triggerWorkflowPreview(
          workflowId,
          input,
          key,
          controller.signal,
        );
        if (controller.signal.aborted) return null;
        hydratedPreviewIdRef.current = accepted.previewId;
        setPreview((previous) =>
          previous?.previewId === accepted.previewId ? previous : null,
        );
        pollExistingPreview(accepted.previewId, onTerminal);
        return accepted.previewId;
      } catch (err) {
        if (controller.signal.aborted) return null;
        setError(describeAdminError(err));
        stop();
        return null;
      }
    },
    [pollExistingPreview, stop, workflowId],
  );

  /** 达到退避上限 / 超时后，重新用同一个 previewId 继续轮询（不新建试跑）。 */
  const retry = useCallback(() => {
    const previewId = lastPreviewIdRef.current;
    if (!previewId) return;
    pollExistingPreview(previewId);
  }, [pollExistingPreview]);

  return {
    preview,
    polling,
    trackedPreviewId,
    error,
    canRetry,
    start,
    stop,
    retry,
  };
}

export function useWorkflowRunPolling(
  workflowId: string,
  onTerminal?: (run: AdminWorkflowRunDetail) => void,
) {
  const [activeRun, setActiveRun] = useState<AdminWorkflowRunDetail | null>(
    null,
  );
  const [polling, setPolling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canRetry, setCanRetry] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastRunIdRef = useRef<string | null>(null);

  const stop = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
    setPolling(false);
  }, []);

  // 卸载或切换栏目时停止轮询（此前缺少 workflowId 依赖，旧栏目会继续轮询）。
  useEffect(() => {
    lastRunIdRef.current = null;
    return stop;
  }, [stop, workflowId]);

  const pollExisting = useCallback(
    (runId: string) => {
      stop();
      setError(null);
      setCanRetry(false);
      lastRunIdRef.current = runId;
      setPolling(true);
      const controller = new AbortController();
      abortRef.current = controller;
      const deadline = Date.now() + 240_000;
      let consecutiveFailures = 0;

      const poll = async () => {
        if (controller.signal.aborted) return;
        try {
          const detail = await getWorkflowRunDetail(
            workflowId,
            runId,
            controller.signal,
          );
          if (controller.signal.aborted) return;
          consecutiveFailures = 0;
          setActiveRun(detail);
          if (detail.state === 'success' || detail.state === 'failed') {
            setPolling(false);
            onTerminal?.(detail);
            return;
          }
        } catch (err) {
          if (controller.signal.aborted) return;
          consecutiveFailures += 1;
          const retryable = shouldRetryPolling(err);
          if (
            retryable &&
            consecutiveFailures < MAX_POLLING_CONSECUTIVE_FAILURES
          ) {
            timerRef.current = setTimeout(
              () => void poll(),
              pollingRetryDelay(consecutiveFailures),
            );
            return;
          }
          if (retryable) {
            setCanRetry(true);
            setError(describePollingAbort(err));
          } else {
            setError(describeAdminError(err));
          }
          stop();
          return;
        }
        if (Date.now() >= deadline) {
          setCanRetry(true);
          setError('等待正式执行超时，请稍后点击「重试获取」查看结果');
          stop();
          return;
        }
        timerRef.current = setTimeout(() => void poll(), 1800);
      };

      timerRef.current = setTimeout(() => void poll(), 600);
    },
    [onTerminal, stop, workflowId],
  );

  const triggerAndPoll = useCallback(
    async (input: {
      releaseId?: string;
      correctsIssueId?: string;
      snapshotId?: string;
      fromPreviewId?: string;
    }) => {
      stop();
      // 触发失败时没有可恢复的运行记录，隐藏「重试获取」。
      lastRunIdRef.current = null;
      setCanRetry(false);
      setError(null);
      setPolling(true);
      try {
        const key = createIdempotencyKey();
        const accepted = await triggerWorkflowRun(workflowId, input, key);
        pollExisting(accepted.runId);
        return accepted.runId;
      } catch (err) {
        setError(describeAdminError(err));
        setPolling(false);
        return null;
      }
    },
    [pollExisting, stop, workflowId],
  );

  /** 达到退避上限 / 超时后，重新用同一个 runId 继续轮询（不会重复触发出刊）。 */
  const retry = useCallback(() => {
    const runId = lastRunIdRef.current;
    if (!runId) return;
    pollExisting(runId);
  }, [pollExisting]);

  return {
    activeRun,
    polling,
    error,
    canRetry,
    triggerAndPoll,
    pollExisting,
    stop,
    retry,
  };
}
