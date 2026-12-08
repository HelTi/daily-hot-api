import Ajv, { type ErrorObject, type ValidateFunction } from 'ajv';
import addFormats from 'ajv-formats';
import type {
  WorkflowJsonSchema,
  WorkflowValidationIssue,
} from '../workflow.types';
import {
  FORBIDDEN_PROPERTY_NAMES,
  WORKFLOW_MAX_DEPTH,
  WORKFLOW_MAX_FIELDS,
  WORKFLOW_MAX_PAYLOAD_BYTES,
  WORKFLOW_MAX_SCHEMA_BYTES,
} from './limits';
import { sha256Canonical, stripSchemaAnnotations } from './canonical-hash';

const ALLOWED_SCHEMA_KEYWORDS = new Set([
  'type',
  'title',
  'description',
  'properties',
  'required',
  'additionalProperties',
  'items',
  'minItems',
  'maxItems',
  'enum',
  'minLength',
  'maxLength',
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'multipleOf',
  'format',
]);

const SCALAR_TYPES = new Set([
  'string',
  'number',
  'integer',
  'boolean',
  'null',
]);

const ALL_TYPES = new Set(['object', 'array', ...SCALAR_TYPES]);

const ALLOWED_FORMATS = new Set(['date-time', 'uri']);

const MAX_COMPILED_CACHE = 256;

const ajvInstance = new Ajv({
  strict: true,
  allErrors: true,
  coerceTypes: false,
  useDefaults: false,
  removeAdditional: false,
  validateFormats: true,
});
addFormats(ajvInstance, ['date-time', 'uri']);

const compiledCache = new Map<string, ValidateFunction>();

function escapeJsonPointer(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

function joinPointer(base: string, segment: string): string {
  return `${base}/${escapeJsonPointer(segment)}`;
}

interface SchemaWalkState {
  fieldCount: number;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseAllowedTypes(
  rawType: unknown,
  path: string,
  issues: WorkflowValidationIssue[],
): Set<string> | null {
  if (typeof rawType === 'string') {
    if (!ALL_TYPES.has(rawType)) {
      issues.push({
        path: `${path}/type`,
        code: 'schema_unsupported_type',
        message: `不支持的 Schema 类型: ${rawType}`,
      });
      return null;
    }
    return new Set([rawType]);
  }
  if (Array.isArray(rawType)) {
    if (
      rawType.length !== 2 ||
      !rawType.every((item) => typeof item === 'string') ||
      !rawType.includes('null')
    ) {
      issues.push({
        path: `${path}/type`,
        code: 'schema_invalid_nullable_type',
        message: '联合类型仅支持标量与 null 组合，例如 ["string", "null"]',
      });
      return null;
    }
    const nonNull = rawType.find((item) => item !== 'null');
    if (!nonNull || !SCALAR_TYPES.has(nonNull) || nonNull === 'null') {
      issues.push({
        path: `${path}/type`,
        code: 'schema_invalid_nullable_type',
        message: '可空联合类型仅允许基础标量类型与 null 组合',
      });
      return null;
    }
    return new Set(rawType);
  }
  issues.push({
    path: `${path}/type`,
    code: 'schema_missing_type',
    message: '每个 Schema 节点都必须显式声明 type',
  });
  return null;
}

function walkSchema(
  node: unknown,
  path: string,
  depth: number,
  state: SchemaWalkState,
  issues: WorkflowValidationIssue[],
): void {
  if (depth > WORKFLOW_MAX_DEPTH) {
    issues.push({
      path,
      code: 'schema_depth_exceeded',
      message: `Schema 嵌套深度超过上限（最多 ${WORKFLOW_MAX_DEPTH} 层）`,
    });
    return;
  }

  if (!isPlainObject(node)) {
    issues.push({
      path,
      code: 'schema_not_object',
      message: 'Schema 定义必须是 JSON 对象',
    });
    return;
  }

  for (const key of Object.keys(node)) {
    if (!ALLOWED_SCHEMA_KEYWORDS.has(key)) {
      issues.push({
        path: joinPointer(path, key),
        code: 'schema_disallowed_keyword',
        message: `受限 Draft-07 子集不支持关键字 "${key}"`,
      });
    }
  }

  const types = parseAllowedTypes(node.type, path, issues);
  if (!types) return;

  if (node.title !== undefined && typeof node.title !== 'string') {
    issues.push({
      path: `${path}/title`,
      code: 'schema_invalid_annotation',
      message: 'title 必须是字符串',
    });
  }
  if (node.description !== undefined && typeof node.description !== 'string') {
    issues.push({
      path: `${path}/description`,
      code: 'schema_invalid_annotation',
      message: 'description 必须是字符串',
    });
  }

  if (node.format !== undefined) {
    if (typeof node.format !== 'string' || !ALLOWED_FORMATS.has(node.format)) {
      const formatDesc =
        typeof node.format === 'string'
          ? node.format
          : JSON.stringify(node.format);
      issues.push({
        path: `${path}/format`,
        code: 'schema_disallowed_format',
        message: `仅支持 date-time 与 uri 格式，收到 "${formatDesc}"`,
      });
    } else if (!types.has('string')) {
      issues.push({
        path: `${path}/format`,
        code: 'schema_format_type_mismatch',
        message: 'format 仅可用于 string 类型字段',
      });
    }
  }

  if (node.enum !== undefined) {
    if (!Array.isArray(node.enum) || node.enum.length === 0) {
      issues.push({
        path: `${path}/enum`,
        code: 'schema_invalid_enum',
        message: 'enum 必须是非空数组',
      });
    }
  }

  if (types.has('object')) {
    if (node.additionalProperties !== false) {
      issues.push({
        path: `${path}/additionalProperties`,
        code: 'schema_additional_properties_required',
        message: '所有 object Schema 必须显式设置 additionalProperties: false',
      });
    }
    if (!isPlainObject(node.properties)) {
      issues.push({
        path: `${path}/properties`,
        code: 'schema_missing_properties',
        message: 'object Schema 必须声明 properties',
      });
    } else {
      const propKeys = Object.keys(node.properties);
      state.fieldCount += propKeys.length;
      if (state.fieldCount > WORKFLOW_MAX_FIELDS) {
        issues.push({
          path: `${path}/properties`,
          code: 'schema_field_limit_exceeded',
          message: `Schema 总字段数量超过上限（最多 ${WORKFLOW_MAX_FIELDS} 个）`,
        });
      }
      for (const propKey of propKeys) {
        if (FORBIDDEN_PROPERTY_NAMES.has(propKey)) {
          issues.push({
            path: joinPointer(`${path}/properties`, propKey),
            code: 'schema_forbidden_property_name',
            message: `禁止使用保留属性名 "${propKey}"`,
          });
          continue;
        }
        walkSchema(
          node.properties[propKey],
          joinPointer(`${path}/properties`, propKey),
          depth + 1,
          state,
          issues,
        );
      }

      if (node.required !== undefined) {
        if (
          !Array.isArray(node.required) ||
          !node.required.every((item) => typeof item === 'string')
        ) {
          issues.push({
            path: `${path}/required`,
            code: 'schema_invalid_required',
            message: 'required 必须是字符串数组',
          });
        } else {
          for (const reqKey of node.required) {
            if (
              !Object.prototype.hasOwnProperty.call(node.properties, reqKey)
            ) {
              issues.push({
                path: `${path}/required`,
                code: 'schema_unknown_required_property',
                message: `required 中的字段 "${reqKey}" 未在 properties 中声明`,
              });
            }
          }
        }
      }
    }
  }

  if (types.has('array')) {
    if (!isPlainObject(node.items)) {
      issues.push({
        path: `${path}/items`,
        code: 'schema_missing_items',
        message: 'array Schema 必须声明 items',
      });
    } else {
      walkSchema(node.items, `${path}/items`, depth + 1, state, issues);
    }
    if (
      node.minItems !== undefined &&
      (!Number.isInteger(node.minItems) || (node.minItems as number) < 0)
    ) {
      issues.push({
        path: `${path}/minItems`,
        code: 'schema_invalid_bound',
        message: 'minItems 必须是非负整数',
      });
    }
    if (
      node.maxItems !== undefined &&
      (!Number.isInteger(node.maxItems) || (node.maxItems as number) < 0)
    ) {
      issues.push({
        path: `${path}/maxItems`,
        code: 'schema_invalid_bound',
        message: 'maxItems 必须是非负整数',
      });
    }
    if (
      typeof node.minItems === 'number' &&
      typeof node.maxItems === 'number' &&
      node.minItems > node.maxItems
    ) {
      issues.push({
        path: `${path}/maxItems`,
        code: 'schema_invalid_bound',
        message: 'maxItems 不能小于 minItems',
      });
    }
  }

  for (const boundKey of ['minLength', 'maxLength'] as const) {
    if (node[boundKey] !== undefined) {
      if (!types.has('string')) {
        issues.push({
          path: `${path}/${boundKey}`,
          code: 'schema_keyword_type_mismatch',
          message: `${boundKey} 仅可用于 string 类型`,
        });
      } else if (
        !Number.isInteger(node[boundKey]) ||
        (node[boundKey] as number) < 0
      ) {
        issues.push({
          path: `${path}/${boundKey}`,
          code: 'schema_invalid_bound',
          message: `${boundKey} 必须是非负整数`,
        });
      }
    }
  }
  if (
    typeof node.minLength === 'number' &&
    typeof node.maxLength === 'number' &&
    node.minLength > node.maxLength
  ) {
    issues.push({
      path: `${path}/maxLength`,
      code: 'schema_invalid_bound',
      message: 'maxLength 不能小于 minLength',
    });
  }

  for (const numKey of [
    'minimum',
    'maximum',
    'exclusiveMinimum',
    'exclusiveMaximum',
    'multipleOf',
  ] as const) {
    if (node[numKey] !== undefined) {
      if (!types.has('number') && !types.has('integer')) {
        issues.push({
          path: `${path}/${numKey}`,
          code: 'schema_keyword_type_mismatch',
          message: `${numKey} 仅可用于 number 或 integer 类型`,
        });
      } else if (
        typeof node[numKey] !== 'number' ||
        !Number.isFinite(node[numKey])
      ) {
        issues.push({
          path: `${path}/${numKey}`,
          code: 'schema_invalid_bound',
          message: `${numKey} 必须是有限数值`,
        });
      } else if (numKey === 'multipleOf' && node[numKey] <= 0) {
        issues.push({
          path: `${path}/multipleOf`,
          code: 'schema_invalid_bound',
          message: 'multipleOf 必须大于 0',
        });
      }
    }
  }
  if (
    typeof node.minimum === 'number' &&
    typeof node.maximum === 'number' &&
    node.minimum > node.maximum
  ) {
    issues.push({
      path: `${path}/maximum`,
      code: 'schema_invalid_bound',
      message: 'maximum 不能小于 minimum',
    });
  }
}

export function validateRestrictedSchema(
  schema: unknown,
  rootPath = '/output/schema',
): WorkflowValidationIssue[] {
  const issues: WorkflowValidationIssue[] = [];
  let serializedBytes = 0;
  try {
    serializedBytes = Buffer.byteLength(JSON.stringify(schema) ?? '', 'utf8');
  } catch {
    issues.push({
      path: rootPath,
      code: 'schema_unserializable',
      message: 'Schema 无法序列化为 JSON',
    });
    return issues;
  }

  if (serializedBytes > WORKFLOW_MAX_SCHEMA_BYTES) {
    issues.push({
      path: rootPath,
      code: 'schema_size_exceeded',
      message: `Schema 体积超过上限（最多 ${WORKFLOW_MAX_SCHEMA_BYTES} 字节）`,
    });
    return issues;
  }

  walkSchema(schema, rootPath, 1, { fieldCount: 0 }, issues);
  return issues;
}

function getOrCompileValidator(
  schema: WorkflowJsonSchema,
  schemaHash?: string,
): ValidateFunction {
  const cacheKey =
    schemaHash ?? sha256Canonical(stripSchemaAnnotations(schema));
  const cached = compiledCache.get(cacheKey);
  if (cached) {
    // LRU 刷新位置
    compiledCache.delete(cacheKey);
    compiledCache.set(cacheKey, cached);
    return cached;
  }

  const validator = ajvInstance.compile(schema);
  if (compiledCache.size >= MAX_COMPILED_CACHE) {
    const oldestKey = compiledCache.keys().next().value;
    if (oldestKey !== undefined) {
      compiledCache.delete(oldestKey);
    }
  }
  compiledCache.set(cacheKey, validator);
  return validator;
}

function formatAjvError(err: ErrorObject): WorkflowValidationIssue {
  let path = err.instancePath || '/';
  if (err.keyword === 'required') {
    const missing = (err.params as { missingProperty?: string })
      .missingProperty;
    if (missing) {
      path = `${err.instancePath}/${escapeJsonPointer(missing)}`;
    }
  } else if (err.keyword === 'additionalProperties') {
    const extra = (err.params as { additionalProperty?: string })
      .additionalProperty;
    if (extra) {
      path = `${err.instancePath}/${escapeJsonPointer(extra)}`;
    }
  }

  let message = err.message ?? '契约校验失败';
  if (err.keyword === 'required') {
    const missing = (err.params as { missingProperty?: string })
      .missingProperty;
    message = `缺少必填字段 "${missing ?? ''}"`;
  } else if (err.keyword === 'additionalProperties') {
    const extra = (err.params as { additionalProperty?: string })
      .additionalProperty;
    message = `包含契约未声明的字段 "${extra ?? ''}"`;
  } else if (err.keyword === 'format') {
    const fmt = (err.params as { format?: string }).format;
    message = `字段格式不符合 "${fmt ?? ''}" 要求`;
  } else if (err.keyword === 'type') {
    const expected = (err.params as { type?: string }).type;
    message = `字段类型不符合要求，期望 ${expected ?? '合法类型'}`;
  } else if (err.keyword === 'enum') {
    const allowed = (err.params as { allowedValues?: unknown[] }).allowedValues;
    message = `字段值不在允许的枚举范围内${
      allowed && allowed.length > 0
        ? `（仅允许 ${allowed.map((v) => JSON.stringify(v)).join(' / ')}）`
        : ''
    }`;
  } else if (err.keyword === 'maxItems') {
    const limit = (err.params as { limit?: number }).limit;
    message = `数组条数超过上限（最多 ${limit ?? 0} 条）`;
  } else if (err.keyword === 'minItems') {
    const limit = (err.params as { limit?: number }).limit;
    message = `数组条数少于下限（至少 ${limit ?? 0} 条）`;
  }

  return {
    path,
    code: `payload_${err.keyword}`,
    message,
  };
}

export function compileRestrictedSchema(
  schema: WorkflowJsonSchema,
  schemaHash?: string,
):
  | { ok: true; validate: (payload: unknown) => WorkflowValidationIssue[] }
  | { ok: false; issues: WorkflowValidationIssue[] } {
  const whitelistIssues = validateRestrictedSchema(schema);
  if (whitelistIssues.length > 0) {
    return { ok: false, issues: whitelistIssues };
  }

  let validator: ValidateFunction;
  try {
    validator = getOrCompileValidator(schema, schemaHash);
  } catch (error) {
    return {
      ok: false,
      issues: [
        {
          path: '/output/schema',
          code: 'schema_compile_failed',
          message: `Schema 编译失败: ${
            error instanceof Error ? error.message : String(error)
          }`,
        },
      ],
    };
  }

  return {
    ok: true,
    validate: (payload: unknown): WorkflowValidationIssue[] => {
      let payloadBytes = 0;
      try {
        payloadBytes = Buffer.byteLength(JSON.stringify(payload) ?? '', 'utf8');
      } catch {
        return [
          {
            path: '/',
            code: 'payload_unserializable',
            message: '输出内容无法序列化为 JSON',
          },
        ];
      }
      if (payloadBytes > WORKFLOW_MAX_PAYLOAD_BYTES) {
        return [
          {
            path: '/',
            code: 'payload_size_exceeded',
            message: `输出 JSON 体积超过上限（最多 ${WORKFLOW_MAX_PAYLOAD_BYTES} 字节）`,
          },
        ];
      }

      const valid = validator(payload);
      if (valid) return [];
      return (validator.errors ?? []).map(formatAjvError);
    },
  };
}

export function validatePayloadAgainstSchema(
  schema: WorkflowJsonSchema,
  payload: unknown,
  schemaHash?: string,
): WorkflowValidationIssue[] {
  const compiled = compileRestrictedSchema(schema, schemaHash);
  if (!compiled.ok) return compiled.issues;
  return compiled.validate(payload);
}
