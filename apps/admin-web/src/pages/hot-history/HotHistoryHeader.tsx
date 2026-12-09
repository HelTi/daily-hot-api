import { useEffect, useRef, useState } from 'react';
import { PlayCircleOutlined, ReloadOutlined } from '@ant-design/icons';
import { Alert, App, Button, Flex, Popconfirm, Typography } from 'antd';
import type { AdminTaskRun } from '@contracts';
import {
  AdminApiError,
  describeAdminError,
  getTasks,
  triggerTask,
} from '../../api/admin';
import { useRequest } from '../../hooks/useRequest';
import { formatDateTime } from '../../utils/format';

const TASK_KEY = 'hot-data-fetch';
const POLL_INTERVAL_MS = 3000;

function FetchResult({ run }: { run: AdminTaskRun }) {
  const { sourceCount, succeeded, failed } = run.summary ?? {};
  const counts =
    typeof succeeded === 'number' && typeof failed === 'number'
      ? `成功 ${succeeded} 个来源，失败 ${failed} 个来源`
      : undefined;
  const finishedTime = run.finishedAt && formatDateTime(run.finishedAt);

  if (run.status === 'failed') {
    return (
      <Alert
        type="error"
        showIcon
        title="最近一次热点抓取失败"
        description={[run.error, counts, finishedTime]
          .filter(Boolean)
          .join(' · ')}
      />
    );
  }
  if (sourceCount === 0) {
    return <Alert type="warning" showIcon title="没有符合条件的抓取来源" />;
  }

  const hasFailures = typeof failed === 'number' && failed > 0;
  return (
    <Alert
      type={hasFailures ? 'warning' : 'success'}
      showIcon
      title={[
        hasFailures ? '最近一次热点抓取部分成功' : '最近一次热点抓取完成',
        counts,
        finishedTime,
      ]
        .filter(Boolean)
        .join(' · ')}
    />
  );
}

export function HotHistoryHeader({
  refreshing,
  onRefresh,
}: {
  refreshing: boolean;
  onRefresh: () => void;
}) {
  const { message } = App.useApp();
  const { data, error, loading, reload } = useRequest(getTasks);
  const [submitting, setSubmitting] = useState(false);
  const [checkingRun, setCheckingRun] = useState(false);
  const refreshAfterRun = useRef(false);
  const lastRun = data?.tasks.find((task) => task.key === TASK_KEY)?.lastRun;
  const running = lastRun?.status === 'running';
  const tracking = checkingRun || running;

  useEffect(() => {
    if (running) refreshAfterRun.current = true;
    if (!data || loading || error != null) return;
    if (checkingRun) setCheckingRun(false);
    if (!running && refreshAfterRun.current) {
      refreshAfterRun.current = false;
      onRefresh();
    }
  }, [checkingRun, data, error, loading, onRefresh, running]);

  useEffect(() => {
    if (!tracking || loading) return;
    const timer = window.setTimeout(() => void reload(), POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [loading, reload, tracking]);

  const handleTrigger = async () => {
    if (submitting || tracking) return;
    setSubmitting(true);
    try {
      await triggerTask(TASK_KEY);
      refreshAfterRun.current = true;
      setCheckingRun(true);
    } catch (failure) {
      if (failure instanceof AdminApiError && failure.code === 'task_running') {
        message.warning('热点抓取任务正在执行中');
        refreshAfterRun.current = true;
        setCheckingRun(true);
      } else {
        message.error(`抓取提交失败：${describeAdminError(failure)}`);
      }
    } finally {
      void reload();
      setSubmitting(false);
    }
  };

  return (
    <Flex vertical gap={12}>
      <Flex align="center" justify="space-between" gap={8} wrap>
        <Typography.Title level={4} style={{ margin: 0 }}>
          热点历史
        </Typography.Title>
        <Flex align="center" gap={8} wrap>
          <Button
            icon={<ReloadOutlined />}
            loading={refreshing}
            onClick={() => {
              onRefresh();
              void reload();
            }}
          >
            刷新
          </Button>
          <Popconfirm
            title="立即抓取热点？"
            description="将抓取全部已启用且参与历史保存的来源。"
            okText="开始抓取"
            cancelText="取消"
            disabled={submitting || tracking}
            onConfirm={() => void handleTrigger()}
          >
            <Button
              type="primary"
              icon={<PlayCircleOutlined />}
              loading={submitting || tracking}
            >
              {tracking ? '抓取中' : '手动抓取'}
            </Button>
          </Popconfirm>
        </Flex>
      </Flex>

      {error != null && (
        <Alert
          type="warning"
          showIcon
          title="暂时无法查询抓取状态"
          description={describeAdminError(error)}
          action={
            <Button size="small" onClick={() => void reload()}>
              重试
            </Button>
          }
        />
      )}
      {tracking ? (
        <Alert
          type="info"
          showIcon
          title="正在抓取热点，结束后将刷新当前查询结果。"
        />
      ) : (
        lastRun && <FetchResult run={lastRun} />
      )}
    </Flex>
  );
}
