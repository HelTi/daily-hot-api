import { workflowRouteMatch } from '../src/pages/workflows/navigation';
import {
  parseOfficialSourcePrefixLines,
  validatePolicyNameClient,
} from '../src/pages/workflows/utils/officialSourcesValidation';

describe('workflow official sources client helpers', () => {
  it('validates policy names matching backend identifier & prototype rules', () => {
    expect(validatePolicyNameClient('tool-official')).toBeNull();
    expect(validatePolicyNameClient('gov_notice_1')).toBeNull();
    expect(validatePolicyNameClient('')).toContain('不能为空');
    expect(validatePolicyNameClient('__proto__')).toContain('字母或数字开头');
    expect(validatePolicyNameClient('-bad')).toContain('字母或数字开头');
  });

  it('normalizes and deduplicates valid HTTPS prefixes and reports invalid lines', () => {
    const valid = parseOfficialSourcePrefixLines(
      [
        '  https://cursor.com/changelog  ',
        '',
        'https://cursor.com/changelog',
        'https://docs.anthropic.com:443/en/release-notes',
      ].join('\n'),
    );
    expect(valid.errors).toEqual([]);
    expect(valid.prefixes).toEqual([
      'https://cursor.com/changelog',
      'https://docs.anthropic.com/en/release-notes',
    ]);

    const invalid = parseOfficialSourcePrefixLines(
      [
        'http://cursor.com/changelog',
        'https://127.0.0.1/notes',
        'https://localhost/notes',
        'https://cursor.com:8443/notes',
        'https://user:pass@cursor.com/notes',
        'https://cursor.com/notes?page=1',
      ].join('\n'),
    );
    expect(invalid.prefixes).toEqual([]);
    expect(invalid.errors.map((e) => e.line)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(invalid.errors[0].message).toContain('https://');
    expect(invalid.errors[1].message).toContain('IP');
    expect(invalid.errors[2].message).toContain('localhost');
    expect(invalid.errors[3].message).toContain('443');
    expect(invalid.errors[4].message).toContain('用户名或密码');
    expect(invalid.errors[5].message).toContain('查询参数');
  });

  it('matches /workflows/official-sources route distinctly from workflow detail route', () => {
    expect(workflowRouteMatch('/workflows/official-sources')).toEqual({
      view: 'official-sources',
    });
    expect(workflowRouteMatch('/workflows/wf-123')).toEqual({
      view: 'detail',
      id: 'wf-123',
    });
  });
});
