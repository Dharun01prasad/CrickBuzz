import { ballChip, type Ball, type Delivery } from '@krik/shared';

export const surname = (n: string) => n.split(' ').slice(-1)[0];
export const initials = (n: string) =>
  n
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');

export type ChipKind = 'dot' | 'run' | 'four' | 'six' | 'out' | 'extra';

export function chipKind(d: Delivery): ChipKind {
  if (d.wicketKind) return 'out';
  if (d.extraType) return 'extra';
  if (d.runsBat === 6) return 'six';
  if (d.runsBat === 4) return 'four';
  if (d.runsBat === 0) return 'dot';
  return 'run';
}

export function chipLabel(d: Delivery): string {
  const c = ballChip(d);
  return c === '0' ? '•' : c;
}

/** What a screen reader hears for each ball. */
export function spokenBall(b: Ball): string {
  const s = b.score;
  let what: string;
  if (b.wicketKind) what = `Wicket! ${b.playerOut} out, ${b.wicketKind}.`;
  else if (b.extraType === 'wide') what = `Wide, ${b.extraRuns} run${b.extraRuns === 1 ? '' : 's'}.`;
  else if (b.extraType === 'noball') what = `No ball${b.runsBat ? `, ${b.runsBat} off the bat` : ''}.`;
  else if (b.extraType) what = `${b.extraRuns} ${b.extraType === 'bye' ? 'byes' : 'leg byes'}.`;
  else if (b.runsBat === 0) what = 'No run.';
  else if (b.runsBat === 4) what = `Four by ${b.batter}.`;
  else if (b.runsBat === 6) what = `Six by ${b.batter}!`;
  else what = `${b.runsBat} run${b.runsBat === 1 ? '' : 's'} to ${b.batter}.`;
  return `${b.over}.${b.ballInOver}: ${what} ${s.battingTeam} ${s.runs} for ${s.wickets}, ${s.overs} overs.`;
}

/** Chat timestamp: time today, "Yesterday 3:56 PM", otherwise "24 Dec, 3:56 PM". */
export function chatTime(ts: number, now = Date.now()): string {
  const d = new Date(ts);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(new Date(now)) - day(d)) / 86_400_000);
  if (diff <= 0) return time;
  if (diff === 1) return `Yesterday ${time}`;
  return `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
}

export function timeAgo(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 10) return 'just now';
  if (s < 60) return `${s}s ago`;
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  return `${Math.round(m / 60)} h ago`;
}

export function compact(n: number): string {
  if (n < 1000) return String(n);
  if (n < 10_000) return `${(n / 1000).toFixed(1)}k`;
  return `${Math.round(n / 1000)}k`;
}

export const BUCKET_COPY: Record<'0-5' | '6-10' | '11+', { title: string; sub: string }> = {
  '0-5': { title: 'Tight', sub: '0–5 runs' },
  '6-10': { title: 'Steady', sub: '6–10 runs' },
  '11+': { title: 'Big over', sub: '11+ runs' },
};
