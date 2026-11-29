import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AdminHistoryItem, AdminSettingsResponse } from '@contracts';
import {
  AdminApiError,
  describeAdminError,
  getHistory,
  getSettings,
  updateSettings,
} from '../api/admin';
import { Banner, ErrorState, LoadingState } from '../components/Feedback';
import { formatDateTime } from '../utils/format';

const HISTORY_LIMIT = 20;

interface HistoryData {
  items: AdminHistoryItem[];
  settings: AdminSettingsResponse;
}

function sortByRevisionDesc(items: AdminHistoryItem[]): AdminHistoryItem[] {
  return [...items].sort((left, right) => right.revision - left.revision);
}

async function fetchHistoryData(): Promise<HistoryData> {
  const [history, settings] = await Promise.all([
    getHistory(HISTORY_LIMIT),
    getSettings(),
  ]);
  return { items: sortByRevisionDesc(history.items), settings };
}

export function HistoryPage() {
  const [items, setItems] = useState<AdminHistoryItem[]>([]);
  const [settings, setSettings] = useState<AdminSettingsResponse | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(
    'loading',
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [restoringKey, setRestoringKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const applyData = useCallback((data: HistoryData) => {
    setItems(data.items);
    setSettings(data.settings);
  }, []);

  const load = useCallback(async () => {
    setStatus('loading');
    setLoadError(null);
    try {
      applyData(await fetchHistoryData());
      setStatus('ready');
    } catch (error) {
      setLoadError(describeAdminError(error));
      setStatus('error');
    }
  }, [applyData]);

  useEffect(() => {
    void load();
  }, [load]);

  const refreshSilently = useCallback(async () => {
    applyData(await fetchHistoryData());
  }, [applyData]);

  const handleRefresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    setActionError(null);
    void (async () => {
      try {
        await refreshSilently();
      } catch (error) {
        setActionError(`刷新失败：${describeAdminError(error)}`);
      } finally {
        setRefreshing(false);
      }
    })();
  };

  const labelByKey = useMemo(
    () =>
      new Map(
        (settings?.fields ?? []).map((field) => [field.key, field.label]),
      ),
    [settings],
  );
  const labelOf = (key: string) => labelByKey.get(key) ?? key;

  // 只有当前仍处于后台覆盖的键才提供「恢复继承」；已继承的键再 reset 没有意义。
  const overriddenKeys = useMemo(
    () =>
      new Set(
        (settings?.fields ?? [])
          .filter((field) => field.source === 'override')
          .map((field) => field.key),
      ),
    [settings],
  );

  const handleRestore = (key: string) => {
    if (!settings || restoringKey !== null) return;
    const label = labelOf(key);
    setActionError(null);
    setNotice(null);
    setRestoringKey(key);
    const baseRevision = settings.revision;
    void (async () => {
      try {
        const updated = await updateSettings({
          baseRevision,
          reset: [key],
        });
        setSettings(updated);
        setNotice(
          `已将「${label}」恢复为继承启动配置，当前版本 v${updated.revision}。`,
        );
        const history = await getHistory(HISTORY_LIMIT);
        setItems(sortByRevisionDesc(history.items));
      } catch (error) {
        if (error instanceof AdminApiError && error.status === 409) {
          setActionError(
            `恢复失败：配置已被其他管理员修改（您基于版本 v${baseRevision}，服务器当前版本 ${
              error.currentRevision === undefined
                ? '未知'
                : `v${error.currentRevision}`
            }）。正在重新加载最新配置，请确认后重试。`,
          );
          try {
            await refreshSilently();
          } catch (refreshError) {
            setActionError(
              `恢复失败：版本冲突，且重新加载最新配置失败：${describeAdminError(
                refreshError,
              )}`,
            );
          }
        } else {
          setActionError(`恢复失败：${describeAdminError(error)}`);
        }
      } finally {
        setRestoringKey(null);
      }
    })();
  };

  if (status === 'loading') {
    return <LoadingState text="正在加载变更记录…" />;
  }
  if (status === 'error') {
    return (
      <ErrorState
        message={loadError ?? '加载变更记录失败。'}
        onRetry={() => void load()}
      />
    );
  }

  return (
    <div className="history-page">
      <section className="page-head">
        <div className="page-head-text">
          <h1>变更记录</h1>
          <p className="hint">
            最近 {HISTORY_LIMIT} 次配置变更，按版本倒序。服务器当前版本{' '}
            <strong>
              {settings === null ? '未知' : `v${settings.revision}`}
            </strong>
            。「恢复继承」会以当前版本为基准提交，可能因他人修改而冲突。
          </p>
        </div>
        <div className="page-head-actions">
          <button
            type="button"
            className="button secondary"
            onClick={handleRefresh}
            disabled={refreshing}
          >
            {refreshing ? '刷新中…' : '刷新'}
          </button>
        </div>
      </section>

      {notice && <Banner tone="success">{notice}</Banner>}
      {actionError && (
        <Banner
          tone="error"
          actions={
            <button
              type="button"
              className="button secondary"
              onClick={handleRefresh}
              disabled={refreshing}
            >
              重新加载
            </button>
          }
        >
          {actionError}
        </Banner>
      )}

      {items.length === 0 ? (
        <div className="empty-state">
          <p>暂无变更记录。提交过一次配置修改后，这里会按版本列出历史。</p>
        </div>
      ) : (
        <ol className="history-list">
          {items.map((item) => (
            <li key={item.revision} className="history-card">
              <header className="history-head">
                <span className="history-revision">版本 v{item.revision}</span>
                <time className="history-time" dateTime={item.at}>
                  {formatDateTime(item.at)}
                </time>
                <span className="history-actor">操作人：{item.actor}</span>
              </header>

              {item.setKeys.length === 0 && item.resetKeys.length === 0 ? (
                <p className="hint">该版本没有字段变更。</p>
              ) : (
                <div className="history-keys">
                  {item.setKeys.length > 0 && (
                    <div className="key-group">
                      <span className="key-group-title">设置</span>
                      <ul className="chips">
                        {item.setKeys.map((key) => (
                          <li key={key} className="chip">
                            <span>{labelOf(key)}</span>
                            <code className="chip-key">{key}</code>
                            {overriddenKeys.has(key) && (
                              <button
                                type="button"
                                className="chip-action"
                                disabled={restoringKey !== null}
                                onClick={() => handleRestore(key)}
                              >
                                {restoringKey === key ? '恢复中…' : '恢复继承'}
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {item.resetKeys.length > 0 && (
                    <div className="key-group">
                      <span className="key-group-title">恢复继承</span>
                      <ul className="chips">
                        {item.resetKeys.map((key) => (
                          <li key={key} className="chip muted">
                            {labelOf(key)}
                            <code className="chip-key">{key}</code>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
