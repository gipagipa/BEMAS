import dotenv from 'dotenv';
import { z } from 'zod';

if (process.env.NODE_ENV !== 'test') {
  dotenv.config();
}

const envSchema = z
  .object({
    NODE_ENV: z.string().optional(),
    PORT: z.string().optional(),
    TRUST_PROXY: z.string().optional(),
    CORS_ORIGIN: z.string().optional(),
    APP_PUBLIC_URL: z.string().optional(),
    JWT_SECRET: z.string().optional(),
    JWT_EXPIRES_IN: z.string().optional(),
    DATABASE_URL: z.string().optional(),
    DB_HOST: z.string().optional(),
    DB_PORT: z.string().optional(),
    DB_USER: z.string().optional(),
    DB_PASSWORD: z.string().optional(),
    DB_NAME: z.string().optional(),
    DB_SSL: z.string().optional(),
    DB_SSL_REJECT_UNAUTHORIZED: z.string().optional(),
    GEMINI_API_KEY: z.string().optional(),
    AI_RATE_LIMIT_PER_MIN: z.string().optional(),
    AUTO_MIGRATE: z.string().optional(),
    SEED_DEMO_DATA: z.string().optional(),
    ENABLE_PAYMENT_SANDBOX: z.string().optional(),
    PAYMENT_WEBHOOK_SECRET: z.string().optional(),
    MIDTRANS_SERVER_KEY: z.string().optional(),
    MIDTRANS_IS_PRODUCTION: z.string().optional(),
    XENDIT_SECRET_KEY: z.string().optional(),
    XENDIT_CALLBACK_TOKEN: z.string().optional(),
    DEFAULT_DEMO_PASSWORD: z.string().optional(),
    EMAIL_PROVIDER: z.string().optional(),
    RESEND_API_KEY: z.string().optional(),
    BREVO_API_KEY: z.string().optional(),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.string().optional(),
    SMTP_SECURE: z.string().optional(),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    MAIL_FROM: z.string().optional()
  })
  .passthrough();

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
  'ganti_dengan_secret_acak_minimal_32_karakter_unik_vps',
  'ganti_dengan_secret_acak_minimal_32_karakter_dummy'
]);

export function normalizeCorsOrigin(origin: string): string {
  const trimmed = origin.trim();
  if (trimmed === '*') return '*';
  return trimmed.replace(/\/+$/, '').toLowerCase();
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(env);
  const nodeEnv = parsed.NODE_ENV || 'development';
  const port = Number(parsed.PORT || 4000);
  const rawCors =
    parsed.CORS_ORIGIN ||
    'http://localhost:3000,http://127.0.0.1:3000,http://localhost:5173,http://127.0.0.1:5173';
  const corsOrigins = rawCors
    .split(',')
    .map(normalizeCorsOrigin)
    .filter(Boolean);

  const rawJwtSecret = (parsed.JWT_SECRET || '').trim();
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

  const smtpPort = Number(parsed.SMTP_PORT || 587);
  const aiRateLimitRaw = Number(parsed.AI_RATE_LIMIT_PER_MIN || 20);

  const rawWebhookSecret = (parsed.PAYMENT_WEBHOOK_SECRET || '').trim();
  const isInsecureWebhookSecret =
    INSECURE_DEFAULT_SECRETS.has(rawWebhookSecret) || /^ganti_/i.test(rawWebhookSecret);
  const paymentWebhookSecret =
    nodeEnv === 'production'
      ? isInsecureWebhookSecret
        ? ''
        : rawWebhookSecret
      : rawWebhookSecret || 'bemas-dev-webhook-secret';

  return {
    nodeEnv,
    port: Number.isFinite(port) && port > 0 ? port : 4000,
    trustProxy: parseTrustProxy(parsed.TRUST_PROXY),
    corsOrigins,
    appPublicUrl: (parsed.APP_PUBLIC_URL || 'http://localhost:3000').trim().replace(/\/$/, ''),
    jwtSecret,
    jwtExpiresIn: parsed.JWT_EXPIRES_IN || '7d',
    databaseUrl: parsed.DATABASE_URL?.trim() || undefined,
    dbHost: parsed.DB_HOST || '127.0.0.1',
    dbPort: Number(parsed.DB_PORT || 3306),
    dbUser: parsed.DB_USER || 'bemas_user',
    dbPassword: parsed.DB_PASSWORD || 'bemas_password',
    dbName: parsed.DB_NAME || 'bemas_db',
    dbSsl: parseBool(parsed.DB_SSL, false),
    dbSslRejectUnauthorized: parseBool(parsed.DB_SSL_REJECT_UNAUTHORIZED, true),
    geminiApiKey: parsed.GEMINI_API_KEY?.trim() || '',
    aiRateLimitPerMin: Number.isFinite(aiRateLimitRaw) && aiRateLimitRaw >= 1 ? Math.floor(aiRateLimitRaw) : 20,
    autoMigrate: parseBool(parsed.AUTO_MIGRATE, true),
    seedDemoData: parseBool(parsed.SEED_DEMO_DATA, nodeEnv !== 'production'),
    enablePaymentSandbox: parseBool(parsed.ENABLE_PAYMENT_SANDBOX, nodeEnv !== 'production'),
    paymentWebhookSecret,
    xenditSecretKey: (parsed.XENDIT_SECRET_KEY || '').trim(),
    xenditCallbackToken: (parsed.XENDIT_CALLBACK_TOKEN || '').trim(),
    midtransServerKey: (parsed.MIDTRANS_SERVER_KEY || '').trim(),
    midtransIsProduction: parseBool(parsed.MIDTRANS_IS_PRODUCTION, false),
    defaultDemoPassword: parsed.DEFAULT_DEMO_PASSWORD || 'Password123!',
    emailProvider: parseEmailProvider(parsed.EMAIL_PROVIDER),
    resendApiKey: (parsed.RESEND_API_KEY || '').trim(),
    brevoApiKey: (parsed.BREVO_API_KEY || '').trim(),
    smtpHost: (parsed.SMTP_HOST || '').trim(),
    smtpPort: Number.isFinite(smtpPort) && smtpPort > 0 ? smtpPort : 587,
    smtpSecure: parseBool(parsed.SMTP_SECURE, false),
    smtpUser: (parsed.SMTP_USER || '').trim(),
    smtpPass: parsed.SMTP_PASS || '',
    mailFrom: (parsed.MAIL_FROM || 'BEMAS Support <no-reply@bemas.local>').trim()
  };
}

export const config = loadConfig();
