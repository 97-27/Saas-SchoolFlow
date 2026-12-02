'use client';

import React from 'react';
import { ShieldCheck, X } from 'lucide-react';
import { PRIVACY_SECTIONS, PRIVACY_UPDATED, PRIVACY_VERSION } from '@/lib/legal/privacy';

/** Texte complet de la politique de confidentialité (réutilisé par la fenêtre d'inscription et la page publique). */
export function PrivacyPolicyBody() {
  return (
    <div className="space-y-4 text-[13px] leading-relaxed text-slate-700">
      <p className="text-[11px] font-semibold text-slate-400">Version {PRIVACY_VERSION} • mise à jour du {PRIVACY_UPDATED}</p>
      {PRIVACY_SECTIONS.map((s) => (
        <section key={s.title} className="space-y-1.5">
          <h3 className="text-sm font-extrabold text-slate-900">{s.title}</h3>
          {s.paragraphs?.map((p, i) => (
            <p key={i}>{p}</p>
          ))}
          {s.bullets && (
            <ul className="list-disc pl-5 space-y-1">
              {s.bullets.map((b, i) => (
                <li key={i}>{b}</li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

/** Fenêtre de lecture + bouton « J'ai lu et j'accepte » (l'acceptation se fait aussi par la case à cocher). */
export function PrivacyPolicyModal({ onClose, onAccept }: { onClose: () => void; onAccept: () => void }) {
  return (
    <div className="fixed inset-0 z-[80] flex items-center justify-center p-3 bg-slate-950/70 backdrop-blur-sm" role="dialog" aria-modal="true" aria-label="Politique de confidentialité" onClick={onClose}>
      <div className="w-full max-w-2xl max-h-[90vh] flex flex-col bg-white rounded-3xl shadow-2xl border-t-4 border-emerald-600 overflow-hidden" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center gap-3 px-5 pt-4 pb-3 border-b border-slate-100">
          <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0"><ShieldCheck className="w-5 h-5" /></div>
          <div className="flex-1 min-w-0">
            <h2 className="text-base font-extrabold text-slate-900 font-heading">Politique de confidentialité</h2>
            <p className="text-[11px] text-slate-500">À lire avant de créer votre espace</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Fermer" className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 cursor-pointer"><X className="w-5 h-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">
          <PrivacyPolicyBody />
        </div>
        <div className="px-5 py-3 border-t border-slate-100 flex flex-col-reverse sm:flex-row gap-2 sm:justify-end">
          <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-xl text-xs font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 cursor-pointer">Fermer</button>
          <button type="button" onClick={onAccept} className="px-4 py-2.5 rounded-xl text-xs font-extrabold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer">J’ai lu et j’accepte</button>
        </div>
      </div>
    </div>
  );
}
