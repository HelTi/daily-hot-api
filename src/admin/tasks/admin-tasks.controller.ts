import {
  Body,
  Controller,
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
import type {
  AdminTaskRunStatus,
  AdminTaskRunsResponse,
  AdminTaskSchedule,
  AdminTaskSchedulePreview,
  AdminTasksResponse,
  AdminTaskTriggerResponse,
  AdminTaskKey,
} from '../contracts';
import { AdminModeGuard } from '../auth/admin.guards';
import { AdminCsrfGuard } from '../auth/admin.guards';
import { AdminOriginGuard } from '../auth/admin.guards';
import { AdminSessionGuard } from '../auth/admin.guards';
import {
  ListTaskRunsQueryDto,
  PreviewTaskScheduleDto,
  UpdateTaskScheduleDto,
} from '../dto/task.dto';
import { AdminTasksService } from './admin-tasks.service';

/** 定时任务中心的调度配置、执行记录和手动触发入口。 */
@Controller('api/admin/tasks')
@UseFilters(AdminExceptionFilter)
@UseInterceptors(AdminNoStoreInterceptor)
export class AdminTasksController {
  constructor(private readonly tasksService: AdminTasksService) {}

  @Get()
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  getTasks(): Promise<AdminTasksResponse> {
    return this.tasksService.getTasks();
  }

  /** 最近执行记录：任务/状态过滤 + 分页，按开始时间倒序。 */
  @Get('runs')
  @UseGuards(AdminModeGuard, AdminSessionGuard)
  listRuns(
    @Query() query: ListTaskRunsQueryDto,
  ): Promise<AdminTaskRunsResponse> {
    return this.tasksService.listRuns({
      page: query.page,
      limit: query.limit,
      ...(query.taskKey ? { taskKey: query.taskKey as AdminTaskKey } : {}),
      ...(query.status ? { status: query.status as AdminTaskRunStatus } : {}),
      ...(query.trigger ? { trigger: query.trigger as 'cron' | 'manual' } : {}),
    });
  }

  @Patch(':taskKey/schedule')
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  updateSchedule(
    @Param('taskKey') taskKey: string,
    @Body() input: UpdateTaskScheduleDto,
  ): Promise<AdminTaskSchedule> {
    return this.tasksService.updateSchedule(taskKey, input);
  }

  @Post('schedule/preview')
  @HttpCode(HttpStatus.OK)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  previewSchedule(
    @Body() input: PreviewTaskScheduleDto,
  ): AdminTaskSchedulePreview {
    return this.tasksService.previewSchedule(input.plan);
  }

  /** 手动触发：立即 202，执行结果写入 `task_runs` 由前端轮询。 */
  @Post(':taskKey/run')
  @HttpCode(HttpStatus.ACCEPTED)
  @UseGuards(
    AdminModeGuard,
    AdminOriginGuard,
    AdminSessionGuard,
    AdminCsrfGuard,
  )
  trigger(
    @Param('taskKey') taskKey: string,
  ): Promise<AdminTaskTriggerResponse> {
    return this.tasksService.trigger(taskKey, 'admin');
  }
}
