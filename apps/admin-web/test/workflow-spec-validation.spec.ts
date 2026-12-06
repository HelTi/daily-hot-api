import type { WorkflowSpecV1 } from '@contracts';
import { BUILTIN_WORKFLOW_TEMPLATES } from 'src/workflows/definition';
import {
  validateRawWorkflowSpec,
  validateWorkflowSpecShape,
} from '../src/pages/workflows/utils/workflowSpecValidation';

function validSpec(): WorkflowSpecV1 {
  const template = BUILTIN_WORKFLOW_TEMPLATES[0];
  return JSON.parse(JSON.stringify(template.spec)) as WorkflowSpecV1;
}

function cloned(): Record<string, unknown> {
  return JSON.parse(JSON.stringify(validSpec())) as Record<string, unknown>;
}

describe('validateRawWorkflowSpec', () => {
  it('接受内置模板的合法定义', () => {
    const result = validateRawWorkflowSpec(JSON.stringify(validSpec()));
    expect(result.ok).toBe(true);
  });

  it('接受 advanced JSON 视图展示的 editor draft（output.rows 为 null）', () => {
    const draft = cloned();
    (draft.output as Record<string, unknown>).rows = null;
    expect(validateWorkflowSpecShape(draft).ok).toBe(true);
  });

  it('JSON 语法错误时返回解析失败原因', () => {
    const result = validateRawWorkflowSpec('{"formatVersion": 1,');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('JSON 解析失败');
  });
});

describe('validateWorkflowSpecShape 最小结构校验', () => {
  it('顶层必须是对象', () => {
    const result = validateWorkflowSpecShape([]);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('顶层');
  });

  it('formatVersion 必须为 1', () => {
    const spec = cloned();
    spec.formatVersion = 2;
    const result = validateWorkflowSpecShape(spec);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('formatVersion');
  });

  it('window 缺失或非法时拒绝', () => {
    const missing = cloned();
    delete missing.window;
    expect(validateWorkflowSpecShape(missing).ok).toBe(false);

    const badHours = cloned();
    (badHours.window as Record<string, unknown>).hours = '24';
    const result = validateWorkflowSpecShape(badHours);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('window.hours');
  });

  it('previous_slot 窗口校验 initialHours / maxHours', () => {
    const spec = cloned();
    spec.window = {
      mode: 'previous_slot',
      initialHours: 24,
      maxHours: 168,
      basis: 'observedAt',
    };
    expect(validateWorkflowSpecShape(spec).ok).toBe(true);

    const bad = cloned();
    bad.window = {
      mode: 'previous_slot',
      initialHours: 24,
      basis: 'observedAt',
    };
    const result = validateWorkflowSpecShape(bad);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('maxHours');
  });

  it('coverage / limits 必须是对象且关键字段类型正确', () => {
    const missingCoverage = cloned();
    delete missingCoverage.coverage;
    expect(validateWorkflowSpecShape(missingCoverage).ok).toBe(false);

    const badRequiredInputs = cloned();
    (badRequiredInputs.coverage as Record<string, unknown>).requiredInputs = 'a';
    expect(validateWorkflowSpecShape(badRequiredInputs).ok).toBe(false);

    const missingLimits = cloned();
    delete missingLimits.limits;
    expect(validateWorkflowSpecShape(missingLimits).ok).toBe(false);

    const badLimits = cloned();
    delete (badLimits.limits as Record<string, unknown>).searchCalls;
    const result = validateWorkflowSpecShape(badLimits);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('limits.searchCalls');
  });

  it('nodes 必须是非空数组且每个节点结构完整', () => {
    const notArray = cloned();
    notArray.nodes = {};
    expect(validateWorkflowSpecShape(notArray).ok).toBe(false);

    const empty = cloned();
    empty.nodes = [];
    expect(validateWorkflowSpecShape(empty).ok).toBe(false);

    const missingInputs = cloned();
    delete ((missingInputs.nodes as Array<Record<string, unknown>>)[0] ?? {})
      .inputs;
    const result = validateWorkflowSpecShape(missingInputs);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('nodes[0].inputs');

    const badParams = cloned();
    (badParams.nodes as Array<Record<string, unknown>>)[0].params = [];
    expect(validateWorkflowSpecShape(badParams).ok).toBe(false);
  });

  it('output 必须是对象且 shape / schema 存在', () => {
    const missingOutput = cloned();
    delete missingOutput.output;
    expect(validateWorkflowSpecShape(missingOutput).ok).toBe(false);

    const missingSchema = cloned();
    delete (missingSchema.output as Record<string, unknown>).schema;
    const result = validateWorkflowSpecShape(missingSchema);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.message).toContain('output.schema');
  });

  it('非法 deliveryMode / readerView 类型时拒绝', () => {
    const badDelivery = cloned();
    (badDelivery.output as Record<string, unknown>).deliveryMode = 'web';
    expect(validateWorkflowSpecShape(badDelivery).ok).toBe(false);

    const badReaderView = cloned();
    (badReaderView.output as Record<string, unknown>).readerView = 'list';
    expect(validateWorkflowSpecShape(badReaderView).ok).toBe(false);
  });
});
