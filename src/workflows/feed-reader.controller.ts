import {
  Controller,
  Get,
  HttpStatus,
  Param,
  Query,
  Render,
  Res,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  FeedNoStoreInterceptor,
  WorkflowsActiveGuard,
} from './feed-no-store.interceptor';
import { FeedsPublicService } from './feeds-public.service';

@Controller('feeds')
@UseGuards(WorkflowsActiveGuard)
@UseInterceptors(FeedNoStoreInterceptor)
export class FeedReaderController {
  constructor(private readonly feeds: FeedsPublicService) {}

  @Get()
  @Render('feeds-directory')
  async renderDirectory() {
    const channels = await this.feeds.listPublicDirectory();
    return {
      title: '简报栏目目录',
      channels,
      hasChannels: channels.length > 0,
    };
  }

  @Get(':slug')
  async renderDetail(
    @Param('slug') slug: string,
    @Query('issue') issueId: string | undefined,
    @Res() response: Response,
  ) {
    const trimmedIssue =
      typeof issueId === 'string' && issueId.trim() !== ''
        ? issueId.trim()
        : undefined;
    const view = await this.feeds.getReaderDetailPage(slug, trimmedIssue);
    if (!view) {
      response.status(HttpStatus.NOT_FOUND).render('feeds-error', {
        title: '该期内容已不可读',
        message: '该期内容已不可读或所属栏目未开放公开阅读。',
      });
      return;
    }

    response.render('feeds-detail', {
      ...view,
      isGroupedLayout: view.cards?.layout === 'grouped',
      isListLayout: view.cards?.layout === 'list',
      listItems: view.cards?.layout === 'list' ? view.cards.items : [],
      groupedItems: view.cards?.layout === 'grouped' ? view.cards.groups : [],
    });
  }
}
