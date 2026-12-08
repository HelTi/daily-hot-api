import { TavilySearchClient } from './tavily-search.client';

describe('TavilySearchClient', () => {
  const config = {
    tavilyConfigured: true,
    tavilyApiKey: 'tvly-test',
    tavilyMaxResults: 5,
    tavilyTimeoutMs: 10000,
  };
  const client = new TavilySearchClient(config as never);
  let fetchMock: jest.SpiedFunction<typeof fetch>;

  beforeEach(() => {
    fetchMock = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    fetchMock.mockRestore();
  });

  it('omits time_range by default and includes time_range when provided', async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: () =>
        Promise.resolve({
          results: [
            {
              title: 'Nasdaq Close',
              url: 'https://example.com/nasdaq',
              content: 'Nasdaq closed at 19850.25',
              score: 0.99,
            },
          ],
        }),
    } as Response);

    await client.search('Nasdaq close');
    const firstBody = JSON.parse(fetchMock.mock.calls[0][1]?.body as string);
    expect(firstBody).not.toHaveProperty('time_range');

    await client.search('Nasdaq close', { timeRange: 'week', maxResults: 3 });
    const secondBody = JSON.parse(fetchMock.mock.calls[1][1]?.body as string);
    expect(secondBody).toMatchObject({
      query: 'Nasdaq close',
      max_results: 3,
      time_range: 'week',
    });
  });
});
