import type { MatchScore } from '@krik/shared';
import { buildFacts, factNumbers, ungroundedNumbers, type InningsFact } from './facts.js';
import type { Llm } from './llm.js';

export interface SummaryOut {
  summary: string;
  highlights: string[];
  source: 'llm' | 'template';
}

const SYSTEM = `You write a short innings summary for cricket fans from FACTS (JSON). Use ONLY the facts; every number must appear in them; these are fictional players, use no outside knowledge. Refer to players by name, never he/she (some players are women).
Reply ONLY with JSON: {"summary": "<2 sentences>", "highlights": ["<highlight 1>", "<highlight 2>", "<highlight 3>"]}. Each highlight under 18 words.`;

/** Data-only summary: always correct, used when the LLM is unavailable or its answer fails the number check. */
export function templateSummary(score: MatchScore, innings: number): SummaryOut {
  const f = buildFacts(score);
  const inn = f.innings.find((i) => i.innings === innings) as InningsFact;
  const bat = [...inn.batting].sort((a, b) => b.runs - a.runs);
  const bowl = [...inn.bowling].sort((a, b) => b.wickets - a.wickets || a.runs - b.runs);
  const bestOver = [...inn.overByOver].sort((a, b) => b.runs - a.runs)[0];
  const summary =
    innings === 1
      ? `${inn.battingTeam} finished on ${inn.score} in ${inn.overs} overs at ${inn.runRate} an over. ${inn.bowlingTeam} need ${inn.runs + 1} to win.`
      : `${inn.battingTeam} made ${inn.score} in ${inn.overs} overs chasing ${f.match.target}.${f.match.result ? ` ${f.match.result.replace(/\.?$/, '.')}` : ''}`;
  const highlights: string[] = [];
  if (bat[0]) highlights.push(`${bat[0].name} top-scored with ${bat[0].runs} off ${bat[0].balls} balls.`);
  if (bowl[0]) highlights.push(`${bowl[0].name} led the attack with ${bowl[0].wickets}/${bowl[0].runs} in ${bowl[0].overs} overs.`);
  if (bestOver) highlights.push(`The biggest over was over ${bestOver.overNumber}, ${bestOver.runs} runs off ${bestOver.bowler}.`);
  highlights.push(`${inn.fours} fours and ${inn.sixes} sixes in the innings.`);
  return { summary, highlights: highlights.slice(0, 3), source: 'template' };
}

export async function summariseInnings(score: MatchScore, innings: number, llm: Llm, allowLlm = true): Promise<SummaryOut> {
  const fallback = templateSummary(score, innings);
  if (!allowLlm || !llm.available('summary')) return fallback;
  const facts = buildFacts(score);
  const inn = facts.innings.find((i) => i.innings === innings);
  // Describe the match as it stood when this innings ended, so the first innings is never "chasing".
  const { teams, venue, format, toss, result, target } = facts.match;
  const situation =
    innings === 1
      ? { teams, venue, format, toss, role: 'batted first and set the target', targetSet: inn ? inn.runs + 1 : null }
      : { teams, venue, format, toss, role: 'batted second, chasing', target, result };
  const focus = { match: situation, innings: inn, previous: facts.innings.filter((i) => i.innings < innings) };
  const r = await llm.json<{ summary?: string; highlights?: string[] }>({
    system: SYSTEM,
    user: `Summarise innings ${innings} (${inn?.battingTeam ?? 'the batting side'} ${situation.role}).\nFACTS:\n${JSON.stringify(focus)}`,
    temperature: 0.2,
    maxTokens: 300,
    timeoutMs: 10000,
    task: 'summary',
  });
  const v = r?.value;
  if (!v || typeof v.summary !== 'string' || !Array.isArray(v.highlights) || v.highlights.length < 3) return fallback;
  const highlights = v.highlights.slice(0, 3).map((h) => String(h).trim());
  const allowed = factNumbers(focus, [`innings ${innings}`]);
  const all = [v.summary, ...highlights].join(' ');
  if (ungroundedNumbers(all, allowed).length) return fallback;
  return { summary: v.summary.trim(), highlights, source: 'llm' };
}
