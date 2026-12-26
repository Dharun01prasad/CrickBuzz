import { api } from './api';

export async function registerSW(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator) || import.meta.env.DEV) return null;
  try {
    return await navigator.serviceWorker.register('/sw.js', { scope: '/' });
  } catch {
    return null;
  }
}

export function pushSupported(): boolean {
  return 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

export async function currentPushSubscription(): Promise<PushSubscription | null> {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** Ask permission, subscribe, and register with the server for wicket alerts on this match. */
export async function enableWicketAlerts(matchId: string): Promise<'on' | 'denied' | 'unsupported'> {
  if (!pushSupported()) return 'unsupported';
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return 'denied';
  const reg = (await navigator.serviceWorker.getRegistration()) ?? (await registerSW());
  if (!reg) return 'unsupported';
  await navigator.serviceWorker.ready;
  const { publicKey } = await api<{ publicKey: string | null }>('/api/push/key');
  if (!publicKey) return 'unsupported';
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(publicKey) }));
  await api('/api/push/subscribe', { body: { matchId, subscription: sub.toJSON() } });
  return 'on';
}

export async function disableWicketAlerts(): Promise<void> {
  const sub = await currentPushSubscription();
  if (!sub) return;
  await api('/api/push/unsubscribe', { body: { endpoint: sub.endpoint } }).catch(() => {});
  await sub.unsubscribe();
}

/**
 * PWA install: Chrome fires `beforeinstallprompt` once, often before React mounts, so capture it at
 * module load and let the UI subscribe.
 */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}
let deferred: InstallPromptEvent | null = null;
const installListeners = new Set<() => void>();
const notifyInstall = () => installListeners.forEach((l) => l());
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferred = e as InstallPromptEvent;
    notifyInstall();
  });
  window.addEventListener('appinstalled', () => {
    deferred = null;
    notifyInstall();
  });
}
export const installState = {
  subscribe(l: () => void) {
    installListeners.add(l);
    return () => {
      installListeners.delete(l);
    };
  },
  canInstall: () => deferred !== null,
  async install(): Promise<boolean> {
    if (!deferred) return false;
    const e = deferred;
    deferred = null;
    notifyInstall();
    await e.prompt();
    return (await e.userChoice).outcome === 'accepted';
  },
};
