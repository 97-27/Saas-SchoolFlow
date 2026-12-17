'use client';

import React, { useState } from 'react';
import { BookOpen, Check, ChevronDown, Pencil, Plus, Trash2, X } from 'lucide-react';

type Cycle = 'maternelle' | 'primaire' | 'secondaire';

/**
 * ESPACE ENSEIGNANT : les matières et les classes proposées à la connexion et dans les fiches.
 * Une modification ici s'applique à tous les profils enseignants.
 */
export function TeachingCatalogCard({
  subjects,
  studentClasses,
  extraClasses,
  onAddSubject,
  onRenameSubject,
  onRemoveSubject,
  onAddClass,
  onRemoveClass,
}: {
  subjects: string[];
  studentClasses: string[];
  extraClasses: string[];
  onAddSubject: (name: string) => void;
  onRenameSubject: (oldName: string, newName: string) => void;
  onRemoveSubject: (name: string) => void;
  onAddClass: (name: string, cycle: Cycle) => void;
  onRemoveClass: (name: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [subject, setSubject] = useState('');
  const [cls, setCls] = useState('');
  const [cycle, setCycle] = useState<Cycle>('secondaire');
  const [editing, setEditing] = useState('');
  const [text, setText] = useState('');
  const clean = (v: string) => v.replace(/,/g, ' ').replace(/\s+/g, ' ').trim();
  const input = 'flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-900 bg-white focus:border-emerald-600';
  const addBtn = 'shrink-0 px-3 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer inline-flex items-center gap-1';
  const icon = 'p-1.5 rounded-lg cursor-pointer hover:bg-slate-100';

  const rename = (old: string) => {
    const n = clean(text);
    if (n.length > 1 && n !== old) onRenameSubject(old, n);
    setEditing('');
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs">
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="w-full px-3 py-2.5 flex items-center gap-2.5 text-left cursor-pointer">
        <span className="w-8 h-8 shrink-0 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
          <BookOpen className="w-4 h-4" />
        </span>
        <span className="flex-1 min-w-0">
          <span className="block text-xs font-extrabold text-slate-900 font-heading">Matières &amp; classes des enseignants</span>
          <span className="block text-[11px] text-slate-500">Ce qui est proposé à la connexion, pour tous les profils</span>
        </span>
        <ChevronDown className={`w-5 h-5 shrink-0 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div className="px-3 pb-3 grid gap-5 lg:grid-cols-2">
          <section className="space-y-2">
            <p className="text-xs font-extrabold text-slate-900">Matières</p>
            <ul className="grid grid-cols-1 sm:grid-cols-2 gap-1 max-h-64 overflow-y-auto">
              {subjects.map((s) => (
                <li key={s} className="flex items-center gap-1 pl-3 pr-1 rounded-xl border border-slate-200 text-xs font-bold text-slate-800">
                  {editing === s ? (
                    <>
                      <input autoFocus value={text} maxLength={40} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && rename(s)} className={`${input} my-1`} />
                      <button type="button" onClick={() => rename(s)} aria-label="Valider" className={`${icon} text-emerald-700`}><Check className="w-4 h-4" /></button>
                      <button type="button" onClick={() => setEditing('')} aria-label="Annuler" className={`${icon} text-slate-500`}><X className="w-4 h-4" /></button>
                    </>
                  ) : (
                    <>
                      <span className="flex-1 min-w-0 py-1.5 break-words">{s}</span>
                      <button type="button" onClick={() => { setEditing(s); setText(s); }} aria-label={`Modifier ${s}`} className={`${icon} text-slate-500`}><Pencil className="w-4 h-4" /></button>
                      <button type="button" onClick={() => onRemoveSubject(s)} aria-label={`Supprimer ${s}`} className={`${icon} text-rose-600`}><Trash2 className="w-4 h-4" /></button>
                    </>
                  )}
                </li>
              ))}
            </ul>
            <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); const n = clean(subject); if (n.length > 1) { onAddSubject(n); setSubject(''); } }}>
              <input value={subject} maxLength={40} onChange={(e) => setSubject(e.target.value)} placeholder="Nouvelle matière" className={input} />
              <button type="submit" className={addBtn}><Plus className="w-3.5 h-3.5" /> Ajouter</button>
            </form>
          </section>

          <section className="space-y-2">
            <p className="text-xs font-extrabold text-slate-900">Classes</p>
            <p className="text-[11px] text-slate-500">Les classes qui ont des élèves apparaissent toutes seules. Elles se gèrent dans « Classes &amp; Niveaux ».</p>
            <div className="flex flex-wrap gap-1.5">
              {studentClasses.map((c) => (
                <span key={c} className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-900">{c}</span>
              ))}
              {extraClasses.map((c) => (
                <span key={c} className="pl-2.5 rounded-lg border border-slate-300 text-[11px] font-bold text-slate-800 inline-flex items-center">
                  {c}
                  <button type="button" onClick={() => onRemoveClass(c)} aria-label={`Supprimer ${c}`} className="p-2 text-rose-600 cursor-pointer"><Trash2 className="w-3.5 h-3.5" /></button>
                </span>
              ))}
            </div>
            <form className="flex flex-wrap gap-2" onSubmit={(e) => { e.preventDefault(); const n = clean(cls); if (n.length > 1) { onAddClass(n, cycle); setCls(''); } }}>
              <input value={cls} maxLength={30} onChange={(e) => setCls(e.target.value)} placeholder="Classe sans élèves (ex. Soutien)" className={input} />
              <select value={cycle} onChange={(e) => setCycle(e.target.value as Cycle)} className="px-2 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white">
                <option value="maternelle">Maternelle</option>
                <option value="primaire">Primaire</option>
                <option value="secondaire">Secondaire</option>
              </select>
              <button type="submit" className={addBtn}><Plus className="w-3.5 h-3.5" /> Ajouter</button>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
