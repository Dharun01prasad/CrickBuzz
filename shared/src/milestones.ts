import type { Ball } from './types.js';
import type { InningsScore, MatchScore } from './scoreboard.js';

export type MilestoneKind = 'team' | 'batter' | 'partnership' | 'bowler';

export interface Milestone {
  kind: MilestoneKind;
  /** Short banner label, e.g. "FIFTY" or "3 WICKETS". */
  label: string;
  /** One sentence for commentary and the LLM facts. Every number in it comes from the scorecard. */
  text: string;
}

const surname = (n: string) => n.split(' ').slice(-1)[0];
const crossed = (before: number, after: number, mark: number) => before < mark && after >= mark;

const TEAM_MARKS = [50, 100, 150, 200, 250];
const BAT_MARKS: [number, string][] = [[50, 'FIFTY'], [100, 'HUNDRED']];
const STAND_MARKS = [50, 100];
const BOWL_MARKS: [number, string][] = [[3, '3 WICKETS'], [5, 'FIVE-FOR']];

/**
 * The milestones a ball brought up, found by comparing the score before and after it.
 * Pure and deterministic, so the server (commentary) and the client (banner) agree.
 */
export function milestonesFor(before: MatchScore, after: MatchScore, ball: Ball): Milestone[] {
  const inn = after.innings[ball.innings - 1];
  if (!inn) return [];
  const prev: InningsScore | undefined = before.innings[ball.innings - 1];
  const out: Milestone[] = [];
  const team = after.meta.teams[inn.battingTeam]?.short ?? 'The batting side';

  const bat = inn.batters.find((c) => c.name === ball.batter);
  const batPrev = prev?.batters.find((c) => c.name === ball.batter);
  if (bat) {
    for (const [mark, label] of BAT_MARKS) {
      if (crossed(batPrev?.runs ?? 0, bat.runs, mark)) {
        out.push({ kind: 'batter', label, text: `That's ${mark} for ${surname(bat.name)}, off ${bat.balls} balls.` });
      }
    }
  }

  // A wicket on this ball resets the stand, so only count it when the pair survived.
  if (!ball.wicketKind) {
    for (const mark of STAND_MARKS) {
      if (crossed(prev?.partnership.runs ?? 0, inn.partnership.runs, mark)) {
        out.push({ kind: 'partnership', label: `${mark} STAND`, text: `The partnership reaches ${inn.partnership.runs}, off ${inn.partnership.balls} balls.` });
      }
    }
  }

  const bowl = inn.bowlers.find((c) => c.name === ball.bowler);
  const bowlPrev = prev?.bowlers.find((c) => c.name === ball.bowler);
  if (bowl) {
    for (const [mark, label] of BOWL_MARKS) {
      if (crossed(bowlPrev?.wickets ?? 0, bowl.wickets, mark)) {
        out.push({ kind: 'bowler', label, text: `${surname(bowl.name)} now has ${bowl.wickets} wickets for ${bowl.runs} runs.` });
      }
    }
  }

  for (const mark of TEAM_MARKS) {
    if (crossed(prev?.runs ?? 0, inn.runs, mark)) {
      out.push({ kind: 'team', label: `${team} ${mark}`, text: `${team} bring up ${mark}.` });
    }
  }
  return out;
}
