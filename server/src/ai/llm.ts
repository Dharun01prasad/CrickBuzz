import type { Config } from '../config.js';

interface Provider {
  name: string;
  url: string;
  key: string;
  fast: string;
  smart: string;
  /** Skip this provider until this time (after rate limits or repeated failures). */
  coolUntil: number;
}

export interface CompleteOptions {
  system: string;
  user: string;
  /** Ask for a JSON object reply. */
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  /** Use the larger model (Ask, summaries) instead of the fast one (commentary, moderation). */
  smart?: boolean;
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

/**
 * One client for every LLM call. Providers are tried in order (Groq, then Gemini), each with a hard
 * timeout. Callers always have a non-LLM fallback, so a null result is normal, not an error.
 */
export class Llm {
  private providers: Provider[] = [];
  stats = { calls: 0, ok: 0, failed: 0, timeouts: 0 };

  constructor(cfg: Config) {
    if (cfg.LLM_DISABLED) return;
    if (cfg.GROQ_API_KEY)
      this.providers.push({
        name: 'groq',
        url: 'https://api.groq.com/openai/v1/chat/completions',
        key: cfg.GROQ_API_KEY,
        fast: cfg.GROQ_MODEL,
        smart: cfg.GROQ_MODEL_SMART,
        coolUntil: 0,
      });
    if (cfg.GEMINI_API_KEY)
      this.providers.push({
        name: 'gemini',
        url: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
        key: cfg.GEMINI_API_KEY,
        fast: cfg.GEMINI_MODEL,
        smart: cfg.GEMINI_MODEL,
        coolUntil: 0,
      });
  }

  get enabled(): boolean {
    return this.providers.length > 0;
  }

  get providerNames(): string[] {
    return this.providers.map((p) => p.name);
  }

  async complete(o: CompleteOptions): Promise<Completion | null> {
    const now = Date.now();
    for (const p of this.providers) {
      if (p.coolUntil > now) continue;
      const model = o.smart ? p.smart : p.fast;
      const started = Date.now();
      this.stats.calls++;
      try {
        const res = await fetch(p.url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${p.key}` },
          signal: AbortSignal.timeout(o.timeoutMs ?? 4000),
          body: JSON.stringify({
            model,
            temperature: o.temperature ?? 0.7,
            // gpt-oss spends part of the budget thinking even at low effort.
            max_tokens: (o.maxTokens ?? 120) + (model.startsWith('openai/gpt-oss') ? 512 : 0),
            ...modelParams(model),
            ...(o.json ? { response_format: { type: 'json_object' } } : {}),
            messages: [
              { role: 'system', content: o.system },
              { role: 'user', content: o.user },
            ],
          }),
        });
        if (res.status === 429 || res.status >= 500) {
          p.coolUntil = Date.now() + (res.status === 429 ? 20_000 : 5_000);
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
        return { text, provider: p.name, model, ms: Date.now() - started };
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
