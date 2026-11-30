import { Injectable } from '@nestjs/common';
import Redis from 'ioredis';
import { mongo } from 'mongoose';
import type {
  AdminDeploymentTestResponse,
  AdminDeploymentTestResult,
} from '../contracts';
import type { DeploymentSettings } from '../../deployment-settings/deployment-settings.registry';
import { maskMongoUri } from '../../deployment-settings/deployment-settings.registry';

/** 单项目标连接测试上限；管理 API 请求不应因此挂太久。 */
const TEST_TIMEOUT_MS = 5000;

/**
 * 部署配置的连接测试。
 *
 * 只用于后台保存前的「试连」。MongoDB 返回固定错误描述，避免外部响应携带凭据。
 */
@Injectable()
export class DeploymentConnectionTester {
  async testAll(
    settings: DeploymentSettings,
  ): Promise<AdminDeploymentTestResponse> {
    const [mongodb, redis] = await Promise.all([
      this.testMongo(settings.MONGODB_URI),
      this.testRedis(
        settings.REDIS_HOST,
        settings.REDIS_PORT,
        settings.REDIS_PASSWORD,
      ),
    ]);
    return { mongodb, redis };
  }

  async testMongo(uri: string): Promise<AdminDeploymentTestResult> {
    const preview = maskMongoUri(uri);
    if (!preview) {
      return {
        target: 'mongodb',
        ok: false,
        message: 'MongoDB 连接串缺失或格式无效',
      };
    }
    let client: mongo.MongoClient | null = null;
    try {
      client = new mongo.MongoClient(uri, {
        serverSelectionTimeoutMS: TEST_TIMEOUT_MS,
        connectTimeoutMS: TEST_TIMEOUT_MS,
      });
      await withTimeout(
        (async () => {
          await client.connect();
          await client.db().command({ ping: 1 });
        })(),
        TEST_TIMEOUT_MS + 1000,
        '连接超时',
      );
      return {
        target: 'mongodb',
        ok: true,
        message: `连接成功（${preview}）`,
      };
    } catch (error) {
      return {
        target: 'mongodb',
        ok: false,
        message: mongoFailureMessage(error),
      };
    } finally {
      await client?.close().catch(() => undefined);
    }
  }

  async testRedis(
    host: string,
    port: number,
    password: string,
  ): Promise<AdminDeploymentTestResult> {
    const client = new Redis({
      host,
      port,
      ...(password ? { password } : {}),
      lazyConnect: true,
      connectTimeout: TEST_TIMEOUT_MS,
      maxRetriesPerRequest: 0,
      enableOfflineQueue: false,
      retryStrategy: () => null,
    });
    // 未监听的 error 事件会让进程崩溃；这里只作为失败路径记录。
    client.on('error', () => undefined);
    try {
      await withTimeout(
        (async () => {
          await client.connect();
          const pong = await client.ping();
          if (pong !== 'PONG') throw new Error(`PING 返回 ${String(pong)}`);
        })(),
        TEST_TIMEOUT_MS + 1000,
        '连接超时',
      );
      return {
        target: 'redis',
        ok: true,
        message: `连接成功（${host}:${port}）`,
      };
    } catch (error) {
      return {
        target: 'redis',
        ok: false,
        message: `连接失败：${sanitize(error, password ? [password] : [])}`,
      };
    } finally {
      client.disconnect();
    }
  }
}

function mongoFailureMessage(error: unknown): string {
  if (error instanceof mongo.MongoParseError)
    return 'MongoDB 连接串或连接选项无效';
  if (error instanceof mongo.MongoServerError && error.code === 18)
    return 'MongoDB 认证失败';
  if (
    error instanceof mongo.MongoNetworkTimeoutError ||
    (error instanceof Error && error.message === '连接超时')
  )
    return 'MongoDB 连接超时';
  return 'MongoDB 连接失败，请检查服务地址、网络与认证配置';
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  message: string,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error(message)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 错误信息脱敏：替换连接串与密码原文，避免响应/日志泄露凭据。 */
function sanitize(error: unknown, secrets: string[]): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '未知错误';
  let safe = raw;
  for (const secret of secrets) {
    if (!secret) continue;
    safe = safe.split(secret).join('***');
  }
  // 兜底：任何 mongodb:// 连接串里的 user:pass 都替换成 ***。
  safe = safe.replace(/mongodb(\+srv)?:\/\/[^/\s]*@/g, 'mongodb$1://***@');
  return safe.slice(0, 300);
}
