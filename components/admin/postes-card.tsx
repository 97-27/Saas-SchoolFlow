'use client';

import React, { useState } from 'react';
import { Briefcase, Check, ChevronDown, Pencil, Plus, Trash2, X } from 'lucide-react';

/** Postes créés par la Direction (Sécurité, Responsable cantine…) : créer, renommer, supprimer. */
export function PostesCard({
  postes,
  onCreate,
  onRename,
  onDelete,
}: {
  postes: { id: string; label: string; members: number }[];
  onCreate: (name: string) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [editing, setEditing] = useState('');
  const [text, setText] = useState('');
  const icon = 'p-1.5 rounded-lg cursor-pointer hover:bg-slate-100';
  const rename = (id: string) => {
    onRename(id, text);
    setEditing('');
  };
  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="w-full px-3 py-2.5 flex items-center gap-2.5 text-left cursor-pointer">
        <span className="w-8 h-8 shrink-0 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
          <Briefcase className="w-4 h-4" />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-xs font-extrabold text-slate-900 font-heading">Postes et fonctions de l’établissement ({postes.length})</span>
          <span className="block text-[11px] text-slate-500">Les postes que vous avez créés</span>
        </span>
        <ChevronDown className={`w-5 h-5 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="px-3 pb-3 space-y-2">
          <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1">
            {postes.map((p) => (
              <li key={p.id} className="flex items-center gap-1 pl-3 pr-1 rounded-xl border border-slate-200 text-xs font-bold text-slate-800">
                {editing === p.id ? (
                  <>
                    <input autoFocus value={text} maxLength={40} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && rename(p.id)} className="flex-1 min-w-0 my-1 px-2 py-1 rounded-lg border border-emerald-400 text-xs" />
                    <button type="button" onClick={() => rename(p.id)} aria-label="Valider" className={`${icon} text-emerald-700`}><Check className="w-4 h-4" /></button>
                    <button type="button" onClick={() => setEditing('')} aria-label="Annuler" className={`${icon} text-slate-500`}><X className="w-4 h-4" /></button>
                  </>
                ) : (
                  <>
                    <span className="flex-1 min-w-0 py-1.5 break-words">
                      {p.label} <span className="font-medium text-slate-500">· {p.members} membre{p.members > 1 ? 's' : ''}</span>
                    </span>
                    <button type="button" onClick={() => { setEditing(p.id); setText(p.label); }} aria-label={`Renommer ${p.label}`} className={`${icon} text-slate-500`}><Pencil className="w-4 h-4" /></button>
                    <button type="button" onClick={() => onDelete(p.id)} aria-label={`Supprimer ${p.label}`} className={`${icon} text-rose-600`}><Trash2 className="w-4 h-4" /></button>
                  </>
                )}
              </li>
            ))}
          </ul>
          <form className="flex gap-2 max-w-md" onSubmit={(e) => { e.preventDefault(); onCreate(name); setName(''); }}>
            <input value={name} maxLength={40} onChange={(e) => setName(e.target.value)} placeholder="Nouveau poste (ex. Sécurité)" className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold" />
            <button type="submit" className="shrink-0 px-3 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer inline-flex items-center gap-1">
              <Plus className="w-3.5 h-3.5" /> Créer
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
