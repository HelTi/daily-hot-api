import { Injectable } from '@nestjs/common';
import { RuntimeSettingsService } from '../../runtime-settings/runtime-settings.service';
import type {
  NotificationChannel,
  NotificationChannelCheck,
  NotificationMessage,
} from '../notifications.types';
import { redactSecret } from './email-smtp.config';
import {
  postJsonHttps,
  safeJsonParse,
  type PostJsonHttpsOptions,
  type PostJsonHttpsResult,
} from './notification-http';

const TELEGRAM_API_BASE = 'https://api.telegram.org';
const MAX_TELEGRAM_TEXT_CHARS = 3_900;
const BOT_TOKEN_PATTERN = /^\d+:[A-Za-z0-9_-]{20,}$/;
const CHAT_ID_PATTERN = /^(?:-?\d+|@[A-Za-z0-9_]{5,})$/;

export interface TelegramChannelConfig {
  botToken: string;
  chatId: string;
}

export type TelegramHttpPostFn = (
  options: PostJsonHttpsOptions,
) => Promise<PostJsonHttpsResult>;

@Injectable()
export class TelegramNotificationChannel implements NotificationChannel {
  readonly id = 'telegram' as const;
  readonly name = 'Telegram 机器人';
  private readonly httpPost: TelegramHttpPostFn;

  constructor(private readonly runtimeSettings: RuntimeSettingsService) {
    this.httpPost = postJsonHttps;
  }

  inspectConfig(): NotificationChannelCheck<TelegramChannelConfig> {
    let botToken: string;
    let chatId: string;

    if (this.runtimeSettings.isReady()) {
      botToken = this.runtimeSettings.get('TELEGRAM_BOT_TOKEN').trim();
      chatId = this.runtimeSettings.get('TELEGRAM_CHAT_ID').trim();
    } else if (this.runtimeSettings.adminMode === 'off') {
      const baseline = this.runtimeSettings.getBaseline();
      botToken = baseline.TELEGRAM_BOT_TOKEN.trim();
      chatId = baseline.TELEGRAM_CHAT_ID.trim();
    } else {
      return {
        ok: false,
        reason: 'unconfigured',
        message: '运行时配置尚未就绪',
      };
    }

    if (!botToken && !chatId) {
      return {
        ok: false,
        reason: 'unconfigured',
        message: '未配置 TELEGRAM_BOT_TOKEN 与 TELEGRAM_CHAT_ID',
      };
    }
    if (!botToken || !chatId) {
      return {
        ok: false,
        reason: 'invalid',
        message: 'TELEGRAM_BOT_TOKEN 与 TELEGRAM_CHAT_ID 需同时配置',
      };
    }
    if (!BOT_TOKEN_PATTERN.test(botToken)) {
      return {
        ok: false,
        reason: 'invalid',
        message: 'TELEGRAM_BOT_TOKEN 格式不合法（应为 <数字>:<密钥>）',
      };
    }
    if (!CHAT_ID_PATTERN.test(chatId)) {
      return {
        ok: false,
        reason: 'invalid',
        message: 'TELEGRAM_CHAT_ID 格式不合法（应为数字 ID 或 @频道名）',
      };
    }

    return {
      ok: true,
      target: `chat:${chatId}`,
      config: { botToken, chatId },
    };
  }

  isConfigured(): boolean {
    return this.inspectConfig().ok;
  }

  async send(
    message: NotificationMessage,
    postFn: TelegramHttpPostFn = this.httpPost,
  ): Promise<void> {
    const inspected = this.inspectConfig();
    if (!inspected.ok) {
      throw new Error(inspected.message);
    }

    const { botToken, chatId } = inspected.config;
    const combined = `${message.subject}\n\n${message.text.trim()}`.trim();
    const text =
      combined.length > MAX_TELEGRAM_TEXT_CHARS
        ? `${combined.slice(0, MAX_TELEGRAM_TEXT_CHARS)}\n\n…（超出 Telegram 单条消息长度，完整内容请查看管理后台）`
        : combined;

    const url = `${TELEGRAM_API_BASE}/bot${botToken}/sendMessage`;
    const secrets = [botToken, url];
    try {
      const res = await postFn({
        url,
        body: JSON.stringify({
          chat_id: chatId,
          text,
          disable_web_page_preview: true,
        }),
        secrets,
      });

      const parsed = safeJsonParse(res.bodyText);
      if (
        res.statusCode < 200 ||
        res.statusCode >= 300 ||
        parsed?.ok !== true
      ) {
        const desc =
          typeof parsed?.description === 'string'
            ? parsed.description
            : `HTTP ${res.statusCode}`;
        throw new Error(`Telegram API 调用失败：${desc}`);
      }
    } catch (error) {
      throw new Error(redactSecret(error, secrets));
    }
  }
}
