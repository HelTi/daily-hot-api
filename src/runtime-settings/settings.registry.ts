import { ConfigService } from '@nestjs/config';
import { NEWS_CATEGORY_PROFILES } from '../news-brief/categories/news-category.registry';
import type {
  AdminSettingField,
  AdminSettingGroup,
  AdminSettingGroupInfo,
  AdminSettingGroupView,
  AdminSettingOption,
  AdminSettingType,
  AdminSettingValue,
} from '../admin/contracts';

/**
 * 可在线修改的业务配置注册表。
 *
 * 这是后台写入白名单的唯一事实来源：DTO 只校验「形状」，具体某个键能不能写、
 * 写进去的取值是否合法，全部由这里判定。注册表同时提供：
 *
 * - `label` / `appliesOn` / 范围等界面元数据；
 * - 启动值（baseline）到类型化 JSON 的边界转换（逗号列表 => 数组）；
 * - 覆盖值的校验与规范化（trim、去重、选项集合）；
 * - `GET /api/admin/settings` 的行视图组装。
 *
 * 新增可编辑字段 = 在 `EditableSettings` 加键 + 在 `SETTING_DEFINITIONS` 加一项，
 * 不需要改控制器、DTO 或前端组件。
 */

/** 可在线修改的配置键及其类型化取值。 */
export interface EditableSettings {
  CACHE_TTL: number;
  REQUEST_TIMEOUT: number;
  RSS_MODE: boolean;
  NOT_ALLOWED_REFRESH_SOURCE: string[];
  BRIEF_SOURCES: string[];
  BRIEF_TOP_ITEMS_PER_SOURCE: number;
  BRIEF_MAX_TOPICS: number;
  NEWS_BRIEF_CATEGORIES: string[];
  NEWS_BRIEF_TOP_ITEMS_PER_SOURCE: number;
  NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY: number;
  AI_MODEL: string;
  AI_MAX_RETRIES: number;
}

export type EditableSettingKey = keyof EditableSettings;

/** 覆盖集：只含被显式覆盖的键。 */
export type EditableOverride = Partial<EditableSettings>;

/** 列表型字段的可选值来源。 */
export type SettingOptionDomain = 'sources' | 'categories';

export interface SettingDefinition {
  key: EditableSettingKey;
  group: AdminSettingGroup;
  label: string;
  type: AdminSettingType;
  unit?: string;
  min?: number;
  max?: number;
  maxLength?: number;
  /** 顺序有意义（界面需要上下移动）。 */
  ordered: boolean;
  /** 是否允许空列表。 */
  allowEmpty: boolean;
  /** 列表型字段的可选值来源。 */
  optionDomain?: SettingOptionDomain;
  /** 生效时机。 */
  appliesOn: string;
  description?: string;
}

/** 分组顺序即后台页面的分栏顺序。 */
export const SETTING_GROUPS: readonly AdminSettingGroupInfo[] = [
  { group: 'hot', label: '热榜与缓存' },
  { group: 'daily-brief', label: '每日简报' },
  { group: 'news-brief', label: '新闻简报' },
  { group: 'model', label: '共用模型' },
];

/** 注册表：顺序即表单行顺序。 */
export const SETTING_DEFINITIONS: readonly SettingDefinition[] = [
  {
    key: 'CACHE_TTL',
    group: 'hot',
    label: '默认缓存时长',
    type: 'integer',
    unit: '秒',
    min: 1,
    max: 604800,
    ordered: false,
    allowEmpty: false,
    appliesOn: '下一次使用默认时长的缓存写入；来源或调用方显式传入的 TTL 优先',
  },
  {
    key: 'REQUEST_TIMEOUT',
    group: 'hot',
    label: '默认请求超时',
    type: 'integer',
    unit: '毫秒',
    min: 1000,
    max: 120000,
    ordered: false,
    allowEmpty: false,
    appliesOn: '下一次使用默认超时的上游 HTTP 请求，GET 与 POST 都适用',
  },
  {
    key: 'RSS_MODE',
    group: 'hot',
    label: '热榜默认输出 RSS',
    type: 'boolean',
    ordered: false,
    allowEmpty: false,
    appliesOn: '下一次热榜请求；请求显式指定 rss 的行为不变',
  },
  {
    key: 'NOT_ALLOWED_REFRESH_SOURCE',
    group: 'hot',
    label: '禁止手动刷新的来源',
    type: 'list',
    ordered: false,
    allowEmpty: true,
    optionDomain: 'sources',
    appliesOn: '下一次热榜请求判定是否允许 noCache；可为空列表',
  },
  {
    key: 'BRIEF_SOURCES',
    group: 'daily-brief',
    label: '每日简报来源',
    type: 'list',
    ordered: true,
    allowEmpty: false,
    optionDomain: 'sources',
    appliesOn:
      '下一次每日简报；单次生成显式指定的来源优先，抓取时仍检查逐来源开关',
  },
  {
    key: 'BRIEF_TOP_ITEMS_PER_SOURCE',
    group: 'daily-brief',
    label: '每源候选条数',
    type: 'integer',
    unit: '条',
    min: 1,
    max: 20,
    ordered: false,
    allowEmpty: false,
    appliesOn: '下一次每日简报的候选抽取与历史查询',
  },
  {
    key: 'BRIEF_MAX_TOPICS',
    group: 'daily-brief',
    label: '最大主题数',
    type: 'integer',
    unit: '个',
    min: 1,
    max: 12,
    ordered: false,
    allowEmpty: false,
    appliesOn: '下一次每日简报的搜索增强与提示词主题上限',
  },
  {
    key: 'NEWS_BRIEF_CATEGORIES',
    group: 'news-brief',
    label: '启用的新闻板块',
    type: 'list',
    ordered: true,
    allowEmpty: false,
    optionDomain: 'categories',
    appliesOn:
      '下一次板块列表、digest 与生成任务；按日期或 latest 查询历史简报时仍可指定任何已注册板块',
  },
  {
    key: 'NEWS_BRIEF_TOP_ITEMS_PER_SOURCE',
    group: 'news-brief',
    label: '每源候选条数',
    type: 'integer',
    unit: '条',
    min: 1,
    max: 20,
    ordered: false,
    allowEmpty: false,
    appliesOn: '下一次新闻简报的候选抽取与历史查询',
  },
  {
    key: 'NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY',
    group: 'news-brief',
    label: '每板块条数上限',
    type: 'integer',
    unit: '条',
    min: 3,
    max: 10,
    ordered: false,
    allowEmpty: false,
    appliesOn: '下一次新闻简报，与板块自身的条数上限共同生效（取较小值）',
  },
  {
    key: 'AI_MODEL',
    group: 'model',
    label: '模型标识',
    type: 'string',
    maxLength: 128,
    ordered: false,
    allowEmpty: false,
    appliesOn: '两类简报的下一次生成；请求仍发往部署时配置的供应商地址',
  },
  {
    key: 'AI_MAX_RETRIES',
    group: 'model',
    label: 'SDK HTTP 重试次数',
    type: 'integer',
    unit: '次',
    min: 0,
    max: 5,
    ordered: false,
    allowEmpty: false,
    appliesOn:
      '两类简报的下一次生成；0 表示关闭 SDK 的 HTTP 重试，内容解析重试另有规则',
  },
];

const DEFINITIONS_BY_KEY = new Map<EditableSettingKey, SettingDefinition>(
  SETTING_DEFINITIONS.map((definition) => [definition.key, definition]),
);

export const EDITABLE_SETTING_KEYS: readonly EditableSettingKey[] =
  SETTING_DEFINITIONS.map((definition) => definition.key);

export function isEditableSettingKey(key: string): key is EditableSettingKey {
  return DEFINITIONS_BY_KEY.has(key as EditableSettingKey);
}

export function getSettingDefinition(
  key: EditableSettingKey,
): SettingDefinition {
  const definition = DEFINITIONS_BY_KEY.get(key);
  if (!definition) {
    // 只有类型被绕过时才会走到这里（例如 `as` 强转），属于编程错误。
    throw new Error(`未注册的设置键: ${key}`);
  }
  return definition;
}

/** 校验时可选的选项集合。来源来自启动时的来源发现，板块来自代码内注册表。 */
export interface SettingOptionsContext {
  sources: AdminSettingOption[];
  categories: AdminSettingOption[];
}

/** 板块选项是静态的，可直接从注册表生成。 */
export function categorySettingOptions(): AdminSettingOption[] {
  return NEWS_CATEGORY_PROFILES.map((profile) => ({
    value: profile.code,
    label: profile.name,
  }));
}

/** 某个列表字段的可选值；非列表字段返回 undefined。 */
export function listSettingOptions(
  key: EditableSettingKey,
  context: SettingOptionsContext,
): AdminSettingOption[] | undefined {
  const definition = getSettingDefinition(key);
  if (!definition.optionDomain) return undefined;
  return definition.optionDomain === 'sources'
    ? context.sources
    : context.categories;
}

/** 环境变量里的逗号列表在边界转换成数组，HTTP 与数据库统一使用类型化值。 */
export function splitSettingList(value: string): string[] {
  return value
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

/**
 * 读取进程启动值。
 *
 * 走 `getOrThrow`，默认值只在 `src/config/validation.schema.ts` 维护。
 * 启动值**不**按后台表单范围重新校验：旧部署可能配置了超出新范围的值，
 * 后台仍要能展示它并允许「恢复继承」。
 */
export function readBaselineSettings(config: ConfigService): EditableSettings {
  return {
    CACHE_TTL: config.getOrThrow<number>('CACHE_TTL'),
    REQUEST_TIMEOUT: config.getOrThrow<number>('REQUEST_TIMEOUT'),
    RSS_MODE: config.getOrThrow<boolean>('RSS_MODE'),
    NOT_ALLOWED_REFRESH_SOURCE: splitSettingList(
      config.getOrThrow<string>('NOT_ALLOWED_REFRESH_SOURCE'),
    ),
    BRIEF_SOURCES: splitSettingList(config.getOrThrow<string>('BRIEF_SOURCES')),
    BRIEF_TOP_ITEMS_PER_SOURCE: config.getOrThrow<number>(
      'BRIEF_TOP_ITEMS_PER_SOURCE',
    ),
    BRIEF_MAX_TOPICS: config.getOrThrow<number>('BRIEF_MAX_TOPICS'),
    NEWS_BRIEF_CATEGORIES: splitSettingList(
      config.getOrThrow<string>('NEWS_BRIEF_CATEGORIES'),
    ),
    NEWS_BRIEF_TOP_ITEMS_PER_SOURCE: config.getOrThrow<number>(
      'NEWS_BRIEF_TOP_ITEMS_PER_SOURCE',
    ),
    NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY: config.getOrThrow<number>(
      'NEWS_BRIEF_MAX_ITEMS_PER_CATEGORY',
    ),
    AI_MODEL: config.getOrThrow<string>('AI_MODEL'),
    AI_MAX_RETRIES: config.getOrThrow<number>('AI_MAX_RETRIES'),
  };
}

export type SettingValidationResult =
  | { ok: true; value: AdminSettingValue }
  | { ok: false; message: string };

/**
 * 校验并规范化单个覆盖值。
 *
 * 非法输入一律拒绝而不是「尽量修复」：后台提交是显式动作，静默改值会让人
 * 以为保存的是自己填的内容。合法输入会把字符串 trim、把列表去空白，
 * 但**不会**去重或排序——重复项是错误，顺序由管理员决定。
 */
export function validateSettingValue(
  key: EditableSettingKey,
  raw: unknown,
  context: SettingOptionsContext,
): SettingValidationResult {
  const definition = getSettingDefinition(key);

  switch (definition.type) {
    case 'boolean': {
      if (typeof raw !== 'boolean') {
        return { ok: false, message: '必须是布尔值 true 或 false' };
      }
      return { ok: true, value: raw };
    }
    case 'integer': {
      if (typeof raw !== 'number' || !Number.isInteger(raw)) {
        return { ok: false, message: '必须是整数' };
      }
      const { min, max } = definition;
      if (min !== undefined && raw < min) {
        return { ok: false, message: `不能小于 ${min}` };
      }
      if (max !== undefined && raw > max) {
        return { ok: false, message: `不能大于 ${max}` };
      }
      return { ok: true, value: raw };
    }
    case 'string': {
      if (typeof raw !== 'string') {
        return { ok: false, message: '必须是字符串' };
      }
      const value = raw.trim();
      if (value.length === 0) {
        return { ok: false, message: '不能为空' };
      }
      if (
        definition.maxLength !== undefined &&
        value.length > definition.maxLength
      ) {
        return {
          ok: false,
          message: `长度不能超过 ${definition.maxLength} 个字符`,
        };
      }
      return { ok: true, value };
    }
    case 'list': {
      if (!Array.isArray(raw)) {
        return { ok: false, message: '必须是字符串数组' };
      }
      if (raw.length === 0) {
        return definition.allowEmpty
          ? { ok: true, value: [] }
          : { ok: false, message: '至少需要选择一项' };
      }
      const values: string[] = [];
      const seen = new Set<string>();
      for (const item of raw) {
        if (typeof item !== 'string') {
          return { ok: false, message: '列表项必须是字符串' };
        }
        const value = item.trim();
        if (value.length === 0) {
          return { ok: false, message: '列表项不能为空' };
        }
        if (seen.has(value)) {
          return { ok: false, message: `存在重复项: ${value}` };
        }
        seen.add(value);
        values.push(value);
      }
      const allowed = listSettingOptions(key, context);
      if (allowed) {
        const allowedValues = new Set(allowed.map((option) => option.value));
        const unknown = values.find((value) => !allowedValues.has(value));
        if (unknown !== undefined) {
          return { ok: false, message: `未知选项: ${unknown}` };
        }
      }
      return { ok: true, value: values };
    }
    default:
      return { ok: false, message: '不支持的字段类型' };
  }
}

/** 合并启动值与覆盖集。只按「键是否存在」判断是否覆盖。 */
export function mergeSettings(
  baseline: EditableSettings,
  overrides: EditableOverride,
): EditableSettings {
  return { ...baseline, ...overrides };
}

/** 逐键校验覆盖集；返回错误列表（空表示全部合法）。 */
export function validateOverrides(
  overrides: Record<string, unknown>,
  context: SettingOptionsContext,
): Array<{ field: string; message: string }> {
  const errors: Array<{ field: string; message: string }> = [];
  for (const [key, value] of Object.entries(overrides)) {
    if (!isEditableSettingKey(key)) {
      errors.push({ field: key, message: '不在可编辑白名单内' });
      continue;
    }
    const result = validateSettingValue(key, value, context);
    if (!result.ok) errors.push({ field: key, message: result.message });
  }
  return errors;
}

/** 规范化覆盖集（校验通过后使用），保留注册表键的顺序。 */
export function normalizeOverrides(
  overrides: Record<string, unknown>,
  context: SettingOptionsContext,
): EditableOverride {
  const normalized: EditableOverride = {};
  for (const key of EDITABLE_SETTING_KEYS) {
    if (!Object.prototype.hasOwnProperty.call(overrides, key)) continue;
    const result = validateSettingValue(key, overrides[key], context);
    if (!result.ok) {
      // 调用方应先跑 validateOverrides；这里只兜底跳过非法值。
      continue;
    }
    Object.assign(normalized, { [key]: result.value });
  }
  return normalized;
}

/** 组装 `GET /api/admin/settings` 的字段行。 */
export function buildSettingFields(args: {
  baseline: EditableSettings;
  overrides: EditableOverride;
  context: SettingOptionsContext;
}): AdminSettingField[] {
  const { baseline, overrides, context } = args;
  return SETTING_DEFINITIONS.map((definition) => {
    const overridden = Object.prototype.hasOwnProperty.call(
      overrides,
      definition.key,
    );
    const effectiveValue = mergeSettings(baseline, overrides)[definition.key];
    const group = SETTING_GROUPS.find(
      (item) => item.group === definition.group,
    );
    const options = listSettingOptions(definition.key, context);
    return {
      key: definition.key,
      group: definition.group,
      groupLabel: group?.label ?? definition.group,
      label: definition.label,
      type: definition.type,
      ...(definition.unit !== undefined ? { unit: definition.unit } : {}),
      ...(definition.min !== undefined ? { min: definition.min } : {}),
      ...(definition.max !== undefined ? { max: definition.max } : {}),
      ...(definition.maxLength !== undefined
        ? { maxLength: definition.maxLength }
        : {}),
      ordered: definition.ordered,
      allowEmpty: definition.allowEmpty,
      ...(options ? { options } : {}),
      baselineValue: baseline[definition.key],
      effectiveValue,
      source: overridden ? 'override' : 'baseline',
      appliesOn: definition.appliesOn,
      ...(definition.description !== undefined
        ? { description: definition.description }
        : {}),
    };
  });
}

/** 分组视图，方便前端直接渲染分栏。 */
export function buildSettingGroupView(
  fields: AdminSettingField[],
): AdminSettingGroupView[] {
  return SETTING_GROUPS.map((group) => ({
    group: group.group,
    label: group.label,
    fields: fields.filter((field) => field.group === group.group),
  }));
}

/** 深度比较两个覆盖集是否等价（用于「覆盖集没有变化」判定）。 */
export function overridesEqual(
  left: EditableOverride,
  right: EditableOverride,
): boolean {
  const leftKeys = EDITABLE_SETTING_KEYS.filter((key) =>
    Object.prototype.hasOwnProperty.call(left, key),
  );
  const rightKeys = EDITABLE_SETTING_KEYS.filter((key) =>
    Object.prototype.hasOwnProperty.call(right, key),
  );
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => {
    if (!Object.prototype.hasOwnProperty.call(right, key)) return false;
    const a = left[key];
    const b = right[key];
    if (Array.isArray(a) && Array.isArray(b)) {
      return (
        a.length === b.length && a.every((item, index) => item === b[index])
      );
    }
    return a === b;
  });
}
