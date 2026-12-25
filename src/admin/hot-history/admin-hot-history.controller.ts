import {
  Controller,
  Get,
  Query,
  UseFilters,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { HistoryResponseDto } from '../../history/dto/history-response.dto';
import { SearchHistoryDto } from '../../history/dto/search-history.dto';
import { HistoryService } from '../../history/history.service';
import {
  AdminExceptionFilter,
  AdminNoStoreInterceptor,
} from '../admin-exception.filter';
import { AdminModeGuard, AdminSessionGuard } from '../auth/admin.guards';

/**
 * 管理后台热点历史只读接口。
 *
 * 将「热点历史」页查询收口到 `/api/admin/hot-history/*`，使仅放行
 * `/admin/` 与 `/api/admin/` 的反向代理无需额外暴露公开历史接口。
 */
@Controller('api/admin/hot-history')
@UseFilters(AdminExceptionFilter)
@UseInterceptors(AdminNoStoreInterceptor)
export class AdminHotHistoryController {
  constructor(private readonly historyService: HistoryService) {}

  @Get('search')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  searchHistory(
    @Query() searchDto: SearchHistoryDto,
  ): Promise<HistoryResponseDto> {
    return this.historyService.searchHistory(searchDto);
  }

  @Get('sources')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getSources(): Promise<string[]> {
    return this.historyService.getSources();
  }
}
