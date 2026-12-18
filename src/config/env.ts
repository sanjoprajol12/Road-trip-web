import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

// Validated once at startup (TD-11): a missing or malformed variable stops the process with a clear message.
const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  APP_URL: z.url(),
  ADMIN_URL: z.url(),
  // Keys the HMAC that replaces raw IP addresses in stored records (privacy, SECURITY_ARCHITECTURE §6).
  IP_HMAC_SECRET: z.string().min(32, 'must be at least 32 characters'),
  // Requests per minute per client on /api (TD-19).
  RATE_LIMIT_PER_MINUTE: z.coerce.number().int().min(1).default(120),
  // Mail (TD-16): Mailpit in development, the provider in production (Q-19).
  SMTP_HOST: z.string().min(1),
  SMTP_PORT: z.coerce.number().int().min(1).max(65535),
  SMTP_SECURE: bool.default(false),
  SMTP_USER: z.string().optional(),
  SMTP_PASSWORD: z.string().optional(),
  MAIL_FROM: z.string().min(3),
  // AES-256-GCM key for staff TOTP secrets (64 hex characters: openssl rand -hex 32). Q-27.
  MFA_ENCRYPTION_KEY: z.string().regex(/^[0-9a-f]{64}$/i, 'must be 64 hex characters (openssl rand -hex 32)'),
  // Check new passwords against the Pwned Passwords k-anonymity range API (only a 5-character hash prefix
  // leaves the server). Off in tests; the owner approved it on 2026-11-29 (Q-27).
  BREACHED_PASSWORD_CHECK: bool.default(false),
  // `required` (default): riders confirm their email before changing anything. `local-demo`: a college
  // demonstration on one machine while SMTP is unavailable; email ownership is still never recorded as
  // verified. Refused in production and on any non-loopback web app URL (see loadEnv).
  RIDER_EMAIL_VERIFICATION_MODE: z.enum(['required', 'local-demo']).default('required'),
});

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  const env = result.data;
  // Session cookies are Secure on HTTPS. Production must use HTTPS except on a local machine (E2E).
  for (const url of [env.APP_URL, env.ADMIN_URL]) {
    const u = new URL(url);
    if (
      env.NODE_ENV === 'production' &&
      u.protocol !== 'https:' &&
      !['localhost', '127.0.0.1'].includes(u.hostname)
    )
      throw new Error(`Invalid environment configuration:\n  ${url}: production web app URLs must use https`);
  }
  if (env.RIDER_EMAIL_VERIFICATION_MODE === 'local-demo') {
    const local = [env.APP_URL, env.ADMIN_URL].every((url) => LOOPBACK.includes(new URL(url).hostname));
    if (env.NODE_ENV === 'production' || !local)
      throw new Error(
        'Invalid environment configuration:\n  RIDER_EMAIL_VERIFICATION_MODE: local-demo is only allowed outside production, with localhost web app URLs',
      );
  }
  return env;
}
