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
  validateHttpsWebhookUrl,
  type PostJsonHttpsOptions,
  type PostJsonHttpsResult,
} from './notification-http';

export interface WebhookChannelConfig {
  webhookUrl: string;
  secret: string;
}

export type GenericWebhookHttpPostFn = (
  options: PostJsonHttpsOptions,
) => Promise<PostJsonHttpsResult>;

@Injectable()
export class WebhookNotificationChannel implements NotificationChannel {
  readonly id = 'webhook' as const;
  readonly name = '自定义 Webhook';
  private readonly httpPost: GenericWebhookHttpPostFn;

  constructor(private readonly runtimeSettings: RuntimeSettingsService) {
    this.httpPost = postJsonHttps;
  }

  inspectConfig(): NotificationChannelCheck<WebhookChannelConfig> {
    let webhookUrl: string;
    let secret: string;

    if (this.runtimeSettings.isReady()) {
      webhookUrl = this.runtimeSettings.get('WEBHOOK_URL').trim();
      secret = this.runtimeSettings.get('WEBHOOK_SECRET').trim();
    } else if (this.runtimeSettings.adminMode === 'off') {
      const baseline = this.runtimeSettings.getBaseline();
      webhookUrl = baseline.WEBHOOK_URL.trim();
      secret = baseline.WEBHOOK_SECRET.trim();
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
        message: '未配置 WEBHOOK_URL',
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
    postFn: GenericWebhookHttpPostFn = this.httpPost,
  ): Promise<void> {
    const inspected = this.inspectConfig();
    if (!inspected.ok) {
      throw new Error(inspected.message);
    }

    const { webhookUrl, secret } = inspected.config;
    const timestamp = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify({
      event: message.event,
      subject: message.subject,
      text: message.text,
      timestamp,
      ...(message.metadata ? { metadata: message.metadata } : {}),
    });

    const headers: Record<string, string> = {
      'X-Webhook-Timestamp': timestamp,
      'X-Webhook-Event': message.event,
    };
    if (secret) {
      headers['X-Webhook-Signature'] =
        `sha256=${computeWebhookSignature(timestamp, body, secret)}`;
    }

    const secrets = [webhookUrl, ...(secret ? [secret] : [])];
    try {
      const res = await postFn({
        url: webhookUrl,
        body,
        headers,
        secrets,
      });
      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw new Error(`Webhook 返回 HTTP ${res.statusCode}`);
      }
    } catch (error) {
      throw new Error(redactSecret(error, secrets));
    }
  }
}

export function computeWebhookSignature(
  timestampSeconds: string,
  rawBody: string,
  secret: string,
): string {
  return createHmac('sha256', secret)
    .update(`${timestampSeconds}.${rawBody}`)
    .digest('hex');
}
