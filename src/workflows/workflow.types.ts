/**
 * 自定义简报工作流的纯类型契约。
 *
 * 注意：本文件不得引入任何运行时依赖（Nest / Zod / Ajv / Mongoose / Node 内置模块），
 * 以便 `src/admin/contracts.ts` 安全地向 `apps/admin-web` 导出纯类型。
 */

export type WorkflowPortType = 'evidence' | 'rows';

export type WorkflowNodeCategory = 'source' | 'process' | 'ai';

export type WorkflowEditorStatus = 'ready' | 'pending' | 'conflict';

export type WorkflowNodeKind =
  | 'web.search'
  | 'official.read'
  | 'hot.list'
  | 'history.read'
  | 'evidence.select'
  | 'ai.extract'
  | 'rows.select';

export type WorkflowDeliveryMode = 'reader_and_api' | 'api_only';

export type WorkflowWindowBasis = 'publishedAt' | 'observedAt';

export type WorkflowFixedWindowSpec = {
  mode?: 'fixed';
  hours: number;
  basis: WorkflowWindowBasis;
};

export type WorkflowPreviousSlotWindowSpec = {
  mode: 'previous_slot';
  initialHours: number;
  maxHours: number;
  basis: WorkflowWindowBasis;
};

export type WorkflowWindowSpec =
  WorkflowFixedWindowSpec | WorkflowPreviousSlotWindowSpec;

export type WorkflowEmptyPolicy = 'publish' | 'retain_previous';

export type WorkflowIncompletePolicy = 'publish_verified' | 'retain_previous';

export interface WorkflowCoverageSpec {
  requiredInputs: string[];
  onEmpty: WorkflowEmptyPolicy;
  onIncomplete: WorkflowIncompletePolicy;
}

export interface WorkflowLimitsSpec {
  searchCalls: number;
  articleReads: number;
  modelCalls: number;
  maxEvidence?: number;
  deadlineMs: number;
}

export type WorkflowExtractScalarFieldType =
  'string' | 'number' | 'integer' | 'boolean';

export type WorkflowExtractFieldType =
  WorkflowExtractScalarFieldType | 'object';

export interface WorkflowExtractFieldConfig {
  type: WorkflowExtractFieldType;
  /** 可选：该字段的提取规则与口径描述，会逐字段拼入 AI 提取提示词。 */
  description?: string;
  /** 可选：证据未提及时是否允许模型返回 null（默认 false，仅用于标量字段）。 */
  nullable?: boolean;
  /** 可选：限定该字段仅可取给定枚举值（支持 string / number / integer，最多 32 项）。 */
  enum?: Array<string | number>;
  /** 当 type === 'object' 时，声明嵌套子字段映射（最多支持 4 层递归）。 */
  properties?: WorkflowExtractFieldsMap;
}

export type WorkflowExtractFieldEntry =
  WorkflowExtractScalarFieldType | WorkflowExtractFieldConfig;

export type WorkflowExtractFieldsMap = Record<
  string,
  WorkflowExtractFieldEntry
>;

export interface WorkflowFieldSemanticSpec {
  /** 仅用于编辑器展示的中文名，不参与 semanticsHash。 */
  label?: string;
  /** 机器字段单位（如 元 / 万元 / %），变化须升主版本。 */
  unit?: string;
  /** 时间字段业务含义（如 publishedAt / observedAt），变化须升主版本。 */
  timeMeaning?: string;
  /** 聚合粒度（如 per_product_latest / per_source_count），变化须升主版本。 */
  aggregation?: string;
}

export interface WorkflowNodeSpec {
  id: string;
  kind: WorkflowNodeKind;
  version?: number;
  inputs: string[];
  params: Record<string, unknown>;
}

export type WorkflowShapeNode =
  | { object: Record<string, WorkflowShapeNode> }
  | { each: WorkflowShapeNode }
  | { first: WorkflowShapeNode }
  | { field: string }
  | { count: true }
  | {
      groupBy: {
        by: string;
        item: WorkflowShapeNode;
      };
    };

export interface WorkflowListReaderView {
  layout: 'list';
  /** 指向公开 JSON 中条目数组的 JSON Pointer，空字符串表示根数组。 */
  items: string;
  title: string;
  summary?: string;
  publishedAt?: string;
  sourceUrl: string;
  sourceName?: string;
}

export interface WorkflowGroupedReaderView {
  layout: 'grouped';
  /** 指向公开 JSON 中分组数组的 JSON Pointer，空字符串表示根数组。 */
  groups: string;
  groupTitle: string;
  /** 分组对象内部指向条目数组的属性名或相对 JSON Pointer。 */
  items: string;
  title: string;
  summary?: string;
  publishedAt?: string;
  sourceUrl: string;
  sourceName?: string;
}

export type WorkflowReaderView =
  WorkflowListReaderView | WorkflowGroupedReaderView;

export type WorkflowJsonSchemaScalarType =
  'string' | 'number' | 'integer' | 'boolean' | 'null';

export type WorkflowJsonSchemaType =
  | 'object'
  | 'array'
  | WorkflowJsonSchemaScalarType
  | [WorkflowJsonSchemaScalarType, 'null']
  | ['null', WorkflowJsonSchemaScalarType];

export interface WorkflowJsonSchema {
  type: WorkflowJsonSchemaType;
  title?: string;
  description?: string;
  properties?: Record<string, WorkflowJsonSchema>;
  required?: string[];
  additionalProperties?: false;
  items?: WorkflowJsonSchema;
  minItems?: number;
  maxItems?: number;
  enum?: Array<string | number | boolean | null>;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  exclusiveMinimum?: number;
  exclusiveMaximum?: number;
  multipleOf?: number;
  format?: 'date-time' | 'uri';
}

export interface WorkflowOutputSpec {
  /** 作为最终输出源的节点 ID（rows 端口或 evidence 端口）。 */
  rows: string;
  deliveryMode?: WorkflowDeliveryMode;
  readerView?: WorkflowReaderView | null;
  shape: WorkflowShapeNode;
  schema: WorkflowJsonSchema;
  /** 可选：机器字段的业务语义声明（单位、时间含义、聚合粒度等）。 */
  fieldSemantics?: Record<string, WorkflowFieldSemanticSpec>;
}

export interface WorkflowSpecV1 {
  formatVersion: 1;
  window: WorkflowWindowSpec;
  coverage: WorkflowCoverageSpec;
  limits: WorkflowLimitsSpec;
  nodes: WorkflowNodeSpec[];
  output: WorkflowOutputSpec;
}

export interface WorkflowEditorNodeSpec {
  id: string;
  kind: WorkflowNodeKind | (string & {});
  version?: number;
  inputs: string[];
  params: Record<string, unknown>;
}

export interface WorkflowEditorDraft {
  formatVersion: 1;
  window: WorkflowWindowSpec;
  coverage: WorkflowCoverageSpec;
  limits: WorkflowLimitsSpec;
  nodes: WorkflowEditorNodeSpec[];
  output: Omit<WorkflowOutputSpec, 'rows'> & { rows: string | null };
}

export interface WorkflowEditorNodeLayout {
  x: number;
  y: number;
  displayName?: string;
}

export interface WorkflowEditorLayout {
  formatVersion: 1;
  nodes: Record<string, WorkflowEditorNodeLayout>;
  viewport?: { x: number; y: number; zoom: number };
}

export interface WorkflowEvidenceItem {
  ref: string;
  source: string;
  sourceName?: string;
  url: string;
  canonicalUrl: string;
  title: string;
  excerpt?: string;
  observedAt: string;
  publishedAt: string | null;
  publishedAtSource?: string;
}

export type WorkflowRowScalarValue = string | number | boolean | null;

export type WorkflowRowFieldValue =
  WorkflowRowScalarValue | { [key: string]: WorkflowRowFieldValue };

export interface WorkflowExtractedRow {
  primaryRef: string;
  refs: string[];
  fields: Record<string, WorkflowRowFieldValue>;
}

export type WorkflowStepArtifact =
  | {
      port: 'evidence';
      items: WorkflowEvidenceItem[];
    }
  | {
      port: 'rows';
      rows: WorkflowExtractedRow[];
      evidenceByRef: Record<string, WorkflowEvidenceItem>;
    };

export type WorkflowTraceStatus =
  'pending' | 'running' | 'ok' | 'empty' | 'partial' | 'failed' | 'skipped';

export interface WorkflowTraceStep {
  nodeId: string;
  kind: WorkflowNodeKind | 'output';
  status: WorkflowTraceStatus;
  attempt: number;
  durationMs: number | null;
  inputCount: number | null;
  outputCount: number | null;
  message?: string;
}

export interface WorkflowTraceSample {
  json: string;
  truncated: boolean;
}

export interface WorkflowTraceDetails {
  input: {
    params: WorkflowTraceSample;
    upstream: Array<{
      nodeId: string;
      port: WorkflowPortType;
      count: number;
      sample: WorkflowTraceSample;
    }>;
  };
  output: WorkflowTraceSample | null;
}

export interface WorkflowPreviewTrace {
  steps: WorkflowTraceStep[];
  data?: Record<string, WorkflowTraceDetails>;
}

export interface WorkflowValidationIssue {
  /** JSON Pointer 或字段路径，如 `/nodes/0/id`、`/updates/0/publishedAt`。 */
  path: string;
  code: string;
  message: string;
  /** 关联的画布节点 ID（输出相关错误指向 `__output__`）。 */
  nodeId?: string;
  /** 关联的画布连线 ID（格式 `${sourceId}->${targetId}`）。 */
  edgeId?: string;
}

export interface WorkflowCompiledHashes {
  draftHash: string;
  schemaHash: string;
  semanticsHash: string;
  acquisitionHash: string;
}

export type WorkflowParamControlType =
  | 'string'
  | 'textarea'
  | 'number'
  | 'boolean'
  | 'select'
  | 'multi_select'
  | 'string_list'
  | 'field_map';

export interface WorkflowParamOption {
  value: string;
  label: string;
}

export interface WorkflowParamDescriptor {
  key: string;
  label: string;
  control: WorkflowParamControlType;
  required?: boolean;
  unit?: string;
  description?: string;
  defaultValue?: unknown;
  options?: WorkflowParamOption[];
}

export interface WorkflowNodeCapabilityInfo {
  kind: WorkflowNodeKind;
  version: number;
  category: WorkflowNodeCategory;
  label: string;
  description: string;
  inputPorts: WorkflowPortType[];
  acceptedInputPorts: WorkflowPortType[];
  minInputs: number;
  maxInputs: number;
  outputPort: WorkflowPortType;
  defaultParams: Record<string, unknown>;
  maxCount?: number;
  uiSchema: WorkflowParamDescriptor[];
}

export interface WorkflowReaderCardItem {
  title: string;
  summary?: string;
  publishedAt?: string;
  sourceUrl: string;
  sourceName?: string;
}

export interface WorkflowReaderGroup {
  title: string;
  items: WorkflowReaderCardItem[];
}

export type WorkflowReaderViewModel =
  | {
      layout: 'list';
      items: WorkflowReaderCardItem[];
    }
  | {
      layout: 'grouped';
      groups: WorkflowReaderGroup[];
    };

export interface WorkflowTemplateDefinition {
  id: string;
  name: string;
  description: string;
  defaultDeliveryMode: WorkflowDeliveryMode;
  spec: WorkflowSpecV1;
  fieldLabels: Record<string, string>;
  sampleEvidence: WorkflowEvidenceItem[];
  sampleRows: WorkflowExtractedRow[];
  samplePayload: unknown;
  emptyPayload?: unknown;
}
