import {
  BadRequestException,
  Controller,
  Get,
  Header,
  Param,
  Query,
  Render,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { Response } from 'express';
import { XPostsEnabledGuard } from './x-posts-enabled.guard';
import { XPostsPageQueryDto, XPostsViewQueryDto } from './x-posts.dto';
import { XPostsError } from './x-posts.errors';
import { XPostsService } from './x-posts.service';
import type { XPostsPage, XPostsSyncStatus } from './x-posts.types';

const syncLabels: Record<XPostsSyncStatus, string> = {
  pending: '等待首次同步',
  ready: '同步正常',
  delayed: '同步延迟',
  paused: '已暂停同步',
};
const displayTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  dateStyle: 'short',
  timeStyle: 'short',
});

@Controller()
@UseGuards(XPostsEnabledGuard)
export class XPostsController {
  constructor(private readonly service: XPostsService) {}

  @Get('api/x-posts/accounts')
  @Header('Cache-Control', 'no-store')
  listAccounts(@Query() query: XPostsPageQueryDto) {
    return this.service.listPublic(query);
  }

  @Get('api/x-posts/accounts/:username/posts')
  @Header('Cache-Control', 'no-store')
  async getPosts(
    @Param('username') username: string,
    @Query() query: XPostsPageQueryDto,
  ) {
    const page = await this.service.findPublicPosts(username, query);
    if (!page)
      throw new XPostsError('x_account_not_found', '此账号尚未公开监控', 404);
    return page;
  }

  @Get('x-posts')
  @Render('x-posts')
  @Header('Cache-Control', 'no-store')
  async renderPosts(
    @Query() query: XPostsViewQueryDto,
    @Res({ passthrough: true }) response: Response,
  ) {
    const username = query.username?.trim() ?? '';
    const directory = await this.service.listPublic({
      cursor: query.accountCursor,
    });
    let page: XPostsPage | null = null;
    let notice: string | null = null;
    if (username) {
      try {
        page = await this.service.findPublicPosts(username, query);
        if (!page) {
          response.status(404);
          notice = '此账号尚未公开监控';
        }
      } catch (error) {
        if (
          !(error instanceof BadRequestException) &&
          !(error instanceof XPostsError && error.getStatus() === 400)
        )
          throw error;
        response.status(400);
        notice = error.message;
      }
    }

    return {
      username,
      notice,
      accounts: directory.items.map((account) => ({
        ...account,
        href: viewUrl({ username: account.username }),
      })),
      moreAccounts: directory.nextCursor
        ? viewUrl({
            ...(username && { username }),
            accountCursor: directory.nextCursor,
          })
        : null,
      account: page?.account,
      syncLabel: page ? syncLabels[page.sync.status] : null,
      lastSuccess: page?.sync.lastSuccessAt
        ? displayTime.format(new Date(page.sync.lastSuccessAt))
        : null,
      posts: page?.items.map((post) => ({
        ...post,
        timeLabel: displayTime.format(new Date(post.publishedAt)),
      })),
      morePosts: page?.nextCursor
        ? viewUrl({
            username,
            cursor: page.nextCursor,
            ...(query.accountCursor && { accountCursor: query.accountCursor }),
          })
        : null,
      firstPage: query.cursor && page ? viewUrl({ username }) : null,
    };
  }
}

function viewUrl(params: Record<string, string>): string {
  return '/x-posts?' + new URLSearchParams(params).toString();
}
