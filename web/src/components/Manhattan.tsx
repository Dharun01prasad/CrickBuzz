import type { InningsScore } from '@krik/shared';

/** Runs-per-over bars with wicket markers: the classic cricket "Manhattan". */
export function Manhattan({ innings, formatOvers, color, height = 84 }: { innings: InningsScore; formatOvers: number; color: string; height?: number }) {
  const overs = Array.from({ length: formatOvers }, (_, i) => innings.overs.find((o) => o.over === i));
  const max = Math.max(12, ...overs.map((o) => o?.runs ?? 0));
  const w = 100 / formatOvers;
  const label = `Runs per over for ${innings.number === 1 ? 'first' : 'second'} innings: ${overs
    .map((o, i) => (o ? `over ${i + 1}, ${o.runs} runs${o.wickets ? `, ${o.wickets} wicket${o.wickets > 1 ? 's' : ''}` : ''}` : null))
    .filter(Boolean)
    .join('; ')}`;
  return (
    <figure className="m-0">
      <svg viewBox={`0 0 100 ${height}`} preserveAspectRatio="none" className="block w-full" style={{ height }} role="img" aria-label={label}>
        {[6, 12].map((g) => (
          <line key={g} x1="0" x2="100" y1={height - (g / max) * (height - 14)} y2={height - (g / max) * (height - 14)} stroke="var(--color-line)" strokeWidth="0.3" strokeDasharray="1 1.2" vectorEffect="non-scaling-stroke" />
        ))}
        {overs.map((o, i) => {
          if (!o) return <rect key={i} x={i * w + w * 0.18} y={height - 2} width={w * 0.64} height={2} fill="var(--color-turf-3)" />;
          const h = Math.max(2, (o.runs / max) * (height - 14));
          const partial = o.legalBalls < 6 && !innings.complete;
          return (
            <g key={i}>
              <rect x={i * w + w * 0.18} y={height - h} width={w * 0.64} height={h} rx="0.8" fill={color} opacity={partial ? 0.45 : o.runs >= 11 ? 1 : 0.78} />
              {Array.from({ length: o.wickets }, (_, k) => (
                <circle key={k} cx={i * w + w / 2} cy={height - h - 4 - k * 5} r="1.6" fill="var(--color-out)" />
              ))}
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex justify-between font-mono text-[10px] text-faint" aria-hidden="true">
        <span>1</span>
        <span>{Math.ceil(formatOvers / 2)}</span>
        <span>{formatOvers}</span>
      </div>
    </figure>
  );
}
