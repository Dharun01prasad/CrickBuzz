// Fast first-pass moderation. Catches the obvious stuff in English and Hindi/Hinglish, including
// common obfuscations (f*ck, sh1t, b.c, maaa...). The LLM handles everything subtler.

const LEET: Record<string, string> = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '@': 'a', $: 's', '!': 'i', '|': 'i' };

/** Lowercase, undo leetspeak, collapse runs of the same letter. */
export function normalise(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[0134579@$!|]/g, (c) => LEET[c] ?? c)
    .replace(/(.)\1{2,}/g, '$1$1');
}

// Matched inside each word with punctuation removed, so "f.u.c.k" and "f*cking" are caught.
const SQUASHED = [
  'fuck', 'fck', 'motherf', 'shit', 'bitch', 'bastard', 'asshole', 'dickhead', 'whore', 'slut',
  'nigger', 'nigga', 'faggot', 'retard', 'rapist',
  'madarchod', 'maderchod', 'madarchood', 'behenchod', 'bhenchod', 'benchod', 'bhanchod', 'behnchod',
  'chutiya', 'chutiye', 'chutia', 'chootiya', 'bhosdi', 'bhosdik', 'bsdk', 'gandu', 'gaandu', 'lavde', 'lawde',
  'jhaatu', 'harami', 'kamine', 'kutiya',
];

// Long enough to check across word gaps too ("f u c k i n g", "madar chod").
const SPACED = ['fucking', 'motherfucker', 'madarchod', 'behenchod', 'bhenchod', 'chutiya', 'killyourself'];

// Matched as whole words only (too short or too common to match inside other words).
const WORDS = ['cunt', 'cunts', 'mc', 'bc', 'kys', 'fuk', 'randi', 'lodu', 'lund', 'tatti', 'gand', 'chod', 'dick', 'cock', 'pussy', 'twat', 'wanker', 'kutte', 'kutta', 'saala', 'saale'];

// Threat / harassment patterns on the normalised text.
const PATTERNS = [
  /\b(i('| a)?ll|gonna|will) (kill|murder|rape|shoot|stab|beat) (you|u|him|her|them)\b/,
  /\b(go|should) (die|kill yourself)\b/,
  /\bkill (yourself|urself|ur self)\b/,
  /\b(hope|wish) (you|u|he|she) (die|dies|get cancer)\b/,
];

export interface BlockResult {
  blocked: boolean;
  reason?: string;
}

/** Whitespace tokens with punctuation removed; runs of single letters are glued ("f u c k" → "fuck"). */
function tokenise(n: string): string[] {
  const raw = n.split(/\s+/).map((t) => t.replace(/[^a-z]/g, '')).filter(Boolean);
  const out: string[] = [];
  let run = '';
  for (const t of raw) {
    if (t.length === 1) {
      run += t;
      continue;
    }
    if (run) out.push(run);
    run = '';
    out.push(t);
  }
  if (run) out.push(run);
  return out;
}

export function blocklistCheck(text: string): BlockResult {
  const n = normalise(text);
  const tokens = tokenise(n);
  for (const t of tokens) for (const w of SQUASHED) if (t.includes(w)) return { blocked: true, reason: 'abusive language' };
  const squashed = tokens.join('');
  for (const w of SPACED) if (squashed.includes(w)) return { blocked: true, reason: 'abusive language' };
  const words = new Set([...n.split(/[^a-z]+/).filter(Boolean), ...tokens]);
  for (const w of WORDS) if (words.has(w)) return { blocked: true, reason: 'abusive language' };
  for (const p of PATTERNS) if (p.test(n)) return { blocked: true, reason: 'threat or harassment' };
  return { blocked: false };
}
