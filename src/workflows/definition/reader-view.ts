import type {
  WorkflowDeliveryMode,
  WorkflowReaderCardItem,
  WorkflowReaderGroup,
  WorkflowReaderView,
  WorkflowReaderViewModel,
  WorkflowValidationIssue,
} from '../workflow.types';
import type { ContractBindingTypes } from './contract-consistency';
import { VERIFIED_EVIDENCE_URL_BINDINGS } from './limits';
import type { ShapeBindingIndex } from './projector';

function escapePointer(segment: string): string {
  return segment.replace(/~/g, '~0').replace(/\//g, '~1');
}

function unescapePointer(segment: string): string {
  return segment.replace(/~1/g, '/').replace(/~0/g, '~');
}

function isValidJsonPointer(pointer: string): boolean {
  return pointer === '' || pointer.startsWith('/');
}

/** 阅读卡片渲染器只能读取具体路径；带 `*` 的路径会静默渲染 0 条。 */
function containsWildcardSegment(pointer: string): boolean {
  return pointer.split('/').includes('*');
}

function normalizeRelativePointer(base: string, relative: string): string {
  if (relative === '') return base;
  if (relative.startsWith('/')) return `${base}${relative}`;
  return `${base}/${escapePointer(relative)}`;
}

function readByJsonPointer(root: unknown, pointer: string): unknown {
  if (pointer === '') return root;
  if (!pointer.startsWith('/')) return undefined;
  const segments = pointer.slice(1).split('/').map(unescapePointer);
  let current: unknown = root;
  for (const segment of segments) {
    if (current === null || current === undefined) return undefined;
    if (Array.isArray(current)) {
      const idx = Number(segment);
      if (!Number.isInteger(idx) || idx < 0 || idx >= current.length) {
        return undefined;
      }
      current = current[idx];
      continue;
    }
    if (
      typeof current === 'object' &&
      Object.prototype.hasOwnProperty.call(current, segment)
    ) {
      current = (current as Record<string, unknown>)[segment];
      continue;
    }
    return undefined;
  }
  return current;
}

function readScalarProperty(
  item: Record<string, unknown>,
  fieldPath: string,
): unknown {
  if (fieldPath.startsWith('/')) {
    return readByJsonPointer(item, fieldPath);
  }
  return Object.prototype.hasOwnProperty.call(item, fieldPath)
    ? item[fieldPath]
    : undefined;
}

function isSafeHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.trim() === '') return false;
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function checkItemFields(
  itemObjectBase: string,
  readerView: WorkflowReaderView,
  shapeIndex: ShapeBindingIndex,
  bindingTypes: ContractBindingTypes | undefined,
  issues: WorkflowValidationIssue[],
): void {
  if (shapeIndex.nodeKinds[itemObjectBase] !== 'object') {
    issues.push({
      path: '/output/readerView/items',
      code: 'reader_view_items_not_object_array',
      message: '阅读映射指向的条目数组元素必须是对象结构',
    });
    return;
  }

  const titlePath = normalizeRelativePointer(itemObjectBase, readerView.title);
  if (!shapeIndex.fieldBindings[titlePath]) {
    issues.push({
      path: '/output/readerView/title',
      code: 'reader_view_invalid_title',
      message: '选择条目标题：title 必须指向条目中的公开字段',
    });
  } else if (bindingTypes) {
    const titleType = bindingTypes.types[titlePath];
    if (titleType !== 'string' || bindingTypes.nullable.has(titlePath)) {
      issues.push({
        path: '/output/readerView/title',
        code: 'reader_view_invalid_title_type',
        message: `选择条目标题：title 必须绑定非空的字符串字段（当前为 ${
          titleType ?? '未知类型'
        }${bindingTypes.nullable.has(titlePath) ? '，且可能为 null' : ''}）`,
      });
    }
  }

  const sourceUrlPath = normalizeRelativePointer(
    itemObjectBase,
    readerView.sourceUrl,
  );
  const urlBinding = shapeIndex.fieldBindings[sourceUrlPath];
  if (!urlBinding || !VERIFIED_EVIDENCE_URL_BINDINGS.has(urlBinding)) {
    issues.push({
      path: '/output/readerView/sourceUrl',
      code: 'reader_view_unverified_source_url',
      message:
        '选择原文链接：sourceUrl 必须绑定自经服务端核验的证据链接（evidence.canonicalUrl 或 evidence.url）',
    });
  }

  for (const optionalKey of ['summary', 'publishedAt', 'sourceName'] as const) {
    const prop = readerView[optionalKey];
    if (prop !== undefined) {
      const targetPath = normalizeRelativePointer(itemObjectBase, prop);
      if (!shapeIndex.fieldBindings[targetPath]) {
        issues.push({
          path: `/output/readerView/${optionalKey}`,
          code: 'reader_view_invalid_optional_field',
          message: `阅读映射字段 ${optionalKey} 必须指向条目中的公开字段`,
        });
      } else if (
        bindingTypes &&
        bindingTypes.types[targetPath] !== undefined &&
        bindingTypes.types[targetPath] !== 'string'
      ) {
        issues.push({
          path: `/output/readerView/${optionalKey}`,
          code: 'reader_view_invalid_optional_field_type',
          message: `阅读映射字段 ${optionalKey} 必须绑定字符串字段（当前为 ${bindingTypes.types[targetPath]}）`,
        });
      }
    }
  }
}

/**
 * 静态校验阅读视图映射是否合法、且仅依赖公开字段与服务端绑定链接。
 */
export function validateReaderView(
  deliveryMode: WorkflowDeliveryMode,
  readerView: WorkflowReaderView | null | undefined,
  shapeIndex: ShapeBindingIndex,
  bindingTypes?: ContractBindingTypes,
): WorkflowValidationIssue[] {
  const issues: WorkflowValidationIssue[] = [];

  if (!readerView) {
    if (deliveryMode === 'reader_and_api') {
      issues.push({
        path: '/output/readerView',
        code: 'reader_view_required',
        message: '公开阅读页模式（reader_and_api）必须配置有效的阅读映射',
      });
    }
    return issues;
  }

  if (readerView.layout === 'list') {
    if (!isValidJsonPointer(readerView.items)) {
      issues.push({
        path: '/output/readerView/items',
        code: 'reader_view_invalid_pointer',
        message: 'items 必须是合法的 JSON Pointer（根数组用空字符串 ""）',
      });
      return issues;
    }
    if (containsWildcardSegment(readerView.items)) {
      issues.push({
        path: '/output/readerView/items',
        code: 'reader_view_unsupported_items_pointer',
        message:
          '列表阅读映射 items 不能包含通配符 "*"：阅读卡片渲染器只支持根数组或具体路径，请改用分组布局（grouped）',
      });
      return issues;
    }
    if (shapeIndex.nodeKinds[readerView.items] !== 'each') {
      issues.push({
        path: '/output/readerView/items',
        code: 'reader_view_items_not_list',
        message: '阅读映射 items 必须指向投影中的 each 条目数组',
      });
      return issues;
    }
    const itemObjectBase = `${readerView.items}/*`;
    checkItemFields(
      itemObjectBase,
      readerView,
      shapeIndex,
      bindingTypes,
      issues,
    );
    return issues;
  }

  if (readerView.layout === 'grouped') {
    if (containsWildcardSegment(readerView.items)) {
      issues.push({
        path: '/output/readerView/items',
        code: 'reader_view_unsupported_items_pointer',
        message:
          '分组阅读映射 items 是分组对象内的相对路径，不能包含通配符 "*"',
      });
      return issues;
    }
    if (!isValidJsonPointer(readerView.groups)) {
      issues.push({
        path: '/output/readerView/groups',
        code: 'reader_view_invalid_pointer',
        message: 'groups 必须是合法的 JSON Pointer（根数组用空字符串 ""）',
      });
      return issues;
    }
    if (shapeIndex.nodeKinds[readerView.groups] !== 'groupBy') {
      issues.push({
        path: '/output/readerView/groups',
        code: 'reader_view_groups_not_grouped',
        message: '分组阅读映射 groups 必须指向投影中的 groupBy 分组数组',
      });
      return issues;
    }

    const groupObjBase = `${readerView.groups}/*`;
    const groupTitlePath = normalizeRelativePointer(
      groupObjBase,
      readerView.groupTitle,
    );
    if (!shapeIndex.fieldBindings[groupTitlePath]) {
      issues.push({
        path: '/output/readerView/groupTitle',
        code: 'reader_view_invalid_group_title',
        message: '选择分组名称：groupTitle 必须指向分组对象中的公开字段',
      });
    }

    const itemsArrayPath = normalizeRelativePointer(
      groupObjBase,
      readerView.items,
    );
    if (shapeIndex.nodeKinds[itemsArrayPath] !== 'each') {
      issues.push({
        path: '/output/readerView/items',
        code: 'reader_view_group_items_not_list',
        message: '分组阅读映射 items 必须指向分组对象内的 each 条目数组',
      });
      return issues;
    }

    checkItemFields(
      `${itemsArrayPath}/*`,
      readerView,
      shapeIndex,
      bindingTypes,
      issues,
    );
    return issues;
  }

  issues.push({
    path: '/output/readerView/layout',
    code: 'reader_view_unsupported_layout',
    message: '仅支持 list 或 grouped 阅读布局',
  });
  return issues;
}

function toCardItem(
  rawItem: unknown,
  readerView: WorkflowReaderView,
): WorkflowReaderCardItem | null {
  if (!rawItem || typeof rawItem !== 'object' || Array.isArray(rawItem)) {
    return null;
  }
  const record = rawItem as Record<string, unknown>;
  const rawTitle = readScalarProperty(record, readerView.title);
  const rawUrl = readScalarProperty(record, readerView.sourceUrl);

  if (typeof rawTitle !== 'string' || rawTitle.trim() === '') return null;
  if (!isSafeHttpUrl(rawUrl)) return null;

  const card: WorkflowReaderCardItem = {
    title: rawTitle,
    sourceUrl: rawUrl,
  };

  if (readerView.summary) {
    const val = readScalarProperty(record, readerView.summary);
    if (typeof val === 'string' && val.length > 0) card.summary = val;
  }
  if (readerView.publishedAt) {
    const val = readScalarProperty(record, readerView.publishedAt);
    if (typeof val === 'string' && val.length > 0) card.publishedAt = val;
  }
  if (readerView.sourceName) {
    const val = readScalarProperty(record, readerView.sourceName);
    if (typeof val === 'string' && val.length > 0) card.sourceName = val;
  }

  return card;
}

/**
 * 共享阅读卡片渲染器：严格只从已发布的公开 JSON payload 读取字段。
 * 管理后台“读者预览”与公开 SSR 读者页共用本实现。
 */
export function renderReaderView(
  readerView: WorkflowReaderView,
  payload: unknown,
): WorkflowReaderViewModel {
  if (readerView.layout === 'list') {
    const rawList = readByJsonPointer(payload, readerView.items);
    const items = Array.isArray(rawList)
      ? rawList
          .map((item) => toCardItem(item, readerView))
          .filter((item): item is WorkflowReaderCardItem => item !== null)
      : [];
    return { layout: 'list', items };
  }

  const rawGroups = readByJsonPointer(payload, readerView.groups);
  const groups: WorkflowReaderGroup[] = [];
  if (Array.isArray(rawGroups)) {
    for (const rawGroup of rawGroups) {
      if (
        !rawGroup ||
        typeof rawGroup !== 'object' ||
        Array.isArray(rawGroup)
      ) {
        continue;
      }
      const groupRecord = rawGroup as Record<string, unknown>;
      const rawTitle = readScalarProperty(groupRecord, readerView.groupTitle);
      const title =
        typeof rawTitle === 'string' || typeof rawTitle === 'number'
          ? String(rawTitle)
          : '';
      const rawItems = readScalarProperty(groupRecord, readerView.items);
      const items = Array.isArray(rawItems)
        ? rawItems
            .map((item) => toCardItem(item, readerView))
            .filter((item): item is WorkflowReaderCardItem => item !== null)
        : [];
      groups.push({ title, items });
    }
  }

  return { layout: 'grouped', groups };
}
