import type { EmailMessage } from './sender';

type Template = Omit<EmailMessage, 'to'>;

/** How a message is dressed: `security` is for notices about the account itself. */
export type EmailTone = 'info' | 'security';

export interface EmailContent {
  subject: string;
  /** The grey line mail apps show next to the subject; also read out first by screen readers. */
  preheader: string;
  /** Small label above the heading, e.g. "Welcome". */
  eyebrow: string;
  tone?: EmailTone;
  heading: string;
  paragraphs: string[];
  action?: { label: string; url: string; hint?: string };
  /** Callout under the button: "If this wasn't you…". */
  notice?: string;
}

const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (char) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char] ?? char,
  );

/** The site's own palette (globals.css), flattened for mail clients that ignore CSS variables. */
const LIGHT = {
  page: '#f8f7f4',
  card: '#ffffff',
  tint: '#f4f2ed',
  line: '#e2dfd8',
  fg: '#17161a',
  muted: '#5c5a62',
  accent: '#e0492a',
  // The site's hover red: white text on the brand red alone is below 4.5:1, on this it is 5:1.
  button: '#c93d20',
  buttonText: '#ffffff',
  infoPill: '#fbe9e4',
  infoPillText: '#a8321a',
  alert: '#c22f2f',
  alertPill: '#fde8e8',
  alertPillText: '#9b1c1c',
};
const DARK = {
  page: '#0c0c0e',
  card: '#141417',
  tint: '#1b1b1f',
  line: '#26262c',
  fg: '#f3f1ec',
  muted: '#a6a3ab',
  accent: '#ff6a3d',
  button: '#ff6a3d',
  buttonText: '#160a05',
  infoPill: '#3a1d14',
  infoPillText: '#ffb59f',
  alert: '#ff6b6b',
  alertPill: '#3b1818',
  alertPillText: '#ffb4b4',
};

const SANS = "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const SERIF = "Georgia,'Times New Roman',Times,serif";
const TAGLINE = 'This is where I keep my taste.';
const FOOTNOTE =
  "You're receiving this because of activity on your Rewatch account. Replies to this address aren't monitored.";

/**
 * Dark mode and small screens are progressive enhancements: without `<style>`
 * support (some webmail) the inline styles below still give a readable, fluid
 * single column.
 */
const STYLES = `
  body{margin:0;padding:0;-webkit-text-size-adjust:100%;-ms-text-size-adjust:100%}
  table{border-collapse:collapse;mso-table-lspace:0;mso-table-rspace:0}
  a{text-decoration:none}
  @media only screen and (max-width:600px){
    .outer{padding:16px 10px 28px!important}
    .pad{padding:28px 22px 26px!important}
    .h1{font-size:24px!important}
    .btn-table{width:100%!important}
    .btn-link{display:block!important;padding:15px 20px!important}
  }
  @media (prefers-color-scheme:dark){
    .bg-page{background:${DARK.page}!important}
    .bg-card{background:${DARK.card}!important;border-color:${DARK.line}!important}
    .bg-tint{background:${DARK.tint}!important;border-color:${DARK.line}!important}
    .fg{color:${DARK.fg}!important}
    .muted{color:${DARK.muted}!important}
    .accent{color:${DARK.accent}!important}
    .mark{background:${DARK.accent}!important;color:${DARK.buttonText}!important}
    .bar{background:${DARK.accent}!important}
    .bar-alert{background:${DARK.alert}!important}
    .btn-cell{background:${DARK.button}!important}
    .btn-link{color:${DARK.buttonText}!important}
    .pill-info{background:${DARK.infoPill}!important;color:${DARK.infoPillText}!important}
    .pill-alert{background:${DARK.alertPill}!important;color:${DARK.alertPillText}!important}
    .rule-alert{border-left-color:${DARK.alert}!important}
    .rule-info{border-left-color:${DARK.accent}!important}
  }
`;

const paragraph = (text: string) =>
  `<p class="fg" style="margin:0 0 14px;font-family:${SANS};font-size:16px;line-height:1.6;color:${LIGHT.fg}">${escapeHtml(text)}</p>`;

function button(label: string, url: string): string {
  return `<table role="presentation" class="btn-table" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0 10px"><tr><td class="btn-cell" align="center" bgcolor="${LIGHT.button}" style="border-radius:10px;background:${LIGHT.button};mso-padding-alt:14px 28px"><a class="btn-link" href="${escapeHtml(url)}" target="_blank" style="display:inline-block;padding:14px 28px;border-radius:10px;font-family:${SANS};font-size:16px;font-weight:700;line-height:1.2;color:${LIGHT.buttonText};text-decoration:none">${escapeHtml(label)}</a></td></tr></table>`;
}

function render(content: EmailContent, siteUrl: string): Template {
  const tone: EmailTone = content.tone ?? 'info';
  const alert = tone === 'security';
  const host = siteUrl.replace(/^https?:\/\//, '').replace(/\/$/, '');

  const text = [
    content.heading,
    ...content.paragraphs,
    ...(content.action
      ? [
          `${content.action.label}: ${content.action.url}`,
          ...(content.action.hint ? [content.action.hint] : []),
        ]
      : []),
    ...(content.notice ? [content.notice] : []),
    `— Rewatch · ${TAGLINE}\n${FOOTNOTE}\n${siteUrl}`,
  ].join('\n\n');

  const pill = `<span class="${alert ? 'pill-alert' : 'pill-info'}" style="display:inline-block;padding:4px 10px;border-radius:999px;background:${alert ? LIGHT.alertPill : LIGHT.infoPill};color:${alert ? LIGHT.alertPillText : LIGHT.infoPillText};font-family:${SANS};font-size:11px;font-weight:700;letter-spacing:.08em;line-height:1.4;text-transform:uppercase">${escapeHtml(content.eyebrow)}</span>`;

  const action = content.action
    ? button(content.action.label, content.action.url) +
      (content.action.hint
        ? `<p class="muted" style="margin:0 0 22px;font-family:${SANS};font-size:13px;line-height:1.5;color:${LIGHT.muted}">${escapeHtml(content.action.hint)}</p>`
        : '') +
      `<table role="presentation" class="bg-tint" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 22px;background:${LIGHT.tint};border:1px solid ${LIGHT.line};border-radius:10px"><tr><td style="padding:12px 14px;font-family:${SANS};font-size:12px;line-height:1.5;color:${LIGHT.muted}"><span class="muted" style="color:${LIGHT.muted}">Button not working? Paste this link into your browser:</span><br><a class="accent" href="${escapeHtml(content.action.url)}" target="_blank" style="color:${LIGHT.button};word-break:break-all;text-decoration:underline">${escapeHtml(content.action.url)}</a></td></tr></table>`
    : '';

  const notice = content.notice
    ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:6px 0 0"><tr><td class="bg-tint ${alert ? 'rule-alert' : 'rule-info'}" style="padding:12px 16px;background:${LIGHT.tint};border-left:3px solid ${alert ? LIGHT.alert : LIGHT.accent};border-radius:6px;font-family:${SANS};font-size:14px;line-height:1.55;color:${LIGHT.muted}"><span class="muted" style="color:${LIGHT.muted}">${escapeHtml(content.notice)}</span></td></tr></table>`
    : '';

  const html = `<!doctype html>
<html lang="en" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no,address=no,email=no,date=no,url=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(content.subject)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>${STYLES}</style>
</head>
<body class="bg-page" style="margin:0;padding:0;background:${LIGHT.page}">
<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:${LIGHT.page};opacity:0">${escapeHtml(content.preheader)}${'&#847;&zwnj;&nbsp;'.repeat(40)}</div>
<table role="presentation" class="bg-page" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${LIGHT.page}"><tr><td class="outer" align="center" style="padding:36px 16px 40px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:560px">
<tr><td style="padding:0 4px 20px"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td class="mark" align="center" width="34" height="34" bgcolor="${LIGHT.accent}" style="width:34px;height:34px;border-radius:9px;background:${LIGHT.accent};font-family:${SERIF};font-size:21px;font-weight:700;line-height:34px;color:#ffffff">r</td><td class="fg" style="padding-left:10px;font-family:${SERIF};font-size:24px;font-weight:700;letter-spacing:-.02em;line-height:34px;color:${LIGHT.fg}">rewatch<span class="accent" style="color:${LIGHT.accent}">.</span></td></tr></table></td></tr>
<tr><td>
<table role="presentation" class="bg-card" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${LIGHT.card}" style="border-collapse:separate;background:${LIGHT.card};border:1px solid ${LIGHT.line};border-radius:16px;overflow:hidden">
<tr><td class="${alert ? 'bar-alert' : 'bar'}" height="4" style="height:4px;font-size:0;line-height:0;background:${alert ? LIGHT.alert : LIGHT.accent}">&nbsp;</td></tr>
<tr><td class="pad" style="padding:34px 36px 32px">
<p style="margin:0 0 16px">${pill}</p>
<h1 class="h1 fg" style="margin:0 0 18px;font-family:${SERIF};font-size:28px;font-weight:700;line-height:1.2;letter-spacing:-.01em;color:${LIGHT.fg}">${escapeHtml(content.heading)}</h1>
${content.paragraphs.map(paragraph).join('\n')}
${action}${notice}
</td></tr>
</table>
</td></tr>
<tr><td align="center" style="padding:24px 12px 0;font-family:${SANS};font-size:12px;line-height:1.6;color:${LIGHT.muted}"><span class="fg" style="font-family:${SERIF};font-size:14px;font-style:italic;color:${LIGHT.fg}">${escapeHtml(TAGLINE)}</span><br><span class="muted" style="color:${LIGHT.muted}">${escapeHtml(FOOTNOTE)}</span><br><a class="accent" href="${escapeHtml(siteUrl)}" target="_blank" style="color:${LIGHT.button};text-decoration:none;font-weight:600">${escapeHtml(host)}</a></td></tr>
</table>
</td></tr></table>
</body>
</html>`;

  return { subject: content.subject, text, html };
}

/** "48 hours", "1 hour", "30 minutes" — for "this link expires in …". */
export function describeDuration(ms: number): string {
  const hours = ms / 3_600_000;
  if (Number.isInteger(hours) && hours >= 1) return hours === 1 ? '1 hour' : `${hours} hours`;
  const minutes = Math.max(1, Math.round(ms / 60_000));
  return minutes === 1 ? '1 minute' : `${minutes} minutes`;
}

const linkHint = (ttlMs: number) =>
  `This link works once and expires in ${describeDuration(ttlMs)}.`;

/**
 * All emails the product sends. Every interpolated value is escaped; the only
 * remote resource a message ever references is a link the reader clicks.
 */
export function createEmailTemplates({ siteUrl }: { siteUrl: string }) {
  const build = (content: EmailContent) => render(content, siteUrl);

  return {
    verifyEmail: (username: string, url: string, ttlMs: number) =>
      build({
        subject: 'Confirm your email for Rewatch',
        preheader: 'One tap and your Rewatch account is ready.',
        eyebrow: 'Welcome',
        heading: 'Confirm your email address',
        paragraphs: [
          `Hi @${username},`,
          'Welcome to Rewatch. Confirm this email address to finish setting up your account, then start keeping track of the films, series, anime and music you love.',
        ],
        action: { label: 'Confirm email', url, hint: linkHint(ttlMs) },
        notice:
          "Didn't create a Rewatch account? You can ignore this email. Nothing happens unless the link is opened.",
      }),

    resetPassword: (username: string, url: string, ttlMs: number) =>
      build({
        subject: 'Reset your Rewatch password',
        preheader: 'Choose a new password for your Rewatch account.',
        eyebrow: 'Password reset',
        tone: 'security',
        heading: 'Reset your password',
        paragraphs: [
          `Hi @${username},`,
          'Someone asked to reset the password for your account. Use the button below to choose a new one.',
        ],
        action: { label: 'Choose a new password', url, hint: linkHint(ttlMs) },
        notice: "Wasn't you? You can safely ignore this email. Your password won't change.",
      }),

    changeEmail: (username: string, url: string, ttlMs: number) =>
      build({
        subject: 'Confirm your new email for Rewatch',
        preheader: 'Confirm this address to use it for your Rewatch account.',
        eyebrow: 'Email change',
        heading: 'Confirm your new email address',
        paragraphs: [
          `Hi @${username},`,
          'Confirm this address to make it the email for your Rewatch account.',
        ],
        action: { label: 'Confirm new email', url, hint: linkHint(ttlMs) },
        notice: "Didn't ask for this? Ignore this email and nothing will change.",
      }),

    passwordChanged: (username: string, url: string) =>
      build({
        subject: 'Your Rewatch password was changed',
        preheader: 'Your password was just changed and other sessions were signed out.',
        eyebrow: 'Security notice',
        tone: 'security',
        heading: 'Your password was changed',
        paragraphs: [
          `Hi @${username},`,
          'The password for your account was just changed, and your other sessions were signed out.',
        ],
        action: { label: 'Reset my password', url },
        notice: "Wasn't you? Reset your password right away so only you can get into your account.",
      }),

    /** A decision of the moderators about the account: a warning, a suspension, a ban, and their ends. */
    accountNotice: (
      username: string,
      notice: {
        action: 'warn' | 'suspend' | 'unsuspend' | 'ban' | 'unban';
        message: string | null;
        /** A suspension's end. */
        until: Date | null;
      },
    ) => {
      const said = notice.message ? [`What the moderators wrote: “${notice.message}”`] : [];
      const read = {
        label: 'Open Rewatch',
        url: `${siteUrl.replace(/\/$/, '')}/notifications`,
      };
      switch (notice.action) {
        case 'warn':
          return build({
            subject: 'A warning about your Rewatch account',
            preheader: 'The moderators have sent you a warning.',
            eyebrow: 'Moderation',
            tone: 'security',
            heading: 'You have received a warning',
            paragraphs: [
              `Hi @${username},`,
              'A moderator looked at something you did on Rewatch and sent you a warning. Nothing else changes for now.',
              ...said,
            ],
            action: read,
            notice: 'Repeated breaches of the rules can lead to a suspension or a ban.',
          });
        case 'suspend':
          return build({
            subject: 'Your Rewatch account is suspended',
            preheader: notice.until
              ? `You can read, but not post, until ${notice.until.toUTCString()}.`
              : 'You can read, but not post, for now.',
            eyebrow: 'Moderation',
            tone: 'security',
            heading: 'Your account is suspended',
            paragraphs: [
              `Hi @${username},`,
              `Your account is suspended${notice.until ? ` until ${notice.until.toUTCString()}` : ''}. You can still sign in and read, but you cannot post, like, follow or change your lists and diary until then.`,
              ...said,
            ],
            action: read,
            notice: 'The suspension ends by itself; nothing needs to be done.',
          });
        case 'unsuspend':
          return build({
            subject: 'Your Rewatch suspension has ended',
            preheader: 'You can post on Rewatch again.',
            eyebrow: 'Moderation',
            heading: 'Your suspension has ended',
            paragraphs: [
              `Hi @${username},`,
              'The suspension on your account was lifted. You can post, like and follow again.',
              ...said,
            ],
            action: read,
          });
        case 'ban':
          return build({
            subject: 'Your Rewatch account has been banned',
            preheader: 'You can no longer sign in to Rewatch.',
            eyebrow: 'Moderation',
            tone: 'security',
            heading: 'Your account has been banned',
            paragraphs: [
              `Hi @${username},`,
              'Your account was banned for breaking the rules, so you can no longer sign in and your profile and posts are no longer shown.',
              ...said,
            ],
            notice: 'If you believe this is a mistake, contact Rewatch support.',
          });
        case 'unban':
          return build({
            subject: 'Your Rewatch account is back',
            preheader: 'The ban on your account was lifted.',
            eyebrow: 'Moderation',
            heading: 'Your account was restored',
            paragraphs: [
              `Hi @${username},`,
              'The ban on your account was lifted. You can sign in again.',
              ...said,
            ],
            action: { label: 'Sign in', url: `${siteUrl.replace(/\/$/, '')}/login` },
          });
      }
    },

    emailChanged: (username: string, newEmailMasked: string) =>
      build({
        subject: 'Your Rewatch email was changed',
        preheader: `The email on your account is now ${newEmailMasked}.`,
        eyebrow: 'Security notice',
        tone: 'security',
        heading: 'Your email address was changed',
        paragraphs: [
          `Hi @${username},`,
          `The email address for your account was changed to ${newEmailMasked}.`,
        ],
        notice: "Wasn't you? Contact Rewatch support right away so we can secure your account.",
      }),
  };
}

export type EmailTemplates = ReturnType<typeof createEmailTemplates>;

/** `alexandra@example.com` → `al•••••@example.com` */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '•••';
  const local = email.slice(0, at);
  return `${local.slice(0, Math.min(2, local.length - 1))}•••••${email.slice(at)}`;
}
