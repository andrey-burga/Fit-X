/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * VigorCore — Transactional Email Service (Resend HTTP API via Node 22 native fetch)
 *
 * Zero external dependencies. Fails gracefully in local dev without RESEND_API_KEY
 * and never crashes the Node process or leaks secrets in logs.
 */

const RESEND_API_ENDPOINT = 'https://api.resend.com/emails';
const DEFAULT_EMAIL_FROM = 'VigorCore <no-reply@vigorcore.lat>';
const DEFAULT_FRONTEND_URL = 'https://app.vigorcore.lat';
const EMAIL_REQUEST_TIMEOUT_MS = 10_000;

export interface SendEmailInput {
  to: string;
  subject: string;
  html: string;
  text: string;
}

export interface SendEmailResult {
  sent: boolean;
  skipped?: boolean;
  id?: string;
  status?: number;
  error?: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function redactEmailForLog(email: string): string {
  const trimmed = email.trim();
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 1) return '***';
  const local = trimmed.slice(0, atIndex);
  const domain = trimmed.slice(atIndex + 1);
  return `${local.slice(0, 2)}***@${domain}`;
}

function redactPotentialSecret(message: string, apiKey: string): string {
  let clean = message;
  if (apiKey) {
    clean = clean.split(apiKey).join('[REDACTED]');
  }
  return clean.replace(/re_[A-Za-z0-9_]+/g, '[REDACTED_RESEND_KEY]').slice(0, 500);
}

function normalizeHttpUrlCandidate(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.origin;
  } catch {
    return null;
  }
}

export function resolveFrontendBaseUrl(): string {
  const explicitFrontend = normalizeHttpUrlCandidate(process.env.FRONTEND_URL ?? '');
  if (explicitFrontend) {
    return explicitFrontend;
  }

  const corsRaw = process.env.CORS_ORIGIN ?? '';
  const candidates = corsRaw
    .split(',')
    .map(part => normalizeHttpUrlCandidate(part))
    .filter((item): item is string => Boolean(item));

  const httpsCandidate = candidates.find(url => url.startsWith('https://'));
  if (httpsCandidate) {
    return httpsCandidate;
  }
  if (candidates.length > 0) {
    return candidates[0];
  }

  return DEFAULT_FRONTEND_URL;
}

function resolveEmailFrom(): string {
  const configured = (process.env.EMAIL_FROM ?? '').trim();
  return configured || DEFAULT_EMAIL_FROM;
}

function sanitizeActionUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    // Fallback below
  }
  return resolveFrontendBaseUrl();
}

function renderMinimalistEmailLayout(params: {
  eyebrow: string;
  heading: string;
  intro: string;
  ctaLabel: string;
  ctaUrl: string;
  footnote: string;
}): { html: string; text: string } {
  const safeEyebrow = escapeHtml(params.eyebrow);
  const safeHeading = escapeHtml(params.heading);
  const safeIntro = escapeHtml(params.intro);
  const safeCtaLabel = escapeHtml(params.ctaLabel);
  const safeUrl = sanitizeActionUrl(params.ctaUrl);
  const safeUrlHtml = escapeHtml(safeUrl);
  const safeFootnote = escapeHtml(params.footnote);

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeHeading}</title>
</head>
<body style="margin:0;padding:0;background-color:#F8FAFC;color:#0F172A;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background-color:#F8FAFC;padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:520px;background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:12px;overflow:hidden;">
          <tr>
            <td style="padding:24px 28px;border-bottom:1px solid #E2E8F0;">
              <span style="font-size:15px;font-weight:800;letter-spacing:-0.02em;color:#0F172A;">VIGOR<span style="color:#0D9488;">CORE</span></span>
            </td>
          </tr>
          <tr>
            <td style="padding:28px;">
              <p style="margin:0 0 8px 0;font-size:11px;font-weight:700;letter-spacing:0.08em;text-transform:uppercase;color:#0D9488;">${safeEyebrow}</p>
              <h1 style="margin:0 0 14px 0;font-size:20px;line-height:1.3;font-weight:700;color:#0F172A;">${safeHeading}</h1>
              <p style="margin:0 0 24px 0;font-size:15px;line-height:1.6;color:#334155;">${safeIntro}</p>
              <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 0 24px 0;">
                <tr>
                  <td style="border-radius:8px;background-color:#0F172A;">
                    <a href="${safeUrlHtml}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:12px 22px;font-size:14px;font-weight:600;color:#FFFFFF;text-decoration:none;">${safeCtaLabel}</a>
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 8px 0;font-size:12px;line-height:1.5;color:#64748B;">Si el botón no funciona, copia y pega este enlace en tu navegador:</p>
              <p style="margin:0 0 20px 0;font-size:12px;line-height:1.5;word-break:break-all;color:#0D9488;"><a href="${safeUrlHtml}" target="_blank" rel="noopener noreferrer" style="color:#0D9488;text-decoration:underline;">${safeUrlHtml}</a></p>
              <p style="margin:0;padding-top:16px;border-top:1px solid #E2E8F0;font-size:12px;line-height:1.5;color:#64748B;">${safeFootnote}</p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

  const text = [
    'VigorCore',
    '',
    `${params.eyebrow}: ${params.heading}`,
    '',
    params.intro,
    '',
    `${params.ctaLabel}: ${safeUrl}`,
    '',
    params.footnote,
  ].join('\n');

  return { html, text };
}

export async function sendEmail(input: SendEmailInput): Promise<SendEmailResult> {
  const recipient = input.to.trim();
  if (!recipient || !recipient.includes('@')) {
    console.error(
      JSON.stringify({
        event: 'EMAIL_SEND_ERROR',
        reason: 'INVALID_RECIPIENT',
        subject: input.subject,
      })
    );
    return { sent: false, error: 'INVALID_RECIPIENT' };
  }

  const apiKey = (process.env.RESEND_API_KEY ?? '').trim();
  if (!apiKey) {
    console.info(
      JSON.stringify({
        event: 'EMAIL_SEND_SKIPPED_DEV',
        reason: 'RESEND_API_KEY is not configured; email delivery skipped.',
        to: redactEmailForLog(recipient),
        subject: input.subject,
      })
    );
    return { sent: false, skipped: true };
  }

  try {
    const response = await fetch(RESEND_API_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: resolveEmailFrom(),
        to: [recipient],
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
      signal: AbortSignal.timeout(EMAIL_REQUEST_TIMEOUT_MS),
    });

    if (!response.ok) {
      let rawBody = '';
      try {
        rawBody = await response.text();
      } catch {
        rawBody = '';
      }
      const safeError = redactPotentialSecret(rawBody || response.statusText || 'Resend HTTP error', apiKey);
      console.error(
        JSON.stringify({
          event: 'EMAIL_SEND_ERROR',
          status: response.status,
          to: redactEmailForLog(recipient),
          subject: input.subject,
          message: safeError,
        })
      );
      return { sent: false, status: response.status, error: safeError };
    }

    let messageId: string | undefined;
    try {
      const payload = (await response.json()) as { id?: unknown };
      if (typeof payload?.id === 'string') {
        messageId = payload.id;
      }
    } catch {
      // Ignore JSON parse issues on 2xx
    }

    return { sent: true, id: messageId };
  } catch (err) {
    const safeError = redactPotentialSecret(
      err instanceof Error ? err.message : 'Unexpected email transport failure',
      apiKey
    );
    console.error(
      JSON.stringify({
        event: 'EMAIL_SEND_ERROR',
        status: 0,
        to: redactEmailForLog(recipient),
        subject: input.subject,
        message: safeError,
      })
    );
    return { sent: false, status: 0, error: safeError };
  }
}

export async function sendPasswordResetEmail(
  to: string,
  resetUrl: string
): Promise<SendEmailResult> {
  const { html, text } = renderMinimalistEmailLayout({
    eyebrow: 'Seguridad de cuenta',
    heading: 'Restablece tu contraseña',
    intro:
      'Se ha solicitado un restablecimiento de contraseña para tu cuenta en VigorCore. Utiliza el siguiente enlace para continuar.',
    ctaLabel: 'Restablecer contraseña',
    ctaUrl: resetUrl,
    footnote:
      'Si no solicitaste este cambio, puedes ignorar este correo de forma segura.',
  });

  return sendEmail({
    to,
    subject: 'Restablece tu contraseña en VigorCore',
    html,
    text,
  });
}

function formatRoleLabelEs(role: string): string {
  switch (role.trim().toLowerCase()) {
    case 'nutritionist':
      return 'Nutricionista';
    case 'admin':
      return 'Administrador';
    case 'superadmin':
      return 'Superadmin';
    case 'athlete':
    case 'user':
    default:
      return 'Atleta';
  }
}

export async function sendAdminInviteEmail(
  to: string,
  inviteUrl: string,
  role: string
): Promise<SendEmailResult> {
  const roleLabel = formatRoleLabelEs(role);
  const { html, text } = renderMinimalistEmailLayout({
    eyebrow: 'Invitación oficial',
    heading: `Has sido invitado a VigorCore como ${roleLabel}`,
    intro: `Un administrador de VigorCore generó una invitación para que actives tu acceso con rol ${roleLabel}. Haz clic abajo para configurar tu cuenta.`,
    ctaLabel: 'Aceptar invitación',
    ctaUrl: inviteUrl,
    footnote:
      'Esta invitación caduca en 7 días y es de un solo uso. Si no esperabas este correo, ignóralo.',
  });

  return sendEmail({
    to,
    subject: `Tu invitación a VigorCore (${roleLabel})`,
    html,
    text,
  });
}

export async function sendNutritionistInviteEmail(
  to: string,
  nutritionistName: string,
  appUrl: string
): Promise<SendEmailResult> {
  const cleanName = nutritionistName.trim() || 'Tu nutricionista';
  const { html, text } = renderMinimalistEmailLayout({
    eyebrow: 'Acompañamiento nutricional',
    heading: `${cleanName} quiere ser tu nutricionista`,
    intro: `${cleanName} te envió una solicitud en VigorCore para revisar tus registros nutricionales y ajustar tus metas. Ingresa a Ajustes → Mi Nutricionista para aceptar o rechazar la vinculación.`,
    ctaLabel: 'Revisar solicitud',
    ctaUrl: appUrl,
    footnote:
      'Tus datos solo se comparten si aceptas explícitamente la solicitud desde tu cuenta.',
  });

  return sendEmail({
    to,
    subject: `${cleanName} quiere ser tu nutricionista en VigorCore`,
    html,
    text,
  });
}
