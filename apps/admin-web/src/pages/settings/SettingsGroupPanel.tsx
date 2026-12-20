import type { ReactNode } from 'react';
import { Button, Divider, Space, Typography } from 'antd';
import { SaveOutlined } from '@ant-design/icons';
import type { AdminSettingField, AdminSettingGroupView } from '@contracts';
import {
  SettingField,
  type ConflictComparison,
} from '../../components/SettingField';
import {
  formatDraftValue,
  type ConflictState,
  type DraftEntry,
  type DraftMode,
  type DraftRaw,
} from '../../hooks/useSettingsDraft';
import { formatFieldValue, formatSecretState } from '../../utils/format';

/**
 * 设置页的一个分组标签页。
 *
 * 每个分组独立保存：底部操作栏只提交本页字段，并把本页的未保存数量反馈给
 * 标签页徽标。正文沿用 SettingField 的「模式 + 值」编辑方式，不在这里重复
 * 校验逻辑。
 */

export interface SettingsGroupPanelProps {
  group: AdminSettingGroupView;
  entries: Record<string, DraftEntry>;
  dirtyKeys: Set<string>;
  validationErrors: Record<string, string>;
  fieldErrors: Record<string, string>;
  conflict: ConflictState | null;
  /** 有任一保存请求在途时禁用所有操作，避免 revision 竞争。 */
  disabled: boolean;
  /** 本分组是否正在保存。 */
  saving: boolean;
  /** 分组底部额外操作区（扩展槽位）。 */
  bodyExtra?: ReactNode;
  onSave: () => void;
  onDiscard: () => void;
  onModeChange: (field: AdminSettingField, mode: DraftMode) => void;
  onValueChange: (field: AdminSettingField, raw: DraftRaw) => void;
}

/** 构造存在版本冲突时的草稿对比信息，供分组面板复用。 */
export function buildSettingConflictComparison(
  field: AdminSettingField,
  entry: DraftEntry,
  dirty: boolean,
  conflict: ConflictState | null,
): ConflictComparison | null {
  if (!dirty || !conflict) return null;
  return {
    serverValue: `${
      field.secret
        ? formatSecretState(field.configured)
        : formatFieldValue(field, field.effectiveValue)
    }（${field.source === 'override' ? '后台覆盖' : '继承启动配置'}）`,
    draftValue: formatDraftValue(field, entry),
  };
}

export function SettingsGroupPanel({
  group,
  entries,
  dirtyKeys,
  validationErrors,
  fieldErrors,
  conflict,
  disabled,
  saving,
  bodyExtra,
  onSave,
  onDiscard,
  onModeChange,
  onValueChange,
}: SettingsGroupPanelProps) {
  const dirtyCount = group.fields.filter((field) =>
    dirtyKeys.has(field.key),
  ).length;
  const errorCount = group.fields.filter(
    (field) => validationErrors[field.key],
  ).length;
  const canSave = dirtyCount > 0 && errorCount === 0 && !disabled && !saving;

  return (
    <div className="settings-group-panel">
      <div className="settings-group-body">
        {group.description && (
          <Typography.Paragraph
            type="secondary"
            className="settings-group-description"
          >
            {group.description}
          </Typography.Paragraph>
        )}
        {group.fields.map((field, index) => {
          const entry = entries[field.key];
          if (!entry) return null;
          const dirty = dirtyKeys.has(field.key);
          const comparison = buildSettingConflictComparison(
            field,
            entry,
            dirty,
            conflict,
          );
          return (
            <div key={field.key} className="settings-field-row">
              {index > 0 && <Divider className="settings-field-divider" />}
              <SettingField
                field={field}
                entry={entry}
                dirty={dirty}
                disabled={disabled || saving}
                error={fieldErrors[field.key] ?? validationErrors[field.key]}
                conflict={comparison}
                onModeChange={(mode) => onModeChange(field, mode)}
                onValueChange={(raw) => onValueChange(field, raw)}
              />
            </div>
          );
        })}
        {bodyExtra}
      </div>
      <div className="settings-group-footer">
        <Space size={[16, 4]} wrap align="center">
          <Typography.Text type={dirtyCount > 0 ? undefined : 'secondary'}>
            {dirtyCount > 0
              ? `本页有 ${dirtyCount} 项未保存修改`
              : '本页没有未保存的修改'}
          </Typography.Text>
          {errorCount > 0 && (
            <Typography.Text type="danger">
              有 {errorCount} 项输入未通过校验，修正后才能保存
            </Typography.Text>
          )}
          {!saving && errorCount === 0 && dirtyCount > 0 && (
            <Typography.Text type="secondary">
              保存只提交本页字段，其他分组未保存的草稿会保留
            </Typography.Text>
          )}
        </Space>
        <Space wrap>
          <Button onClick={onDiscard} disabled={disabled || dirtyCount === 0}>
            放弃本页修改
          </Button>
          <Button
            type="primary"
            icon={<SaveOutlined />}
            loading={saving}
            disabled={!canSave}
            onClick={onSave}
          >
            保存本页修改{dirtyCount > 0 ? `（${dirtyCount}）` : ''}
          </Button>
        </Space>
      </div>
    </div>
  );
}
