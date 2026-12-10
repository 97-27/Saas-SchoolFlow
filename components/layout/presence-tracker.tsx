'use client';

import { useEffect } from 'react';

/**
 * SUIVI DE PRÉSENCE (personnel pointé).
 * Entre l'arrivée et le départ pointés, le téléphone envoie sa position au serveur environ chaque
 * minute, tant que l'application est ouverte (navigateur ou application installée). Le SERVEUR
 * compare à la position de l'école et prévient la Direction si l'appareil en est très loin.
 * Le suivi s'arrête de lui-même dès que le départ est pointé (ou si le pointage ne concerne pas
 * cette personne). Aucune position n'est conservée au-delà de la dernière distance mesurée.
 */
const PING_MS = 60_000;
const IDLE_MS = 5 * 60_000; // pas encore d'arrivée pointée : on redemande plus tard
const OFF_MS = 30 * 60_000; // non concerné / erreur : on réessaie rarement

function position(): Promise<{ lat: number; lng: number; accuracy: number } | null> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 }
    );
  });
}

export function PresenceTracker() {
  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let departedDay = '';

    const today = () => new Date().toISOString().slice(0, 10);

    const schedule = (ms: number) => {
      if (stopped) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(run, ms);
    };

    async function run() {
      if (stopped) return;
      if (departedDay === today()) return schedule(OFF_MS);
      try {
        const s = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || 'null');
        // Seul le personnel pointe ; parents et élèves n'ont rien à suivre.
        if (!s || ['parent', 'eleve'].includes(String(s.roleId || ''))) return schedule(OFF_MS);
      } catch (e) {
        return schedule(OFF_MS);
      }
      const pos = await position();
      if (stopped) return;
      if (!pos) return schedule(PING_MS * 2); // localisation refusée ou coupée : on réessaie doucement
      try {
        const res = await fetch('/api/pointage', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'ping', lat: pos.lat, lng: pos.lng, accuracy: pos.accuracy }),
        });
        const j = await res.json().catch(() => null);
        if (!res.ok || !j?.success) return schedule(OFF_MS);
        if (j.tracking) return schedule(PING_MS);
        if (j.reason === 'departed') {
          departedDay = today();
          return schedule(OFF_MS);
        }
        return schedule(IDLE_MS); // pas d'arrivée pointée / position de l'école non réglée
      } catch (e) {
        return schedule(PING_MS * 2);
      }
    }

    // Dès le retour au premier plan (l'écran était éteint), on contrôle tout de suite.
    const onVisible = () => {
      if (document.visibilityState === 'visible') schedule(1500);
    };
    document.addEventListener('visibilitychange', onVisible);
    schedule(4000);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, []);

  return null;
}
