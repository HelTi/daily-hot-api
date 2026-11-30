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
  DeploymentOverride,
  DeploymentSettingDefinition,
  DeploymentSettings,
  isDeploymentSecretConfigured,
  isDeploymentSettingKey,
  maskMongoUri,
  mergeDeploymentSettings,
  readRunningDeploymentSettings,
  validateDeploymentSettingValue,
} from '../../deployment-settings/deployment-settings.registry';
import {
  DeploymentSettingsFileError,
  DeploymentSettingsFileState,
  currentDeploymentSettingsPath,
  readDeploymentSettingsFile,
  writeDeploymentSettingsFile,
} from '../../deployment-settings/deployment-settings.store';
import { DeploymentConnectionTester } from './deployment-connection.tester';

/** 审计里的操作主体：当前只有一个管理员角色。 */
const ADMIN_ACTOR = 'admin';

/**
 * 部署配置（MongoDB / Redis 连接参数）。
 *
 * 这些值不来自 MongoDB 运行时快照，而是启动层 JSON 文件；保存只写文件，
 * 必须重启进程才生效。`requiresRestart` 通过「文件覆盖 + 当前进程启动值」
 * 与「当前进程启动值」比较得出。
 */
@Injectable()
export class AdminDeploymentSettingsService {
  private readonly logger = new Logger(AdminDeploymentSettingsService.name);
  private readonly running: DeploymentSettings;

  constructor(
    config: ConfigService,
    private readonly tester: DeploymentConnectionTester,
  ) {
    this.running = readRunningDeploymentSettings(config);
  }

  async get(): Promise<AdminDeploymentSettingsResponse> {
    const state = await this.readState();
    return this.buildResponse(state);
  }

  async update(input: {
    baseRevision: number;
    set?: Record<string, unknown>;
    reset?: string[];
  }): Promise<AdminDeploymentSettingsResponse> {
    const setEntries = input.set ?? {};
    const resetKeys = [...new Set(input.reset ?? [])];
    const fieldErrors = this.validateCommit(setEntries, resetKeys);
    if (fieldErrors.length > 0) throw invalidDeploymentSettings(fieldErrors);

    const state = await this.readState();
    if (input.baseRevision !== state.revision) {
      throw new ConflictException({
        code: 'revision_conflict',
        message: '部署配置已被其他修改更新，请重新读取后再提交',
        currentRevision: state.revision,
      });
    }

    const candidate: DeploymentOverride = { ...state.overrides };
    for (const [key, value] of Object.entries(setEntries)) {
      const result = validateDeploymentSettingValue(
        key as AdminDeploymentKey,
        value,
      );
      if (result.ok) Object.assign(candidate, { [key]: result.value });
    }
    for (const key of resetKeys) delete candidate[key as AdminDeploymentKey];

    if (overridesEqual(candidate, state.overrides)) {
      // 没有实际变化：不写文件、不递增 revision。
      return this.buildResponse(state);
    }

    const nextRevision = state.revision + 1;
    try {
      await writeDeploymentSettingsFile(currentDeploymentSettingsPath(), {
        revision: nextRevision,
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
    this.logger.log(`部署配置已保存：revision ${nextRevision}（重启后生效）`);

    return this.buildResponse({
      revision: nextRevision,
      overrides: candidate,
      updatedAt: new Date().toISOString(),
      updatedBy: ADMIN_ACTOR,
      exists: true,
    });
  }

  async test(input: {
    set?: Record<string, unknown>;
    reset?: string[];
  }): Promise<AdminDeploymentTestResponse> {
    const setEntries = input.set ?? {};
    const resetKeys = [...new Set(input.reset ?? [])];
    const fieldErrors = this.validateCommit(setEntries, resetKeys);
    if (fieldErrors.length > 0) throw invalidDeploymentSettings(fieldErrors);

    const state = await this.readState();
    const candidate: DeploymentOverride = { ...state.overrides };
    for (const [key, value] of Object.entries(setEntries)) {
      const result = validateDeploymentSettingValue(
        key as AdminDeploymentKey,
        value,
      );
      if (result.ok) Object.assign(candidate, { [key]: result.value });
    }
    for (const key of resetKeys) delete candidate[key as AdminDeploymentKey];

    const effective = mergeDeploymentSettings(this.running, candidate);
    return this.tester.testAll(effective);
  }

  private async readState(): Promise<DeploymentSettingsFileState> {
    try {
      return await readDeploymentSettingsFile(currentDeploymentSettingsPath());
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
    const effective = mergeDeploymentSettings(this.running, state.overrides);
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
      ...(definition.secret
        ? {
            currentConfigured: isDeploymentSecretConfigured(
              definition.key,
              runningValue,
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
  ) {
    const errors: Array<{ field: string; message: string }> = [];
    const seen = new Set<string>();
    for (const key of resetKeys) {
      if (seen.has(key)) {
        errors.push({ field: key, message: 'reset 中存在重复项' });
        continue;
      }
      seen.add(key);
      if (!isDeploymentSettingKey(key)) {
        errors.push({ field: key, message: '不在部署配置白名单内' });
      }
      if (Object.prototype.hasOwnProperty.call(setEntries, key)) {
        errors.push({ field: key, message: '不能同时设置与恢复继承' });
      }
    }
    for (const [key, value] of Object.entries(setEntries)) {
      if (!isDeploymentSettingKey(key)) {
        errors.push({ field: key, message: '不在部署配置白名单内' });
        continue;
      }
      const result = validateDeploymentSettingValue(key, value);
      if (!result.ok) errors.push({ field: key, message: result.message });
    }
    return errors;
  }
}

function preview(
  definition: DeploymentSettingDefinition,
  value: string | number,
): string {
  if (!definition.secret) return String(value);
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
