import { IsInt, IsObject, IsOptional, IsString, Min } from 'class-validator';

/**
 * 部署配置提交/测试的请求 DTO。
 *
 * `set` 的键与值由 `deployment-settings.registry.ts` 逐键校验：这里只保留
 * 形状，避免客户端对象被直接当作更新表达式。
 */
export class AdminDeploymentCommitDto {
  @IsInt()
  @Min(0)
  baseRevision: number;

  @IsOptional()
  @IsObject()
  set?: Record<string, unknown>;

  @IsOptional()
  @IsString({ each: true })
  reset?: string[];
}

export class AdminDeploymentTestDto {
  @IsOptional()
  @IsObject()
  set?: Record<string, unknown>;

  @IsOptional()
  @IsString({ each: true })
  reset?: string[];
}
