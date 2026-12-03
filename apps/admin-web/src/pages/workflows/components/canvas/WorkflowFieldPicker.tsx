import { useMemo } from 'react';
import { Select, Typography } from 'antd';
import type {
  WorkflowEditorDraft,
  WorkflowEditorLayout,
  WorkflowNodeCapabilityInfo,
} from '@contracts';
import {
  type WorkflowFieldValueType,
  resolveAvailableUpstreamFields,
  validateFieldReference,
} from '../../utils/workflowFieldResolver';

export interface WorkflowFieldPickerProps {
  draft: WorkflowEditorDraft;
  layout: WorkflowEditorLayout | null;
  capabilities: readonly WorkflowNodeCapabilityInfo[];
  targetNodeId: string;
  value?: string | null;
  allowClear?: boolean;
  disabled?: boolean;
  placeholder?: string;
  expectedType?: WorkflowFieldValueType | 'scalar';
  onChange: (nextRef: string | undefined) => void;
}

export function WorkflowFieldPicker({
  draft,
  layout,
  capabilities,
  targetNodeId,
  value,
  allowClear = false,
  disabled = false,
  placeholder = '选择上游输出字段…',
  expectedType,
  onChange,
}: WorkflowFieldPickerProps) {
  const availableFields = useMemo(
    () =>
      resolveAvailableUpstreamFields(draft, layout, capabilities, targetNodeId),
    [capabilities, draft, layout, targetNodeId],
  );

  const validation = useMemo(
    () =>
      validateFieldReference(value, availableFields, {
        allowEmpty: allowClear,
        expectedType,
      }),
    [allowClear, availableFields, expectedType, value],
  );

  const rowFields = useMemo(
    () => availableFields.filter((item) => item.group === 'row'),
    [availableFields],
  );
  const evidenceFields = useMemo(
    () => availableFields.filter((item) => item.group === 'evidence'),
    [availableFields],
  );

  const groupedOptions = useMemo(() => {
    const groups: Array<{
      label: string;
      options: Array<{ value: string; label: string }>;
    }> = [];

    if (rowFields.length > 0) {
      groups.push({
        label: 'AI 提取字段（row.*）',
        options: rowFields.map((item) => ({
          value: item.ref,
          label: item.displayLabel,
        })),
      });
    }

    if (evidenceFields.length > 0) {
      groups.push({
        label: '证据元数据（evidence.*）',
        options: evidenceFields.map((item) => ({
          value: item.ref,
          label: item.displayLabel,
        })),
      });
    }

    // 若当前值已失效但非空，仍保留可见占位选项并配合错误文案提示修复
    const trimmed = typeof value === 'string' ? value.trim() : '';
    if (trimmed && !availableFields.some((item) => item.ref === trimmed)) {
      groups.unshift({
        label: '当前失效引用（需修复）',
        options: [
          {
            value: trimmed,
            label: `${trimmed}（无效或上游已断开）`,
          },
        ],
      });
    }

    return groups;
  }, [availableFields, evidenceFields, rowFields, value]);

  const showError =
    !validation.valid && (Boolean(value?.trim()) || !allowClear);

  return (
    <div className="wf-field-picker">
      <Select
        showSearch
        style={{ width: '100%' }}
        size="small"
        disabled={disabled}
        allowClear={allowClear}
        placeholder={
          availableFields.length === 0 ? '请先连接上游节点…' : placeholder
        }
        value={value?.trim() ? value.trim() : undefined}
        status={showError ? 'error' : undefined}
        optionFilterProp="label"
        options={groupedOptions}
        onChange={(next) => onChange(next)}
      />
      {showError && validation.message ? (
        <Typography.Text
          type="danger"
          style={{ display: 'block', fontSize: 11, marginTop: 3 }}
        >
          {validation.message}
        </Typography.Text>
      ) : null}
    </div>
  );
}
