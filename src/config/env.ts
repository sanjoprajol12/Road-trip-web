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
});

export type Env = z.infer<typeof schema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = schema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  return result.data;
}
