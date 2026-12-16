'use client';

import React, { useEffect, useState } from 'react';
import { Pencil, Plus, Trash2, Check, X, Layers } from 'lucide-react';
import { askConfirm } from '@/components/ui/confirm-dialog';
import { DATA_UPDATED_EVENT } from '@/lib/data/live-store';
import {
  CYCLE_LABELS,
  MATERNELLE_CLASSES,
  PRIMAIRE_CLASSES,
  SECONDAIRE_SERIES,
  activeCycles,
  classesForSchool,
  classesOfCycle,
  readClassEntries,
  refreshExtraClasses,
  saveExtraClasses,
  syncClassCatalog,
  type CycleId,
  type ExtraClass,
} from '@/lib/data/school-structure';
import type { School, Student } from '@/lib/data/types';

/**
 * Gestion des classes par la Direction : ajouter une classe (ex. « CM2 B », « Maternelle Bilingue »,
 * « Terminale S »), la renommer ou la supprimer. Toutes les classes de l'école sont listées. Une classe
 * n'est renommable / supprimable que si aucun élève n'y est inscrit (on déplace d'abord les élèves).
 * Une classe standard supprimée est seulement masquée : l'ajouter à nouveau la fait revenir.
 */
export function ClassManager({ schoolSlug, school, students }: { schoolSlug: string; school: School; students: Student[] }) {
  const [extras, setExtras] = useState<ExtraClass[]>([]);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [cycle, setCycle] = useState<CycleId>('primaire');
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    const load = () => {
      refreshExtraClasses(schoolSlug);
      setExtras(readClassEntries(schoolSlug));
    };
    load();
    window.addEventListener(DATA_UPDATED_EVENT, load);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, load);
  }, [schoolSlug]);

  const count = (cls: string) => students.filter((s) => s.grade === cls).length;
  const exists = (n: string, except?: string) =>
    classesForSchool(school).some((c) => c.toLowerCase() === n.toLowerCase() && c !== except);
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const allRows = activeCycles(school).flatMap((c) => classesOfCycle(school, c).map((n) => ({ name: n, cycle: c })));
  /** Retire une classe : une classe ajoutée disparaît, une classe standard est masquée. */
  const without = (list: ExtraClass[], old: string, c: CycleId) => {
    const added = list.some((e) => !e.hidden && same(e.name, old));
    const rest = list.filter((e) => !same(e.name, old));
    const standard = !added || [...MATERNELLE_CLASSES, ...PRIMAIRE_CLASSES, ...SECONDAIRE_SERIES].includes(old) || /^[6543](ème)( \d+)?$/.test(old);
    return standard ? [...rest, { name: old, cycle: c, hidden: true }] : rest;
  };

  const commit = (next: ExtraClass[], text: string) => {
    saveExtraClasses(schoolSlug, next);
    setExtras(next);
    syncClassCatalog(school);
    window.dispatchEvent(new Event(DATA_UPDATED_EVENT));
    setMsg(text);
    window.setTimeout(() => setMsg(''), 3000);
  };

  const add = () => {
    const n = name.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (n.length < 2) return;
    if (exists(n)) {
      setMsg('⚠️ Cette classe existe déjà.');
      return;
    }
    const masked = extras.find((e) => e.hidden && same(e.name, n));
    commit(
      masked ? extras.filter((e) => e !== masked) : [...extras, { name: n, cycle }],
      `✓ Classe « ${masked?.name || n} » ajoutée (${CYCLE_LABELS[masked?.cycle || cycle]}).`
    );
    setName('');
  };

  const rename = (old: string, c: CycleId) => {
    const n = editName.replace(/\s+/g, ' ').trim().slice(0, 40);
    if (n.length < 2) return;
    if (count(old) > 0) {
      setMsg(`⚠️ ${count(old)} élève(s) sont inscrits en « ${old} » : déplacez-les avant de renommer.`);
      return;
    }
    if (exists(n, old)) {
      setMsg('⚠️ Ce nom existe déjà.');
      return;
    }
    if (n !== old) {
      const next = without(extras, old, c).filter((e) => !same(e.name, n) || (same(n, old) && e.hidden));
      commit([...next, { name: n, cycle: c }], `✓ Classe renommée en « ${n} ».`);
    }
    setEditing(null);
  };

  const remove = async (old: string, c: CycleId) => {
    if (count(old) > 0) {
      setMsg(`⚠️ ${count(old)} élève(s) sont inscrits en « ${old} » : déplacez-les avant de supprimer.`);
      return;
    }
    if (!(await askConfirm(`Supprimer la classe « ${old} » ?`, { confirmLabel: 'Supprimer' }))) return;
    commit(without(extras, old, c), `Classe « ${old} » supprimée.`);
  };

  return (
    <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-3 print:hidden">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center justify-between gap-2 text-left cursor-pointer">
        <span className="flex items-center gap-2 text-xs font-extrabold text-slate-900">
          <Layers className="w-4 h-4 text-emerald-700" /> Gérer les classes de l’école (ajouter / renommer / supprimer)
        </span>
        <span className="text-[11px] font-bold text-emerald-800">{open ? 'Fermer' : `Ouvrir · ${allRows.length} classes`}</span>
      </button>

      {open && (
        <div className="space-y-3 text-xs">
          {msg && <p className="px-3 py-2 rounded-xl bg-white border border-emerald-200 font-bold text-emerald-900">{msg}</p>}

          <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_auto] gap-2 items-end">
            <label className="space-y-1">
              <span className="font-bold text-slate-700 block">Nom de la nouvelle classe</span>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), add())}
                maxLength={40}
                placeholder="Ex : CM2 B, Terminale S, Passerelle…"
                className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-semibold text-slate-900"
              />
            </label>
            <label className="space-y-1">
              <span className="font-bold text-slate-700 block">Cycle</span>
              <select value={cycle} onChange={(e) => setCycle(e.target.value as CycleId)} className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-white font-bold text-slate-900">
                {(['maternelle', 'primaire', 'secondaire'] as CycleId[]).map((c) => (
                  <option key={c} value={c}>{CYCLE_LABELS[c]}</option>
                ))}
              </select>
            </label>
            <button type="button" onClick={add} className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> Ajouter
            </button>
          </div>

          {allRows.length === 0 ? (
            <p className="text-slate-500">Aucune classe. Ajoutez-en une ci-dessus.</p>
          ) : (
            <ul className="space-y-1.5 max-h-80 overflow-y-auto">
              {allRows.map((e) => (
                <li key={e.name} className="flex items-center gap-2 p-2 rounded-xl bg-white border border-slate-200">
                  {editing === e.name ? (
                    <>
                      <input value={editName} onChange={(ev) => setEditName(ev.target.value)} maxLength={40} className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-300 font-semibold" />
                      <button type="button" onClick={() => rename(e.name, e.cycle)} className="p-1.5 rounded-lg text-emerald-700 hover:bg-emerald-50 cursor-pointer" aria-label="Valider"><Check className="w-4 h-4" /></button>
                      <button type="button" onClick={() => setEditing(null)} className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer" aria-label="Annuler"><X className="w-4 h-4" /></button>
                    </>
                  ) : (
                    <>
                      <span className="flex-1 min-w-0 font-bold text-slate-900 truncate">{e.name}</span>
                      <span className="text-[10px] font-bold text-slate-500">{CYCLE_LABELS[e.cycle]} · {count(e.name)} élève(s)</span>
                      <button type="button" onClick={() => { setEditing(e.name); setEditName(e.name); }} className="p-1.5 rounded-lg text-slate-600 hover:bg-slate-100 cursor-pointer" aria-label="Renommer"><Pencil className="w-3.5 h-3.5" /></button>
                      <button type="button" onClick={() => remove(e.name, e.cycle)} className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer" aria-label="Supprimer"><Trash2 className="w-3.5 h-3.5" /></button>
                    </>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
