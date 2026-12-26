import { useEffect, useRef, useState } from 'react';
import { Headphones } from 'lucide-react';
import type { Ball, MatchScore } from '@krik/shared';

const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window;

const MILESTONE = /That's \d+ for|partnership reaches|bring up \d+|wickets for \d+/;

/** Make a commentary line sound right: "MUM 46/1." becomes "Mumbai Monsoon 46 for 1." */
export function spokenLine(text: string, score: MatchScore | null): string {
  let out = text.replace(/\b(\d+)\/(\d+)\b/g, '$1 for $2');
  for (const t of score?.meta.teams ?? []) out = out.replace(new RegExp(`\\b${t.short}\\b`, 'g'), t.name);
  return out;
}

/**
 * Radio mode: reads each new commentary line aloud with the browser's speech synthesis.
 * No AI calls and nothing leaves the device. Big moments (wickets, boundaries, milestones)
 * interrupt; routine balls are skipped while a line is still being read, so it never lags the game.
 */
export function ListenButton({ balls, score }: { balls: Ball[]; score: MatchScore | null }) {
  const [on, setOn] = useState(false);
  const spoken = useRef(0);
  const last = balls[balls.length - 1];

  useEffect(() => {
    if (!on || !last?.commentary || last.seq <= spoken.current) return;
    const synth = window.speechSynthesis;
    const big = !!last.wicketKind || last.runsBat >= 4 || MILESTONE.test(last.commentary);
    if (synth.speaking || synth.pending) {
      if (!big) return;
      synth.cancel();
    }
    spoken.current = last.seq;
    const u = new SpeechSynthesisUtterance(spokenLine(last.commentary, score));
    u.lang = 'en-IN';
    u.rate = 1.08;
    u.pitch = big ? 1.12 : 1;
    synth.speak(u);
  }, [on, last?.seq, last?.commentary, last?.wicketKind, last?.runsBat, score]);

  useEffect(() => () => window.speechSynthesis?.cancel(), []);

  if (!canSpeak()) return null;
  return (
    <button
      type="button"
      onClick={() => {
        window.speechSynthesis.cancel();
        if (!on) spoken.current = (last?.seq ?? 1) - 1; // read the current line straight away
        setOn(!on);
      }}
      aria-pressed={on}
      title="Read the commentary aloud, like radio"
      className={`flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-semibold transition-colors ${
        on ? 'border-lime/50 bg-lime/10 text-lime' : 'border-line text-dim hover:text-chalk'
      }`}
    >
      <Headphones className={`h-3.5 w-3.5 ${on ? 'animate-pulse-dot' : ''}`} aria-hidden="true" />
      {on ? 'Listening' : 'Listen'}
    </button>
  );
}
