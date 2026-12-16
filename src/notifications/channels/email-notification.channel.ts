import { Inject, Injectable, Optional } from '@nestjs/common';
import nodemailer from 'nodemailer';
import { RuntimeSettingsService } from '../../runtime-settings/runtime-settings.service';
import {
  NotificationChannel,
  NotificationMessage,
} from '../notifications.types';
import {
  EmailSmtpConfigCheck,
  redactSecret,
  resolveEmailSmtpConfig,
} from './email-smtp.config';

export const EMAIL_TRANSPORT_FACTORY = Symbol('EMAIL_TRANSPORT_FACTORY');

export interface EmailSendOptions {
  from: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailTransporter {
  sendMail(options: EmailSendOptions): Promise<unknown>;
  close?: () => void;
}

export interface EmailTransportOptions {
  host: string;
  port: number;
  secure: boolean;
  auth: {
    user: string;
    pass: string;
  };
  connectionTimeout: number;
  greetingTimeout: number;
  socketTimeout: number;
}

export type EmailTransportFactory = (
  options: EmailTransportOptions,
) => EmailTransporter;

const SMTP_CONNECTION_TIMEOUT_MS = 10_000;
const SMTP_GREETING_TIMEOUT_MS = 10_000;
const SMTP_SOCKET_TIMEOUT_MS = 15_000;

@Injectable()
export class EmailNotificationChannel implements NotificationChannel {
  readonly id = 'email' as const;
  readonly name = '邮箱推送';
  private readonly transportFactory: EmailTransportFactory;

  constructor(
    private readonly runtimeSettings: RuntimeSettingsService,
    @Optional()
    @Inject(EMAIL_TRANSPORT_FACTORY)
    transportFactory?: EmailTransportFactory,
  ) {
    this.transportFactory =
      transportFactory ?? ((options) => nodemailer.createTransport(options));
  }

  inspectConfig(overrideTo?: string): EmailSmtpConfigCheck {
    let host: string;
    let user: string;
    let pass: string;
    let to: string;

    if (this.runtimeSettings.isReady()) {
      host = this.runtimeSettings.get('EMAIL_SMTP_HOST');
      user = this.runtimeSettings.get('EMAIL_USER');
      pass = this.runtimeSettings.get('EMAIL_PASS');
      to = this.runtimeSettings.get('EMAIL_TO');
    } else if (this.runtimeSettings.adminMode === 'off') {
      const baseline = this.runtimeSettings.getBaseline();
      host = baseline.EMAIL_SMTP_HOST;
      user = baseline.EMAIL_USER;
      pass = baseline.EMAIL_PASS;
      to = baseline.EMAIL_TO;
    } else {
      return {
        ok: false,
        reason: 'unconfigured',
        message: '运行时配置尚未就绪',
      };
    }

    const effectiveTo = overrideTo?.trim() ? overrideTo.trim() : to;
    return resolveEmailSmtpConfig({ host, user, pass, to: effectiveTo });
  }

  isConfigured(overrideTo?: string): boolean {
    return this.inspectConfig(overrideTo).ok;
  }

  async send(message: NotificationMessage): Promise<void> {
    const inspected = this.inspectConfig(message.emailTo);
    if (!inspected.ok) {
      throw new Error(inspected.message);
    }

    const { config } = inspected;
    const transporter = this.transportFactory({
      host: config.host,
      port: config.port,
      secure: config.secure,
      auth: {
        user: config.user,
        pass: config.pass,
      },
      connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
      greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
      socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
    });

    const subject = message.subject.replace(/[\r\n]+/g, ' ').trim();

    try {
      await transporter.sendMail({
        from: `Daily Hot API <${config.user}>`,
        to: config.recipient,
        subject,
        text: message.text,
        ...(message.html ? { html: message.html } : {}),
      });
    } catch (error) {
      throw new Error(redactSecret(error, [config.pass]));
    } finally {
      transporter.close?.();
    }
  }
}
