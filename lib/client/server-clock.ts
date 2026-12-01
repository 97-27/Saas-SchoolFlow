/**
 * Horloge du SERVEUR : les ouvertures / fermetures programmées (saisie des notes, moyennes, validation des
 * bulletins) se décident sur l'heure du serveur, pas sur celle du téléphone (qui peut avoir plusieurs minutes
 * d'écart). L'écart est mesuré au chargement puis toutes les 5 minutes.
 */
let offset = 0;
let started = false;

export const serverNow = () => Date.now() + offset;

export function startServerClock(): void {
  if (started || typeof window === 'undefined') return;
  started = true;
  const sync = async () => {
    try {
      const t0 = Date.now();
      const res = await fetch('/api/time', { cache: 'no-store' });
      const j = await res.json();
      const t1 = Date.now();
      if (typeof j?.now === 'number') offset = j.now - (t0 + t1) / 2;
    } catch {}
  };
  void sync();
  window.setInterval(sync, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void sync();
  });
}
