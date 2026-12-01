'use client';

import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';

/**
 * Remplace la boîte grise du navigateur (window.alert) par une fenêtre aux couleurs de l'application,
 * centrée, lisible sur téléphone : icône, titre (1ʳᵉ ligne), détails, bouton « Compris ».
 * Toutes les alertes de l'application passent par ici sans changer le code qui les appelle.
 */
export function AlertHost() {
  const [queue, setQueue] = useState<string[]>([]);

  useEffect(() => {
    const original = window.alert.bind(window);
    window.alert = ((msg?: any) => {
      const text = String(msg ?? '').trim();
      if (!text) return;
      setQueue((q) => [...q, text]);
    }) as typeof window.alert;
    return () => {
      window.alert = original;
    };
  }, []);

  const current = queue[0];
  useEffect(() => {
    if (!current) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === 'Enter') setQueue((q) => q.slice(1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current]);

  if (!current) return null;
  const lines = current.split('\n').map((l) => l.trim());
  const title = lines[0];
  const rest = lines.slice(1).filter(Boolean);
  const ok = /^✓|^✔|succès|enregistré/i.test(title);
  const warn = /impossible|fermé|manquant|erreur|refus|⚠|invalide|aucun|veuillez|doit|non /i.test(current);
  const Icon = ok ? CheckCircle2 : warn ? AlertTriangle : Info;
  const tone = ok ? 'bg-emerald-100 text-emerald-700' : warn ? 'bg-amber-100 text-amber-700' : 'bg-sky-100 text-sky-700';
  const bar = ok ? 'border-emerald-600' : warn ? 'border-amber-500' : 'border-sky-500';
  const btn = ok ? 'bg-emerald-600 hover:bg-emerald-700' : warn ? 'bg-amber-600 hover:bg-amber-700' : 'bg-sky-600 hover:bg-sky-700';

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      className="fixed inset-0 z-[2147483200] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 print:hidden"
      onClick={() => setQueue((q) => q.slice(1))}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-sm rounded-3xl border-t-4 ${bar} bg-white p-5 shadow-2xl space-y-4 max-h-[85vh] overflow-y-auto`}
      >
        <div className="flex items-start gap-3">
          <div className={`w-11 h-11 rounded-2xl ${tone} flex items-center justify-center shrink-0`}>
            <Icon className="w-6 h-6" />
          </div>
          <div className="min-w-0 pt-0.5">
            <p className="text-sm font-extrabold text-slate-900 font-heading leading-snug break-words">{title}</p>
            {rest.length > 0 && (
              <ul className="mt-2 space-y-1 text-xs text-slate-600 leading-relaxed">
                {rest.map((l, i) => (
                  <li key={i} className="break-words">{l}</li>
                ))}
              </ul>
            )}
          </div>
        </div>
        {queue.length > 1 && <p className="text-[10px] font-semibold text-slate-400">+ {queue.length - 1} autre(s) message(s)</p>}
        <button type="button" onClick={() => setQueue((q) => q.slice(1))} className={`w-full py-3 rounded-2xl text-sm font-extrabold text-white ${btn} cursor-pointer`}>
          Compris
        </button>
      </div>
    </div>
  );
}
