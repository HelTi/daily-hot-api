import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { HotListsService } from './hot-lists.service';
import { HotListQueryDto } from './dto/hot-list.dto';
import type { Response } from 'express';
import { RssService } from '../rss/rss.service';
import { RuntimeSettingsService } from '../runtime-settings/runtime-settings.service';

@Controller('hot-lists')
export class HotListsController {
  constructor(
    private readonly hotListsService: HotListsService,
    private readonly runtimeSettings: RuntimeSettingsService,
    private readonly rssService: RssService,
  ) {}

  @Get('all')
  getAllSources() {
    const sources = this.hotListsService.getAllSourcesWithMetadata();
    return {
      code: 200,
      count: sources.length,
      routes: sources.map(({ name, title }) => ({
        name,
        title,
        path: `/${name}`,
      })),
    };
  }

  @Get(':source')
  async getHotList(
    @Param('source') source: string,
    @Query() query: HotListQueryDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    // 快照决定「禁止强刷来源」与 RSS 默认值，必须在任何上游请求之前取到：
    // 未就绪时由 requireSnapshot 直接抛 503，避免用未知配置发起抓取。
    const snapshot = this.runtimeSettings.requireSnapshot();
    const { limit, rss, ...otherParams } = query;
    let { noCache = false } = query;
    // 获取不允许手动刷新的源（运行时配置里已是 string[]，无需再按逗号拆分）
    const hasNotRefresh =
      snapshot.values.NOT_ALLOWED_REFRESH_SOURCE.includes(source);

    if (hasNotRefresh) {
      noCache = false;
    }

    // 获取热榜数据
    const listData = await this.hotListsService.getHotList(
      source,
      {
        limit: limit ? parseInt(limit, 10) : undefined,
        rss,
        ...otherParams, // 动态传递所有其他参数
      },
      noCache,
    );

    // 限制条目
    if (limit && listData?.data?.length > parseInt(limit)) {
      listData.total = parseInt(limit);
      listData.data = listData.data.slice(0, parseInt(limit));
    }

    // RSS 输出：请求显式指定 rss 时优先，否则读取运行时配置的默认值
    const rssEnabled = rss || snapshot.values.RSS_MODE;
    if (rssEnabled) {
      const rssContent = this.rssService.generateRss(listData);
      res.header('Content-Type', 'application/xml; charset=utf-8');
      return rssContent;
    }

    return { code: 200, ...listData };
  }
}
