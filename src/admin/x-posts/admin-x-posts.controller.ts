import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { XPostsEnabledGuard } from '../../x-posts/x-posts-enabled.guard';
import {
  AdminXPostAccountsQueryDto,
  AdminXPostsPageQueryDto,
  CreateXPostAccountDto,
  DeleteXPostAccountQueryDto,
  PatchXPostAccountDto,
  XPostsUsernameDto,
} from '../../x-posts/x-posts.dto';
import { XPostsScheduler } from '../../x-posts/x-posts.scheduler';
import { XPostsService } from '../../x-posts/x-posts.service';
import {
  AdminExceptionFilter,
  AdminNoStoreInterceptor,
} from '../admin-exception.filter';
import {
  AdminCsrfGuard,
  AdminModeGuard,
  AdminOriginGuard,
  AdminSessionGuard,
} from '../auth/admin.guards';

@Controller('api/admin/x-posts')
@UseFilters(AdminExceptionFilter)
@UseInterceptors(AdminNoStoreInterceptor)
@UseGuards(AdminModeGuard, XPostsEnabledGuard)
export class AdminXPostsController {
  constructor(
    private readonly service: XPostsService,
    private readonly scheduler: XPostsScheduler,
  ) {}

  @Get('accounts')
  @UseGuards(AdminSessionGuard)
  listAccounts(@Query() query: AdminXPostAccountsQueryDto) {
    return this.service.listAdmin(query);
  }

  @Get('posts')
  @UseGuards(AdminSessionGuard)
  listPosts(@Query() query: AdminXPostsPageQueryDto) {
    return this.service.listAdminFeed(query);
  }

  @Get('accounts/:id')
  @UseGuards(AdminSessionGuard)
  getAccount(@Param('id') id: string) {
    return this.service.getAdminAccount(id);
  }

  @Get('accounts/:id/posts')
  @UseGuards(AdminSessionGuard)
  getPosts(@Param('id') id: string, @Query() query: AdminXPostsPageQueryDto) {
    return this.service.listAdminPosts(id, query);
  }

  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AdminOriginGuard, AdminSessionGuard, AdminCsrfGuard)
  preview(@Body() input: XPostsUsernameDto) {
    return this.service.preview(input.username);
  }

  @Post('accounts')
  @UseGuards(AdminOriginGuard, AdminSessionGuard, AdminCsrfGuard)
  create(@Body() input: CreateXPostAccountDto) {
    return this.service.create(input, 'admin');
  }

  @Patch('accounts/:id')
  @UseGuards(AdminOriginGuard, AdminSessionGuard, AdminCsrfGuard)
  patch(@Param('id') id: string, @Body() input: PatchXPostAccountDto) {
    return this.service.patch(id, input, 'admin');
  }

  @Delete('accounts/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(AdminOriginGuard, AdminSessionGuard, AdminCsrfGuard)
  remove(@Param('id') id: string, @Query() query: DeleteXPostAccountQueryDto) {
    return this.service.remove(id, query.baseRevision, 'admin');
  }

  @Post('accounts/:id/sync')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(AdminOriginGuard, AdminSessionGuard, AdminCsrfGuard)
  sync(@Param('id') id: string) {
    return this.scheduler.triggerAccount(id, 'admin');
  }

  @Post('accounts/:id/revalidate')
  @HttpCode(HttpStatus.OK)
  @UseGuards(AdminOriginGuard, AdminSessionGuard, AdminCsrfGuard)
  revalidate(@Param('id') id: string) {
    return this.service.revalidate(id, 'admin');
  }
}
