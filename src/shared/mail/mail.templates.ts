/**
 * Transactional email templates.
 *
 * Kept as plain functions rather than a template-engine dependency: there are
 * five messages, they change rarely, and a template engine would add a
 * filesystem dependency that has to be handled again at build time for the
 * compiled output.
 *
 * Every message ships both an HTML and a plain-text body. Text is not a
 * courtesy — many corporate mail gateways strip HTML, and an invitation whose
 * link is invisible in the received message is an invitation that does not work.
 *
 * All interpolated values pass through {@link escapeHtml}. These templates carry
 * user-supplied names and workspace titles; without escaping, a workspace named
 * `<img src=x onerror=...>` would deliver script into every invitee's mail
 * client.
 */

export interface TemplateContext {
  appName: string;
  frontendUrl: string;
  supportAddress?: string;
}

export interface RenderedTemplate {
  subject: string;
  html: string;
  text: string;
}

/** Escapes the five characters that matter in HTML text and attribute contexts. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/** The website's own palette (`styles/globals.css`), so mail and app look alike. */
const COLOR = {
  canvas: '#f6f5f1',
  surface: '#ffffff',
  well: '#f6f5f1',
  line: '#e6e3dc',
  ink: '#1c1b18',
  soft: '#3a3833',
  muted: '#67635a',
  brand: '#206c55',
  brandDark: '#14473a',
  brandTint: '#f0f7f4',
  brandLine: '#b8dbcd',
  onBrand: '#b8dbcd',
} as const;

const FONT =
  "-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

interface LayoutOptions {
  /** The small line above the heading: what kind of message this is. */
  eyebrow: string;
  heading: string;
  /** The grey line an inbox shows beside the subject. */
  preview: string;
  body: string;
  footer?: string;
}

/**
 * Tables and inline styles only, and no images: Gmail and Outlook drop most
 * else, and a blocked logo would leave a hole at the top of every message.
 */
function layout(context: TemplateContext, options: LayoutOptions): string {
  const app = escapeHtml(context.appName);
  const initial = escapeHtml([...context.appName.trim()][0]?.toUpperCase() ?? '');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeHtml(options.heading)}</title>
</head>
<body style="margin:0;padding:0;background:${COLOR.canvas};font-family:${FONT};color:${COLOR.ink};">
  <div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(options.preview)}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${COLOR.canvas}" style="background:${COLOR.canvas};">
    <tr><td align="center" style="padding:32px 16px;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:580px;">
        <tr><td bgcolor="${COLOR.brandDark}" style="background:${COLOR.brandDark};border-radius:16px 16px 0 0;padding:22px 32px;">
          <table role="presentation" cellpadding="0" cellspacing="0"><tr>
            <td width="36" height="36" align="center" valign="middle" bgcolor="${COLOR.surface}" style="width:36px;height:36px;background:${COLOR.surface};border-radius:10px;font-size:18px;font-weight:700;color:${COLOR.brandDark};">${initial}</td>
            <td style="padding-left:12px;font-size:17px;font-weight:600;color:#ffffff;">${app}</td>
          </tr></table>
        </td></tr>
        <tr><td bgcolor="${COLOR.surface}" style="background:${COLOR.surface};border:1px solid ${COLOR.line};border-top:0;border-radius:0 0 16px 16px;padding:32px;">
          <p style="margin:0 0 14px;"><span style="display:inline-block;background:${COLOR.brandTint};border:1px solid ${COLOR.brandLine};border-radius:999px;padding:4px 12px;font-size:12px;font-weight:600;color:${COLOR.brand};">${escapeHtml(options.eyebrow)}</span></p>
          <h1 style="margin:0 0 20px;font-size:24px;line-height:1.3;font-weight:700;color:${COLOR.ink};">${escapeHtml(options.heading)}</h1>
          ${options.body}
        </td></tr>
      </table>
      <p style="max-width:520px;margin:20px auto 0;font-size:12px;line-height:1.6;color:${COLOR.muted};text-align:center;">
        ${escapeHtml(options.footer ?? `This is an automated message from ${context.appName}. If you were not expecting it, you can safely ignore it.`)}
      </p>
    </td></tr>
  </table>
</body>
</html>`;
}

function link(url: string, label: string): string {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:8px 0 24px;"><tr>
    <td bgcolor="${COLOR.brand}" style="background:${COLOR.brand};border-radius:10px;"><a href="${escapeHtml(url)}" style="display:inline-block;padding:13px 26px;font-size:15px;font-weight:600;color:#ffffff;text-decoration:none;">${escapeHtml(label)}</a></td>
  </tr></table>`;
}

function button(url: string, label: string): string {
  return `${link(url, label)}
  <p style="margin:0 0 6px;font-size:13px;color:${COLOR.muted};">If the button does not work, paste this address into your browser:</p>
  <p style="margin:0 0 24px;font-size:13px;line-height:1.5;word-break:break-all;"><a href="${escapeHtml(url)}" style="color:${COLOR.brand};">${escapeHtml(url)}</a></p>`;
}

function paragraph(text: string): string {
  return `<p style="margin:0 0 16px;font-size:15px;line-height:1.65;color:${COLOR.soft};">${escapeHtml(text)}</p>`;
}

/** Facts a reader looks for at a glance, one per row. */
function details(rows: ReadonlyArray<readonly [string, string]>): string {
  const cells = rows
    .map(
      ([label, value], index) =>
        `<tr><td style="padding:12px 18px;${index ? `border-top:1px solid ${COLOR.line};` : ''}">
          <div style="margin:0 0 2px;font-size:12px;font-weight:600;color:${COLOR.muted};">${escapeHtml(label)}</div>
          <div style="font-size:15px;line-height:1.5;font-weight:600;color:${COLOR.ink};">${escapeHtml(value)}</div>
        </td></tr>`,
    )
    .join('');
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="${COLOR.well}" style="margin:0 0 20px;background:${COLOR.well};border:1px solid ${COLOR.line};border-radius:12px;">${cells}</table>`;
}

const DETAIL_LABELS =
  'Title|Summary|Department|Priority|Status|Ticket number|Ticket|Assigned to|Due date|Deadline';
const DETAIL_START = new RegExp(`(?:^|(?<=[.!?]\\s))(?=(?:${DETAIL_LABELS}):\\s)`, 'g');
const DETAIL = new RegExp(`^(${DETAIL_LABELS}):\\s+(.+)$`, 's');

/** `**bold**` is the one mark models add unasked. Escaped first, then marked. */
const inline = (text: string): string =>
  escapeHtml(text).replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');

/**
 * Plain text from a model or a workflow, laid out: paragraphs, bullet lists, and
 * known "Title: …" facts as a table. Every character is escaped; nothing in
 * the text can become markup, a link or an image.
 */
function richText(text: string): string {
  const out: string[] = [];
  let bullets: string[] = [];
  let facts: Array<[string, string]> = [];
  const flush = () => {
    if (bullets.length)
      out.push(
        `<ul style="margin:0 0 16px;padding:0 0 0 20px;font-size:15px;line-height:1.65;color:${COLOR.soft};">${bullets
          .map((item) => `<li style="margin:0 0 6px;">${inline(item)}</li>`)
          .join('')}</ul>`,
      );
    if (facts.length) out.push(details(facts));
    bullets = [];
    facts = [];
  };
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    const bullet = /^\s*[-*•]\s+(.+)$/.exec(line);
    if (bullet) {
      if (facts.length) flush();
      bullets.push(bullet[1]);
      continue;
    }
    for (const part of line.split(DETAIL_START)) {
      const said = part.trim();
      if (!said) continue;
      const fact = DETAIL.exec(said);
      if (bullets.length || (facts.length && !fact)) flush();
      if (fact) {
        const value = fact[2].replace(/\.$/, '').trim();
        if (value) facts.push([fact[1], value]);
      } else
        out.push(
          `<p style="margin:0 0 16px;font-size:15px;line-height:1.65;color:${COLOR.soft};">${inline(said)}</p>`,
        );
    }
  }
  flush();
  return out.join('\n');
}

// ── Templates ───────────────────────────────────────────────────────────────

export function verifyEmailTemplate(
  context: TemplateContext,
  params: { name: string; verificationUrl: string; expiresInHours: number },
): RenderedTemplate {
  const heading = 'Confirm your email address';

  return {
    subject: `Confirm your email address for ${context.appName}`,
    html: layout(context, {
      eyebrow: 'Your account',
      heading,
      preview: 'Confirm your email address to finish setting up your account.',
      body:
        paragraph(`Hello ${params.name},`) +
        paragraph(
          'Confirm your email address to finish setting up your account and start creating workspaces.',
        ) +
        button(params.verificationUrl, 'Confirm email address') +
        paragraph(`This link expires in ${params.expiresInHours} hours.`),
    }),
    text: [
      `Hello ${params.name},`,
      '',
      `Confirm your email address to finish setting up your ${context.appName} account:`,
      params.verificationUrl,
      '',
      `This link expires in ${params.expiresInHours} hours.`,
      '',
      'If you did not create an account, you can ignore this message.',
    ].join('\n'),
  };
}

export function passwordResetTemplate(
  context: TemplateContext,
  params: { name: string; resetUrl: string; expiresInMinutes: number; requestIp?: string },
): RenderedTemplate {
  const heading = 'Reset your password';

  return {
    subject: `Reset your ${context.appName} password`,
    html: layout(context, {
      eyebrow: 'Account security',
      heading,
      preview: 'Choose a new password for your account.',
      body:
        paragraph(`Hello ${params.name},`) +
        paragraph(
          'We received a request to reset your password. Choose a new one using the link below.',
        ) +
        button(params.resetUrl, 'Choose a new password') +
        paragraph(
          `This link expires in ${params.expiresInMinutes} minutes and can be used once.`,
        ) +
        // Including the requesting IP turns a phishing-shaped message into
        // something the recipient can actually evaluate.
        (params.requestIp ? paragraph(`This request came from ${params.requestIp}.`) : '') +
        paragraph(
          'If you did not request this, no action is needed — your password has not changed.',
        ),
    }),
    text: [
      `Hello ${params.name},`,
      '',
      'We received a request to reset your password. Use this link to choose a new one:',
      params.resetUrl,
      '',
      `This link expires in ${params.expiresInMinutes} minutes and can be used once.`,
      params.requestIp ? `This request came from ${params.requestIp}.` : '',
      '',
      'If you did not request this, no action is needed — your password has not changed.',
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

export function invitationTemplate(
  context: TemplateContext,
  params: {
    inviterName: string;
    organizationName: string;
    roleName: string;
    acceptUrl: string;
    expiresInDays: number;
    message?: string;
  },
): RenderedTemplate {
  const heading = `${params.inviterName} invited you to ${params.organizationName}`;

  return {
    subject: `You have been invited to join ${params.organizationName}`,
    html: layout(context, {
      eyebrow: 'Invitation',
      heading,
      preview: `Join ${params.organizationName} as ${params.roleName}.`,
      body:
        paragraph(
          `${params.inviterName} has invited you to join the "${params.organizationName}" workspace as ${params.roleName}.`,
        ) +
        (params.message
          ? `<blockquote style="margin:0 0 16px;padding:12px 16px;border-left:3px solid ${COLOR.brand};background:${COLOR.brandTint};font-size:15px;line-height:1.6;color:${COLOR.soft};">${escapeHtml(params.message)}</blockquote>`
          : '') +
        button(params.acceptUrl, 'Accept invitation') +
        paragraph(`This invitation expires in ${params.expiresInDays} days.`),
    }),
    text: [
      `${params.inviterName} has invited you to join the "${params.organizationName}" workspace as ${params.roleName}.`,
      '',
      params.message ? `Message: ${params.message}` : '',
      '',
      'Accept the invitation:',
      params.acceptUrl,
      '',
      `This invitation expires in ${params.expiresInDays} days.`,
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

export function passwordChangedTemplate(
  context: TemplateContext,
  params: { name: string; changedAt: string; ip?: string },
): RenderedTemplate {
  const heading = 'Your password was changed';

  return {
    subject: `Your ${context.appName} password was changed`,
    html: layout(context, {
      eyebrow: 'Account security',
      heading,
      preview: 'If this was not you, reset your password now.',
      body:
        paragraph(`Hello ${params.name},`) +
        paragraph(`Your password was changed on ${params.changedAt}.`) +
        (params.ip ? paragraph(`The change was made from ${params.ip}.`) : '') +
        paragraph(
          'Every other signed-in session has been signed out. ' +
            'If this was not you, reset your password immediately and contact your administrator.',
        ),
    }),
    text: [
      `Hello ${params.name},`,
      '',
      `Your password was changed on ${params.changedAt}.`,
      params.ip ? `The change was made from ${params.ip}.` : '',
      '',
      'Every other signed-in session has been signed out.',
      'If this was not you, reset your password immediately and contact your administrator.',
    ]
      .filter(Boolean)
      .join('\n'),
  };
}

export function securityAlertTemplate(
  context: TemplateContext,
  params: { name: string; event: string; detail: string; occurredAt: string },
): RenderedTemplate {
  const heading = 'Security alert on your account';

  return {
    subject: `Security alert: ${params.event}`,
    html: layout(context, {
      eyebrow: 'Security alert',
      heading,
      preview: params.event,
      body:
        paragraph(`Hello ${params.name},`) +
        paragraph(`${params.detail}`) +
        paragraph(`This happened on ${params.occurredAt}.`) +
        paragraph(
          'As a precaution, you have been signed out on every device. ' +
            'Sign in again to continue, and change your password if you do not recognise this activity.',
        ),
    }),
    text: [
      `Hello ${params.name},`,
      '',
      params.detail,
      `This happened on ${params.occurredAt}.`,
      '',
      'As a precaution, you have been signed out on every device.',
      'Sign in again to continue, and change your password if you do not recognise this activity.',
    ].join('\n'),
  };
}

/**
 * A message an agent sent on a member's behalf (the `send_email` tool, phase 4).
 *
 * Says plainly that an agent wrote it and on whose behalf, so a recipient can
 * tell automation from a colleague — and can tell who to ask if it was
 * unexpected. The body is plain text written by a model: it is escaped and
 * laid out by {@link richText}, never read as HTML.
 */
export function agentMessageTemplate(
  context: TemplateContext,
  params: {
    subject: string;
    body: string;
    agentName: string;
    onBehalfOf: string;
    workspaceName: string;
  },
): RenderedTemplate {
  const workflow = params.agentName === 'Workflow';
  const provenance =
    `Sent by ${workflow ? 'a workflow' : `the agent “${params.agentName}”`} on behalf of ` +
    `${params.onBehalfOf}, in the ${params.workspaceName} workspace.`;

  return {
    subject: params.subject,
    html: layout(context, {
      eyebrow: workflow ? 'Workflow update' : `Message from ${params.agentName}`,
      heading: params.subject,
      preview: params.body.replace(/\s+/g, ' ').slice(0, 120),
      body: richText(params.body) + link(context.frontendUrl, `Open ${context.appName}`),
      footer: provenance,
    }),
    text: [params.body, '', '—', provenance].join('\n'),
  };
}
