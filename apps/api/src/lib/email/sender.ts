import type { FastifyBaseLogger } from 'fastify';
import { createTransport } from 'nodemailer';
import type { AppConfig } from '../../config/env';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface EmailSender {
  send(message: EmailMessage): Promise<void>;
  /** Checks the connection and login without sending anything (SMTP only). */
  verify?(): Promise<void>;
}

/** Development driver: writes emails to the log instead of sending them. */
export class ConsoleEmailSender implements EmailSender {
  constructor(private readonly log: Pick<FastifyBaseLogger, 'info'>) {}

  async send(message: EmailMessage): Promise<void> {
    this.log.info(
      { email: { to: message.to, subject: message.subject } },
      `email (console driver)\n${message.text}`,
    );
  }
}

/** Test driver: keeps sent messages in memory. */
export class MemoryEmailSender implements EmailSender {
  readonly sent: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
  }
}

export class SmtpEmailSender implements EmailSender {
  private readonly transport;

  constructor(
    smtpUrl: string,
    private readonly from: string,
  ) {
    this.transport = createTransport(smtpUrl);
  }

  async verify(): Promise<void> {
    await this.transport.verify();
  }

  async send(message: EmailMessage): Promise<void> {
    await this.transport.sendMail({
      from: this.from,
      ...message,
      // Machine-generated: keeps auto-repliers and out-of-office bots from answering.
      headers: { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All' },
    });
  }
}

export function createEmailSender(
  config: AppConfig['email'],
  log: Pick<FastifyBaseLogger, 'info'>,
): EmailSender {
  if (config.driver === 'smtp') {
    // loadConfig guarantees smtpUrl for the smtp driver.
    return new SmtpEmailSender(config.smtpUrl!, config.from);
  }
  return new ConsoleEmailSender(log);
}
