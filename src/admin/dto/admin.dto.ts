import {
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';

/**
 * 管理 API 的请求 DTO。
 *
 * 全局 `ValidationPipe` 已开启 `whitelist` + `forbidNonWhitelisted`，
 * 因此这里只要声明允许的字段：未知属性会直接 400，不会被拼进 Mongo 更新。
 */

export class AdminLoginDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  username: string;

  @IsString()
  @MinLength(1)
  @MaxLength(128)
  password: string;
}

export class AdminCommitSettingsDto {
  @IsInt()
  @Min(0)
  baseRevision: number;

  /**
   * 只允许注册表中的键；值的类型与范围由 `settings.registry.ts` 逐键校验，
   * 这里保持 `Record<string, unknown>`，避免客户端对象被直接当作更新表达式。
   */
  @IsOptional()
  @IsObject()
  set?: Record<string, unknown>;

  @IsOptional()
  @IsString({ each: true })
  reset?: string[];
}

export class AdminHistoryQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
