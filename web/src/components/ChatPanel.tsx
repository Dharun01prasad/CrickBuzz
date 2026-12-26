import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { SendHorizontal, ShieldAlert } from 'lucide-react';
import type { ChatMessage } from '@krik/shared';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';
import { chatTime, initials } from '../lib/format';

/** One-tap reactions: same endpoint, same rate limit and moderation as typed messages. */
const QUICK = ['Shot! 🔥', 'Well bowled 👏', 'Howzat! 🙌', 'What a game 😮', 'Come on! 🏏'];
const LIMIT = 5;
const WINDOW = 10_000;

interface Rejected {
  id: string;
  text: string;
  reason: string;
  kind: 'blocked' | 'slow' | 'error';
}

function hue(id: string): number {
  let h = 0;
  for (const c of id) h = (h * 31 + c.charCodeAt(0)) % 360;
  return h;
}

export function ChatPanel({ matchId, messages, compact = false }: { matchId: string; messages: ChatMessage[]; compact?: boolean }) {
  const { user, requireAuth } = useAuth();
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [rejected, setRejected] = useState<Rejected[]>([]);
  const [sent, setSent] = useState<number[]>([]);
  const [now, setNow] = useState(Date.now());
  const listRef = useRef<HTMLOListElement>(null);
  const stick = useRef(true);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(t);
  }, []);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stick.current) el.scrollTop = el.scrollHeight;
  }, [messages.length, rejected.length]);

  const recent = sent.filter((t) => now - t < WINDOW);
  const left = LIMIT - recent.length;
  const waitS = left <= 0 ? Math.ceil((WINDOW - (now - recent[0])) / 1000) : 0;

  async function submit(e: FormEvent) {
    e.preventDefault();
    await send(text.trim(), true);
  }

  async function send(body: string, fromInput: boolean) {
    if (!body) return;
    if (!user) return requireAuth('Sign in to join the fan chat.');
    setSending(true);
    setSent((s) => [...s.filter((t) => Date.now() - t < WINDOW), Date.now()]);
    try {
      await api(`/api/matches/${matchId}/chat`, { body: { text: body } });
      if (fromInput) setText('');
    } catch (err) {
      const ae = err as ApiError;
      const kind = ae.status === 422 ? 'blocked' : ae.status === 429 ? 'slow' : 'error';
      setRejected((r) => [...r.slice(-4), { id: `${Date.now()}`, text: body, reason: ae.message, kind }]);
      if (kind === 'blocked' && fromInput) setText('');
    } finally {
      setSending(false);
    }
  }

  // Merge rejected local notes into the stream by time.
  type Row = { kind: 'msg'; m: ChatMessage; ts: number } | { kind: 'rej'; r: Rejected; ts: number };
  const rows: Row[] = [...messages.map((m) => ({ kind: 'msg' as const, m, ts: m.ts })), ...rejected.map((r) => ({ kind: 'rej' as const, r, ts: Number(r.id) }))].sort((a, b) => a.ts - b.ts);

  return (
    <section aria-labelledby="chat-heading" className={`card flex flex-col ${compact ? 'h-[calc(100dvh-220px)] min-h-[380px]' : 'h-[calc(100dvh-190px)] min-h-[420px] lg:h-[560px]'}`}>
      <header className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 id="chat-heading" className="label !text-chalk">
          Fan chat
        </h2>
        <span className="flex items-center gap-1 text-[11px] text-faint">
          <ShieldAlert className="h-3 w-3" aria-hidden="true" /> AI-moderated
        </span>
      </header>
      <ol
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
        }}
        className="scroll-thin flex-1 space-y-3 overflow-y-auto px-4 py-3"
        tabIndex={0}
        aria-live="polite"
        aria-relevant="additions"
        aria-label="Chat messages"
      >
        {rows.length === 0 && (
          <li className="py-10 text-center text-sm text-dim">
            Quiet in here. <span className="text-chalk">Say something about that last over.</span>
          </li>
        )}
        {rows.map((row) =>
          row.kind === 'msg' ? (
            <li key={row.m.id} className="flex gap-2.5">
              <span
                className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-pitch"
                style={{ background: `oklch(0.82 0.12 ${hue(row.m.user.id)})` }}
                aria-hidden="true"
              >
                {initials(row.m.user.name)}
              </span>
              <div className="min-w-0">
                <p className="text-[12px] text-dim">
                  <span className={`font-semibold ${row.m.user.id === user?.id ? 'text-lime' : 'text-chalk'}`}>{row.m.user.name}</span>{' '}
                  <time className="text-faint" dateTime={new Date(row.m.ts).toISOString()}>
                    {chatTime(row.m.ts)}
                  </time>
                </p>
                <p className="break-words text-[15px] leading-snug">{row.m.text}</p>
              </div>
            </li>
          ) : (
            <li key={row.r.id} className={`rounded-lg border px-3 py-2 text-sm ${row.r.kind === 'blocked' ? 'border-out/40 bg-out/10' : 'border-extra/40 bg-extra/10'}`} role="alert">
              <p className={`font-semibold ${row.r.kind === 'blocked' ? 'text-[#ffb4b4]' : 'text-extra'}`}>
                {row.r.kind === 'blocked' ? 'Not sent: blocked by moderation' : row.r.kind === 'slow' ? 'Not sent: slow down' : 'Not sent'}
              </p>
              <p className="mt-0.5 text-dim">{row.r.reason}</p>
            </li>
          ),
        )}
      </ol>
      <form onSubmit={submit} className="border-t border-line p-3">
        {user ? (
          <>
            <div className="mb-2 flex gap-1.5 overflow-x-auto scroll-thin pr-6 [mask-image:linear-gradient(to_right,black_85%,transparent)]" role="group" aria-label="Quick reactions">
              {QUICK.map((q) => (
                <button
                  key={q}
                  type="button"
                  className="shrink-0 rounded-full border border-line bg-turf-2 px-2.5 py-1 text-xs text-dim hover:border-line-strong hover:text-chalk disabled:opacity-40"
                  disabled={sending || left <= 0}
                  onClick={() => void send(q, false)}
                >
                  {q}
                </button>
              ))}
            </div>
            <div className="flex gap-2">
              <label htmlFor="chat-input" className="sr-only">
                Message
              </label>
              <input
                id="chat-input"
                className="input"
                value={text}
                onChange={(e) => setText(e.target.value)}
                maxLength={280}
                placeholder={left <= 0 ? `Wait ${waitS}s…` : 'Say something…'}
                autoComplete="off"
                enterKeyHint="send"
              />
              <button type="submit" className="btn btn-primary !px-3" disabled={sending || !text.trim()} aria-label="Send message">
                <SendHorizontal className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-2 flex items-center justify-between text-[11px] text-faint">
              <span className="flex items-center gap-1" role="img" aria-label={`${Math.max(0, left)} of ${LIMIT} messages left in this 10 second window`}>
                {Array.from({ length: LIMIT }, (_, i) => (
                  <span key={i} className={`h-1.5 w-3 rounded-full ${i < left ? 'bg-lime/70' : 'bg-turf-3'}`} aria-hidden="true" />
                ))}
                <span className="ml-1.5">{left > 0 ? `${left} left` : `refills in ${waitS}s`}</span>
              </span>
              <span>{text.length}/280</span>
            </div>
          </>
        ) : (
          <button type="button" className="btn btn-ghost w-full" onClick={() => requireAuth('Sign in to join the fan chat.')}>
            Sign in to chat
          </button>
        )}
      </form>
    </section>
  );
}
