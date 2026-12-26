import type { InningsScore, TeamInfo } from '@krik/shared';

interface Line {
  team: TeamInfo;
  innings: InningsScore;
}

/** Cumulative runs over by over for each innings (the "worm"), with wickets and the target line. */
export function Worm({ lines, formatOvers, target, height = 120 }: { lines: Line[]; formatOvers: number; target: number | null; height?: number }) {
  const series = lines.map(({ team, innings }) => {
    let total = 0;
    const pts: Array<{ over: number; runs: number; wickets: number }> = [{ over: 0, runs: 0, wickets: 0 }];
    for (const o of [...innings.overs].sort((a, b) => a.over - b.over)) {
      total += o.runs;
      pts.push({ over: o.over + o.legalBalls / 6, runs: total, wickets: o.wickets });
    }
    return { team, innings, pts };
  });
  const max = Math.max(30, target ?? 0, ...series.flatMap((s) => s.pts.map((p) => p.runs))) * 1.08;
  const pad = 6;
  const x = (over: number) => (over / formatOvers) * 100;
  const y = (runs: number) => height - pad - (runs / max) * (height - pad * 2);
  const label = series
    .map((s) => `${s.team.short} ${s.innings.runs} for ${s.innings.wickets} after ${s.pts[s.pts.length - 1].over.toFixed(1)} overs`)
    .join('; ');

  return (
    <figure className="m-0">
      <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs" aria-hidden="true">
        {series.map((s) => (
          <span key={s.team.id} className="inline-flex items-center gap-1.5">
            <span className="h-0.5 w-4 rounded-full" style={{ background: s.team.color }} />
            <span className="num">{s.team.short}</span>
            <span className="num text-dim">
              {s.innings.runs}/{s.innings.wickets}
            </span>
          </span>
        ))}
        {target !== null && (
          <span className="inline-flex items-center gap-1.5 text-dim">
            <span className="h-0 w-4 border-t border-dashed border-extra" />
            Target {target}
          </span>
        )}
      </div>
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="block w-full overflow-visible" style={{ height }} role="img" aria-label={`Run race: ${label}`}>
        {[0.25, 0.5, 0.75].map((f) => (
          <line key={f} x1="0" x2="100" y1={y(max * f)} y2={y(max * f)} stroke="var(--color-line)" strokeWidth="1" strokeDasharray="2 3" vectorEffect="non-scaling-stroke" />
        ))}
        {target !== null && (
          <line x1="0" x2="100" y1={y(target)} y2={y(target)} stroke="var(--color-extra)" strokeWidth="1" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" opacity="0.8" />
        )}
        {series.map((s) => (
          <polyline
            key={s.team.id}
            points={s.pts.map((p) => `${x(p.over)},${y(p.runs)}`).join(' ')}
            fill="none"
            stroke={s.team.color}
            strokeWidth="2.25"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </svg>
      {/* Wicket markers as HTML so they stay round under the stretched SVG. */}
      <div className="relative" style={{ height: 0 }} aria-hidden="true">
        {series.flatMap((s) =>
          s.pts
            .filter((p) => p.wickets > 0)
            .map((p) => (
              <span
                key={`${s.team.id}-${p.over}`}
                className="absolute h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full border border-pitch bg-out"
                style={{ left: `${x(p.over)}%`, top: y(p.runs) - height }}
                title={`${p.wickets} wicket${p.wickets > 1 ? 's' : ''}`}
              />
            )),
        )}
      </div>
      <div className="mt-1 flex justify-between font-mono text-[10px] text-faint" aria-hidden="true">
        <span>0</span>
        <span>{Math.ceil(formatOvers / 2)} ov</span>
        <span>{formatOvers} ov</span>
      </div>
    </figure>
  );
}
