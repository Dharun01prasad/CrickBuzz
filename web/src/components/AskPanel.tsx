import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Database, Mic, MicOff, Sparkles, Volume2, VolumeX, CircleSlash } from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { useAuth } from '../lib/auth';

interface QA {
  id: number;
  q: string;
  a?: string;
  source?: 'data' | 'ai' | 'refusal';
  error?: string;
  asOfSeq?: number;
}

/** Devanagari text gets lang="hi" so screen readers and speech pick a Hindi voice. */
const langOf = (text = '') => (/[\u0900-\u097F]/.test(text) ? 'hi' : undefined);

const SUGGESTIONS = ['Who is the top scorer?', 'Best bowler so far?', "What's the required rate?", 'Who will win?', 'How many sixes?', "Kohli's career average?", 'सबसे ज़्यादा रन किसने बनाए?'];

// Minimal typing for the Web Speech API (not in lib.dom yet).
interface SpeechRec {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  start(): void;
  stop(): void;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
}
type SpeechCtor = new () => SpeechRec;

function speechCtor(): SpeechCtor | null {
  const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const SOURCE: Record<NonNullable<QA['source']>, { icon: typeof Database; label: string; cls: string }> = {
  data: { icon: Database, label: 'Straight from match data', cls: 'text-lime' },
  ai: { icon: Sparkles, label: 'AI answer, numbers checked against match data', cls: 'text-four' },
  refusal: { icon: CircleSlash, label: 'Not in the match data', cls: 'text-dim' },
};

export function AskPanel({ matchId }: { matchId: string }) {
  const { user, requireAuth } = useAuth();
  const [q, setQ] = useState('');
  const [thread, setThread] = useState<QA[]>([]);
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [voiceLang, setVoiceLang] = useState<'en' | 'hi'>(() => {
    try {
      return localStorage.getItem('krik.voiceLang') === 'hi' ? 'hi' : 'en';
    } catch {
      return 'en';
    }
  });
  const pickVoiceLang = (l: 'en' | 'hi') => {
    setVoiceLang(l);
    try {
      localStorage.setItem('krik.voiceLang', l);
    } catch {
      /* private mode */
    }
  };
  const [speak, setSpeak] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const rec = useRef<SpeechRec | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const Speech = typeof window !== 'undefined' ? speechCtor() : null;
  const canSpeak = typeof window !== 'undefined' && 'speechSynthesis' in window;

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [thread]);
  useEffect(() => () => rec.current?.stop(), []);

  async function ask(question: string) {
    const text = question.trim();
    if (text.length < 2 || busy) return;
    if (!user) return requireAuth('Sign in to ask the match anything.');
    const id = Date.now();
    setThread((t) => [...t.slice(-9), { id, q: text }]);
    setQ('');
    setBusy(true);
    try {
      const r = await api<{ answer: string; source: QA['source']; asOfSeq: number }>(`/api/matches/${matchId}/ask`, { body: { question: text } });
      setThread((t) => t.map((x) => (x.id === id ? { ...x, a: r.answer, source: r.source, asOfSeq: r.asOfSeq } : x)));
      if (speak && canSpeak) {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(r.answer);
        u.lang = langOf(r.answer) ? 'hi-IN' : 'en-IN';
        u.rate = 1.05;
        window.speechSynthesis.speak(u);
      }
    } catch (e) {
      const err = e as ApiError;
      setThread((t) => t.map((x) => (x.id === id ? { ...x, error: err.status === 429 ? 'Easy, too many questions. Give it a few seconds.' : err.message } : x)));
    } finally {
      setBusy(false);
    }
  }

  function toggleMic() {
    if (!Speech) return;
    if (!user) return requireAuth('Sign in to ask the match anything.');
    if (listening) {
      rec.current?.stop();
      return;
    }
    setVoiceError(null);
    const r = new Speech();
    r.lang = voiceLang === 'hi' ? 'hi-IN' : 'en-IN';
    r.interimResults = true;
    r.continuous = false;
    let finalText = '';
    r.onresult = (e) => {
      let interim = '';
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) finalText += res[0].transcript;
        else interim += res[0].transcript;
      }
      setQ((finalText + interim).trim());
    };
    r.onerror = (e) => setVoiceError(e.error === 'not-allowed' ? 'Microphone access was blocked.' : "Didn't catch that, try again.");
    r.onend = () => {
      setListening(false);
      if (finalText.trim()) void ask(finalText);
    };
    rec.current = r;
    setListening(true);
    r.start();
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    void ask(q);
  }

  return (
    <section aria-labelledby="ask-heading" className="card flex flex-col">
      <header className="flex items-center justify-between border-b border-line px-4 py-3">
        <h2 id="ask-heading" className="label !text-chalk">
          Ask the match
        </h2>
        {canSpeak && (
          <button
            type="button"
            onClick={() => {
              setSpeak((s) => !s);
              window.speechSynthesis?.cancel();
            }}
            className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-dim hover:bg-turf-2"
            aria-pressed={speak}
          >
            {speak ? <Volume2 className="h-3.5 w-3.5 text-lime" aria-hidden="true" /> : <VolumeX className="h-3.5 w-3.5" aria-hidden="true" />}
            Read answers aloud
          </button>
        )}
      </header>

      <div className="scroll-thin max-h-[52dvh] min-h-[180px] flex-1 space-y-4 overflow-y-auto px-4 py-4" aria-live="polite" tabIndex={0} role="log" aria-label="Questions and answers">
        {thread.length === 0 && (
          <div>
            <p className="text-sm text-dim">Ask about this match, in English or <span lang="hi">हिंदी</span>: scores, players, partnerships, the chase. Answers come from the live data, and the AI won't make up a number.</p>
            <div className="mt-3 flex flex-wrap gap-2">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" onClick={() => ask(s)} className="rounded-full border border-line-strong px-3 py-1.5 text-[13px] text-chalk hover:border-lime/60 hover:bg-turf-2" lang={langOf(s)}>
                  {s}
                </button>
              ))}
            </div>
          </div>
        )}
        {thread.map((t) => {
          const src = t.source ? SOURCE[t.source] : null;
          return (
            <div key={t.id} className="space-y-2">
              <p className="ml-auto w-fit max-w-[85%] rounded-2xl rounded-br-md bg-turf-3 px-3.5 py-2 text-[15px]" lang={langOf(t.q)}>{t.q}</p>
              {t.a ? (
                <div className="max-w-[92%]">
                  <p className="text-[15px] leading-relaxed" lang={langOf(t.a)}>{t.a}</p>
                  {src && (
                    <p className={`mt-1 flex items-center gap-1.5 text-[11px] ${src.cls}`}>
                      <src.icon className="h-3 w-3" aria-hidden="true" />
                      {src.label}
                      {t.asOfSeq ? <span className="text-faint">· as of ball #{t.asOfSeq}</span> : null}
                    </p>
                  )}
                </div>
              ) : t.error ? (
                <p className="text-sm text-out" role="alert">
                  {t.error}
                </p>
              ) : (
                <div className="flex items-center gap-1.5 py-1" role="status" aria-label="Thinking">
                  {[0, 1, 2].map((i) => (
                    <span key={i} className="h-1.5 w-1.5 animate-pulse-dot rounded-full bg-dim" style={{ animationDelay: `${i * 160}ms` }} />
                  ))}
                </div>
              )}
            </div>
          );
        })}
        <div ref={endRef} />
      </div>

      <form onSubmit={submit} className="border-t border-line p-3">
        <div className="flex gap-2">
          <label htmlFor="ask-input" className="sr-only">
            Your question
          </label>
          <input
            id="ask-input"
            className="input"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            maxLength={300}
            placeholder={listening ? 'Listening…' : 'e.g. Who has the most sixes?'}
            autoComplete="off"
            enterKeyHint="send"
          />
          {Speech && (
            <button
              type="button"
              onClick={toggleMic}
              className={`btn !px-3 ${listening ? 'bg-out text-white' : 'btn-ghost'}`}
              aria-pressed={listening}
              aria-label={listening ? 'Stop listening' : 'Ask by voice'}
            >
              {listening ? <MicOff className="h-4 w-4" aria-hidden="true" /> : <Mic className="h-4 w-4" aria-hidden="true" />}
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={busy || q.trim().length < 2}>
            Ask
          </button>
        </div>
        {Speech && (
          <div className="mt-2 flex items-center gap-1.5 text-xs text-dim" role="group" aria-label="Voice language">
            <span>Speak in</span>
            {(
              [
                ['en', 'English', undefined],
                ['hi', 'हिंदी', 'hi'],
              ] as const
            ).map(([id, label, lang]) => (
              <button
                key={id}
                type="button"
                lang={lang}
                aria-pressed={voiceLang === id}
                onClick={() => pickVoiceLang(id)}
                className={`rounded-full border px-2 py-0.5 ${voiceLang === id ? 'border-lime/50 bg-lime/10 text-lime' : 'border-line hover:text-chalk'}`}
              >
                {label}
              </button>
            ))}
          </div>
        )}
        {voiceError && <p className="mt-2 text-xs text-out">{voiceError}</p>}
      </form>
    </section>
  );
}
