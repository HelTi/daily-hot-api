import { Flex, Input, InputNumber, Radio, Space, Tag, Typography } from 'antd';
import type { AdminDeploymentField } from '@contracts';
import type {
  DeploymentDraftEntry,
  DeploymentMode,
} from '../hooks/useDeploymentDraft';

/**
 * 部署配置的单行编辑器。
 *
 * 每行显式选择「继承启动配置」还是「自定义（重启后生效）」：继承表示删除该键
 * 的文件覆盖，自定义表示写入覆盖。secret 字段（连接串 / 密码）只写不读，输入框
 * 永远不回显真实值，只展示「已配置 / 未配置」与脱敏预览。
 */

export interface DeploymentFieldProps {
  field: AdminDeploymentField;
  entry: DeploymentDraftEntry;
  dirty: boolean;
  disabled: boolean;
  /** 文件覆盖与当前进程生效值不一致时为 true：标签展示「待重启生效」。 */
  pendingRestart: boolean;
  error?: string;
  onModeChange: (mode: DeploymentMode) => void;
  onValueChange: (raw: string) => void;
}

/** 当前进程生效值的展示文本；敏感字段只展示是否已配置。 */
function currentValueText(field: AdminDeploymentField): string {
  if (!field.secret) return field.currentPreview || '—';
  const state = field.currentConfigured ? '已配置' : '未配置';
  return field.currentPreview ? `${state}（${field.currentPreview}）` : state;
}

function baselineValueText(field: AdminDeploymentField): string {
  if (!field.secret) return field.baselinePreview || '—';
  const state = field.baselineConfigured ? '已配置' : '未配置';
  return field.baselinePreview ? `${state}（${field.baselinePreview}）` : state;
}

/** 启动层文件里覆盖值的展示文本；敏感字段不回显真实值。 */
function overrideValueText(field: AdminDeploymentField): string {
  if (!field.secret) return field.overridePreview || '—';
  if (field.overrideConfigured === false) return '显式空值（无密码）';
  return field.overridePreview
    ? `已配置（${field.overridePreview}）`
    : '已配置（值已脱敏）';
}

function secretPlaceholder(field: AdminDeploymentField): string {
  if (field.key === 'MONGODB_URI') {
    if (field.overridden) return '已配置，输入新连接串以替换';
    if (field.currentConfigured) {
      return '当前使用启动配置中的连接串，输入新连接串以覆盖';
    }
    return 'mongodb:// 或 mongodb+srv:// 连接串';
  }
  if (field.overridden) {
    return field.overrideConfigured
      ? '已配置，输入新密码以替换'
      : '当前覆盖为显式无密码，输入密码以设置';
  }
  if (field.currentConfigured) {
    return '当前使用启动配置中的密码，输入新密码以覆盖';
  }
  return '填写 Redis 密码';
}

/** 自定义模式下输入框下方的说明：讲清留空/覆盖/空密码的含义。 */
function customHint(field: AdminDeploymentField): string {
  switch (field.key) {
    case 'MONGODB_URI':
      return field.overridden
        ? '只写不读，保存后只显示脱敏预览；留空保存会保留现有文件覆盖。'
        : '只写不读，保存后只显示脱敏预览；修改前请确认新地址可连接。';
    case 'REDIS_HOST':
      return `只填主机名或 IP，不要包含协议、端口或路径；最多 ${
        field.maxLength ?? 255
      } 个字符。`;
    case 'REDIS_PORT':
      return `必须是 ${field.min ?? 1}–${
        field.max ?? 65535
      } 之间的整数；重启后生效。`;
    case 'REDIS_PASSWORD':
      return field.overrideConfigured
        ? '留空会保留当前目标的密码。更换地址或端口时，请填写新目标的密码或选择「无密码」。'
        : '填写新目标使用的密码。启动配置中的密码仅用于启动配置的地址和端口。';
    default:
      return '';
  }
}

function CustomControl({
  field,
  raw,
  disabled,
  onChange,
}: {
  field: AdminDeploymentField;
  raw: string;
  disabled: boolean;
  onChange: (raw: string) => void;
}) {
  if (field.key === 'REDIS_PORT') {
    const numeric = raw.trim() === '' ? null : Number(raw);
    const portValue =
      numeric !== null && Number.isFinite(numeric) ? numeric : null;
    return (
      <Space wrap align="center">
        <InputNumber
          aria-label={field.label}
          value={portValue}
          min={field.min}
          max={field.max}
          precision={0}
          step={1}
          disabled={disabled}
          onChange={(value) => onChange(value === null ? '' : String(value))}
          style={{ width: 200 }}
        />
        <Typography.Text type="secondary" style={{ fontSize: 12 }}>
          范围 {field.min ?? '—'}–{field.max ?? '—'}
        </Typography.Text>
      </Space>
    );
  }

  if (field.secret) {
    return (
      <Input.Password
        value={raw}
        maxLength={field.maxLength}
        disabled={disabled}
        aria-label={field.label}
        autoComplete="new-password"
        spellCheck={false}
        placeholder={secretPlaceholder(field)}
        onChange={(event) => onChange(event.target.value)}
      />
    );
  }

  return (
    <Input
      value={raw}
      maxLength={field.maxLength}
      disabled={disabled}
      aria-label={field.label}
      spellCheck={false}
      placeholder={
        field.overridden
          ? `已覆盖：${field.overridePreview}`
          : `当前值：${field.currentPreview}`
      }
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

export function DeploymentField({
  field,
  entry,
  dirty,
  disabled,
  pendingRestart,
  error,
  onModeChange,
  onValueChange,
}: DeploymentFieldProps) {
  const custom = entry.mode === 'custom';

  return (
    <Flex vertical gap={12}>
      <Flex justify="space-between" align="flex-start" gap={12} wrap>
        <div className="deployment-field-heading">
          <Space size={[8, 4]} wrap>
            <Typography.Text strong style={{ fontSize: 15 }}>
              {field.label}
            </Typography.Text>
            <Tag className="deployment-key-tag">{field.key}</Tag>
            {field.secret && <Tag color="magenta">敏感</Tag>}
            {field.overridden ? (
              <Tag color="blue">
                {pendingRestart ? '待重启生效（文件覆盖）' : '文件覆盖'}
              </Tag>
            ) : (
              <Tag>继承启动配置</Tag>
            )}
            {dirty && <Tag color="gold">未保存</Tag>}
          </Space>
        </div>
        <Radio.Group
          value={entry.mode}
          disabled={disabled}
          onChange={(event) =>
            onModeChange(event.target.value as DeploymentMode)
          }
        >
          <Radio.Button value="inherit">继承启动配置</Radio.Button>
          <Radio.Button value="custom">自定义（重启后生效）</Radio.Button>
          {field.key === 'REDIS_PASSWORD' && (
            <Radio.Button value="no-password">无密码</Radio.Button>
          )}
        </Radio.Group>
      </Flex>

      <Flex wrap gap={16} className="deployment-field-values">
        <Typography.Text type="secondary" style={{ fontSize: 13 }}>
          当前进程生效值：
          <Typography.Text strong style={{ fontSize: 13 }}>
            {currentValueText(field)}
          </Typography.Text>
        </Typography.Text>
        {field.overridden && (
          <Typography.Text type="secondary" style={{ fontSize: 13 }}>
            文件覆盖值：
            <Typography.Text strong style={{ fontSize: 13 }}>
              {overrideValueText(field)}
            </Typography.Text>
          </Typography.Text>
        )}
      </Flex>

      <div className="deployment-field-control">
        {custom ? (
          <Flex vertical gap={4}>
            <CustomControl
              field={field}
              raw={entry.raw}
              disabled={disabled}
              onChange={onValueChange}
            />
            <Typography.Text type="secondary" style={{ fontSize: 12 }}>
              {customHint(field)}
            </Typography.Text>
          </Flex>
        ) : entry.mode === 'no-password' ? (
          <Typography.Text type="secondary">
            试连和重启后均使用无密码连接。
          </Typography.Text>
        ) : (
          <Typography.Text
            type={field.overridden ? undefined : 'secondary'}
            style={{ fontSize: 13 }}
          >
            {field.overridden
              ? `保存并重启后使用启动配置 ${baselineValueText(field)}`
              : `继承启动配置 ${baselineValueText(field)}`}
          </Typography.Text>
        )}
      </div>

      {field.description && (
        <Typography.Text
          type="secondary"
          className="deployment-field-description"
        >
          {field.description}
        </Typography.Text>
      )}
      <Typography.Text type="secondary" className="deployment-field-applies">
        生效时机：{field.appliesOn}
      </Typography.Text>

      {error && (
        <Typography.Text type="danger" style={{ fontSize: 13 }}>
          {error}
        </Typography.Text>
      )}
    </Flex>
  );
}
