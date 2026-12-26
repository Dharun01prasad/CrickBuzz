import type { Llm } from '../ai/llm.js';
import { blocklistCheck } from './blocklist.js';

export interface ModerationResult {
  allowed: boolean;
  reason: string | null;
  source: 'blocklist' | 'llm' | 'none';
}

const SYSTEM = `You moderate a live cricket fan chat used by Indian fans (English, Hindi, Hinglish).
Block: abuse or slurs aimed at people or groups, threats, sexual content, harassment, hate based on religion/caste/region/nationality/gender, doxxing, spam links.
Allow: banter about teams and players' cricket ("terrible shot", "bowler is useless today"), excitement, mild slang, criticism of performance, emojis.
Reply ONLY with JSON: {"allowed": true|false, "reason": "<3-6 words, empty if allowed>"}`;

/**
 * Two layers: an instant local blocklist (always on), then an LLM classifier for anything subtler.
 * If the LLM is slow or down, the message is judged by the blocklist alone, so chat never stalls.
 */
export class Moderator {
  /** Repeated messages ("what a shot!!") are judged once: saves quota and keeps verdicts consistent. */
  private cache = new Map<string, ModerationResult>();

  constructor(
    private llm: Llm,
    private timeoutMs = 2000,
  ) {}

  async check(text: string): Promise<ModerationResult> {
    const b = blocklistCheck(text);
    if (b.blocked) return { allowed: false, reason: b.reason ?? 'abusive language', source: 'blocklist' };
    if (/(https?:\/\/|www\.)\S+/i.test(text)) return { allowed: false, reason: 'links are not allowed', source: 'blocklist' };
    if (!this.llm.available('moderation')) return { allowed: true, reason: null, source: 'none' };
    const key = text.toLowerCase().replace(/\s+/g, ' ').trim();
    const hit = this.cache.get(key);
    if (hit) return hit;
    const res = await this.classify(text);
    if (res.source === 'llm') {
      this.cache.set(key, res);
      if (this.cache.size > 1000) this.cache.delete(this.cache.keys().next().value!);
    }
    return res;
  }

  private async classify(text: string): Promise<ModerationResult> {
    const r = await this.llm.json<{ allowed?: boolean; reason?: string }>({
      task: 'moderation',
      system: SYSTEM,
      user: `Message: ${JSON.stringify(text)}`,
      temperature: 0,
      maxTokens: 40,
      timeoutMs: this.timeoutMs,
    });
    if (!r || typeof r.value.allowed !== 'boolean') return { allowed: true, reason: null, source: 'none' };
    return r.value.allowed
      ? { allowed: true, reason: null, source: 'llm' }
      : { allowed: false, reason: (r.value.reason || 'not allowed in this chat').slice(0, 80), source: 'llm' };
  }
}
