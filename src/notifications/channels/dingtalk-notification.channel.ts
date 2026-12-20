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

const MAX_DINGTALK_BODY_CHARS = 15_000;

export interface DingTalkChannelConfig {
  webhookUrl: string;
  secret: string;
}

export type DingTalkHttpPostFn = (
  options: PostJsonHttpsOptions,
) => Promise<PostJsonHttpsResult>;

@Injectable()
export class DingTalkNotificationChannel implements NotificationChannel {
  readonly id = 'dingtalk' as const;
  readonly name = '钉钉机器人';
  private readonly httpPost: DingTalkHttpPostFn;

  constructor(private readonly runtimeSettings: RuntimeSettingsService) {
    this.httpPost = postJsonHttps;
  }

  inspectConfig(): NotificationChannelCheck<DingTalkChannelConfig> {
    let webhookUrl: string;
    let secret: string;

    if (this.runtimeSettings.isReady()) {
      webhookUrl = this.runtimeSettings.get('DINGTALK_WEBHOOK_URL').trim();
      secret = this.runtimeSettings.get('DINGTALK_WEBHOOK_SECRET').trim();
    } else if (this.runtimeSettings.adminMode === 'off') {
      const baseline = this.runtimeSettings.getBaseline();
      webhookUrl = baseline.DINGTALK_WEBHOOK_URL.trim();
      secret = baseline.DINGTALK_WEBHOOK_SECRET.trim();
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
        message: '未配置 DINGTALK_WEBHOOK_URL',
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
    postFn: DingTalkHttpPostFn = this.httpPost,
  ): Promise<void> {
    const inspected = this.inspectConfig();
    if (!inspected.ok) {
      throw new Error(inspected.message);
    }

    const { webhookUrl, secret } = inspected.config;
    const rawText = message.text.trim();
    const bodyText =
      rawText.length > MAX_DINGTALK_BODY_CHARS
        ? `${rawText.slice(0, MAX_DINGTALK_BODY_CHARS)}\n\n…（内容过长已截断）`
        : rawText;

    let targetUrl = webhookUrl;
    if (secret) {
      const timestamp = String(Date.now());
      const sign = computeDingTalkSignature(timestamp, secret);
      const urlObj = new URL(webhookUrl);
      urlObj.searchParams.set('timestamp', timestamp);
      urlObj.searchParams.set('sign', sign);
      targetUrl = urlObj.toString();
    }

    const payload = {
      msgtype: 'markdown',
      markdown: {
        title: message.subject.slice(0, 120),
        text: `# ${message.subject}\n\n${bodyText}`,
      },
    };

    const secrets = [webhookUrl, targetUrl, ...(secret ? [secret] : [])];
    try {
      const res = await postFn({
        url: targetUrl,
        body: JSON.stringify(payload),
        secrets,
      });

      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw new Error(`钉钉返回 HTTP ${res.statusCode}`);
      }
      const parsed = safeJsonParse(res.bodyText);
      const errcode = parsed?.errcode;
      if (typeof errcode === 'number' && errcode !== 0) {
        const errmsg =
          typeof parsed?.errmsg === 'string' ? parsed.errmsg : '未知错误';
        throw new Error(`钉钉返回错误码 ${errcode}：${errmsg}`);
      }
    } catch (error) {
      throw new Error(redactSecret(error, secrets));
    }
  }
}

export function computeDingTalkSignature(
  timestampMs: string,
  secret: string,
): string {
  return createHmac('sha256', secret)
    .update(`${timestampMs}\n${secret}`)
    .digest('base64');
}
