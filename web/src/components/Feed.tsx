import { memo, useMemo, useState } from "react";
import type { Ball, MatchScore } from "@krik/shared";
import { BallChip } from "./BallChip";

const RECENT_OVERS = 8;

interface Group {
  key: string;
  cycle: number;
  innings: number;
  over: number;
  balls: Ball[];
  runs: number;
  wickets: number;
  complete: boolean;
}

function group(balls: Ball[]): Group[] {
  const out: Group[] = [];
  for (const b of balls) {
    const key = `${b.cycle}-${b.innings}-${b.over}`;
    let g = out[out.length - 1];
    if (!g || g.key !== key) {
      g = {
        key,
        cycle: b.cycle,
        innings: b.innings,
        over: b.over,
        balls: [],
        runs: 0,
        wickets: 0,
        complete: false,
      };
      out.push(g);
    }
    g.balls.push(b);
    g.runs += b.totalRuns;
    if (b.wicketKind) g.wickets++;
    if (b.legal && b.ballInOver === 6) g.complete = true;
  }
  return out.reverse();
}

export function Feed({
  balls,
  score,
  loading,
}: {
  balls: Ball[];
  score: MatchScore | null;
  loading: boolean;
}) {
  const all = useMemo(() => group(balls), [balls]);
  // Only the latest overs are on screen: keeping 300 balls in the DOM made every new ball restyle them all.
  const [showAll, setShowAll] = useState(false);
  const groups = showAll ? all : all.slice(0, RECENT_OVERS);
  const newest = balls[balls.length - 1]?.seq;

  if (loading) {
    return (
      <div
        className="space-y-3 p-4"
        role="status"
        aria-busy="true"
        aria-label="Loading commentary"
      >
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className="flex items-center gap-3">
            <div className="skeleton h-4 w-8" />
            <div className="skeleton h-8 w-8 rounded-full" />
            <div className="skeleton h-4 flex-1" />
          </div>
        ))}
      </div>
    );
  }

  if (!balls.length) {
    return (
      <div className="px-6 py-14 text-center">
        <p className="num text-2xl">First ball coming up</p>
        <p className="mt-1 text-sm text-dim">
          The players are walking out. Commentary appears here ball by ball.
        </p>
      </div>
    );
  }

  return (
    <>
      <ol
        className="divide-y divide-line/60"
        aria-label="Ball by ball commentary, newest first"
      >
        {groups.map((g, gi) => {
          const prevCycle = all[gi + 1]?.cycle;
          const teams =
            score && score.meta.cycle === g.cycle ? score.meta.teams : null;
          const battingShort = g.balls[g.balls.length - 1].score.battingTeam;
          const last = g.balls[g.balls.length - 1];
          return (
            <li
              key={g.key}
              className="[contain-intrinsic-size:auto_240px] [content-visibility:auto]"
            >
              {g.complete && (
                <div className="flex items-center justify-between gap-3 border-y border-line bg-turf-2/60 px-4 py-2">
                  <span className="font-serif text-[15px] font-semibold italic">
                    End of over {g.over + 1}
                  </span>
                  <span className="num text-sm">
                    <span
                      className={
                        g.runs >= 11
                          ? "text-lime"
                          : g.runs <= 5
                            ? "text-dim"
                            : ""
                      }
                    >
                      {g.runs} run{g.runs === 1 ? "" : "s"}
                    </span>
                    {g.wickets > 0 && (
                      <span className="text-out"> · {g.wickets}W</span>
                    )}
                    <span className="text-dim">
                      {" "}
                      · {battingShort} {last.score.runs}/{last.score.wickets}
                    </span>
                  </span>
                </div>
              )}
              <ol>
                {[...g.balls].reverse().map((b) => (
                  <BallRow key={b.seq} b={b} fresh={b.seq === newest} />
                ))}
              </ol>
              {prevCycle !== undefined &&
                prevCycle !== g.cycle &&
                g.over === 0 &&
                g.innings === 1 && (
                  <div className="border-y border-lime/30 bg-lime/5 px-4 py-2 text-center">
                    <span className="label !text-lime">
                      New match
                      {teams ? `: ${teams[0].short} v ${teams[1].short}` : ""}
                    </span>
                  </div>
                )}
            </li>
          );
        })}
      </ol>
      {all.length > groups.length && (
        <div className="border-t border-line/60 p-3 text-center">
          <button
            type="button"
            className="text-sm text-dim underline-offset-4 hover:text-chalk hover:underline"
            onClick={() => setShowAll(true)}
          >
            Show earlier overs ({all.length - groups.length})
          </button>
        </div>
      )}
    </>
  );
}

const BallRow = memo(function BallRow({
  b,
  fresh,
}: {
  b: Ball;
  fresh: boolean;
}) {
  const big = b.wicketKind || b.runsBat === 4 || b.runsBat === 6;
  return (
    <li
      className={`flex gap-3 px-4 py-3 ${fresh ? "animate-rise" : ""} ${b.wicketKind ? "bg-out/[0.06]" : ""}`}
    >
      <span className="num w-9 shrink-0 pt-1.5 text-right text-sm text-dim">
        {b.over}.{b.ballInOver}
      </span>
      <BallChip d={b} fresh={fresh} />
      <div className="min-w-0 flex-1 pt-1">
        <p className="text-[13px] text-dim">
          <span className="text-chalk">{b.bowler}</span> to{" "}
          <span className="text-chalk">{b.batter}</span>
        </p>
        {b.commentary ? (
          <p
            className={`mt-0.5 text-[15px] leading-snug ${big ? "font-semibold" : ""}`}
          >
            {b.commentary}
            {b.commentaryAi && (
              <span
                className="ml-1.5 inline-block translate-y-[-1px] rounded-sm border border-lime/30 px-1 align-middle font-mono text-[9px] font-semibold uppercase tracking-wider text-lime"
                title="Written live by the AI commentator"
              >
                AI
              </span>
            )}
          </p>
        ) : (
          <div
            className="mt-1.5 h-3.5 w-3/4 skeleton"
            role="status"
            aria-label="Commentary loading"
          />
        )}
      </div>
      {big && (
        <span className="num shrink-0 pt-1.5 text-sm text-dim">
          {b.score.runs}/{b.score.wickets}
        </span>
      )}
    </li>
  );
});
