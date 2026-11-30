import { useEffect, useRef, useState } from 'react';
import type { AdminTaskRun } from '@contracts';
import { getTaskRuns, syncXPostAccount } from '../../api/admin';
import { actionError, failureText } from './AccountDisplay';

type SyncRun =
  | { accountId: string; phase: 'submitting' }
  | { accountId: string; phase: 'running'; runId: string }
  | {
      accountId: string;
      phase: 'finished';
      type: 'success' | 'warning' | 'error';
      text: string;
    };

function outcome(run: AdminTaskRun): {
  type: 'success' | 'warning' | 'error';
  text: string;
} {
  const summary = run.summary;
  const inserted = typeof summary?.inserted === 'number' ? summary.inserted : 0;
  if (run.status === 'failed') {
    const reason = summary?.stopReason;
    return {
      type: 'error',
      text:
        typeof reason === 'string'
          ? failureText(reason)
          : (run.error ?? '同步失败，请查看执行记录'),
    };
  }
  if (summary?.skipped === 1) {
    return { type: 'warning', text: '账号状态已变化，本轮跳过同步' };
  }
  if (summary?.continued === 1) {
    return {
      type: 'warning',
      text: `已归档 ${inserted} 条新帖，其余帖子将在后续扫描继续同步`,
    };
  }
  return {
    type: 'success',
    text:
      inserted > 0 ? `同步完成，新增 ${inserted} 条帖子` : '同步完成，暂无新帖',
  };
}

export function useAccountSync(onChange: () => void) {
  const [run, setRun] = useState<SyncRun>();
  const inFlight = useRef(false);
  const busy = run?.phase === 'submitting' || run?.phase === 'running';

  async function start(accountId: string) {
    if (inFlight.current) return;
    inFlight.current = true;
    setRun({ accountId, phase: 'submitting' });
    try {
      const result = await syncXPostAccount(accountId);
      setRun({ accountId, phase: 'running', runId: result.runId });
    } catch (error) {
      inFlight.current = false;
      setRun({
        accountId,
        phase: 'finished',
        type: 'error',
        text: actionError(error),
      });
      onChange();
    }
  }

  useEffect(() => {
    if (run?.phase !== 'running') return;
    let disposed = false;
    const deadline = Date.now() + 120_000;
    let timer: ReturnType<typeof setTimeout>;
    const finish = (type: 'success' | 'warning' | 'error', text: string) => {
      inFlight.current = false;
      setRun({ accountId: run.accountId, phase: 'finished', type, text });
      onChange();
    };
    const poll = async () => {
      try {
        const response = await getTaskRuns({
          taskKey: 'x-posts-sync',
          limit: 20,
        });
        if (disposed) return;
        const match = response.items.find((item) => item.id === run.runId);
        if (match && match.status !== 'running') {
          const result = outcome(match);
          finish(result.type, result.text);
          return;
        }
      } catch {
        // 暂时读不到任务记录时保持等待，统一在到期后提示。
      }
      if (disposed) return;
      if (Date.now() >= deadline) {
        finish('warning', '暂时无法确认同步结果，请查看执行记录');
        return;
      }
      timer = setTimeout(() => void poll(), 2500);
    };
    timer = setTimeout(() => void poll(), 750);
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [run, onChange]);

  return { run, busy, start, dismiss: () => setRun(undefined) };
}

export type AccountSync = ReturnType<typeof useAccountSync>;
