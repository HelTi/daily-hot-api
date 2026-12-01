import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import type {
  AdminXPostAccountFilters,
  AdminXPostFilters,
} from '../admin/contracts';
import { MAX_SYNC_INTERVAL, MIN_SYNC_INTERVAL } from './x-posts.input';

export class XPostsPageQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  cursor?: string;
}

export class XPostsViewQueryDto extends XPostsPageQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(512)
  username?: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  accountCursor?: string;
}

export class AdminXPostsPageQueryDto
  extends XPostsPageQueryDto
  implements AdminXPostFilters
{
  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @IsIn(['original', 'quote'])
  type?: AdminXPostFilters['type'];

  @IsOptional()
  @IsIn(['with'])
  media?: AdminXPostFilters['media'];
}

export class XPostsUsernameDto {
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  username: string;
}

export class AdminXPostAccountsQueryDto implements AdminXPostAccountFilters {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  limit?: number;

  @IsOptional()
  @IsIn(['monitored', 'all'])
  scope?: AdminXPostAccountFilters['scope'];

  @IsOptional()
  @IsString()
  @MaxLength(512)
  username?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @IsIn(['enabled', 'paused', 'review_required'])
  state?: AdminXPostAccountFilters['state'];

  @IsOptional()
  @IsIn(['public', 'hidden'])
  visibility?: AdminXPostAccountFilters['visibility'];
}

class XPostAccountSettingsDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsInt()
  @Min(MIN_SYNC_INTERVAL)
  @Max(MAX_SYNC_INTERVAL)
  intervalMinutes?: number;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  enabled?: boolean;

  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsBoolean()
  visible?: boolean;
}

export class CreateXPostAccountDto extends XPostAccountSettingsDto {
  @IsString()
  @MinLength(1)
  @MaxLength(512)
  username: string;
}

export class PatchXPostAccountDto extends XPostAccountSettingsDto {
  @IsInt()
  @Min(1)
  baseRevision: number;
}

export class DeleteXPostAccountQueryDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  baseRevision: number;
}
