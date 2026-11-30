import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  RuntimeSettingsChangeRecord,
  RuntimeSettingsRepository,
  RuntimeSettingsRevisionConflictError,
} from '../../database/repositories/runtime-settings.repository';
import {
  EditableOverride,
  EditableSettingKey,
  isEditableSettingKey,
  overridesEqual,
  validateSettingValue,
} from '../../runtime-settings/settings.registry';
import { RuntimeSettingsService } from '../../runtime-settings/runtime-settings.service';
import type {
  AdminCommitRequestInput,
  AdminFieldError,
  AdminHistoryResponse,
  AdminSettingsResponse,
} from '../contracts';

/** 审计里的操作主体：首版只有一个管理员角色。 */
const ADMIN_ACTOR = 'admin';

/**
 * 后台配置的读写。
 *
 * 提交是一批原子操作：先校验整批，再按客户端给出的 `baseRevision` 做带版本
 * 条件的写入；任何一项错误都终止整批，不会出现「写了一半」。
 */
@Injectable()
export class AdminSettingsService {
  private readonly logger = new Logger(AdminSettingsService.name);

  constructor(
    private readonly repository: RuntimeSettingsRepository,
    private readonly runtimeSettings: RuntimeSettingsService,
  ) {}

  /** 读取配置。先刷新一次主库版本，避免返回过期 revision 让用户白填一遍。 */
  async getSettings(): Promise<AdminSettingsResponse> {
    await this.runtimeSettings.refresh();
    this.runtimeSettings.assertWritable();
    if (!this.runtimeSettings.isReady()) {
      throw new ServiceUnavailableException({
        code: 'unavailable',
        message: '配置存储暂不可用，请稍后重试',
      });
    }
    return this.runtimeSettings.buildSettingsResponse();
  }

  /** 变更记录：按版本倒序，只含键名与操作，不含凭据、Cookie 或请求体。 */
  async getHistory(limit: number): Promise<AdminHistoryResponse> {
    this.runtimeSettings.assertWritable();
    const changes = await this.withStorage(() =>
      this.repository.findHistory(limit),
    );
    return {
      items: changes.map((change) => ({
        revision: change.revision,
        at:
          change.at instanceof Date
            ? change.at.toISOString()
            : new Date(change.at).toISOString(),
        actor: change.actor,
        setKeys: change.setKeys ?? [],
        resetKeys: change.resetKeys ?? [],
      })),
    };
  }

  /**
   * 提交一组 `set` / `reset`。
   *
   * 步骤固定为：整批校验 → 读主库当前版本 → 版本比对 → 计算新覆盖集 →
   * 带版本条件的原子写入 → 安装本实例快照 → 返回新状态。
   */
  async commit(dto: AdminCommitRequestInput): Promise<AdminSettingsResponse> {
    this.runtimeSettings.assertWritable();
    const context = this.runtimeSettings.getOptionsContext();
    const setEntries = dto.set ?? {};
    const resetEntries = dto.reset ?? [];

    const fieldErrors: AdminFieldError[] = [];
    const setKeys = Object.keys(setEntries);
    const resetKeys = [...new Set(resetEntries)];

    if (resetKeys.length !== resetEntries.length) {
      fieldErrors.push({ field: 'reset', message: '存在重复的恢复项' });
    }
    for (const key of setKeys) {
      if (!isEditableSettingKey(key)) {
        fieldErrors.push({ field: key, message: '不在可编辑白名单内' });
      }
    }
    for (const key of resetKeys) {
      if (!isEditableSettingKey(key)) {
        fieldErrors.push({ field: key, message: '不在可编辑白名单内' });
      }
    }
    for (const key of resetKeys) {
      if (Object.prototype.hasOwnProperty.call(setEntries, key)) {
        fieldErrors.push({ field: key, message: '不能同时设置与恢复继承' });
      }
    }
    if (fieldErrors.length > 0) {
      throw invalidSettings(fieldErrors);
    }

    const validated: EditableOverride = {};
    for (const key of setKeys) {
      const result = validateSettingValue(
        key as EditableSettingKey,
        setEntries[key],
        context,
      );
      if (!result.ok) {
        fieldErrors.push({ field: key, message: result.message });
        continue;
      }
      if (
        key === 'OPENAI_API_BASE_URL' &&
        typeof result.value === 'string' &&
        !this.runtimeSettings.isTrustedOpenAiBaseUrl(result.value)
      ) {
        fieldErrors.push({
          field: key,
          message: '只允许使用与启动配置相同的协议、主机和端口',
        });
        continue;
      }
      Object.assign(validated, { [key]: result.value });
    }
    if (fieldErrors.length > 0) {
      throw invalidSettings(fieldErrors);
    }

    const current = await this.withStorage(() =>
      this.runtimeSettings.readStoredSettings(),
    );
    this.runtimeSettings.assertWritable();
    const currentRevision = current.revision;
    if (dto.baseRevision !== currentRevision) {
      throw revisionConflict(currentRevision);
    }

    const currentOverrides = current.overrides;
    const candidate: EditableOverride = { ...currentOverrides, ...validated };
    for (const key of resetKeys) {
      delete candidate[key as EditableSettingKey];
    }

    if (overridesEqual(currentOverrides, candidate)) {
      // 覆盖集确实没有变化：不写库、不递增版本（版本号的语义是「覆盖集变了」）。
      return this.runtimeSettings.buildSettingsResponse();
    }

    const change: RuntimeSettingsChangeRecord = {
      revision: currentRevision + 1,
      at: new Date(),
      actor: ADMIN_ACTOR,
      setKeys,
      resetKeys,
    };

    try {
      if (!current.exists) {
        // 首次修改用 insertOne；并发首写会撞重复主键，转换成 409。
        await this.repository.insertInitial({
          overrides: candidate,
          change,
        });
      } else {
        const updated = await this.repository.replaceWithRevision({
          baseRevision: dto.baseRevision,
          overrides: candidate,
          change,
        });
        if (!updated) {
          throw revisionConflict(
            await this.readCurrentRevision(currentRevision),
          );
        }
      }
    } catch (error) {
      if (error instanceof RuntimeSettingsRevisionConflictError) {
        throw revisionConflict(
          await this.readCurrentRevision(currentRevision + 1),
        );
      }
      if (error instanceof HttpException) throw error;
      throw this.storageUnavailable(error);
    }

    await this.runtimeSettings.installCommitted(
      {
        revision: change.revision,
        overrides: candidate,
      },
      current.restoreGeneration,
    );
    this.runtimeSettings.assertWritable();
    this.logger.log(
      `运行时配置已更新：版本 ${change.revision}` +
        (setKeys.length > 0 ? `，设置 ${setKeys.join(',')}` : '') +
        (resetKeys.length > 0 ? `，恢复继承 ${resetKeys.join(',')}` : ''),
    );
    return this.runtimeSettings.buildSettingsResponse();
  }

  /** 冲突时尽量给出主库真实版本；读不到就退回已知版本 + 1。 */
  private async readCurrentRevision(fallback: number): Promise<number> {
    try {
      return (await this.runtimeSettings.readStoredSettings()).revision;
    } catch (error) {
      if (error instanceof HttpException) throw error;
      return fallback;
    }
  }

  private async withStorage<T>(operation: () => Promise<T>): Promise<T> {
    try {
      return await operation();
    } catch (error) {
      if (error instanceof HttpException) throw error;
      throw this.storageUnavailable(error);
    }
  }

  private storageUnavailable(error: unknown): ServiceUnavailableException {
    const reason = error instanceof Error ? error.message : String(error);
    this.logger.error(`管理配置存储不可用: ${reason}`);
    return new ServiceUnavailableException({
      code: 'unavailable',
      message: '配置存储暂不可用，请稍后重试',
    });
  }
}

function invalidSettings(fieldErrors: AdminFieldError[]): BadRequestException {
  return new BadRequestException({
    code: 'invalid_request',
    message: '提交的配置项不合法',
    fieldErrors,
  });
}

function revisionConflict(currentRevision: number): ConflictException {
  return new ConflictException({
    code: 'revision_conflict',
    message: '配置已被其他修改更新，请重新读取后再提交',
    currentRevision,
  });
}
