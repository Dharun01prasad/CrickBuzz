import { Share2 } from 'lucide-react';
import { snapshot, type MatchScore } from '@krik/shared';
import { useToast } from './Toasts';

/** Share the live match: the native share sheet on phones, otherwise copy the link. */
export function ShareButton({ score }: { score: MatchScore }) {
  const toast = useToast();
  const share = async () => {
    const s = snapshot(score);
    const team = score.meta.teams[score.innings[s.innings - 1].battingTeam];
    const chase = s.target !== null ? `, chasing ${s.target}` : '';
    const text = `${team.name} ${s.runs}/${s.wickets} (${s.overs} ov)${chase}. Follow it live, ball by ball:`;
    const url = location.origin + '/';
    try {
      if (navigator.share) {
        await navigator.share({ title: 'krikbuzz.live', text, url });
        return;
      }
      await navigator.clipboard.writeText(`${text} ${url}`);
      toast('Link copied with the live score', 'good');
    } catch (e) {
      if ((e as DOMException).name !== 'AbortError') toast("Couldn't share from this browser", 'bad');
    }
  };
  return (
    <button type="button" onClick={share} className="btn btn-ghost !h-7 !px-2 text-dim hover:text-chalk" aria-label="Share this match" title="Share this match">
      <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}
