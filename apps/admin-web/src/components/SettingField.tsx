import { useMemo, useState } from 'react';
import type { AdminSettingField, AdminSettingOption } from '@contracts';
import type {
  DraftEntry,
  DraftMode,
  DraftRaw,
} from '../hooks/useSettingsDraft';
import { formatFieldValue } from '../utils/format';

/**
 * 单行设置编辑器。
 *
 * 每行必须让管理员显式选择「继承启动配置」还是「自定义」：只改值不表态会出现
 * 「值等于启动值但到底算不算覆盖」的歧义，所以模式与值分开记录，由父级
 * 草稿决定提交 set 还是 reset。
 */

export interface ConflictComparison {
  serverValue: string;
  draftValue: string;
}

interface SettingFieldProps {
  field: AdminSettingField;
  entry: DraftEntry;
  dirty: boolean;
  disabled: boolean;
  error?: string;
  conflict: ConflictComparison | null;
  onModeChange: (mode: DraftMode) => void;
  onValueChange: (raw: DraftRaw) => void;
}

export function SettingField({
  field,
  entry,
  dirty,
  disabled,
  error,
  conflict,
  onModeChange,
  onValueChange,
}: SettingFieldProps) {
  const mode = entry.mode;
  const overrideDisabled = disabled;

  return (
    <article
      className={`setting-row${dirty ? ' dirty' : ''}${error ? ' has-error' : ''}`}
      aria-labelledby={`setting-${field.key}-label`}
    >
      <header className="setting-head">
        <div className="setting-title">
          <h3 id={`setting-${field.key}-label`} className="setting-label">
            {field.label}
          </h3>
          <code className="setting-key">{field.key}</code>
        </div>
        <div className="setting-badges">
          {dirty && <span className="badge draft">未保存</span>}
          <span className={`badge source ${field.source}`}>
            {field.source === 'override' ? '后台覆盖' : '继承启动配置'}
          </span>
        </div>
      </header>

      {field.description && <p className="setting-desc">{field.description}</p>}

      <dl className="setting-meta">
        <div className="setting-meta-item">
          <dt>当前生效值</dt>
          <dd>{formatFieldValue(field, field.effectiveValue)}</dd>
        </div>
        <div className="setting-meta-item">
          <dt>启动值</dt>
          <dd>{formatFieldValue(field, field.baselineValue)}</dd>
        </div>
        <div className="setting-meta-item wide">
          <dt>生效时机</dt>
          <dd>{field.appliesOn}</dd>
        </div>
      </dl>

      <div
        className="mode-switch"
        role="radiogroup"
        aria-label={`${field.label} 的取值方式`}
      >
        <label
          className={`mode-option${mode === 'baseline' ? ' selected' : ''}`}
        >
          <input
            type="radio"
            name={`setting-mode-${field.key}`}
            value="baseline"
            checked={mode === 'baseline'}
            disabled={disabled}
            onChange={() => onModeChange('baseline')}
          />
          <span>继承启动配置</span>
        </label>
        <label
          className={`mode-option${mode === 'override' ? ' selected' : ''}`}
        >
          <input
            type="radio"
            name={`setting-mode-${field.key}`}
            value="override"
            checked={mode === 'override'}
            disabled={disabled}
            onChange={() => onModeChange('override')}
          />
          <span>自定义（后台覆盖）</span>
        </label>
      </div>

      <div className="setting-control">
        {mode === 'baseline' ? (
          <p className="control-note">
            保存后使用启动值：
            <strong>{formatFieldValue(field, field.baselineValue)}</strong>
            {field.source === 'override' && '（将删除现有覆盖项）'}
          </p>
        ) : (
          <OverrideControl
            field={field}
            raw={entry.raw}
            disabled={overrideDisabled}
            onChange={onValueChange}
          />
        )}
      </div>

      {conflict && (
        <div className="conflict-compare" role="note">
          <span className="conflict-label">服务器值</span>
          <span>{conflict.serverValue}</span>
          <span className="conflict-label">你的草稿</span>
          <span>{conflict.draftValue}</span>
        </div>
      )}

      {error && (
        <p className="field-error" role="alert">
          {error}
        </p>
      )}
    </article>
  );
}

interface OverrideControlProps {
  field: AdminSettingField;
  raw: DraftRaw;
  disabled: boolean;
  onChange: (raw: DraftRaw) => void;
}

function OverrideControl({
  field,
  raw,
  disabled,
  onChange,
}: OverrideControlProps) {
  switch (field.type) {
    case 'integer':
      return (
        <div className="input-with-unit">
          <input
            className="input"
            type="number"
            inputMode="numeric"
            step={1}
            min={field.min}
            max={field.max}
            value={typeof raw === 'string' ? raw : ''}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
            aria-label={field.label}
          />
          {field.unit && <span className="unit">{field.unit}</span>}
          {(field.min !== undefined || field.max !== undefined) && (
            <span className="control-hint">
              范围 {field.min ?? '—'} ~ {field.max ?? '—'}
            </span>
          )}
        </div>
      );
    case 'boolean':
      return (
        <label className="toggle">
          <input
            type="checkbox"
            checked={raw === true}
            disabled={disabled}
            onChange={(event) => onChange(event.target.checked)}
          />
          <span>{raw === true ? '开启' : '关闭'}</span>
        </label>
      );
    case 'string':
      return (
        <div className="text-control">
          <input
            className="input"
            type="text"
            value={typeof raw === 'string' ? raw : ''}
            maxLength={field.maxLength}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
            aria-label={field.label}
          />
          {field.maxLength !== undefined && (
            <span className="control-hint">最多 {field.maxLength} 个字符</span>
          )}
        </div>
      );
    case 'list':
      return (
        <ListControl
          field={field}
          value={Array.isArray(raw) ? raw : []}
          disabled={disabled}
          onChange={onChange}
        />
      );
    default:
      return <p className="control-note">该类型暂不支持在线编辑。</p>;
  }
}

interface ListControlProps {
  field: AdminSettingField;
  value: string[];
  disabled: boolean;
  onChange: (raw: DraftRaw) => void;
}

function ListControl({ field, value, disabled, onChange }: ListControlProps) {
  const [search, setSearch] = useState('');

  const options: AdminSettingOption[] = field.options ?? [];
  const optionMap = useMemo(
    () => new Map(options.map((option) => [option.value, option.label])),
    [options],
  );

  const filteredOptions = useMemo(() => {
    const keyword = search.trim().toLowerCase();
    if (!keyword) return options;
    return options.filter(
      (option) =>
        option.label.toLowerCase().includes(keyword) ||
        option.value.toLowerCase().includes(keyword),
    );
  }, [options, search]);

  const labelOf = (item: string) => optionMap.get(item) ?? item;

  const toggle = (optionValue: string, checked: boolean) => {
    if (checked) {
      if (value.includes(optionValue)) return;
      onChange([...value, optionValue]);
      return;
    }
    onChange(value.filter((item) => item !== optionValue));
  };

  const move = (index: number, offset: number) => {
    const target = index + offset;
    if (target < 0 || target >= value.length) return;
    const next = [...value];
    const [item] = next.splice(index, 1);
    if (item === undefined) return;
    next.splice(target, 0, item);
    onChange(next);
  };

  // 契约保证列表字段带 options；没有时退化成一个逗号分隔输入框，至少不丢功能。
  if (options.length === 0) {
    return (
      <div className="text-control">
        <input
          className="input"
          type="text"
          value={value.join(',')}
          disabled={disabled}
          placeholder="用英文逗号分隔"
          onChange={(event) =>
            onChange(
              event.target.value
                .split(',')
                .map((item) => item.trim())
                .filter(Boolean),
            )
          }
          aria-label={field.label}
        />
      </div>
    );
  }

  return (
    <div className="list-control">
      <div className="selected-block">
        <span className="control-label">
          已选{field.ordered ? '（顺序即生效顺序）' : ''}
        </span>
        {value.length === 0 ? (
          <p className="control-hint">
            {field.allowEmpty ? '未选择任何项' : '至少需要选择一项'}
          </p>
        ) : (
          <ul className="selected-list">
            {value.map((item, index) => (
              <li key={item} className="selected-item">
                {field.ordered && (
                  <span className="selected-index">{index + 1}</span>
                )}
                <span className="selected-label">{labelOf(item)}</span>
                {field.ordered && (
                  <span className="move-buttons">
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`上移 ${labelOf(item)}`}
                      disabled={disabled || index === 0}
                      onClick={() => move(index, -1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={`下移 ${labelOf(item)}`}
                      disabled={disabled || index === value.length - 1}
                      onClick={() => move(index, 1)}
                    >
                      ↓
                    </button>
                  </span>
                )}
                <button
                  type="button"
                  className="icon-button danger"
                  aria-label={`移除 ${labelOf(item)}`}
                  disabled={disabled}
                  onClick={() => toggle(item, false)}
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="available-block">
        <span className="control-label">可选值</span>
        <input
          className="input compact"
          type="search"
          value={search}
          disabled={disabled}
          placeholder="搜索可选值…"
          aria-label={`搜索${field.label}的可选值`}
          onChange={(event) => setSearch(event.target.value)}
        />
        <div className="option-grid">
          {filteredOptions.length === 0 ? (
            <p className="control-hint">没有匹配的可选值。</p>
          ) : (
            filteredOptions.map((option) => (
              <label
                key={option.value}
                className={`option-chip${
                  value.includes(option.value) ? ' checked' : ''
                }`}
              >
                <input
                  type="checkbox"
                  checked={value.includes(option.value)}
                  disabled={disabled}
                  onChange={(event) =>
                    toggle(option.value, event.target.checked)
                  }
                />
                <span>{option.label}</span>
              </label>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
