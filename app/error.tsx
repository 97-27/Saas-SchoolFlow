'use client';

import React, { useEffect, useState } from 'react';
import { reportClientError } from '@/lib/client/error-report';

/**
 * Écran de secours de TOUTES les pages (connexion comprise) : jamais d'écran blanc.
 * Reprise automatique : l'écran se rouvre seul (une fois, après 1,5 s) ; si l'incident se répète,
 * le message aux couleurs de SchoolFlow propose « Réessayer » ou « Recharger ». L'erreur est signalée au serveur.
 */
let autoRetried = 0;

export default function RootError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [recovering, setRecovering] = useState(autoRetried < 1);

  useEffect(() => {
    reportClientError(error, 'Page en erreur (racine)');
    if (autoRetried < 1) {
      autoRetried++;
      const t = window.setTimeout(() => {
        try {
          reset();
        } catch {}
        setRecovering(false);
      }, 1500);
      return () => window.clearTimeout(t);
    }
    setRecovering(false);
  }, [error, reset]);

  return (
    <div className="min-h-[70vh] flex items-center justify-center p-4 bg-gradient-to-b from-emerald-50/60 to-white">
      <div className="max-w-md w-full bg-white rounded-3xl border border-emerald-100 shadow-xl p-6 sm:p-8 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto text-2xl shadow-xs">
          {recovering ? <span className="w-6 h-6 rounded-full border-[3px] border-emerald-200 border-t-emerald-600 animate-spin" /> : '🎓'}
        </div>
        <div>
          <h2 className="text-lg font-black text-slate-900">{recovering ? 'Remise en route…' : 'Un instant, l’écran se remet en route'}</h2>
          <p className="text-sm text-slate-600 leading-relaxed mt-1.5">
            Vos données sont en sécurité dans la base : rien n’est perdu. Appuyez sur « Réessayer » ; si cela continue, rechargez la page.
          </p>
        </div>
        <div className="flex flex-col sm:flex-row gap-2 justify-center pt-1">
          <button
            type="button"
            onClick={() => reset()}
            className="px-5 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white text-sm font-bold shadow-sm transition-all cursor-pointer"
          >
            Réessayer
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="px-5 py-3 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-sm font-bold transition-all cursor-pointer"
          >
            Recharger la page
          </button>
        </div>
      </div>
    </div>
  );
}
