import { Injectable } from '@nestjs/common';
import { createHmac } from 'node:crypto';
import { RuntimeSettingsService } from '../../runtime-settings/runtime-settings.service';
import type {
  NotificationChannel,
  NotificationChannelCheck,
  NotificationMessage,
} from '../notifications.types';
import { redactSecret } from './email-smtp.config';
import {
  maskUrlTarget,
  postJsonHttps,
  safeJsonParse,
  validateHttpsWebhookUrl,
  type PostJsonHttpsOptions,
  type PostJsonHttpsResult,
} from './notification-http';

const MAX_FEISHU_BODY_CHARS = 12_000;

export interface FeishuChannelConfig {
  webhookUrl: string;
  secret: string;
}

export type FeishuHttpPostFn = (
  options: PostJsonHttpsOptions,
) => Promise<PostJsonHttpsResult>;

@Injectable()
export class FeishuNotificationChannel implements NotificationChannel {
  readonly id = 'feishu' as const;
  readonly name = '飞书机器人';
  private readonly httpPost: FeishuHttpPostFn;

  constructor(private readonly runtimeSettings: RuntimeSettingsService) {
    this.httpPost = postJsonHttps;
  }

  inspectConfig(): NotificationChannelCheck<FeishuChannelConfig> {
    let webhookUrl: string;
    let secret: string;

    if (this.runtimeSettings.isReady()) {
      webhookUrl = this.runtimeSettings.get('FEISHU_WEBHOOK_URL').trim();
      secret = this.runtimeSettings.get('FEISHU_WEBHOOK_SECRET').trim();
    } else if (this.runtimeSettings.adminMode === 'off') {
      const baseline = this.runtimeSettings.getBaseline();
      webhookUrl = baseline.FEISHU_WEBHOOK_URL.trim();
      secret = baseline.FEISHU_WEBHOOK_SECRET.trim();
    } else {
      return {
        ok: false,
        reason: 'unconfigured',
        message: '运行时配置尚未就绪',
      };
    }

    if (!webhookUrl) {
      return {
        ok: false,
        reason: 'unconfigured',
        message: '未配置 FEISHU_WEBHOOK_URL',
      };
    }

    const urlError = validateHttpsWebhookUrl(webhookUrl);
    if (urlError) {
      return { ok: false, reason: 'invalid', message: urlError };
    }

    return {
      ok: true,
      target: maskUrlTarget(webhookUrl),
      config: { webhookUrl, secret },
    };
  }

  isConfigured(): boolean {
    return this.inspectConfig().ok;
  }

  async send(
    message: NotificationMessage,
    postFn: FeishuHttpPostFn = this.httpPost,
  ): Promise<void> {
    const inspected = this.inspectConfig();
    if (!inspected.ok) {
      throw new Error(inspected.message);
    }

    const { webhookUrl, secret } = inspected.config;
    const rawText = message.text.trim();
    const content =
      rawText.length > MAX_FEISHU_BODY_CHARS
        ? `${rawText.slice(0, MAX_FEISHU_BODY_CHARS)}\n\n…（内容过长已截断）`
        : rawText;

    const payload: Record<string, unknown> = {
      msg_type: 'interactive',
      card: {
        header: {
          title: {
            tag: 'plain_text',
            content: message.subject.slice(0, 120),
          },
          template:
            message.event === 'task_failed'
              ? 'red'
              : message.event === 'task_succeeded'
                ? 'green'
                : 'blue',
        },
        elements: [
          {
            tag: 'markdown',
            content,
          },
        ],
      },
    };

    if (secret) {
      const timestamp = String(Math.floor(Date.now() / 1000));
      const sign = computeFeishuSignature(timestamp, secret);
      payload.timestamp = timestamp;
      payload.sign = sign;
    }

    const secrets = [webhookUrl, ...(secret ? [secret] : [])];
    try {
      const res = await postFn({
        url: webhookUrl,
        body: JSON.stringify(payload),
        secrets,
      });

      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw new Error(`飞书返回 HTTP ${res.statusCode}`);
      }
      const parsed = safeJsonParse(res.bodyText);
      const code = parsed?.code ?? parsed?.StatusCode;
      if (typeof code === 'number' && code !== 0) {
        const msg =
          typeof parsed?.msg === 'string'
            ? parsed.msg
            : typeof parsed?.StatusMessage === 'string'
              ? parsed.StatusMessage
              : '未知错误';
        throw new Error(`飞书返回错误码 ${code}：${msg}`);
      }
    } catch (error) {
      throw new Error(redactSecret(error, secrets));
    }
  }
}

export function computeFeishuSignature(
  timestampSeconds: string,
  secret: string,
): string {
  return createHmac('sha256', `${timestampSeconds}\n${secret}`)
    .update('')
    .digest('base64');
}
