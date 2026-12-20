import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  Max,
  Min,
  ValidateIf,
} from 'class-validator';
import { Type } from 'class-transformer';
import { SCHEDULED_TASK_KEYS } from '../../task-runs/task.registry';
import type {
  AdminTaskSchedulePatch,
  TaskScheduleNotifications,
  TaskSchedulePlan,
} from '../contracts';

/**
 * 执行记录列表的查询参数。
 *
 * `taskKey` / `status` 用白名单校验：未知任务返回 400（而不是空列表），
 * 分页参数有上下界，避免 limit 过大拖垮查询。
 */
export class ListTaskRunsQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @IsIn([...SCHEDULED_TASK_KEYS])
  taskKey?: string;

  @IsOptional()
  @IsIn(['running', 'success', 'failed'])
  status?: string;

  @IsOptional()
  @IsIn(['cron', 'manual'])
  trigger?: string;
}

export class UpdateTaskScheduleDto implements AdminTaskSchedulePatch {
  @IsInt()
  @Min(0)
  baseRevision: number;

  @IsBoolean()
  enabled: boolean;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsObject()
  plan?: TaskSchedulePlan;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsObject()
  notifications?: TaskScheduleNotifications;
}

export class PreviewTaskScheduleDto {
  @IsObject()
  plan: TaskSchedulePlan;
}
