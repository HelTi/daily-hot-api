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
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hydratedPreviewIdRef = useRef<string | null>(null);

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

  useEffect(() => stop, [stop, workflowId]);

  const pollExistingPreview = useCallback(
    (previewId: string, onTerminal?: () => void) => {
      stop();
      setError(null);
      setTrackedPreviewId(previewId);
      setPolling(true);
      const controller = new AbortController();
      abortRef.current = controller;
      const deadline = Date.now() + 180_000;

      const poll = async () => {
        if (controller.signal.aborted) return;
        try {
          const detail = await getWorkflowPreview(
            workflowId,
            previewId,
            controller.signal,
          );
          if (controller.signal.aborted) return;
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
          setError(describeAdminError(err));
          stop();
          return;
        }

        if (Date.now() >= deadline) {
          setError('试跑等待超时，请稍后刷新查看结果');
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

  return { preview, polling, trackedPreviewId, error, start, stop };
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
  const abortRef = useRef<AbortController | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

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

  useEffect(() => stop, [stop]);

  const pollExisting = useCallback(
    (runId: string) => {
      stop();
      setError(null);
      setPolling(true);
      const controller = new AbortController();
      abortRef.current = controller;
      const deadline = Date.now() + 240_000;

      const poll = async () => {
        if (controller.signal.aborted) return;
        try {
          const detail = await getWorkflowRunDetail(
            workflowId,
            runId,
            controller.signal,
          );
          if (controller.signal.aborted) return;
          setActiveRun(detail);
          if (detail.state === 'success' || detail.state === 'failed') {
            setPolling(false);
            onTerminal?.(detail);
            return;
          }
        } catch (err) {
          if (controller.signal.aborted) return;
          setError(describeAdminError(err));
          setPolling(false);
          return;
        }
        if (Date.now() >= deadline) {
          setError('等待正式执行超时，请稍后刷新运行记录');
          setPolling(false);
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

  return { activeRun, polling, error, triggerAndPoll, pollExisting, stop };
}
