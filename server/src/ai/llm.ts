import type { Config } from '../config.js';

/**
 * What the call is for. Each task has its own ordered chain of models, because free-tier quotas are
 * per model (Groq: ~100 requests/day each), and interactive work must never starve behind background work.
 */
export type Task = 'ask' | 'moderation' | 'summary' | 'commentary';

/** Background tasks may only use a model while its remaining daily quota stays above this reserve. */
const RESERVE: Record<Task, number> = { ask: 0, moderation: 5, summary: 25, commentary: 40 };

interface Provider {
  name: 'groq' | 'gemini';
  url: string;
  key: string;
}

interface Route {
  provider: Provider;
  model: string;
}

interface ModelState {
  /** Requests left today, from the provider's rate-limit headers (null until the first reply). */
  remaining: number | null;
  /** Skip until this time (rate limit, quota, outage). */
  coolUntil: number;
  /** Our own count, for providers that don't report quota (Gemini). */
  usedToday: number;
  day: string;
}

export interface CompleteOptions {
  task: Task;
  system: string;
  user: string;
  /** Ask for a JSON object reply. */
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
}

export interface Completion {
  text: string;
  provider: string;
  model: string;
  ms: number;
}

/** Reasoning models answer faster (and stay terse) with thinking turned down or off. */
export function modelParams(model: string): Record<string, unknown> {
  if (model.startsWith('openai/gpt-oss')) return { reasoning_effort: 'low', include_reasoning: false };
  if (model.startsWith('qwen/')) return { reasoning_effort: 'none' };
  if (model.startsWith('gemini')) return { reasoning_effort: 'none' };
  return {};
}

/** "2h3m10.5s" / "59.2s" / "120ms" -> milliseconds. */
export function parseDuration(s: string | null): number | null {
  if (!s) return null;
  let ms = 0;
  let matched = false;
  for (const m of s.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)) {
    matched = true;
    const n = Number(m[1]);
    ms += m[2] === 'h' ? n * 3_600_000 : m[2] === 'm' ? n * 60_000 : m[2] === 's' ? n * 1000 : n;
  }
  return matched ? ms : null;
}

const today = () => new Date().toISOString().slice(0, 10);

/**
 * One client for every LLM call. Routes are tried in order, each with a hard timeout and per-model quota
 * tracking. Callers always have a non-LLM fallback, so a null result is normal, not an error.
 */
export class Llm {
  private routes: Record<Task, Route[]> = { ask: [], moderation: [], summary: [], commentary: [] };
  private state = new Map<string, ModelState>();
  private geminiDailyCap: number;
  stats = { calls: 0, ok: 0, failed: 0, timeouts: 0, skippedForQuota: 0 };

  constructor(cfg: Config) {
    this.geminiDailyCap = cfg.GEMINI_DAILY_CAP;
    if (cfg.LLM_DISABLED) return;
    const groq: Provider | null = cfg.GROQ_API_KEY
      ? { name: 'groq', url: 'https://api.groq.com/openai/v1/chat/completions', key: cfg.GROQ_API_KEY }
      : null;
    const gemini: Provider | null = cfg.GEMINI_API_KEY
      ? { name: 'gemini', url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions', key: cfg.GEMINI_API_KEY }
      : null;

    const g = (model: string): Route[] => (groq ? [{ provider: groq, model }] : []);
    const gm: Route[] = gemini ? [{ provider: gemini, model: cfg.GEMINI_MODEL }] : [];
    const uniq = (rs: Route[]) => rs.filter((r, i) => rs.findIndex((x) => x.model === r.model && x.provider === r.provider) === i);

    // Interactive: fastest/strongest first. Background: Gemini first (latency doesn't matter there),
    // then whatever Groq quota is left above the reserve.
    this.routes.ask = uniq([...g(cfg.GROQ_MODEL_SMART), ...g(cfg.GROQ_MODEL), ...g(cfg.GROQ_MODEL_ALT), ...gm]);
    this.routes.moderation = uniq([...g(cfg.GROQ_MODEL), ...g(cfg.GROQ_MODEL_ALT), ...gm]);
    this.routes.summary = uniq([...g(cfg.GROQ_MODEL_SMART), ...gm, ...g(cfg.GROQ_MODEL_ALT)]);
    this.routes.commentary = uniq([...gm, ...g(cfg.GROQ_MODEL_ALT), ...g(cfg.GROQ_MODEL)]);
  }

  get enabled(): boolean {
    return this.routes.ask.length > 0;
  }

  get providerNames(): string[] {
    return [...new Set(this.routes.ask.map((r) => r.provider.name))];
  }

  /** Quota picture per model, for /api/health/details. */
  budget() {
    return [...this.state.entries()].map(([k, s]) => ({
      model: k,
      remainingToday: s.remaining,
      usedToday: s.usedToday,
      coolingForSec: Math.max(0, Math.round((s.coolUntil - Date.now()) / 1000)),
    }));
  }

  private st(r: Route): ModelState {
    const k = `${r.provider.name}:${r.model}`;
    let s = this.state.get(k);
    if (!s || s.day !== today()) {
      s = { remaining: s?.remaining ?? null, coolUntil: s?.coolUntil ?? 0, usedToday: 0, day: today() };
      this.state.set(k, s);
    }
    return s;
  }

  /** Whether a task could call a model right now (lets callers skip building prompts at all). */
  available(task: Task): boolean {
    return this.routes[task].some((r) => this.usable(r, task));
  }

  private usable(r: Route, task: Task): boolean {
    const s = this.st(r);
    if (s.coolUntil > Date.now()) return false;
    if (r.provider.name === 'gemini') {
      const left = this.geminiDailyCap - s.usedToday;
      return left > (task === 'commentary' ? this.geminiDailyCap * 0.3 : task === 'summary' ? 20 : 0);
    }
    return s.remaining === null || s.remaining > RESERVE[task];
  }

  async complete(o: CompleteOptions): Promise<Completion | null> {
    for (const r of this.routes[o.task]) {
      if (!this.usable(r, o.task)) {
        this.stats.skippedForQuota++;
        continue;
      }
      const s = this.st(r);
      const started = Date.now();
      this.stats.calls++;
      s.usedToday++;
      try {
        const res = await fetch(r.provider.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${r.provider.key}` },
          signal: AbortSignal.timeout(o.timeoutMs ?? 4000),
          body: JSON.stringify({
            model: r.model,
            temperature: o.temperature ?? 0.7,
            // gpt-oss spends part of the budget thinking even at low effort.
            max_tokens: (o.maxTokens ?? 120) + (r.model.startsWith('openai/gpt-oss') ? 512 : 0),
            ...modelParams(r.model),
            ...(o.json ? { response_format: { type: 'json_object' } } : {}),
            messages: [
              { role: 'system', content: o.system },
              { role: 'user', content: o.user },
            ],
          }),
        });
        const rem = res.headers.get('x-ratelimit-remaining-requests');
        if (rem !== null && rem !== '') s.remaining = Number(rem);
        if (res.status === 429) {
          // Daily quota gone: wait for the reset the provider reports (or an hour); per-minute limit: 20 s.
          const reset = parseDuration(res.headers.get('x-ratelimit-reset-requests'));
          const body = await res.text().catch(() => '');
          const daily = s.remaining === 0 || /per ?day|daily|quota/i.test(body);
          s.coolUntil = Date.now() + (daily ? (reset ?? 3_600_000) : 20_000);
          if (daily) s.remaining = 0;
          this.stats.failed++;
          continue;
        }
        if (res.status >= 500) {
          s.coolUntil = Date.now() + 15_000;
          this.stats.failed++;
          continue;
        }
        if (!res.ok) {
          this.stats.failed++;
          continue;
        }
        const data = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
        const text = data.choices?.[0]?.message?.content?.trim();
        if (!text) {
          this.stats.failed++;
          continue;
        }
        this.stats.ok++;
        return { text, provider: r.provider.name, model: r.model, ms: Date.now() - started };
      } catch (e) {
        if ((e as Error).name === 'TimeoutError') this.stats.timeouts++;
        else this.stats.failed++;
      }
    }
    return null;
  }

  /** complete() + JSON.parse, tolerating code fences. */
  async json<T>(o: CompleteOptions): Promise<{ value: T; completion: Completion } | null> {
    const c = await this.complete({ ...o, json: true });
    if (!c) return null;
    const raw = c.text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
    try {
      return { value: JSON.parse(raw) as T, completion: c };
    } catch {
      const m = raw.match(/\{[\s\S]*\}/);
      if (!m) return null;
      try {
        return { value: JSON.parse(m[0]) as T, completion: c };
      } catch {
        return null;
      }
    }
  }
}
