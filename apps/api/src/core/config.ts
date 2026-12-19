import { z } from 'zod';

const bool = z.preprocess((v) => (typeof v === 'string' ? ['1', 'true', 'yes'].includes(v.toLowerCase()) : v), z.boolean());
const emptyToUndef = (v: unknown) => (v === '' ? undefined : v);

const schema = z.object({
  HOMEHUB_ENV: z.enum(['dev', 'test', 'prod']).default('dev'),
  HOMEHUB_HOST: z.string().default('0.0.0.0'),
  HOMEHUB_PORT: z.coerce.number().default(8000),
  HOMEHUB_DATABASE_URL: z.string().default('postgres://homehub:homehub@localhost:5432/homehub'),
  HOMEHUB_SECRET_KEY: z.string().default('dev-only-secret-change-me-dev-only-secret'),
  HOMEHUB_DATA_DIR: z.string().default('./data'),
  HOMEHUB_COOKIE_SECURE: bool.default(false),
  HOMEHUB_ACCESS_TOKEN_MINUTES: z.coerce.number().default(15),
  HOMEHUB_REFRESH_TOKEN_DAYS: z.coerce.number().default(90),
  HOMEHUB_SESSION_DAYS: z.coerce.number().default(30),
  HOMEHUB_MAX_UPLOAD_MB: z.coerce.number().default(50),
  HOMEHUB_LOAD_TEMPLATE_MODULES: bool.default(false),
  HOMEHUB_JOBS_ENABLED: bool.default(true),
  HOMEHUB_LOG_LEVEL: z.string().default('info'),
  HOMEHUB_SMTP_HOST: z.preprocess(emptyToUndef, z.string().optional()),
  HOMEHUB_SMTP_PORT: z.coerce.number().default(587),
  HOMEHUB_SMTP_USER: z.preprocess(emptyToUndef, z.string().optional()),
  HOMEHUB_SMTP_PASSWORD: z.preprocess(emptyToUndef, z.string().optional()),
  HOMEHUB_SMTP_FROM: z.string().default('homehub@localhost'),
  HOMEHUB_SMTP_STARTTLS: bool.default(true),
  HOMEHUB_NTFY_URL: z.preprocess(emptyToUndef, z.string().url().optional()),
  HOMEHUB_NTFY_DEFAULT_TOPIC: z.preprocess(emptyToUndef, z.string().optional()),
  HOMEHUB_NTFY_TOKEN: z.preprocess(emptyToUndef, z.string().optional()),
  // The ntfy address phones subscribe to, when it differs from HOMEHUB_NTFY_URL (e.g. an internal Docker name).
  HOMEHUB_NTFY_PUBLIC_URL: z.preprocess(emptyToUndef, z.string().url().optional()),
});

export interface Config {
  env: 'dev' | 'test' | 'prod';
  host: string;
  port: number;
  databaseUrl: string;
  secretKey: string;
  dataDir: string;
  cookieSecure: boolean;
  accessTokenMinutes: number;
  refreshTokenDays: number;
  sessionDays: number;
  maxUploadBytes: number;
  loadTemplateModules: boolean;
  jobsEnabled: boolean;
  logLevel: string;
  smtp: { host?: string; port: number; user?: string; password?: string; from: string; starttls: boolean };
  ntfy: { url?: string; defaultTopic?: string; token?: string; publicUrl?: string };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env, overrides: Partial<Config> = {}): Config {
  const e = schema.parse(env);
  const cfg: Config = {
    env: e.HOMEHUB_ENV,
    host: e.HOMEHUB_HOST,
    port: e.HOMEHUB_PORT,
    databaseUrl: e.HOMEHUB_DATABASE_URL,
    secretKey: e.HOMEHUB_SECRET_KEY,
    dataDir: e.HOMEHUB_DATA_DIR,
    cookieSecure: e.HOMEHUB_COOKIE_SECURE,
    accessTokenMinutes: e.HOMEHUB_ACCESS_TOKEN_MINUTES,
    refreshTokenDays: e.HOMEHUB_REFRESH_TOKEN_DAYS,
    sessionDays: e.HOMEHUB_SESSION_DAYS,
    maxUploadBytes: e.HOMEHUB_MAX_UPLOAD_MB * 1024 * 1024,
    loadTemplateModules: e.HOMEHUB_LOAD_TEMPLATE_MODULES,
    jobsEnabled: e.HOMEHUB_JOBS_ENABLED,
    logLevel: e.HOMEHUB_LOG_LEVEL,
    smtp: {
      host: e.HOMEHUB_SMTP_HOST,
      port: e.HOMEHUB_SMTP_PORT,
      user: e.HOMEHUB_SMTP_USER,
      password: e.HOMEHUB_SMTP_PASSWORD,
      from: e.HOMEHUB_SMTP_FROM,
      starttls: e.HOMEHUB_SMTP_STARTTLS,
    },
    ntfy: { url: e.HOMEHUB_NTFY_URL, defaultTopic: e.HOMEHUB_NTFY_DEFAULT_TOPIC, token: e.HOMEHUB_NTFY_TOKEN, publicUrl: e.HOMEHUB_NTFY_PUBLIC_URL },
    ...overrides,
  };
  if (cfg.env === 'prod' && (cfg.secretKey.length < 32 || cfg.secretKey.startsWith('dev-only') || cfg.secretKey.startsWith('change-me'))) {
    throw new Error('HOMEHUB_SECRET_KEY must be a random string of at least 32 characters in prod');
  }
  return cfg;
}
