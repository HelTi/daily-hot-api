import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  AdminDeploymentField,
  AdminDeploymentKey,
  AdminDeploymentSettingsResponse,
  AdminDeploymentTestResponse,
} from '../contracts';
import {
  DEPLOYMENT_SETTING_DEFINITIONS,
  DEPLOYMENT_SETTING_KEYS,
  DEFAULT_MONGODB_URI,
  DeploymentOverride,
  DeploymentSettingDefinition,
  DeploymentSettings,
  inheritsRedisPasswordAtDifferentTarget,
  isDeploymentSecretConfigured,
  isDeploymentSettingKey,
  maskMongoUri,
  mergeDeploymentSettings,
  parseMongoUri,
  readRunningDeploymentSettings,
  sameRedisTarget,
  validateDeploymentSettingValue,
} from '../../deployment-settings/deployment-settings.registry';
import { getStartupDeploymentSettings } from '../../deployment-settings/deployment-settings.bootstrap';
import {
  DeploymentSettingsFileError,
  DeploymentSettingsFileState,
  currentDeploymentSettingsPath,
  readDeploymentSettingsFile,
  withDeploymentSettingsFileLock,
  writeDeploymentSettingsFile,
} from '../../deployment-settings/deployment-settings.store';
import { DeploymentConnectionTester } from './deployment-connection.tester';

/** 审计里的操作主体：当前只有一个管理员角色。 */
const ADMIN_ACTOR = 'admin';

interface DeploymentPatch {
  set: DeploymentOverride;
  reset: AdminDeploymentKey[];
}

/**
 * 部署配置（MongoDB / Redis 连接参数）。
 *
 * 这些值不来自 MongoDB 运行时快照，而是启动层 JSON 文件；保存只写文件，
 * 必须重启进程才生效。Redis 启动密码和文件中的密码分别绑定各自的目标。
 */
@Injectable()
export class AdminDeploymentSettingsService {
  private readonly logger = new Logger(AdminDeploymentSettingsService.name);
  private readonly running: DeploymentSettings;
  private readonly baseline: DeploymentSettings;

  constructor(
    config: ConfigService,
    private readonly tester: DeploymentConnectionTester,
  ) {
    this.running = readRunningDeploymentSettings(config);
    const startup = getStartupDeploymentSettings();
    const baseline = startup?.baseline ?? this.running;
    const requiresMongoUri =
      startup?.requiresMongoUri ?? process.env.NODE_ENV === 'production';
    this.baseline = {
      ...baseline,
      MONGODB_URI:
        baseline.MONGODB_URI || (requiresMongoUri ? '' : DEFAULT_MONGODB_URI),
    };
  }

  async get(): Promise<AdminDeploymentSettingsResponse> {
    const state = await this.readState(currentDeploymentSettingsPath());
    return this.buildResponse(state);
  }

  async update(input: {
    baseRevision: number;
    set?: Record<string, unknown>;
    reset?: string[];
  }): Promise<AdminDeploymentSettingsResponse> {
    const patch = this.validateCommit(input.set ?? {}, input.reset ?? []);
    const path = currentDeploymentSettingsPath();
    return withDeploymentSettingsFileLock(path, async () => {
      const state = await this.readState(path);
      if (input.baseRevision !== state.revision) {
        throw new ConflictException({
          code: 'revision_conflict',
          message: '部署配置已被其他修改更新，请重新读取后再提交',
          currentRevision: state.revision,
        });
      }

      const candidate = this.buildCandidate(state.overrides, patch);
      if (overridesEqual(candidate, state.overrides)) {
        return this.buildResponse(state);
      }

      const revision = state.revision + 1;
      try {
        await writeDeploymentSettingsFile(path, {
          revision,
          overrides: candidate,
          updatedBy: ADMIN_ACTOR,
        });
      } catch (error) {
        this.logger.error(
          `写入部署配置失败：${error instanceof Error ? error.message : 'unknown error'}`,
        );
        throw new ServiceUnavailableException({
          code: 'unavailable',
          message: '无法写入部署配置文件，请检查配置目录权限后重试',
        });
      }
      this.logger.log(`部署配置已保存：revision ${revision}（重启后生效）`);

      return this.buildResponse({
        revision,
        overrides: candidate,
        updatedAt: new Date().toISOString(),
        updatedBy: ADMIN_ACTOR,
        exists: true,
      });
    });
  }

  async test(input: {
    set?: Record<string, unknown>;
    reset?: string[];
  }): Promise<AdminDeploymentTestResponse> {
    const patch = this.validateCommit(input.set ?? {}, input.reset ?? []);
    const state = await this.readState(currentDeploymentSettingsPath());
    const candidate = this.buildCandidate(state.overrides, patch);
    return this.tester.testAll(this.resolveSettings(candidate));
  }

  private buildCandidate(
    current: DeploymentOverride,
    patch: DeploymentPatch,
  ): DeploymentOverride {
    const candidate = { ...current, ...patch.set };
    for (const key of patch.reset) delete candidate[key];

    const before = mergeDeploymentSettings(this.baseline, current);
    const after = mergeDeploymentSettings(this.baseline, candidate);
    if (
      patch.reset.includes('MONGODB_URI') &&
      !parseMongoUri(after.MONGODB_URI)
    ) {
      throw invalidDeploymentSettings([
        {
          field: 'MONGODB_URI',
          message: '恢复继承需要启动配置中有有效的 MongoDB 连接串',
        },
      ]);
    }
    if (!Number.isFinite(after.REDIS_PORT)) {
      throw invalidDeploymentSettings([
        {
          field: 'REDIS_PORT',
          message: '启动配置中的 Redis 端口无效，请设置有效端口',
        },
      ]);
    }
    const targetChanged = !sameRedisTarget(before, after);
    const unboundStartupPassword = inheritsRedisPasswordAtDifferentTarget(
      this.baseline,
      candidate,
    );
    const movingFilePassword =
      targetChanged &&
      !!candidate.REDIS_PASSWORD &&
      patch.set.REDIS_PASSWORD === undefined;
    if (
      movingFilePassword ||
      (unboundStartupPassword &&
        (targetChanged || patch.reset.includes('REDIS_PASSWORD')))
    ) {
      throw invalidDeploymentSettings([
        {
          field: 'REDIS_PASSWORD',
          message: '请为该 Redis 地址和端口填写密码，或选择无密码',
        },
      ]);
    }
    return candidate;
  }

  private resolveSettings(overrides: DeploymentOverride): DeploymentSettings {
    const settings = mergeDeploymentSettings(this.baseline, overrides);
    if (inheritsRedisPasswordAtDifferentTarget(this.baseline, overrides)) {
      settings.REDIS_PASSWORD = '';
    }
    return settings;
  }

  private async readState(path: string): Promise<DeploymentSettingsFileState> {
    try {
      return await readDeploymentSettingsFile(path);
    } catch (error) {
      const reason =
        error instanceof DeploymentSettingsFileError
          ? error.message
          : '未知错误';
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message: `部署配置文件不可用：${reason}`,
      });
    }
  }

  private buildResponse(
    state: DeploymentSettingsFileState,
  ): AdminDeploymentSettingsResponse {
    const effective = this.resolveSettings(state.overrides);
    const fields = DEPLOYMENT_SETTING_DEFINITIONS.map((definition) =>
      this.buildField(definition, state),
    );
    return {
      file: currentDeploymentSettingsPath(),
      revision: state.revision,
      updatedAt: state.updatedAt,
      updatedBy: state.updatedBy,
      requiresRestart: DEPLOYMENT_SETTING_KEYS.some(
        (key) => effective[key] !== this.running[key],
      ),
      fields,
    };
  }

  private buildField(
    definition: DeploymentSettingDefinition,
    state: DeploymentSettingsFileState,
  ): AdminDeploymentField {
    const overridden = Object.prototype.hasOwnProperty.call(
      state.overrides,
      definition.key,
    );
    const runningValue = this.running[definition.key];
    const baselineValue = this.baseline[definition.key];
    const overrideValue = overridden
      ? state.overrides[definition.key]
      : undefined;
    return {
      key: definition.key,
      group: definition.group,
      groupLabel: definition.groupLabel,
      label: definition.label,
      type: definition.type,
      secret: definition.secret,
      ...(definition.min !== undefined ? { min: definition.min } : {}),
      ...(definition.max !== undefined ? { max: definition.max } : {}),
      ...(definition.maxLength !== undefined
        ? { maxLength: definition.maxLength }
        : {}),
      appliesOn: definition.appliesOn,
      ...(definition.description !== undefined
        ? { description: definition.description }
        : {}),
      currentPreview: preview(definition, runningValue),
      baselinePreview: preview(definition, baselineValue),
      ...(definition.secret
        ? {
            currentConfigured: isDeploymentSecretConfigured(
              definition.key,
              runningValue,
            ),
            baselineConfigured: isDeploymentSecretConfigured(
              definition.key,
              baselineValue,
            ),
          }
        : {}),
      overridden,
      overridePreview:
        overrideValue === undefined ? '' : preview(definition, overrideValue),
      ...(definition.secret && overrideValue !== undefined
        ? {
            overrideConfigured: isDeploymentSecretConfigured(
              definition.key,
              overrideValue,
            ),
          }
        : {}),
    };
  }

  private validateCommit(
    setEntries: Record<string, unknown>,
    resetKeys: string[],
  ): DeploymentPatch {
    const errors: Array<{ field: string; message: string }> = [];
    const patch: DeploymentPatch = { set: {}, reset: [] };
    for (const key of new Set(resetKeys)) {
      if (!isDeploymentSettingKey(key)) {
        errors.push({ field: key, message: '不在部署配置白名单内' });
        continue;
      }
      if (Object.prototype.hasOwnProperty.call(setEntries, key)) {
        errors.push({ field: key, message: '不能同时设置与恢复继承' });
      }
      patch.reset.push(key);
    }
    for (const [key, value] of Object.entries(setEntries)) {
      if (!isDeploymentSettingKey(key)) {
        errors.push({ field: key, message: '不在部署配置白名单内' });
        continue;
      }
      const result = validateDeploymentSettingValue(key, value);
      if (result.ok) Object.assign(patch.set, { [key]: result.value });
      else errors.push({ field: key, message: result.message });
    }
    if (errors.length > 0) throw invalidDeploymentSettings(errors);
    return patch;
  }
}

function preview(
  definition: DeploymentSettingDefinition,
  value: string | number,
): string {
  if (!definition.secret) return Number.isNaN(value) ? '' : String(value);
  if (definition.key === 'MONGODB_URI') return maskMongoUri(String(value));
  return '';
}

function overridesEqual(
  left: DeploymentOverride,
  right: DeploymentOverride,
): boolean {
  return DEPLOYMENT_SETTING_KEYS.every((key) => {
    const leftHas = Object.prototype.hasOwnProperty.call(left, key);
    const rightHas = Object.prototype.hasOwnProperty.call(right, key);
    return leftHas === rightHas && left[key] === right[key];
  });
}

function invalidDeploymentSettings(
  fieldErrors: Array<{ field: string; message: string }>,
) {
  return new BadRequestException({
    code: 'invalid_request',
    message: '提交的部署配置不合法',
    fieldErrors,
  });
}
