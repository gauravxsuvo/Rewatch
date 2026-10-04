import { describe, expect, it } from 'vitest';
import { createEmailTemplates, describeDuration, maskEmail } from './templates';

const SITE = 'https://rewatch.test';
const templates = createEmailTemplates({ siteUrl: SITE });
const HOUR = 3_600_000;
const url = `${SITE}/verify-email?token=abc_-123`;

const all = () => [
  templates.verifyEmail('alex', url, 48 * HOUR),
  templates.resetPassword('alex', url, HOUR),
  templates.changeEmail('alex', url, 24 * HOUR),
  templates.passwordChanged('alex', url),
  templates.emailChanged('alex', 'al•••••@example.com'),
];

describe('email templates', () => {
  it('escape interpolated values in HTML and keep the link in the text version', () => {
    const hostile = `${SITE}/verify-email?token=abc&x=<script>`;
    const message = templates.verifyEmail('<b>alex</b>', hostile, HOUR);
    expect(message.html).not.toContain('<b>alex</b>');
    expect(message.html).toContain('&lt;b&gt;alex&lt;/b&gt;');
    expect(message.html).not.toContain('<script>');
    expect(message.html).toContain('token=abc&amp;x=&lt;script&gt;');
    expect(message.text).toContain(hostile);
  });

  it('put the action link in the button, in a paste-able fallback and in the text', () => {
    const message = templates.verifyEmail('alex', url, HOUR);
    expect(message.html.split(`href="${url}"`)).toHaveLength(3);
    expect(message.html).toContain('Button not working?');
    expect(message.text).toContain(`Confirm email: ${url}`);
  });

  it('say how long a link lives, from the real lifetime', () => {
    expect(templates.verifyEmail('alex', url, 48 * HOUR).text).toContain('expires in 48 hours');
    expect(templates.resetPassword('alex', url, HOUR).text).toContain('expires in 1 hour.');
    expect(templates.changeEmail('alex', url, 24 * HOUR).html).toContain('expires in 24 hours');
  });

  it('are responsive, dark-mode aware, accessible and self-contained', () => {
    for (const message of all()) {
      expect(message.html.startsWith('<!doctype html>')).toBe(true);
      expect(message.html).toContain('<html lang="en"');
      expect(message.html).toContain('name="viewport"');
      expect(message.html).toContain('@media only screen and (max-width:600px)');
      expect(message.html).toContain('@media (prefers-color-scheme:dark)');
      expect(message.html).toContain('name="color-scheme"');
      expect(message.html).toContain('max-width:560px');
      // Layout tables are hidden from screen readers.
      expect(message.html).not.toMatch(/<table(?![^>]*role="presentation")/);
      // Nothing is fetched when the message is opened: no images, scripts or remote styles.
      expect(message.html).not.toMatch(/<(img|script|link|iframe|video|audio)\b/i);
      expect(message.html).not.toMatch(/url\(|@import/i);
      // Under the size at which Gmail starts clipping messages.
      expect(Buffer.byteLength(message.html)).toBeLessThan(40_000);
    }
  });

  it('give every message a preheader, a heading and a plain-text twin', () => {
    for (const message of all()) {
      expect(message.html).toContain('display:none;max-height:0');
      expect(message.html).toContain('<h1 ');
      expect(message.text).toContain('@alex');
      expect(message.text).toContain('This is where I keep my taste.');
      expect(message.text).not.toContain('<');
    }
  });

  it('dress security notices differently from account setup', () => {
    expect(templates.passwordChanged('alex', url).html).toContain('class="pill-alert"');
    expect(templates.emailChanged('alex', 'al•••••@example.com').html).toContain(
      'class="bar-alert"',
    );
    expect(templates.verifyEmail('alex', url, HOUR).html).toContain('class="pill-info"');
    expect(templates.verifyEmail('alex', url, HOUR).html).not.toContain('class="bar-alert"');
  });

  it('keep a notice with no action free of a button', () => {
    const message = templates.emailChanged('alex', 'al•••••@example.com');
    expect(message.html).not.toContain('class="btn-link"');
    expect(message.text).toContain('al•••••@example.com');
  });

  it('use the site address given, not a hard-coded one', () => {
    const message = createEmailTemplates({ siteUrl: 'http://localhost:3000' }).verifyEmail(
      'alex',
      url,
      HOUR,
    );
    expect(message.html).toContain('href="http://localhost:3000"');
    expect(message.html).toContain('>localhost:3000</a>');
  });
});

describe('describeDuration', () => {
  it('reads naturally', () => {
    expect(describeDuration(HOUR)).toBe('1 hour');
    expect(describeDuration(48 * HOUR)).toBe('48 hours');
    expect(describeDuration(30 * 60_000)).toBe('30 minutes');
    expect(describeDuration(1_000)).toBe('1 minute');
  });
});

describe('maskEmail', () => {
  it('masks email addresses', () => {
    expect(maskEmail('alexandra@example.com')).toBe('al•••••@example.com');
    expect(maskEmail('a@example.com')).toBe('•••••@example.com');
  });
});
