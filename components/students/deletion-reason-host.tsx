'use client';

import React, { useEffect, useState } from 'react';
import { Trash2, X } from 'lucide-react';
import {
  ASK_DELETION_EVENT,
  DELETION_REASONS,
  flushDeletedRecords,
  type AskDeletionDetail,
  type DeletionReasonId,
} from '@/lib/data/deleted-students';

/**
 * Fenêtre « Pourquoi supprimer cet élève ? », montée une seule fois dans l'application.
 * Toute suppression d'élève (Inscriptions, Vue d'ensemble, Documents, Internat, Cantine, Transport)
 * passe par elle : le motif est gardé avec la fiche dans la page « Élèves supprimés ».
 */
export function DeletionReasonHost() {
  const [ask, setAsk] = useState<AskDeletionDetail | null>(null);
  const [reasonId, setReasonId] = useState<DeletionReasonId | ''>('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const onAsk = (e: Event) => {
      const detail = (e as CustomEvent<AskDeletionDetail>).detail;
      if (!detail) return;
      e.preventDefault(); // « je m'en occupe » : la suppression attend la réponse
      setReasonId('');
      setNote('');
      setError('');
      setAsk(detail);
    };
    window.addEventListener(ASK_DELETION_EVENT, onAsk);
    // Renvoie au serveur les suppressions restées en attente (coupure de connexion).
    void flushDeletedRecords();
    return () => window.removeEventListener(ASK_DELETION_EVENT, onAsk);
  }, []);

  if (!ask) return null;

  const close = (result: { reasonId: DeletionReasonId; note: string } | null) => {
    ask.resolve(result);
    setAsk(null);
  };

  const submit = () => {
    if (!reasonId) return setError('Choisissez la raison de la suppression.');
    if (reasonId === 'autre' && note.trim().length < 5) return setError('Écrivez la raison en quelques mots.');
    close({ reasonId, note: note.trim() });
  };

  const many = ask.names.length > 1;

  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4" role="dialog" aria-modal="true">
      <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-2xl p-5 sm:p-6 space-y-4 animate-in fade-in zoom-in-95 duration-150">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
              <Trash2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="text-base font-extrabold text-slate-900 font-heading tracking-tight">Pourquoi cet élève est-il supprimé ?</h3>
              <p className="text-xs text-slate-500 mt-0.5 break-words">
                {many ? `${ask.names.length} élèves : ${ask.names.slice(0, 3).join(', ')}${ask.names.length > 3 ? '…' : ''}` : ask.names[0]}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => close(null)}
            aria-label="Annuler"
            className="p-2 -mr-1 -mt-1 rounded-xl text-slate-400 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="space-y-1.5">
          {DELETION_REASONS.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => {
                setReasonId(r.id);
                setError('');
              }}
              className={`w-full text-left px-3.5 py-2.5 rounded-xl border text-xs font-semibold transition cursor-pointer ${
                reasonId === r.id
                  ? 'border-rose-500 bg-rose-50 text-rose-800 ring-2 ring-rose-500/15'
                  : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>

        <label className="block space-y-1">
          <span className="text-[11px] font-bold text-slate-600">
            Précisions {reasonId === 'autre' ? '(obligatoire)' : '(facultatif)'}
          </span>
          <textarea
            value={note}
            onChange={(e) => setNote(e.target.value.slice(0, 600))}
            rows={3}
            placeholder="Écrivez la raison en quelques lignes…"
            className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-400 resize-none"
          />
        </label>

        {error && <p className="text-xs font-semibold text-rose-600">{error}</p>}

        <p className="text-[11px] text-slate-500 leading-relaxed">
          La fiche, la scolarité et les versements de l’élève restent consultables dans la page « Élèves supprimés ».
        </p>

        <div className="flex items-center justify-end gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => close(null)}
            className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 transition cursor-pointer"
          >
            Annuler
          </button>
          <button
            type="button"
            onClick={submit}
            className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 shadow-md shadow-rose-600/30 transition cursor-pointer"
          >
            Supprimer l’élève
          </button>
        </div>
      </div>
    </div>
  );
}
