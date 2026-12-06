import { Injectable } from '@nestjs/common';
import { HotSource } from '../decorators/hot-source.decorator';
import { HotListSource } from '../interfaces/hot-list-source.interface';
import { HotListGetListResponse } from '../interfaces/hot-list.interface';
import { HttpClientService } from '../../http/http.service';
import { GetListOptions } from './source.types';
import { load } from 'cheerio';
import { fetchRssFeed } from './rss-feed';

@Injectable()
@HotSource({
  name: 'producthunt',
  title: 'Product Hunt',
  type: 'Feed',
  description: 'The best new products, every day',
  link: 'https://www.producthunt.com/',
})
export class ProductHuntSource implements HotListSource {
  constructor(private readonly httpService: HttpClientService) {}

  async getList(
    _options: GetListOptions,
    noCache?: boolean,
  ): Promise<HotListGetListResponse> {
    const result = await fetchRssFeed(
      this.httpService,
      'https://www.producthunt.com/feed',
      noCache,
    );

    return {
      ...result,
      data: result.data.map((item) => {
        const postId = /^tag:www\.producthunt\.com,2005:Post\/(\d+)$/.exec(
          String(item.id),
        )?.[1];
        const $ = load(item.desc ?? '', undefined, false);
        return {
          ...item,
          id: postId ?? item.id,
          desc: $('p').first().text().trim() || undefined,
        };
      }),
    };
  }
}
