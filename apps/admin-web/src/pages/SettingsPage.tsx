import { useEffect, useMemo, useRef } from 'react';
import type {
  AdminSettingField,
  AdminSettingGroup,
  AdminSettingGroupView,
} from '@contracts';
import { Banner, ErrorState, LoadingState } from '../components/Feedback';
import {
  SettingField,
  type ConflictComparison,
} from '../components/SettingField';
import { useLeaveGuard } from '../hooks/useLeaveGuard';
import { formatDraftValue, useSettingsDraft } from '../hooks/useSettingsDraft';
import { formatFieldValue } from '../utils/format';

/** 服务端没给 groups 时的兜底：按 groupLabel 首次出现顺序切分字段。 */
function fallbackGroups(fields: AdminSettingField[]): AdminSettingGroupView[] {
  const byGroup = new Map<AdminSettingGroup, AdminSettingGroupView>();
  for (const field of fields) {
    const existing = byGroup.get(field.group);
    if (existing) {
      existing.fields.push(field);
      continue;
    }
    byGroup.set(field.group, {
      group: field.group,
      label: field.groupLabel,
      fields: [field],
    });
  }
  return [...byGroup.values()];
}

export function SettingsPage() {
  const draft = useSettingsDraft();
  const { setGuard } = useLeaveGuard();

  // guard 只注册一次，用 ref 读取最新草稿状态，避免每次编辑都重新注册。
  const dirtyCountRef = useRef(draft.dirtyCount);
  dirtyCountRef.current = draft.dirtyCount;

  useEffect(() => {
    setGuard(() =>
      dirtyCountRef.current === 0
        ? true
        : window.confirm('有未保存的配置修改，确定离开当前页面吗？'),
    );
    return () => setGuard(null);
  }, [setGuard]);

  // beforeunload 只负责浏览器级拦截（刷新/关闭标签页）；应用内切页由上面的 guard 处理。
  useEffect(() => {
    if (draft.dirtyCount === 0) return;
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [draft.dirtyCount]);

  const dirtyKeySet = useMemo(
    () => new Set(draft.dirtyKeys),
    [draft.dirtyKeys],
  );

  const handleReload = () => {
    if (
      draft.dirtyCount > 0 &&
      !window.confirm('放弃当前未保存的修改，并重新加载服务器配置？')
    ) {
      return;
    }
    draft.load();
  };

  if (draft.status === 'loading') {
    return <LoadingState text="正在加载运行时配置…" />;
  }
  if (draft.status === 'error') {
    return (
      <ErrorState
        message={draft.loadError ?? '加载运行时配置失败。'}
        onRetry={draft.load}
      />
    );
  }
  if (!draft.server) {
    return <ErrorState message="没有加载到配置数据。" onRetry={draft.load} />;
  }

  const server = draft.server;
  const groups =
    server.groups.length > 0 ? server.groups : fallbackGroups(server.fields);
  const setCount = Object.keys(draft.changes.set).length;
  const resetCount = draft.changes.reset.length;
  const disabled = draft.saving || (draft.conflict?.refreshing ?? false);

  return (
    <div className="settings-page">
      <section className="page-head">
        <div className="page-head-text">
          <h1>运行时配置</h1>
          <p className="hint">
            共 {server.fields.length} 个可在线修改的字段，当前版本{' '}
            <strong>v{server.revision}</strong>。保存只写入后台覆盖项，各进程按
            「生效时机」读取新值。
          </p>
        </div>
        <div className="page-head-actions">
          <button
            type="button"
            className="button secondary"
            onClick={handleReload}
            disabled={draft.saving || draft.dirtyCount === 0}
          >
            放弃修改
          </button>
          <button
            type="button"
            className="button primary"
            onClick={() => void draft.save()}
            disabled={!draft.canSave}
          >
            {draft.saving
              ? '保存中…'
              : draft.dirtyCount > 0
                ? `保存修改（${draft.dirtyCount} 项）`
                : '保存修改'}
          </button>
        </div>
      </section>

      {draft.saveNotice && <Banner tone="success">{draft.saveNotice}</Banner>}

      {draft.conflict && (
        <Banner
          tone="warning"
          actions={
            draft.conflict.refreshError ? (
              <button
                type="button"
                className="button secondary"
                onClick={() => void draft.refreshServer()}
                disabled={draft.conflict.refreshing}
              >
                重试获取最新值
              </button>
            ) : undefined
          }
        >
          <strong>配置版本冲突。</strong>您基于版本 v
          {draft.conflict.expectedRevision} 编辑，服务器当前版本{' '}
          {draft.conflict.currentRevision === null
            ? '未知'
            : `v${draft.conflict.currentRevision}`}
          。
          {draft.conflict.refreshing
            ? '正在获取服务器最新值…'
            : draft.dirtyCount === 0
              ? '服务器最新配置已包含您的修改，无需再次保存。'
              : '草稿已保留，请核对标注「服务器最新值」的字段后重新保存。'}
          {draft.conflict.refreshError && (
            <span className="block">
              获取服务器最新值失败：{draft.conflict.refreshError}
            </span>
          )}
        </Banner>
      )}

      {draft.saveError && (
        <Banner
          tone="error"
          actions={
            <button
              type="button"
              className="button secondary"
              onClick={handleReload}
            >
              重新加载配置
            </button>
          }
        >
          {draft.saveError}
        </Banner>
      )}

      {draft.dirtyCount > 0 && (
        <p className="toolbar-note" role="status">
          未保存修改 {draft.dirtyCount} 项：提交设置 {setCount} 项、恢复继承{' '}
          {resetCount} 项。
          {draft.validationErrorCount > 0 && (
            <span className="field-error"> 请先修正标红的输入。</span>
          )}
        </p>
      )}

      <div className="settings-groups">
        {groups.map((group) => (
          <section
            key={group.group}
            className="settings-group"
            aria-labelledby={`group-${group.group}`}
          >
            <h2 id={`group-${group.group}`} className="group-title">
              {group.label}
            </h2>
            <div className="group-fields">
              {group.fields.map((field) => {
                const entry = draft.entries[field.key];
                if (!entry) return null;
                const dirty = dirtyKeySet.has(field.key);
                const conflict: ConflictComparison | null =
                  dirty && draft.conflict
                    ? {
                        serverValue: `${formatFieldValue(
                          field,
                          field.effectiveValue,
                        )}（${
                          field.source === 'override'
                            ? '后台覆盖'
                            : '继承启动配置'
                        }）`,
                        draftValue: formatDraftValue(field, entry),
                      }
                    : null;
                return (
                  <SettingField
                    key={field.key}
                    field={field}
                    entry={entry}
                    dirty={dirty}
                    disabled={disabled}
                    error={
                      draft.fieldErrors[field.key] ??
                      draft.validationErrors[field.key]
                    }
                    conflict={conflict}
                    onModeChange={(mode) => draft.setMode(field, mode)}
                    onValueChange={(raw) => draft.setRaw(field, raw)}
                  />
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
