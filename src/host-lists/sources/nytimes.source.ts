import { Injectable } from '@nestjs/common';
import { HotSource } from '../decorators/hot-source.decorator';
import { HotListSource } from '../interfaces/hot-list-source.interface';
import { HotListGetListResponse } from '../interfaces/hot-list.interface';
import { HttpClientService } from '../../http/http.service';
import { GetListOptions } from './source.types';
import { fetchRssFeed } from './rss-feed';

const areaMap: Record<string, string> = {
  china: '中文网',
  global: '全球版',
};

@Injectable()
@HotSource({
  name: 'nytimes',
  title: '纽约时报',
  type: '新闻',
  link: 'https://www.nytimes.com/',
})
export class NyTimesSource implements HotListSource {
  constructor(private readonly httpService: HttpClientService) {}

  async getList(
    options: GetListOptions,
    noCache?: boolean,
  ): Promise<HotListGetListResponse> {
    const area = options?.area || 'china';
    const url =
      area === 'china'
        ? 'https://cn.nytimes.com/rss/'
        : 'https://rss.nytimes.com/services/xml/rss/nyt/World.xml';
    const result = await fetchRssFeed(this.httpService, url, noCache);
    return {
      ...result,
      type: areaMap[area],
      params: {
        type: {
          name: '地区分类',
          type: areaMap,
        },
        area: {
          name: '地区分类',
          type: areaMap,
        },
      },
    };
  }
}
