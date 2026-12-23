import { z } from 'zod';

const bool = z
  .string()
  .optional()
  .transform((v) => v === '1' || v === 'true');

const schema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().default(8080),
  HOST: z.string().default('0.0.0.0'),
  DATABASE_URL: z.string().default('postgres://krik:krik@localhost:5433/krik'),
  REDIS_URL: z.string().optional(),
  JWT_SECRET: z.string().min(16).default('dev-only-secret-change-me-please'),
  JWT_TTL: z.string().default('7d'),
  ADMIN_EMAIL: z.string().email().optional(),
  ADMIN_PASSWORD: z.string().min(8).optional(),
  ADMIN_NAME: z.string().default('Match Admin'),
  /** Milliseconds between simulated deliveries. Must stay <= 3000 (spec: at least one ball every 3 s). */
  BALL_INTERVAL_MS: z.coerce.number().min(200).max(3000).default(2500),
  FORMAT_OVERS: z.coerce.number().int().min(1).max(50).default(10),
  SIM_ENABLED: z
    .string()
    .optional()
    .transform((v) => v !== '0' && v !== 'false'),
  SIM_SEED: z.string().optional(),
  /** When false the leader prepares the match but only bowls on /simulate (used by tests). */
  SIM_AUTOSTART: z
    .string()
    .optional()
    .transform((v) => v !== '0' && v !== 'false'),
  GROQ_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().default('llama-3.1-8b-instant'),
  GROQ_MODEL_SMART: z.string().default('llama-3.3-70b-versatile'),
  GEMINI_API_KEY: z.string().optional(),
  GEMINI_MODEL: z.string().default('gemini-2.0-flash'),
  LLM_DISABLED: bool,
  VAPID_PUBLIC_KEY: z.string().optional(),
  VAPID_PRIVATE_KEY: z.string().optional(),
  VAPID_SUBJECT: z.string().default('mailto:admin@krikbuzz.local'),
  WEB_DIST: z.string().optional(),
  INSTANCE_ID: z.string().default(() => `i-${Math.random().toString(36).slice(2, 8)}`),
  LOG_LEVEL: z.string().default('info'),
  TRUST_PROXY: bool,
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: Record<string, string | undefined> = process.env, overrides: Partial<Config> = {}): Config {
  const cfg = schema.parse(env);
  return { ...cfg, ...overrides };
}
