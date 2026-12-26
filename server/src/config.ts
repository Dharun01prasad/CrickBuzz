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
  /** An admin pause of an auto-running match lasts at most this long (keeps the demo always live). */
  SIM_MAX_PAUSE_MS: z.coerce.number().int().min(0).default(60_000),
  /** Most balls a WebSocket reconnect replays; older history is paginated over REST. */
  REPLAY_WINDOW: z.coerce.number().int().min(10).default(1000),
  GROQ_API_KEY: z.string().optional(),
  GROQ_MODEL: z.string().default('qwen/qwen3.8-27b'),
  GROQ_MODEL_SMART: z.string().default('openai/gpt-oss-120b'),
  /** Third Groq model: its own daily quota, used as overflow for moderation and commentary. */
  GROQ_MODEL_ALT: z.string().default('openai/gpt-oss-20b'),
  GEMINI_API_KEY: z.string().optional(),
  /** Gemini doesn't report quota in headers, so we cap our own daily use. */
  GEMINI_DAILY_CAP: z.coerce.number().int().min(0).default(1000),
  GEMINI_MODEL: z.string().default('gemini-flash-lite-latest'),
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
  // Accept a few common spellings of the key names (Groq_API, GEMINI_API, ...).
  const pick = (...names: string[]) => {
    for (const n of names) for (const [k, v] of Object.entries(env)) if (k.toUpperCase() === n && v) return v;
    return undefined;
  };
  const cfg = schema.parse({
    ...env,
    GROQ_API_KEY: pick('GROQ_API_KEY', 'GROQ_API', 'GROQ_KEY'),
    GEMINI_API_KEY: pick('GEMINI_API_KEY', 'GEMINI_API', 'GEMINI_KEY', 'GOOGLE_API_KEY'),
  });
  return { ...cfg, ...overrides };
}
