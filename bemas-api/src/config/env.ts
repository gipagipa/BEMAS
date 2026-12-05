import dotenv from 'dotenv';

dotenv.config();

export type EmailProviderOption = 'auto' | 'resend' | 'brevo' | 'smtp' | 'log';

export interface AppConfig {
  nodeEnv: string;
  port: number;
  trustProxy: number | boolean;
  corsOrigins: string[];
  appPublicUrl: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  databaseUrl?: string;
  dbHost: string;
  dbPort: number;
  dbUser: string;
  dbPassword: string;
  dbName: string;
  dbSsl: boolean;
  dbSslRejectUnauthorized: boolean;
  geminiApiKey: string;
  aiRateLimitPerMin: number;
  autoMigrate: boolean;
  seedDemoData: boolean;
  enablePaymentSandbox: boolean;
  paymentWebhookSecret: string;
  midtransServerKey: string;
  midtransIsProduction: boolean;
  xenditSecretKey: string;
  xenditCallbackToken: string;
  defaultDemoPassword: string;
  emailProvider: EmailProviderOption;
  resendApiKey: string;
  brevoApiKey: string;
  smtpHost: string;
  smtpPort: number;
  smtpSecure: boolean;
  smtpUser: string;
  smtpPass: string;
  mailFrom: string;
}

function parseBool(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value === '') return fallback;
  return value.toLowerCase() === 'true' || value === '1';
}

function parseTrustProxy(value: string | undefined): number | boolean {
  const trimmed = (value ?? '').trim().toLowerCase();
  if (!trimmed) return 1;
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (/^\d+$/.test(trimmed)) {
    return Number(trimmed);
  }
  return 1;
}

function parseEmailProvider(value: string | undefined): EmailProviderOption {
  const norm = (value || '').trim().toLowerCase();
  if (norm === 'resend' || norm === 'brevo' || norm === 'smtp' || norm === 'log') {
    return norm;
  }
  return 'auto';
}

const INSECURE_DEFAULT_SECRETS = new Set([
  'bemas-dev-jwt-secret-change-in-production-2026',
  'bemas-docker-local-jwt-secret-key-2026-secure',
  'ganti_dengan_secret_acak_minimal_32_karakter_aman',
  'ganti_dengan_secret_acak_minimal_32_karakter',
  'ganti_dengan_secret_acak_minimal_32_karakter_unik_vps'
]);

export function normalizeCorsOrigin(origin: string): string {
  const trimmed = origin.trim();
  if (trimmed === '*') return '*';
  return trimmed.replace(/\/+$/, '').toLowerCase();
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const nodeEnv = env.NODE_ENV || 'development';
  const port = Number(env.PORT || 4000);
  const rawCors =
    env.CORS_ORIGIN ||
    'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173';
  const corsOrigins = rawCors
    .split(',')
    .map(normalizeCorsOrigin)
    .filter(Boolean);

  const rawJwtSecret = (env.JWT_SECRET || '').trim();
  if (nodeEnv === 'production') {
    if (rawJwtSecret.length < 32 || INSECURE_DEFAULT_SECRETS.has(rawJwtSecret)) {
      throw new Error(
        'FATAL: JWT_SECRET produksi wajib diisi minimal 32 karakter acak yang aman.'
      );
    }
  }

  const jwtSecret =
    rawJwtSecret.length >= 16
      ? rawJwtSecret
      : 'bemas-dev-jwt-secret-change-in-production-2026';

  const smtpPort = Number(env.SMTP_PORT || 587);
  const aiRateLimitRaw = Number(env.AI_RATE_LIMIT_PER_MIN || 20);

  return {
    nodeEnv,
    port: Number.isFinite(port) && port > 0 ? port : 4000,
    trustProxy: parseTrustProxy(env.TRUST_PROXY),
    corsOrigins,
    appPublicUrl: (env.APP_PUBLIC_URL || 'http://localhost:3000').trim().replace(/\/$/, ''),
    jwtSecret,
    jwtExpiresIn: env.JWT_EXPIRES_IN || '7d',
    databaseUrl: env.DATABASE_URL?.trim() || undefined,
    dbHost: env.DB_HOST || '127.0.0.1',
    dbPort: Number(env.DB_PORT || 3306),
    dbUser: env.DB_USER || 'bemas_user',
    dbPassword: env.DB_PASSWORD || 'bemas_password',
    dbName: env.DB_NAME || 'bemas_db',
    dbSsl: parseBool(env.DB_SSL, false),
    dbSslRejectUnauthorized: parseBool(env.DB_SSL_REJECT_UNAUTHORIZED, true),
    geminiApiKey: env.GEMINI_API_KEY?.trim() || '',
    aiRateLimitPerMin: Number.isFinite(aiRateLimitRaw) && aiRateLimitRaw >= 1 ? Math.floor(aiRateLimitRaw) : 20,
    autoMigrate: parseBool(env.AUTO_MIGRATE, true),
    seedDemoData: parseBool(env.SEED_DEMO_DATA, nodeEnv !== 'production'),
    enablePaymentSandbox: parseBool(env.ENABLE_PAYMENT_SANDBOX, nodeEnv !== 'production'),
    paymentWebhookSecret: (
      env.PAYMENT_WEBHOOK_SECRET ||
      (nodeEnv !== 'production' ? 'bemas-dev-webhook-secret' : '')
    ).trim(),
    xenditSecretKey: (env.XENDIT_SECRET_KEY || '').trim(),
    xenditCallbackToken: (env.XENDIT_CALLBACK_TOKEN || '').trim(),
    midtransServerKey: (env.MIDTRANS_SERVER_KEY || '').trim(),
    midtransIsProduction: parseBool(env.MIDTRANS_IS_PRODUCTION, false),
    defaultDemoPassword: env.DEFAULT_DEMO_PASSWORD || 'Password123!',
    emailProvider: parseEmailProvider(env.EMAIL_PROVIDER),
    resendApiKey: (env.RESEND_API_KEY || '').trim(),
    brevoApiKey: (env.BREVO_API_KEY || '').trim(),
    smtpHost: (env.SMTP_HOST || '').trim(),
    smtpPort: Number.isFinite(smtpPort) && smtpPort > 0 ? smtpPort : 587,
    smtpSecure: parseBool(env.SMTP_SECURE, false),
    smtpUser: (env.SMTP_USER || '').trim(),
    smtpPass: env.SMTP_PASS || '',
    mailFrom: (env.MAIL_FROM || 'BEMAS Support <no-reply@bemas.local>').trim()
  };
}

export const config = loadConfig();
