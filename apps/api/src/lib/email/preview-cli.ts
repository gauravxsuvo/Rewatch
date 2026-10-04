/**
 * Email development tool.
 *
 *   npm run email:preview -w @rewatch/api            writes every email as HTML to .data/email-preview/
 *   npm run email:test -w @rewatch/api -- you@x.com  sends every email to that address through SMTP_URL
 *
 * The test send uses the real SMTP transport whatever EMAIL_DRIVER says, with
 * sample links that do not work, and "[Test]" in front of each subject.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ConfigError, loadConfig, loadDotEnv } from '../../config/env';
import { SmtpEmailSender } from './sender';
import { createEmailTemplates, maskEmail } from './templates';

loadDotEnv();

let config;
try {
  config = loadConfig();
} catch (error) {
  console.error(error instanceof ConfigError ? error.message : error);
  process.exit(1);
}

const templates = createEmailTemplates({ siteUrl: config.publicWebUrl });
const link = (path: string) => `${config.publicWebUrl}${path}?token=sample-link-does-not-work`;
const HOUR = 3_600_000;

const samples = {
  'verify-email': templates.verifyEmail('gaurav', link('/verify-email'), 48 * HOUR),
  'reset-password': templates.resetPassword('gaurav', link('/reset-password'), HOUR),
  'change-email': templates.changeEmail('gaurav', link('/confirm-email'), 24 * HOUR),
  'password-changed': templates.passwordChanged('gaurav', `${config.publicWebUrl}/forgot-password`),
  'email-changed': templates.emailChanged('gaurav', maskEmail('gaurav@example.com')),
};

const [command, recipient] = process.argv.slice(2);

if (command === 'preview') {
  const dir = join(process.cwd(), '.data', 'email-preview');
  await mkdir(dir, { recursive: true });
  for (const [name, message] of Object.entries(samples)) {
    await writeFile(join(dir, `${name}.html`), message.html, 'utf8');
  }
  console.log(`Wrote ${Object.keys(samples).length} emails to ${dir}`);
} else if (command === 'send' && recipient) {
  if (!config.email.smtpUrl) {
    console.error('SMTP_URL is not set; add it to .env first.');
    process.exit(1);
  }
  const sender = new SmtpEmailSender(config.email.smtpUrl, config.email.from);
  for (const [name, message] of Object.entries(samples)) {
    await sender.send({ to: recipient, ...message, subject: `[Test] ${message.subject}` });
    console.log(`sent ${name}`);
  }
} else {
  console.error('Usage: email-preview preview | email-preview send <address>');
  process.exit(1);
}
