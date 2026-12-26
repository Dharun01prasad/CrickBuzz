import type { Ball } from '@krik/shared';
import type { Llm } from './llm.js';
import { spelledNumbers, ungroundedNumbers } from './facts.js';

const surname = (n: string) => n.split(' ').slice(-1)[0];

/** Spread choices with a multiplicative hash, so neighbouring balls don't cycle through the same lines. */
function choose(seq: number, options: string[], salt = 0): string {
  return options[(Math.imul(seq * 31 + salt, 2654435761) >>> 0) % options.length];
}

/**
 * Instant, deterministic commentary built from the ball fields only. Every ball gets one of these
 * immediately; the LLM (when budget allows) replaces it with a richer line a moment later.
 */
export function templateCommentary(b: Ball, notes: string[] = []): string {
  const line = baseLine(b);
  return notes.length ? `${line} ${notes.join(' ')}` : line;
}

function baseLine(b: Ball): string {
  const bat = surname(b.batter);
  const bowl = surname(b.bowler);
  const s = b.score;
  const tail = ` ${s.battingTeam} ${s.runs}/${s.wickets}.`;
  const line = core(b, bat, bowl, tail);
  // A little match context now and then: chase pressure, or the score at the end of an over.
  if (b.legal && b.ballInOver === 6 && !b.wicketKind && b.runsBat < 4) return `${line} End of the over: ${s.battingTeam} ${s.runs}/${s.wickets}.`;
  if (s.target !== null && s.requiredRate !== null && !b.wicketKind && b.runsBat < 4 && choose(b.seq, ['a', 'b', 'c'], 9) === 'a') {
    const need = s.target - s.runs;
    if (need > 0) return `${line} ${need} still needed.`;
  }
  return line;
}

function core(b: Ball, bat: string, bowl: string, tail: string): string {
  if (b.wicketKind) {
    const out = surname(b.playerOut ?? b.batter);
    const f = b.fielder ? surname(b.fielder) : '';
    switch (b.wicketKind) {
      case 'bowled':
        return choose(b.seq, [
          `Timber! ${bowl} knocks back ${out}'s stumps.`,
          `Bowled him! ${out} plays all around it and ${bowl} hits the top of off.`,
          `Through the gate! ${bowl} cleans up ${out}.`,
          `Off stump cartwheeling! ${bowl} beats ${out} for pace.`,
          `${out} drags it on, and ${bowl} strikes.`,
        ]) + tail;
      case 'caught':
        return (f === bowl
          ? choose(b.seq, [`Caught and bowled! ${bowl} takes a sharp return catch to send ${out} back.`, `${bowl} sticks out a hand and it stays in! ${out} is gone, caught and bowled.`])
          : choose(b.seq, [
              `Gone! ${out} finds ${f}, who makes no mistake. ${bowl} strikes.`,
              `Taken! ${out} goes for it and ${f} holds on. Wicket for ${bowl}.`,
              `Up in the air... and ${f} takes it. ${out} has to walk.`,
              `Straight down ${f}'s throat. ${out} picks out the one fielder, and ${bowl} celebrates.`,
              `Edged and taken! ${bowl} finds the edge of ${out}'s bat and ${f} does the rest.`,
            ])) + tail;
      case 'lbw':
        return choose(b.seq, [
          `Plumb! ${bowl} traps ${out} in front.`,
          `The finger goes up: ${out} is lbw to ${bowl}.`,
          `Big appeal... given! ${out} misses the flick and is out leg before to ${bowl}.`,
          `Pinned on the crease. ${out} is lbw, and ${bowl} roars.`,
        ]) + tail;
      case 'stumped':
        return choose(b.seq, [`Stumped! ${out} charges ${bowl}, misses, and ${f} whips the bails off.`, `Out of the crease and beaten in the flight. ${f} does the rest: ${out} stumped off ${bowl}.`]) + tail;
      case 'runout':
        return choose(b.seq, [
          `Run out! A mix-up in the middle and ${f} hits the stumps; ${out} is short.`,
          `Direct hit from ${f}! ${out} is well short of the line.`,
          `Yes, no, sorry... ${out} is sent back too late and ${f} runs him out.`,
        ]) + tail;
    }
  }
  switch (b.extraType) {
    case 'wide':
      return b.extraRuns >= 5
        ? `Wide, and it races away to the boundary: ${b.extraRuns} extras off ${bowl}.`
        : choose(b.seq, [`Wide from ${bowl}, straying down leg.`, `${bowl} drifts it too wide; the umpire signals a wide.`, `Way outside off from ${bowl}. Wide called.`, `Too much width from ${bowl}, and that's an extra.`]);
    case 'noball':
      return b.runsBat ? `No-ball from ${bowl}, and ${bat} cashes in for ${b.runsBat} more.` : choose(b.seq, [`No-ball! ${bowl} oversteps. Free hit coming up.`, `${bowl} has overstepped. No-ball, and a free hit to follow.`]);
    case 'bye':
      return b.extraRuns >= 4 ? `Four byes: it beats bat and keeper.` : choose(b.seq, [`Bye: it slips past the keeper and they scamper through.`, `Misses everything, and they steal a bye.`]);
    case 'legbye':
      return b.extraRuns >= 4 ? `Off the pad and away for four leg-byes.` : choose(b.seq, [`Leg-bye, off the pads for a single.`, `Clips the thigh pad and they run a leg-bye.`]);
  }
  switch (b.runsBat) {
    case 0:
      return choose(b.seq, [
        `Dot ball. ${bowl} beats the outside edge.`,
        `Defended solidly by ${bat}.`,
        `${bat} pushes to cover, no run.`,
        `Good length from ${bowl}, ${bat} leaves it alone.`,
        `Beaten! ${bowl} gets one to straighten past ${bat}'s bat.`,
        `${bat} blocks it back down the pitch.`,
        `Yorker from ${bowl}, dug out by ${bat}. No run.`,
        `Straight to the fielder at point. ${bat} wanted a run, but there wasn't one.`,
        `Short of a length, ${bat} sways out of the way.`,
        `Tight from ${bowl}. Another dot builds the pressure.`,
      ]);
    case 1:
      return choose(b.seq, [
        `${bat} works it into the leg side for a single.`,
        `Dabbed to third man, they take one.`,
        `Pushed down to long-on for one.`,
        `${bat} nudges it off the hip and jogs through for one.`,
        `Tapped into the off side, and a quick single.`,
        `${bat} drops it dead and scampers through.`,
        `Driven to sweeper cover for a single.`,
        `Turned to fine leg, and they cross for one.`,
        `${bat} rotates the strike with a push to mid-off.`,
        `Clipped to deep square leg. One run.`,
      ]);
    case 2:
      return choose(b.seq, [
        `${bat} drives into the gap and comes back for two.`,
        `Good running: two to deep midwicket.`,
        `Placed wide of long-off, and they push hard for the second.`,
        `${bat} flicks it fine and turns for two.`,
        `Into the gap at cover, two more for ${bat}.`,
        `Swept behind square: they come back for a couple.`,
      ]);
    case 3:
      return choose(b.seq, [`Three runs: ${bat} times it into the deep and they run hard.`, `Superb running! ${bat} pushes it into the outfield and they get three.`, `Chased down just inside the rope: three to ${bat}.`]);
    case 4:
      return choose(b.seq, [
        `FOUR! ${bat} drives ${bowl} through the covers.`,
        `FOUR! Short from ${bowl}, and ${bat} pulls it away.`,
        `FOUR! Glanced fine, no chance for the fielder.`,
        `FOUR! ${bat} punches it past the bowler.`,
        `FOUR! Cut hard behind point. ${bowl} offered too much width.`,
        `FOUR! Swept fine, and it races to the rope.`,
        `FOUR! ${bat} leans into a cover drive. Pure timing.`,
        `FOUR! Off the inside edge, past the keeper. ${bat} won't mind.`,
      ]) + tail;
    case 6:
      return choose(b.seq, [
        `SIX! ${bat} launches ${bowl} over long-on.`,
        `SIX! Into the stands. ${bat} picks the length early.`,
        `SIX! ${bat} clears the ropes off ${bowl}.`,
        `SIX! Down the track and over the bowler's head. ${bat} means business.`,
        `SIX! Pulled flat and hard over deep midwicket.`,
        `SIX! ${bat} gets under it and it sails over long-off.`,
        `SIX! Slog-swept into the second tier off ${bowl}.`,
      ]) + tail;
    default:
      return `${b.runsBat} runs.`;
  }
}

const SYSTEM = `You are a lively Indian TV cricket commentator. Write ONE line (max 22 words) of ball-by-ball commentary.
Use ONLY the facts given for this delivery. Do not invent shot types that contradict the facts, field positions beyond common sense, crowd sizes, records, milestones or any number not given.
Use surnames, and no he/she pronouns (some players are women). No hashtags, no emojis, no quotes around the line.`;

export interface CommentaryOut {
  seq: number;
  text: string;
  source: 'llm' | 'template';
}

/**
 * Decides which deliveries get an LLM line. Free-tier quotas are small, so the model is spent where a
 * viewer will notice: only while someone is watching, wickets and boundaries first, and at most ~4 per
 * minute on average (token bucket). Every other ball still gets an instant, varied template line.
 */
export class CommentaryBudget {
  private tokens: number;
  private last = Date.now();

  constructor(
    private viewers: () => number,
    private capacity = 8,
    private refillPerMin = 4,
  ) {
    this.tokens = capacity;
  }

  static notable(b: Ball): boolean {
    return !!b.wicketKind || b.runsBat >= 4 || (b.extraType !== null && b.extraRuns >= 4) || b.ballInOver === 6;
  }

  take(b: Ball, milestone = false): boolean {
    const now = Date.now();
    this.tokens = Math.min(this.capacity, this.tokens + ((now - this.last) / 60_000) * this.refillPerMin);
    this.last = now;
    if (this.viewers() <= 0) return false;
    const need = milestone || CommentaryBudget.notable(b) ? 1 : this.capacity - 1; // plain balls only when the bucket is nearly full
    if (this.tokens < need) return false;
    this.tokens -= 1;
    return true;
  }
}

/**
 * Generates commentary off the hot path. The ball is already broadcast before this runs.
 * If the LLM falls behind (queue > 2), older balls get template lines so commentary never lags the feed.
 */
export class CommentaryWorker {
  private queue: { b: Ball; notes: string[] }[] = [];
  private busy = false;

  constructor(
    private llm: Llm,
    private publish: (out: CommentaryOut, ball: Ball) => Promise<void>,
    private budget: { take(b: Ball, milestone?: boolean): boolean } = { take: () => true },
    private timeoutMs = 8000,
  ) {}

  /** notes: milestone sentences (from milestonesFor) to weave into the line. */
  enqueue(ball: Ball, notes: string[] = []) {
    this.queue.push({ b: ball, notes });
    void this.drain();
  }

  private async drain() {
    if (this.busy) return;
    this.busy = true;
    try {
      while (this.queue.length) {
        while (this.queue.length > 2) {
          const old = this.queue.shift()!;
          await this.publish({ seq: old.b.seq, text: templateCommentary(old.b, old.notes), source: 'template' }, old.b).catch(() => {});
        }
        const { b, notes } = this.queue.shift()!;
        const out = await this.generate(b, notes);
        await this.publish(out, b).catch(() => {});
      }
    } finally {
      this.busy = false;
    }
  }

  async generate(b: Ball, notes: string[] = []): Promise<CommentaryOut> {
    if (this.llm.available('commentary') && this.budget.take(b, notes.length > 0)) {
      const facts = describe(b, notes);
      const c = await this.llm.complete({ task: 'commentary', system: SYSTEM, user: facts, maxTokens: 60, temperature: 0.9, timeoutMs: this.timeoutMs });
      const line = c?.text.split('\n')[0].replace(/^["']|["']$/g, '').trim();
      if (line && line.length > 8 && line.length < 220 && numbersOk(line, facts)) return { seq: b.seq, text: withMilestones(line, notes), source: 'llm' };
    }
    return { seq: b.seq, text: templateCommentary(b, notes), source: 'template' };
  }
}

function describe(b: Ball, notes: string[] = []): string {
  const parts = [
    `Over ${b.over}.${b.ballInOver} (innings ${b.innings})`,
    `Bowler: ${b.bowler}`,
    `Batter on strike: ${b.batter}`,
    `Runs off the bat: ${b.runsBat}`,
  ];
  if (b.extraType) parts.push(`Extra: ${b.extraType} (${b.extraRuns} run${b.extraRuns === 1 ? '' : 's'})`);
  if (b.runsBat === 4) parts.push('Boundary: four');
  if (b.runsBat === 6) parts.push('Boundary: six');
  if (b.wicketKind) parts.push(`WICKET: ${b.playerOut} out, ${b.wicketKind}${b.fielder ? `, fielder ${b.fielder}` : ''}`);
  parts.push(`Score after the ball: ${b.score.battingTeam} ${b.score.runs}/${b.score.wickets} in ${b.score.overs} overs`);
  if (b.score.target) parts.push(`Target ${b.score.target}`);
  for (const n of notes) parts.push(`Milestone (mention it): ${n}`);
  return parts.join('\n');
}

/** The LLM was asked to mention any milestone; if its line skipped one (its number is missing), append the note. */
export function withMilestones(line: string, notes: string[]): string {
  const said = new Set([...(line.match(/\d+/g) ?? []).map(Number), ...spelledNumbers(line)]);
  const missing = notes.filter((n) => {
    const mark = n.match(/\d+/)?.[0];
    return mark ? !said.has(Number(mark)) : !line.includes(n);
  });
  return missing.length ? `${line} ${missing.join(' ')}` : line;
}

/** Commentary may only mention numbers present in the ball facts. */
function numbersOk(line: string, facts: string): boolean {
  const allowed = new Set([...facts.matchAll(/\d+(?:\.\d+)?/g)].map((m) => String(Number(m[0]))));
  return ungroundedNumbers(line, allowed).length === 0;
}
