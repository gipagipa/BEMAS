import nodemailer from 'nodemailer';
import { AppConfig, config } from '../config/env';
import { escapeHtml } from '../utils/security';

export interface MailSendResult {
  sent: boolean;
  provider: 'resend' | 'brevo' | 'smtp' | 'log';
  error?: string;
}

export interface MailSender {
  sendPasswordResetEmail(params: {
    to: string;
    name: string;
    resetUrl: string;
    expiresMinutes: number;
  }): Promise<MailSendResult>;
  sendIssueReplyEmail(params: {
    to: string;
    reporterName: string;
    reportId: string;
    subject: string;
    status: string;
    adminReply: string;
  }): Promise<MailSendResult>;
  sendKitchenReminderEmail(params: {
    to: string;
    userName: string;
    title: string;
    message: string;
  }): Promise<MailSendResult>;
}

interface RawEmailPayload {
  to: string;
  subject: string;
  html: string;
  text: string;
  devResetUrl?: string;
}

function sanitizeEmailSubject(subject: string): string {
  return subject.replace(/[\r\n]+/g, ' ').trim();
}

function parseFromHeader(mailFrom: string): { name: string; email: string } {
  const match = mailFrom.match(/^\s*(.*?)\s*<([^>]+)>\s*$/);
  if (match) {
    return {
      name: match[1].replace(/^["']|["']$/g, '').trim() || 'BEMAS Support',
      email: match[2].trim()
    };
  }
  return {
    name: 'BEMAS Support',
    email: mailFrom.trim() || 'no-reply@bemas.local'
  };
}

function resolveProviders(cfg: AppConfig): Array<'resend' | 'brevo' | 'smtp'> {
  if (cfg.emailProvider === 'resend') return cfg.resendApiKey ? ['resend'] : [];
  if (cfg.emailProvider === 'brevo') return cfg.brevoApiKey ? ['brevo'] : [];
  if (cfg.emailProvider === 'smtp') return cfg.smtpHost ? ['smtp'] : [];
  if (cfg.emailProvider === 'log') return [];

  const providers: Array<'resend' | 'brevo' | 'smtp'> = [];
  if (cfg.resendApiKey) providers.push('resend');
  if (cfg.brevoApiKey) providers.push('brevo');
  if (cfg.smtpHost) providers.push('smtp');
  return providers;
}

export function hasConfiguredEmailProvider(cfg: AppConfig = config): boolean {
  return resolveProviders(cfg).length > 0;
}

async function sendViaResend(cfg: AppConfig, payload: RawEmailPayload): Promise<MailSendResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${cfg.resendApiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: cfg.mailFrom,
        to: [payload.to],
        subject: sanitizeEmailSubject(payload.subject),
        html: payload.html,
        text: payload.text
      })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        sent: false,
        provider: 'resend',
        error: `Resend HTTP ${res.status}: ${errText.slice(0, 200)}`
      };
    }
    return { sent: true, provider: 'resend' };
  } catch (err) {
    return {
      sent: false,
      provider: 'resend',
      error: err instanceof Error ? err.message : 'Gagal mengirim email via Resend'
    };
  } finally {
    clearTimeout(timer);
  }
}

async function sendViaBrevo(cfg: AppConfig, payload: RawEmailPayload): Promise<MailSendResult> {
  const sender = parseFromHeader(cfg.mailFrom);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      signal: controller.signal,
      headers: {
        'api-key': cfg.brevoApiKey,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        sender: { name: sender.name, email: sender.email },
        to: [{ email: payload.to }],
        subject: sanitizeEmailSubject(payload.subject),
        htmlContent: payload.html,
        textContent: payload.text
      })
    });
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      return {
        sent: false,
        provider: 'brevo',
        error: `Brevo HTTP ${res.status}: ${errText.slice(0, 200)}`
      };
    }
    return { sent: true, provider: 'brevo' };
  } catch (err) {
    return {
      sent: false,
      provider: 'brevo',
      error: err instanceof Error ? err.message : 'Gagal mengirim email via Brevo'
    };
  } finally {
    clearTimeout(timer);
  }
}

async function sendViaSmtp(cfg: AppConfig, payload: RawEmailPayload): Promise<MailSendResult> {
  const transporter = nodemailer.createTransport({
    host: cfg.smtpHost,
    port: cfg.smtpPort,
    secure: cfg.smtpSecure,
    ...(cfg.smtpUser ? { auth: { user: cfg.smtpUser, pass: cfg.smtpPass } } : {}),
    connectionTimeout: 10000,
    greetingTimeout: 10000,
    socketTimeout: 10000
  });
  try {
    await transporter.sendMail({
      from: cfg.mailFrom,
      to: payload.to,
      subject: sanitizeEmailSubject(payload.subject),
      html: payload.html,
      text: payload.text
    });
    return { sent: true, provider: 'smtp' };
  } catch (err) {
    return {
      sent: false,
      provider: 'smtp',
      error: err instanceof Error ? err.message : 'Gagal mengirim email via SMTP'
    };
  } finally {
    transporter.close();
  }
}

async function dispatchEmail(cfg: AppConfig, payload: RawEmailPayload): Promise<MailSendResult> {
  const providers = resolveProviders(cfg);
  let lastFailedResult: MailSendResult | null = null;

  for (const provider of providers) {
    const result =
      provider === 'resend'
        ? await sendViaResend(cfg, payload)
        : provider === 'brevo'
        ? await sendViaBrevo(cfg, payload)
        : await sendViaSmtp(cfg, payload);

    if (result.sent) {
      return result;
    }
    lastFailedResult = result;
    if (cfg.nodeEnv !== 'test') {
      console.warn(`[bemas-mail:${provider}] gagal mengirim email: ${result.error || 'unknown error'}`);
    }
  }

  if (cfg.nodeEnv !== 'test') {
    console.info(
      JSON.stringify({
        event: 'bemas_mail_fallback_log',
        provider: 'log',
        to: payload.to,
        subject: sanitizeEmailSubject(payload.subject),
        reason: lastFailedResult?.error ?? 'no_email_provider_configured',
        timestamp: new Date().toISOString()
      })
    );
    if (cfg.nodeEnv === 'development' && payload.devResetUrl) {
      console.info(`[bemas-mail:dev-reset-url] ${payload.devResetUrl}`);
    }
  }
  return lastFailedResult ?? { sent: false, provider: 'log' };
}

export function createDefaultMailSender(cfg: AppConfig = config): MailSender {
  return {
    async sendPasswordResetEmail({ to, name, resetUrl, expiresMinutes }) {
      const safeName = escapeHtml(name);
      const safeUrl = escapeHtml(resetUrl);
      const subject = 'Pemulihan Kata Sandi Akun BEMAS';
      const html = `
        <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#FAF6F0;color:#1C1613;border-radius:16px;border:1px solid #EAE0D5;">
          <h2 style="margin:0 0 12px;color:#1C1613;">Halo, ${safeName}</h2>
          <p style="font-size:14px;line-height:1.6;color:#6B5E57;">
            Kami menerima permintaan untuk mengatur ulang kata sandi akun <strong>BEMAS (Beli atau Masak)</strong> Anda.
            Klik tombol di bawah ini dalam waktu <strong>${expiresMinutes} menit</strong>:
          </p>
          <p style="margin:20px 0;">
            <a href="${safeUrl}" style="display:inline-block;padding:12px 20px;background:#D9461E;color:#FFFFFF;text-decoration:none;font-weight:bold;border-radius:10px;font-size:14px;">
              Atur Ulang Kata Sandi
            </a>
          </p>
          <p style="font-size:12px;line-height:1.5;color:#6B5E57;word-break:break-all;">
            Jika tombol tidak berfungsi, salin tautan ini ke peramban Anda:<br />
            <span>${safeUrl}</span>
          </p>
          <p style="font-size:12px;color:#6B5E57;margin-top:16px;">
            Jika Anda tidak meminta pengaturan ulang kata sandi, abaikan email ini.
          </p>
        </div>
      `;
      const text =
        `Halo ${name},\n\n` +
        `Kami menerima permintaan pengaturan ulang kata sandi akun BEMAS Anda.\n` +
        `Buka tautan berikut dalam ${expiresMinutes} menit:\n${resetUrl}\n\n` +
        `Jika Anda tidak merasa meminta reset password, abaikan pesan ini.`;

      return dispatchEmail(cfg, {
        to,
        subject,
        html,
        text,
        devResetUrl: resetUrl
      });
    },

    async sendIssueReplyEmail({ to, reporterName, reportId, subject, status, adminReply }) {
      const safeReporter = escapeHtml(reporterName);
      const safeReportId = escapeHtml(reportId);
      const safeSubject = escapeHtml(subject);
      const safeStatus = escapeHtml(status);
      const safeReply = escapeHtml(adminReply);
      const emailSubject = `[BEMAS] Tanggapan Laporan: ${subject}`;

      const html = `
        <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#FAF6F0;color:#1C1613;border-radius:16px;border:1px solid #EAE0D5;">
          <h2 style="margin:0 0 12px;color:#1C1613;">Pembaruan Laporan Kendala BEMAS</h2>
          <p style="font-size:14px;line-height:1.6;color:#6B5E57;">
            Halo <strong>${safeReporter}</strong>, laporan Anda (ID: <code>${safeReportId}</code>) terkait
            <strong>${safeSubject}</strong> telah ditinjau oleh tim Admin BEMAS.
          </p>
          <p style="font-size:13px;margin:12px 0;">
            Status Tiket: <strong style="color:#1B5E43;">${safeStatus}</strong>
          </p>
          <div style="padding:14px;background:#FFFFFF;border:1px solid #EAE0D5;border-radius:12px;font-size:14px;line-height:1.6;color:#1C1613;">
            ${safeReply}
          </div>
          <p style="font-size:12px;color:#6B5E57;margin-top:16px;">
            Anda juga dapat melihat riwayat balasan ini kapan saja di menu <strong>Lapor Kendala</strong> pada aplikasi BEMAS.
          </p>
        </div>
      `;
      const text =
        `Halo ${reporterName},\n\n` +
        `Laporan Anda (ID: ${reportId}) terkait "${subject}" kini berstatus: ${status}.\n\n` +
        `Balasan Admin:\n${adminReply}\n\n` +
        `Terima kasih telah membantu menyempurnakan BEMAS.`;

      return dispatchEmail(cfg, {
        to,
        subject: emailSubject,
        html,
        text
      });
    },

    async sendKitchenReminderEmail({ to, userName, title, message }) {
      const safeName = escapeHtml(userName);
      const safeTitle = escapeHtml(title);
      const safeMessage = escapeHtml(message);
      const emailSubject = `[BEMAS Pro] ${sanitizeEmailSubject(title)}`;

      const html = `
        <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;background:#FAF6F0;color:#1C1613;border-radius:16px;border:1px solid #EAE0D5;">
          <h2 style="margin:0 0 12px;color:#1C1613;">${safeTitle}</h2>
          <p style="font-size:14px;line-height:1.6;color:#6B5E57;">
            Halo <strong>${safeName}</strong>, berikut pengingat dapur harian dari <strong>BEMAS Pro</strong>:
          </p>
          <div style="padding:14px;background:#FFFFFF;border:1px solid #EAE0D5;border-radius:12px;font-size:14px;line-height:1.6;color:#1C1613;">
            ${safeMessage}
          </div>
          <p style="font-size:12px;color:#6B5E57;margin-top:16px;">
            Buka aplikasi BEMAS untuk melihat rencana makan, stok kulkas, dan opsi hemat hari ini.
          </p>
        </div>
      `;
      const text =
        `Halo ${userName},\n\n` +
        `${title}\n\n` +
        `${message}\n\n` +
        `Buka aplikasi BEMAS untuk melihat detail dapur Anda.`;

      return dispatchEmail(cfg, {
        to,
        subject: emailSubject,
        html,
        text
      });
    }
  };
}
