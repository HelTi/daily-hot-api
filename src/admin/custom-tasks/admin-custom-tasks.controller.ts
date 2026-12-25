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
  AdminCustomTaskAiAssistResponse,
  AdminCustomTaskPortfolioHistoryResponse,
  AdminCustomTaskQuotePreviewResponse,
  AdminCustomTaskRunsResponse,
  AdminCustomTasksCapabilitiesResponse,
  AdminCustomTasksListResponse,
  AdminCustomTaskTriggerResponse,
  CustomTaskDetail,
  CustomTaskRunDetail,
} from '../contracts';
import { AdminCustomTasksService } from './admin-custom-tasks.service';

@Controller('api/admin/custom-tasks')
@UseFilters(AdminExceptionFilter)
@UseInterceptors(AdminNoStoreInterceptor)
export class AdminCustomTasksController {
  constructor(private readonly service: AdminCustomTasksService) {}

  @Get('capabilities')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getCapabilities(): AdminCustomTasksCapabilitiesResponse {
    return this.service.getCapabilities();
  }

  @Post('quotes/preview')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  previewPortfolioQuotes(
    @Body() body: Record<string, unknown>,
  ): Promise<AdminCustomTaskQuotePreviewResponse> {
    return this.service.previewPortfolioQuotes(body);
  }

  @Post('ai-assist')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  assistForm(
    @Body() body: Record<string, unknown>,
  ): Promise<AdminCustomTaskAiAssistResponse> {
    return this.service.assistForm(body);
  }

  @Get()
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  listTasks(): Promise<AdminCustomTasksListResponse> {
    return this.service.listTasks();
  }

  @Get(':id')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getTask(@Param('id') id: string): Promise<CustomTaskDetail> {
    return this.service.getTask(id);
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  createTask(@Body() body: Record<string, unknown>): Promise<CustomTaskDetail> {
    return this.service.createTask(body);
  }

  @Patch(':id')
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  updateTask(
    @Param('id') id: string,
    @Body() body: Record<string, unknown>,
  ): Promise<CustomTaskDetail> {
    return this.service.updateTask(id, body);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  deleteTask(@Param('id') id: string): Promise<void> {
    return this.service.deleteTask(id);
  }

  @Post(':id/run')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  triggerRun(@Param('id') id: string): Promise<AdminCustomTaskTriggerResponse> {
    return this.service.triggerRun(id, { sendDelivery: true });
  }

  @Post(':id/preview')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  triggerPreview(
    @Param('id') id: string,
  ): Promise<AdminCustomTaskTriggerResponse> {
    return this.service.triggerRun(id, { sendDelivery: false });
  }

  @Get(':id/portfolio-history')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getPortfolioHistory(
    @Param('id') id: string,
  ): Promise<AdminCustomTaskPortfolioHistoryResponse> {
    return this.service.getPortfolioHistory(id);
  }

  @Get(':id/runs')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  listRuns(
    @Param('id') id: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ): Promise<AdminCustomTaskRunsResponse> {
    const parsedPage = page ? Number(page) : 1;
    const parsedLimit = limit ? Number(limit) : 20;
    return this.service.listRuns(
      id,
      Number.isFinite(parsedPage) ? parsedPage : 1,
      Number.isFinite(parsedLimit) ? parsedLimit : 20,
    );
  }

  @Get(':id/runs/:runId')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getRunDetail(
    @Param('id') id: string,
    @Param('runId') runId: string,
  ): Promise<CustomTaskRunDetail> {
    return this.service.getRunDetail(id, runId);
  }
}
