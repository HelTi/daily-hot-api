import { useMemo } from 'react';
import {
  Alert,
  Button,
  Flex,
  Input,
  InputNumber,
  Radio,
  Select,
  Space,
  Switch,
  Tag,
  Typography,
} from 'antd';
import { ArrowDownOutlined, ArrowUpOutlined } from '@ant-design/icons';
import type { AdminSettingField, AdminSettingOption } from '@contracts';
import type {
  DraftEntry,
  DraftMode,
  DraftRaw,
} from '../hooks/useSettingsDraft';
import { formatFieldValue, formatSecretState } from '../utils/format';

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
  const baseline = entry.mode === 'baseline';
  // 密钥字段的真实值不下发到浏览器，只能展示「是否已配置」。
  const effectiveText = field.secret
    ? formatSecretState(field.configured)
    : formatFieldValue(field, field.effectiveValue);
  const baselineText = field.secret
    ? formatSecretState(field.baselineConfigured)
    : formatFieldValue(field, field.baselineValue);

  return (
    <Flex vertical gap={12}>
      <Flex justify="space-between" align="flex-start" gap={12} wrap>
        <div style={{ minWidth: 260, flex: '1 1 320px' }}>
          <Space size={[8, 4]} wrap>
            <Typography.Text strong style={{ fontSize: 15 }}>
              {field.label}
            </Typography.Text>
            <Tag style={{ fontFamily: 'ui-monospace, monospace' }}>
              {field.key}
            </Tag>
            <Tag color={field.source === 'override' ? 'blue' : undefined}>
              来源：
              {field.source === 'override' ? '后台覆盖' : '继承启动配置'}
            </Tag>
            {field.secret && <Tag color="magenta">密钥</Tag>}
            {dirty && <Tag color="gold">未保存</Tag>}
          </Space>
          {field.description && (
            <div style={{ marginTop: 4 }}>
              <Typography.Text type="secondary" style={{ fontSize: 13 }}>
                {field.description}
              </Typography.Text>
            </div>
          )}
        </div>
        <Radio.Group
          value={entry.mode}
          disabled={disabled}
          onChange={(event) => onModeChange(event.target.value as DraftMode)}
        >
          <Radio.Button value="baseline">继承启动配置</Radio.Button>
          <Radio.Button value="override">自定义（后台覆盖）</Radio.Button>
        </Radio.Group>
      </Flex>

      <Flex wrap gap={16} style={{ fontSize: 13 }}>
        <Typography.Text type="secondary">
          当前生效值：
          <Typography.Text strong style={{ fontSize: 13 }}>
            {effectiveText}
          </Typography.Text>
        </Typography.Text>
        <Typography.Text type="secondary">
          启动值：{baselineText}
        </Typography.Text>
        <Typography.Text type="secondary">
          生效时机：{field.appliesOn}
        </Typography.Text>
      </Flex>

      <div>
        {baseline ? (
          <Typography.Text type="secondary">
            保存后使用启动值：
            <Typography.Text strong>{baselineText}</Typography.Text>
            {field.source === 'override' && '（将删除现有覆盖项）'}
          </Typography.Text>
        ) : (
          <OverrideControl
            field={field}
            raw={entry.raw}
            disabled={disabled}
            onChange={onValueChange}
          />
        )}
      </div>

      {conflict && (
        <Alert
          type="warning"
          showIcon
          message="服务器状态与你的草稿不一致"
          description={
            <Space wrap size={16}>
              <span>
                服务器值：
                <Typography.Text strong>{conflict.serverValue}</Typography.Text>
              </span>
              <span>
                你的草稿：
                <Typography.Text strong>{conflict.draftValue}</Typography.Text>
              </span>
            </Space>
          }
        />
      )}

      {error && (
        <Typography.Text type="danger" style={{ fontSize: 13 }}>
          {error}
        </Typography.Text>
      )}
    </Flex>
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
    case 'integer': {
      const numeric =
        typeof raw === 'string' &&
        raw.trim() !== '' &&
        Number.isFinite(Number(raw))
          ? Number(raw)
          : null;
      return (
        <Space wrap align="center">
          <InputNumber
            value={numeric}
            min={field.min}
            max={field.max}
            precision={0}
            step={1}
            disabled={disabled}
            aria-label={field.label}
            onChange={(value) => onChange(value === null ? '' : String(value))}
            style={{ width: 200 }}
          />
          {field.unit && (
            <Typography.Text type="secondary">{field.unit}</Typography.Text>
          )}
          {(field.min !== undefined || field.max !== undefined) && (
            <Typography.Text type="secondary">
              范围 {field.min ?? '—'} ~ {field.max ?? '—'}
            </Typography.Text>
          )}
        </Space>
      );
    }
    case 'boolean':
      return (
        <Space align="center">
          <Switch
            checked={raw === true}
            checkedChildren="开启"
            unCheckedChildren="关闭"
            disabled={disabled}
            onChange={(checked) => onChange(checked)}
          />
          <Typography.Text type="secondary">
            当前草稿：{raw === true ? '开启' : '关闭'}
          </Typography.Text>
        </Space>
      );
    case 'string':
      if (field.secret) {
        return (
          <Flex vertical gap={4} style={{ maxWidth: 480 }}>
            <Input.Password
              value={typeof raw === 'string' ? raw : ''}
              maxLength={field.maxLength}
              disabled={disabled}
              aria-label={field.label}
              autoComplete="new-password"
              spellCheck={false}
              placeholder={
                field.configured
                  ? '已配置，输入新密钥以替换'
                  : `输入 ${field.label}`
              }
              onChange={(event) => onChange(event.target.value)}
            />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              密钥只写不读：保存后只显示「已配置」，不展示原文；需要回到启动配置时选择「继承启动配置」。
            </Typography.Text>
          </Flex>
        );
      }
      return (
        <Flex vertical gap={4} style={{ maxWidth: 560 }}>
          <Input
            value={typeof raw === 'string' ? raw : ''}
            maxLength={field.maxLength}
            disabled={disabled}
            aria-label={field.label}
            inputMode={
              field.format === 'url'
                ? 'url'
                : field.format === 'email' || field.format === 'email-list'
                  ? 'email'
                  : undefined
            }
            placeholder={
              field.format === 'url'
                ? 'https://api.openai.com/v1（留空使用 SDK 默认地址）'
                : field.format === 'smtp-host'
                  ? '例如 smtp.qq.com 或 smtp.gmail.com:587（留空关闭邮件推送）'
                  : field.format === 'email'
                    ? '例如 sender@example.com（留空关闭邮件推送）'
                    : field.format === 'email-list'
                      ? '例如 admin@example.com（多个邮箱用英文逗号分隔，留空关闭邮件推送）'
                      : field.allowEmpty
                        ? '留空表示使用默认值'
                        : undefined
            }
            onChange={(event) => onChange(event.target.value)}
          />
          <Typography.Text type="secondary" style={{ fontSize: 12 }}>
            {field.maxLength !== undefined
              ? `最多 ${field.maxLength} 个字符`
              : ''}
            {field.allowEmpty && '；留空表示使用默认值'}
          </Typography.Text>
        </Flex>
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
      return (
        <Typography.Text type="secondary">
          该类型暂不支持在线编辑。
        </Typography.Text>
      );
  }
}

interface ListControlProps {
  field: AdminSettingField;
  value: string[];
  disabled: boolean;
  onChange: (raw: DraftRaw) => void;
}

function ListControl({ field, value, disabled, onChange }: ListControlProps) {
  const options: AdminSettingOption[] = field.options ?? [];
  const optionMap = useMemo(
    () => new Map(options.map((option) => [option.value, option.label])),
    [options],
  );
  const selected = new Set(value);
  const available = options.filter((option) => !selected.has(option.value));
  const labelOf = (item: string) => optionMap.get(item) ?? item;

  const remove = (item: string) => {
    onChange(value.filter((current) => current !== item));
  };

  const add = (item: string) => {
    if (!value.includes(item)) onChange([...value, item]);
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
      <Input
        value={value.join(',')}
        disabled={disabled}
        placeholder="用英文逗号分隔"
        aria-label={field.label}
        onChange={(event) =>
          onChange(
            event.target.value
              .split(',')
              .map((item) => item.trim())
              .filter(Boolean),
          )
        }
        style={{ maxWidth: 480 }}
      />
    );
  }

  if (!field.ordered) {
    return (
      <Flex vertical gap={4} style={{ maxWidth: 720 }}>
        <Select<string[]>
          mode="multiple"
          showSearch
          allowClear
          optionFilterProp="label"
          value={value}
          disabled={disabled}
          placeholder="搜索并选择"
          aria-label={field.label}
          options={options.map((option) => ({
            value: option.value,
            label: option.label,
          }))}
          onChange={(next) => onChange(next)}
          style={{ width: '100%' }}
        />
        {value.length === 0 && !field.allowEmpty && (
          <Typography.Text type="danger" style={{ fontSize: 12 }}>
            至少需要选择一项
          </Typography.Text>
        )}
      </Flex>
    );
  }

  return (
    <Flex vertical gap={8} style={{ maxWidth: 820 }}>
      {value.length === 0 ? (
        <Typography.Text
          type={field.allowEmpty ? 'secondary' : 'danger'}
          style={{ fontSize: 13 }}
        >
          {field.allowEmpty ? '未选择任何项' : '至少需要选择一项'}
        </Typography.Text>
      ) : (
        <Flex wrap gap={8}>
          {value.map((item, index) => (
            <Tag
              key={item}
              closable={!disabled}
              onClose={(event) => {
                event.preventDefault();
                remove(item);
              }}
              style={{ margin: 0, padding: '2px 4px 2px 8px' }}
            >
              <Space size={2}>
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  {index + 1}
                </Typography.Text>
                <span>{labelOf(item)}</span>
                <Button
                  type="text"
                  size="small"
                  icon={<ArrowUpOutlined />}
                  disabled={disabled || index === 0}
                  aria-label={`上移 ${labelOf(item)}`}
                  onClick={() => move(index, -1)}
                  style={{ width: 20, minWidth: 20, height: 20 }}
                />
                <Button
                  type="text"
                  size="small"
                  icon={<ArrowDownOutlined />}
                  disabled={disabled || index === value.length - 1}
                  aria-label={`下移 ${labelOf(item)}`}
                  onClick={() => move(index, 1)}
                  style={{ width: 20, minWidth: 20, height: 20 }}
                />
              </Space>
            </Tag>
          ))}
        </Flex>
      )}
      <Space wrap align="center">
        <Select<string>
          showSearch
          value={undefined}
          optionFilterProp="label"
          placeholder="搜索并添加…"
          disabled={disabled || available.length === 0}
          aria-label={`添加${field.label}`}
          options={available.map((option) => ({
            value: option.value,
            label: option.label,
          }))}
          onChange={(next) => add(next)}
          style={{ width: 260 }}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          顺序即生效顺序，可用 ↑ / ↓ 调整
        </Typography.Text>
      </Space>
    </Flex>
  );
}
