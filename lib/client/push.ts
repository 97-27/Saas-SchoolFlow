'use client';

/**
 * Côté appareil : enregistrement du service worker (public/sw.js) et abonnement aux
 * notifications en arrière-plan (/api/push). Voir lib/server/push.ts.
 */
const SUBSCRIBED_KEY = 'schoolflow_push_subscribed_v1';

function currentAccount(): string {
  try {
    const s = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || '{}');
    return `${s.roleId || ''}:${s.authCode || ''}`;
  } catch {
    return '';
  }
}

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}

export async function registerServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  try {
    // updateViaCache: 'none' → le navigateur relit toujours sw.js sur le réseau (jamais une copie ancienne).
    return await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
  } catch {
    return null;
  }
}

function b64ToBytes(b64: string): Uint8Array {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

/**
 * Abonne CET appareil (après que la personne a accepté les notifications). Renvoie true si
 * l'abonnement est enregistré côté serveur. Silencieux en cas d'échec.
 */
export async function subscribeToPush(label = ''): Promise<boolean> {
  if (!pushSupported() || Notification.permission !== 'granted') return false;
  try {
    const cfg = await fetch('/api/push', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null));
    if (!cfg?.enabled || !cfg.publicKey) return false;
    const reg = (await registerServiceWorker()) || (await navigator.serviceWorker.ready);
    if (!reg) return false;
    let sub = await reg.pushManager.getSubscription();
    if (!sub) {
      sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: b64ToBytes(cfg.publicKey) as BufferSource,
      });
    }
    const res = await fetch('/api/push', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: sub.toJSON(), label: label || navigator.userAgent.slice(0, 80) }),
    });
    const ok = res.ok;
    try {
      localStorage.setItem(SUBSCRIBED_KEY, ok ? `${Date.now()}|${currentAccount()}` : '');
    } catch {}
    return ok;
  } catch {
    return false;
  }
}

/** Vrai si le serveur a ses clés VAPID (sinon aucune notification d'arrière-plan n'est possible). */
export async function pushServerEnabled(): Promise<boolean> {
  try {
    const cfg = await fetch('/api/push', { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null));
    return !!cfg?.enabled;
  } catch {
    return false;
  }
}

/** Réabonne discrètement (une fois par jour) : l'abonnement serveur suit le compte connecté. */
export async function ensurePushSubscription(): Promise<void> {
  if (!pushSupported() || Notification.permission !== 'granted') return;
  let last = 0;
  let account = '';
  try {
    const [at, who] = String(localStorage.getItem(SUBSCRIBED_KEY) || '').split('|');
    last = Number(at) || 0;
    account = who || '';
  } catch {}
  if (account === currentAccount() && Date.now() - last < 24 * 60 * 60 * 1000) return;
  await subscribeToPush();
}
