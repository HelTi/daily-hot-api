import { deleteWorkflowDraft } from '../src/api/admin';
import {
  draftDeleteBlockedHint,
  isDeletableDraft,
} from '../src/pages/workflows/utils/workflowLifecycle';

describe('workflowLifecycle deletion policy', () => {
  it('只有从未公开的私有草稿可以删除', () => {
    expect(
      isDeletableDraft({ everPublished: false, visible: false }),
    ).toBe(true);
  });

  it('曾公开的栏目（已下线）不能删除，只能归档', () => {
    expect(
      isDeletableDraft({ everPublished: true, visible: false }),
    ).toBe(false);
    expect(
      draftDeleteBlockedHint({ everPublished: true, visible: false }),
    ).toContain('归档');
  });

  it('正在公开的栏目不能删除，只能先下线', () => {
    expect(
      isDeletableDraft({ everPublished: false, visible: true }),
    ).toBe(false);
    expect(
      isDeletableDraft({ everPublished: true, visible: true }),
    ).toBe(false);
    expect(
      draftDeleteBlockedHint({ everPublished: true, visible: true }),
    ).toContain('下线');
  });

  it('可删除时没有阻断提示', () => {
    expect(
      draftDeleteBlockedHint({ everPublished: false, visible: false }),
    ).toBeNull();
  });
});

describe('deleteWorkflowDraft API 契约', () => {
  const originalFetch = global.fetch;

  afterEach(() => {
    global.fetch = originalFetch;
    jest.restoreAllMocks();
  });

  it('DELETE /workflows/:id 只带 baseRevision，不再发送 force=true', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValue({ ok: true, status: 204 } as Response);
    global.fetch = fetchMock as unknown as typeof fetch;

    await deleteWorkflowDraft('wf 1', 7);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('/api/admin/workflows/wf%201?baseRevision=7');
    expect(url).not.toContain('force');
    expect(init.method).toBe('DELETE');
  });
});
