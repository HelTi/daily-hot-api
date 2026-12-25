import { HttpClientService } from '../../http/http.service';
import { HuggingFaceSource } from './huggingface.source';

describe('HuggingFaceSource', () => {
  const get = jest.fn();
  const http = { get } as unknown as HttpClientService;
  const metadata = {
    fromCache: true,
    updateTime: '2026-12-25T08:30:00.000Z',
  };

  beforeEach(() => {
    get.mockReset();
  });

  it('fetches trending models by default with limit=20 and resolves relative avatar URLs', async () => {
    get.mockResolvedValue({
      ...metadata,
      data: {
        recentlyTrending: [
          {
            repoType: 'model',
            repoData: {
              id: 'meta-models/Muse-Glimmer-1.5-30B',
              author: 'meta-models',
              authorData: {
                fullname: 'Meta Inc.',
                avatarUrl: '/avatars/meta.png',
              },
              likes: 1843,
              downloads: 54301,
              pipeline_tag: 'image-text-to-text',
              numParameters: 29_776_626_688,
              lastModified: '2026-12-18T21:19:44.000Z',
            },
          },
          {
            repoType: 'model',
            repoData: {
              id: 'tiny-org/Mini-Model',
              likes: 42,
              downloads: 1200,
              numParameters: 125_000_000,
              createdAt: '2026-12-20T00:00:00.000Z',
            },
          },
        ],
      },
    });

    const response = await new HuggingFaceSource(http).getList({}, true);

    expect(get).toHaveBeenCalledWith({
      url: 'https://huggingface.co/api/trending?type=model&limit=20',
      noCache: true,
      headers: { Accept: 'application/json' },
    });
    expect(response).toMatchObject({
      ...metadata,
      type: 'Trending Models',
      params: {
        type: {
          name: '榜单类型',
          type: {
            models: 'Trending Models',
            spaces: 'Trending Spaces',
            papers: 'Daily Papers',
          },
        },
      },
    });
    expect(Object.keys(response.params?.type?.type ?? {})[0]).toBe('models');
    expect(response.data).toEqual([
      {
        id: 'model:meta-models/Muse-Glimmer-1.5-30B',
        title: 'meta-models/Muse-Glimmer-1.5-30B',
        desc: 'image-text-to-text · 29.8B 参数 · 下载 54,301',
        cover: 'https://huggingface.co/avatars/meta.png',
        author: 'Meta Inc.',
        hot: 1843,
        timestamp: Date.parse('2026-12-18T21:19:44.000Z'),
        url: 'https://huggingface.co/meta-models/Muse-Glimmer-1.5-30B',
        mobileUrl: 'https://huggingface.co/meta-models/Muse-Glimmer-1.5-30B',
      },
      {
        id: 'model:tiny-org/Mini-Model',
        title: 'tiny-org/Mini-Model',
        desc: '125M 参数 · 下载 1,200',
        author: 'tiny-org',
        hot: 42,
        timestamp: Date.parse('2026-12-20T00:00:00.000Z'),
        url: 'https://huggingface.co/tiny-org/Mini-Model',
        mobileUrl: 'https://huggingface.co/tiny-org/Mini-Model',
      },
    ]);
  });

  it.each(['space', 'spaces'])(
    'fetches trending spaces for type=%s and falls back to ai_short_description',
    async (type) => {
      get.mockResolvedValue({
        ...metadata,
        data: {
          recentlyTrending: [
            {
              repoType: 'space',
              repoData: {
                id: 'OpenEvals/local-llm-leaderboard',
                title: 'Local LLM Leaderboard',
                authorData: {
                  fullname: 'OpenEvals',
                  avatarUrl: 'https://cdn-avatars.huggingface.co/openevals.png',
                },
                likes: 988,
                sdk: 'static',
                ai_category: 'Data Visualization',
                shortDescription:
                  'Quants and fine-tunes of open models on agentic benchmarks',
                lastModified: '2026-12-25T07:20:08.000Z',
              },
            },
            {
              repoType: 'space',
              repoData: {
                id: 'user/video-demo',
                likes: 120,
                sdk: 'gradio',
                ai_category: 'Video Generation',
                ai_short_description: 'Create animated videos from an image',
              },
            },
          ],
        },
      });

      const response = await new HuggingFaceSource(http).getList({ type });

      expect(get).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://huggingface.co/api/trending?type=space&limit=20',
        }),
      );
      expect(response.type).toBe('Trending Spaces');
      expect(response.data[0]).toMatchObject({
        id: 'space:OpenEvals/local-llm-leaderboard',
        title: 'Local LLM Leaderboard',
        desc: '[Data Visualization · static] Quants and fine-tunes of open models on agentic benchmarks',
        cover: 'https://cdn-avatars.huggingface.co/openevals.png',
        hot: 988,
        url: 'https://huggingface.co/spaces/OpenEvals/local-llm-leaderboard',
      });
      expect(response.data[1]).toMatchObject({
        id: 'space:user/video-demo',
        title: 'user/video-demo',
        desc: '[Video Generation · gradio] Create animated videos from an image',
        author: 'user',
        hot: 120,
        url: 'https://huggingface.co/spaces/user/video-demo',
      });
    },
  );

  it.each(['paper', 'papers', 'daily-papers', 'daily_papers'])(
    'fetches daily papers for type=%s and prefers ai_summary and organization',
    async (type) => {
      const longSummary = 'This paper introduces a novel benchmark. '.repeat(
        10,
      );
      get.mockResolvedValue({
        ...metadata,
        data: [
          {
            title: 'RSI-Galaxy Paper',
            publishedAt: '2026-12-23T19:00:00.000Z',
            thumbnail: 'https://cdn-thumbnails.huggingface.co/paper1.png',
            organization: { fullname: 'Kling-Keye' },
            summary: 'Fallback summary',
            paper: {
              id: '2612.41368',
              ai_summary: longSummary,
              upvotes: 25,
              authors: [{ name: 'Alice' }, { name: 'Bob' }],
            },
          },
          {
            title: 'Multi-Author Paper',
            summary: 'Short summary',
            paper: {
              id: '2612.40000',
              upvotes: 0,
              publishedAt: '2026-12-22T12:00:00.000Z',
              authors: [
                { name: 'Alice' },
                { name: 'Bob' },
                { name: 'Charlie' },
                { name: 'Dave' },
              ],
            },
          },
        ],
      });

      const response = await new HuggingFaceSource(http).getList({ type });

      expect(get).toHaveBeenCalledWith(
        expect.objectContaining({
          url: 'https://huggingface.co/api/daily_papers?limit=30',
        }),
      );
      expect(response.type).toBe('Daily Papers');
      expect(response.data[0]).toMatchObject({
        id: 'paper:2612.41368',
        title: 'RSI-Galaxy Paper',
        author: 'Kling-Keye',
        cover: 'https://cdn-thumbnails.huggingface.co/paper1.png',
        hot: 25,
        timestamp: Date.parse('2026-12-23T19:00:00.000Z'),
        url: 'https://huggingface.co/papers/2612.41368',
        mobileUrl: 'https://huggingface.co/papers/2612.41368',
      });
      expect(response.data[0].desc?.endsWith('…')).toBe(true);
      expect(response.data[0].desc?.startsWith('This paper introduces')).toBe(
        true,
      );
      expect(response.data[1]).toMatchObject({
        id: 'paper:2612.40000',
        author: 'Alice, Bob, Charlie et al.',
        hot: 0,
        desc: 'Short summary',
      });
    },
  );

  it('falls back to models when type is unknown', async () => {
    get.mockResolvedValue({
      ...metadata,
      data: {
        recentlyTrending: [{ repoData: { id: 'org/model' } }],
      },
    });

    const response = await new HuggingFaceSource(http).getList({
      type: 'datasets',
    });

    expect(get).toHaveBeenCalledWith(
      expect.objectContaining({
        url: 'https://huggingface.co/api/trending?type=model&limit=20',
      }),
    );
    expect(response.type).toBe('Trending Models');
  });

  it.each([
    [{ type: 'models' }, {}, 'Invalid Hugging Face API response'],
    [{ type: 'papers' }, { items: [] }, 'Invalid Hugging Face API response'],
    [
      { type: 'models' },
      { recentlyTrending: [] },
      'No valid entries in Hugging Face response',
    ],
    [
      { type: 'spaces' },
      { recentlyTrending: [{ repoData: {} }] },
      'No valid entries in Hugging Face response',
    ],
    [{ type: 'papers' }, [], 'No valid entries in Hugging Face response'],
  ])(
    'rejects invalid or empty payloads (%#)',
    async (options, data, message) => {
      get.mockResolvedValue({ ...metadata, data });

      await expect(
        new HuggingFaceSource(http).getList(options),
      ).rejects.toThrow(message);
    },
  );
});
