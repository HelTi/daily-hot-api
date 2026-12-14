import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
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
import type {
  AdminHotListInterpretResponse,
  AdminHotListResponse,
  AdminHotListSourcesResponse,
} from '../contracts';
import {
  AdminHotListInterpretDto,
  AdminHotListQueryDto,
} from '../dto/hot-list.dto';
import { AdminHotListsService } from './admin-hot-lists.service';

/**
 * 管理后台实时热点接口。
 *
 * 仅限 `ADMIN_MODE=manage` 且已登录管理员会话访问，不暴露给访客端。
 */
@Controller('api/admin/hot-lists')
@UseFilters(AdminExceptionFilter)
@UseInterceptors(AdminNoStoreInterceptor)
export class AdminHotListsController {
  constructor(private readonly adminHotListsService: AdminHotListsService) {}

  @Get('sources')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getSources(): AdminHotListSourcesResponse {
    return this.adminHotListsService.getSources();
  }

  @Get(':source')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getHotList(
    @Param('source') source: string,
    @Query() query: AdminHotListQueryDto,
  ): Promise<AdminHotListResponse> {
    return this.adminHotListsService.getHotList(source, query);
  }

  @Post('interpret')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  interpretItem(
    @Body() dto: AdminHotListInterpretDto,
  ): Promise<AdminHotListInterpretResponse> {
    return this.adminHotListsService.interpretItem(dto);
  }
}
