import {
  collectUniqueProvenanceRefs,
  extractProvenanceFieldRows,
  formatJsonPointerDisplayPath,
  readValueByJsonPointer,
} from '../src/pages/workflows/utils/workflowProvenance';

describe('workflowProvenance helpers', () => {
  test('formatJsonPointerDisplayPath formats flat and nested pointers cleanly', () => {
    expect(formatJsonPointerDisplayPath('/NasdaqIndex')).toBe('NasdaqIndex');
    expect(formatJsonPointerDisplayPath('/items/0/title')).toBe(
      'items[0].title',
    );
    expect(formatJsonPointerDisplayPath('/a~1b/c~0d')).toBe('a/b.c~d');
    expect(formatJsonPointerDisplayPath('/')).toBe('/');
  });

  test('readValueByJsonPointer reads nested objects, arrays, null and missing paths', () => {
    const payload = {
      NasdaqIndex: '21,450.12',
      meta: null,
      items: [{ title: '第一条标题', score: 98 }],
    };

    expect(readValueByJsonPointer(payload, '/NasdaqIndex')).toBe('21,450.12');
    expect(readValueByJsonPointer(payload, '/meta')).toBeNull();
    expect(readValueByJsonPointer(payload, '/items/0/title')).toBe(
      '第一条标题',
    );
    expect(readValueByJsonPointer(payload, '/items/0/score')).toBe(98);
    expect(readValueByJsonPointer(payload, '/items/5/title')).toBeUndefined();
    expect(readValueByJsonPointer(payload, '/unknown/path')).toBeUndefined();
  });

  test('extractProvenanceFieldRows handles flat object payloads, deduplicates refs and truncates long text', () => {
    const longText = 'A'.repeat(100);
    const payload = {
      NasdaqIndex: 19842.5,
      asOf: null,
      commentary: longText,
    };
    const provenance = {
      '/NasdaqIndex': ['E1', 'E1', 'E2', ''],
      '/asOf': ['E2'],
      '/commentary': ['E3'],
      '/emptyRefs': [],
    };

    const rows = extractProvenanceFieldRows(payload, provenance);
    expect(rows).toEqual([
      {
        pointer: '/NasdaqIndex',
        displayPath: 'NasdaqIndex',
        valueText: '19842.5',
        refs: ['E1', 'E2'],
      },
      {
        pointer: '/asOf',
        displayPath: 'asOf',
        valueText: 'null',
        refs: ['E2'],
      },
      {
        pointer: '/commentary',
        displayPath: 'commentary',
        valueText: `${'A'.repeat(80)}…`,
        refs: ['E3'],
      },
    ]);
  });

  test('extractProvenanceFieldRows handles list payloads', () => {
    const payload = {
      items: [
        { title: '要点一', summary: '摘要一' },
        { title: '要点二', summary: '摘要二' },
      ],
    };
    const provenance = {
      '/items/0/title': ['E1'],
      '/items/1/summary': ['E2', 'E3'],
    };

    expect(extractProvenanceFieldRows(payload, provenance)).toEqual([
      {
        pointer: '/items/0/title',
        displayPath: 'items[0].title',
        valueText: '要点一',
        refs: ['E1'],
      },
      {
        pointer: '/items/1/summary',
        displayPath: 'items[1].summary',
        valueText: '摘要二',
        refs: ['E2', 'E3'],
      },
    ]);
  });

  test('collectUniqueProvenanceRefs returns unique refs in insertion order', () => {
    expect(collectUniqueProvenanceRefs(null)).toEqual([]);
    expect(
      collectUniqueProvenanceRefs({
        '/a': ['E2', 'E1'],
        '/b': ['E1', 'E3', ''],
        '/c': ['E2'],
      }),
    ).toEqual(['E2', 'E1', 'E3']);
  });
});
