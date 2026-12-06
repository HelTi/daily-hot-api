import { Injectable } from '@nestjs/common';
import { load } from 'cheerio';
import { HotSource } from '../decorators/hot-source.decorator';
import { HotListSource } from '../interfaces/hot-list-source.interface';
import { HotListGetListResponse } from '../interfaces/hot-list.interface';
import { HttpClientService, HttpRequestError } from '../../http/http.service';
import { GetListOptions } from './source.types';
import { getTime } from 'src/utils/getTime';
import { fetchRssFeed } from './rss-feed';

const baseUrl = 'https://linux.do';
const weeklyFeedUrl = `${baseUrl}/top.rss?period=weekly`;
const communityFeedUrl = 'https://linuxdorss.longpink.com/top.xml';

interface Topic {
  id: number;
  title: string;
  excerpt?: string;
  last_poster_username?: string;
  created_at?: string;
  views?: number;
  like_count?: number;
}

interface LinuxdoApiResponse {
  topic_list: {
    topics: Topic[];
  };
}

@Injectable()
@HotSource({
  name: 'linuxdo',
  title: 'Linux.do',
  type: '热门文章',
  description: 'Linux 技术社区热搜',
  link: `${baseUrl}/top?period=weekly`,
})
export class LinuxdoSource implements HotListSource {
  constructor(private readonly httpService: HttpClientService) {}

  async getList(
    _options: GetListOptions,
    noCache?: boolean,
  ): Promise<HotListGetListResponse> {
    for (const readWeeklyRanking of [
      () => this.getWeeklyTopics(noCache),
      () => this.getTopicsFromFeed(weeklyFeedUrl, noCache),
    ]) {
      try {
        return await readWeeklyRanking();
      } catch (error) {
        if (error instanceof HttpRequestError && error.status === 429)
          throw error;
      }
    }

    const { lastBuildDate, ...result } = await this.getTopicsFromFeed(
      communityFeedUrl,
      noCache,
    );
    const buildTime = Date.parse(lastBuildDate ?? '');
    return {
      ...result,
      type: '热门话题（社区镜像）',
      updateTime: Number.isFinite(buildTime)
        ? new Date(buildTime).toISOString()
        : result.updateTime,
    };
  }

  private async getWeeklyTopics(noCache?: boolean) {
    const result = await this.httpService.get<LinuxdoApiResponse>({
      url: `${baseUrl}/top.json?period=weekly`,
      noCache,
      headers: {
        Accept: 'application/json',
      },
    });

    const topics = result.data?.topic_list?.topics;
    if (!Array.isArray(topics)) {
      throw new Error('Invalid Linux.do weekly ranking response');
    }

    const data = topics
      .filter(
        (topic) =>
          Number.isSafeInteger(topic?.id) &&
          typeof topic.title === 'string' &&
          topic.title.trim(),
      )
      .map((topic) => ({
        id: topic.id,
        title: topic.title,
        desc: topic.excerpt,
        author: topic.last_poster_username,
        timestamp: topic.created_at ? getTime(topic.created_at) : undefined,
        url: `${baseUrl}/t/${topic.id}`,
        mobileUrl: `${baseUrl}/t/${topic.id}`,
        hot: topic.views || topic.like_count,
      }));

    if (data.length === 0) {
      throw new Error('No valid topics in Linux.do weekly ranking');
    }

    return { ...result, data };
  }

  private async getTopicsFromFeed(feedUrl: string, noCache?: boolean) {
    const result = await fetchRssFeed(this.httpService, feedUrl, noCache);
    const data = result.data.flatMap((item) => {
      const url = new URL(item.url);
      const topicId = Number(
        /^\/t\/(?:[^/]+\/)?(\d+)\/?$/.exec(url.pathname)?.[1],
      );
      if (
        url.origin !== baseUrl ||
        !Number.isSafeInteger(topicId) ||
        topicId < 1
      )
        return [];

      const topicUrl = `${baseUrl}/t/${topicId}`;
      const text = load(item.desc ?? '', undefined, false)
        .root()
        .text();
      return [
        {
          ...item,
          id: topicId,
          desc: text.trim().slice(0, 300),
          url: topicUrl,
          mobileUrl: topicUrl,
        },
      ];
    });

    if (data.length === 0) {
      throw new Error('No valid topics in Linux.do feed');
    }

    return { ...result, data };
  }
}
