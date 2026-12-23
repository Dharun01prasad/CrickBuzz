import { useEffect, useState } from 'react';
import { Bell, BellOff, BellRing } from 'lucide-react';
import { currentPushSubscription, disableWicketAlerts, enableWicketAlerts, pushSupported } from '../lib/pwa';
import { useToast } from './Toasts';

/** Opt in to a push notification for every wicket (works with the app closed, via the service worker). */
export function AlertsButton({ matchId }: { matchId: string }) {
  const toast = useToast();
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const supported = pushSupported();

  useEffect(() => {
    void currentPushSubscription().then((s) => setOn(!!s));
  }, []);

  if (!supported) return null;

  async function toggle() {
    setBusy(true);
    try {
      if (on) {
        await disableWicketAlerts();
        setOn(false);
        toast('Wicket alerts off');
      } else {
        const r = await enableWicketAlerts(matchId);
        if (r === 'on') {
          setOn(true);
          toast("Wicket alerts on. We'll ping you when one falls.", 'good');
        } else toast(r === 'denied' ? 'Notifications are blocked for this site in your browser settings.' : "This browser can't do push alerts.", 'bad');
      }
    } catch {
      toast("Couldn't change wicket alerts, try again.", 'bad');
    } finally {
      setBusy(false);
    }
  }

  const Icon = on ? BellRing : busy ? Bell : BellOff;
  return (
    <button
      type="button"
      onClick={toggle}
      disabled={busy}
      aria-pressed={on}
      title={on ? 'Wicket alerts on' : 'Get a notification for every wicket'}
      className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs ${on ? 'border-lime/50 text-lime' : 'border-line text-dim hover:text-chalk'}`}
    >
      <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      <span className="hidden sm:inline">Wicket alerts</span>
      <span className="sr-only sm:hidden">Wicket alerts</span>
    </button>
  );
}
