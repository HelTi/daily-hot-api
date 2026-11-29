/**
 * 管理后台的 API 契约。
 *
 * 这里是服务端 DTO 与 `apps/admin-web` 表单共用的**纯类型**文件：不得引入任何
 * 运行时依赖（不能 import Nest、mongoose 或任何 npm 包），否则前端就必须把
 * 服务端依赖打进浏览器包。前端通过 tsconfig 路径别名 `import type` 引用。
 */

/** 管理模式。与 `ADMIN_MODE` 的取值一一对应。 */
export type AdminMode = 'off' | 'read' | 'manage';

/** 设置分组，决定后台页面的分栏。 */
export type AdminSettingGroup = 'hot' | 'daily-brief' | 'news-brief' | 'model';

/** 设置控件类型。 */
export type AdminSettingType = 'integer' | 'boolean' | 'string' | 'list';

/** 设置值的类型化 JSON 形态（列表统一为字符串数组，多选与排序共用）。 */
export type AdminSettingValue = number | boolean | string | string[];

/** 多选项 / 列表项的可选值。 */
export interface AdminSettingOption {
  value: string;
  label: string;
}

/** 值的来源：继承启动配置，或被后台显式覆盖。 */
export type AdminSettingSource = 'baseline' | 'override';

/** 设置表单中的一行。 */
export interface AdminSettingField {
  /** 注册表中的精确键名，也是 `set` / `reset` 使用的键。 */
  key: string;
  group: AdminSettingGroup;
  groupLabel: string;
  label: string;
  type: AdminSettingType;
  /** 整数单位，如「秒」「毫秒」「条」。 */
  unit?: string;
  min?: number;
  max?: number;
  maxLength?: number;
  /** true 表示顺序有意义，界面需要提供上下移动。 */
  ordered: boolean;
  /** true 表示允许空列表。 */
  allowEmpty: boolean;
  /** 多选项与列表的可选值；整数字段没有。 */
  options?: AdminSettingOption[];
  /** 进程启动时由环境变量 / 配置文件解析出的值。 */
  baselineValue: AdminSettingValue;
  /** 合并覆盖项后的实际生效值。 */
  effectiveValue: AdminSettingValue;
  source: AdminSettingSource;
  /** 生效时机说明。 */
  appliesOn: string;
  description?: string;
}

/** 分组元数据，决定后台页面分栏的标题与顺序。 */
export interface AdminSettingGroupInfo {
  group: AdminSettingGroup;
  label: string;
}

/** 分组视图：把字段按分组切好，前端无需重复实现分组逻辑。 */
export interface AdminSettingGroupView extends AdminSettingGroupInfo {
  fields: AdminSettingField[];
}

/** `GET /api/admin/settings` 与 `PATCH /api/admin/settings` 的成功响应。 */
export interface AdminSettingsResponse {
  revision: number;
  fields: AdminSettingField[];
  groups: AdminSettingGroupView[];
}

/** 登录成功、会话恢复返回的信息。 */
export interface AdminSessionInfo {
  username: string;
  expiresAt: string;
  csrfToken: string;
}

/** 提交一组变更。省略的键保留原有覆盖状态。 */
export interface AdminCommitRequest {
  baseRevision: number;
  set?: Record<string, AdminSettingValue>;
  reset?: string[];
}

/**
 * 服务端接收的提交形状：JSON 反序列化后 `set` 的值是 `unknown`，
 * 类型与范围由注册表逐键校验，不能在这里断言成类型化值。
 */
export interface AdminCommitRequestInput {
  baseRevision: number;
  set?: Record<string, unknown>;
  reset?: string[];
}

/** 变更记录中的一条。 */
export interface AdminHistoryItem {
  revision: number;
  at: string;
  actor: string;
  setKeys: string[];
  resetKeys: string[];
}

/** `GET /api/admin/settings/history` 的成功响应。 */
export interface AdminHistoryResponse {
  items: AdminHistoryItem[];
}

export type AdminErrorCode =
  | 'invalid_request'
  | 'unauthenticated'
  | 'forbidden'
  | 'not_found'
  | 'revision_conflict'
  | 'unsupported_media_type'
  | 'rate_limited'
  | 'unavailable'
  | 'internal_error';

/** 字段级错误，客户端据此定位表单行。 */
export interface AdminFieldError {
  field: string;
  message: string;
}

/** 统一错误体。任何管理 API 的非 2xx 响应都是这个形状。 */
export interface AdminErrorBody {
  code: AdminErrorCode;
  message: string;
  fieldErrors?: AdminFieldError[];
  /** `409` 时给出主库当前版本，客户端据此重新拉取。 */
  currentRevision?: number;
  /** `429` 时给出可重试的秒数，同时写入 `Retry-After` 响应头。 */
  retryAfterSeconds?: number;
}
