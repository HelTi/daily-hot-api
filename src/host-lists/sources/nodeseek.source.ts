import { Injectable } from '@nestjs/common';
import { HotSource } from '../decorators/hot-source.decorator';
import { HotListSource } from '../interfaces/hot-list-source.interface';
import { HotListGetListResponse } from '../interfaces/hot-list.interface';
import { HttpClientService } from '../../http/http.service';
import { GetListOptions } from './source.types';
import { fetchRssFeed } from './rss-feed';

@Injectable()
@HotSource({
  name: 'nodeseek',
  title: 'NodeSeek',
  type: '最新',
  link: 'https://www.nodeseek.com/',
})
export class NodeseekSource implements HotListSource {
  constructor(private readonly httpService: HttpClientService) {}

  async getList(
    _options: GetListOptions,
    noCache?: boolean,
  ): Promise<HotListGetListResponse> {
    const result = await fetchRssFeed(
      this.httpService,
      'https://rss.nodeseek.com/',
      noCache,
    );
    return {
      ...result,
      type: '最新',
      params: {
        type: {
          name: '分类',
          type: {
            all: '所有',
          },
        },
      },
    };
  }
}
