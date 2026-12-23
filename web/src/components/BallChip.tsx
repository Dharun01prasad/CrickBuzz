import type { Delivery } from '@krik/shared';
import { chipKind, chipLabel } from '../lib/format';

const STYLES: Record<ReturnType<typeof chipKind>, string> = {
  dot: 'bg-transparent text-faint border border-line-strong',
  run: 'bg-turf-3 text-chalk border border-line-strong',
  four: 'bg-four text-white border border-four',
  six: 'bg-lime text-pitch border border-lime',
  out: 'bg-out text-white border border-out',
  extra: 'bg-transparent text-extra border border-extra/60',
};

export function BallChip({ d, size = 'md', fresh = false }: { d: Delivery; size?: 'sm' | 'md' | 'lg'; fresh?: boolean }) {
  const label = chipLabel(d);
  const dims = size === 'lg' ? 'h-10 min-w-10 text-[15px]' : size === 'sm' ? 'h-6 min-w-6 text-[11px]' : 'h-8 min-w-8 text-[13px]';
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-full px-1.5 font-mono font-bold ${dims} ${STYLES[chipKind(d)]} ${fresh ? 'animate-pop' : ''}`}
      aria-hidden="true"
    >
      {label}
    </span>
  );
}

export function EmptyChip({ size = 'md' }: { size?: 'sm' | 'md' | 'lg' }) {
  const dims = size === 'lg' ? 'h-10 w-10' : size === 'sm' ? 'h-6 w-6' : 'h-8 w-8';
  return <span className={`inline-block shrink-0 rounded-full border border-dashed border-line ${dims}`} aria-hidden="true" />;
}
