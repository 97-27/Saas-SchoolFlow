'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Settings2, Trash2 } from 'lucide-react';
import { DATA_UPDATED_EVENT } from '@/lib/data/live-store';
import { defaultSubjectsForClass } from '@/components/grades/grades-view';
import { countsInAverage, getCurriculum, saveCurriculum, type Curriculum, type SecondaryGroup, type Subj } from '@/lib/data/curriculum';

/** Liste de matières modifiable (nom + coefficient), partagée par les réglages du primaire et du secondaire. */
export function SubjectEditor({ list, onChange, noCoeff = false, scale }: { list: Subj[]; onChange: (l: Subj[]) => void; noCoeff?: boolean; scale?: number }) {
  return (
    <div className="space-y-1.5">
      {list.map((s, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <input
            value={s.name}
            onChange={(e) => onChange(list.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))}
            placeholder="Nom de la matière"
            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-900"
          />
          {scale ? (
            <>
              <span className="text-[10px] font-bold text-slate-500 whitespace-nowrap">Sur</span>
              <input
                type="number"
                inputMode="numeric"
                min="1"
                max="1000"
                value={s.max ?? ''}
                placeholder={String(scale)}
                onChange={(e) => onChange(list.map((x, j) => (j === i ? { ...x, max: e.target.value === '' ? undefined : Math.min(1000, Math.max(0, Math.round(Number(e.target.value) || 0))) || undefined } : x)))}
                aria-label={`Barème de ${s.name || 'la matière'}`}
                className="w-16 px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-center text-slate-900"
              />
            </>
          ) : null}
          {scale ? (
            <label className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-600 whitespace-nowrap cursor-pointer" title="Cochée : la note de cette matière entre dans la moyenne générale">
              <input
                type="checkbox"
                className="w-3.5 h-3.5 accent-emerald-600"
                checked={countsInAverage(s)}
                onChange={(e) => onChange(list.map((x, j) => (j === i ? { ...x, avg: e.target.checked } : x)))}
                aria-label={`${s.name || 'La matière'} compte dans la moyenne`}
              />
              Moyenne
            </label>
          ) : null}
          {noCoeff ? null : (
            <>
              <span className="text-[10px] font-bold text-slate-500">Coef.</span>
              <input
                type="number"
                step="0.5"
                min="0.5"
                value={s.coeff}
                onChange={(e) => onChange(list.map((x, j) => (j === i ? { ...x, coeff: Number(e.target.value) || 1 } : x)))}
                className="w-16 px-2 py-1.5 rounded-lg border border-slate-300 text-xs font-bold text-center"
              />
            </>
          )}
          <button type="button" onClick={() => onChange(list.filter((_, j) => j !== i))} className="p-1.5 rounded-lg text-rose-600 hover:bg-rose-50 cursor-pointer" aria-label="Supprimer la matière">
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
      <button type="button" onClick={() => onChange([...list, { name: '', coeff: 1 }])} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 cursor-pointer">
        <Plus className="w-3 h-3" /> Ajouter une matière
      </button>
    </div>
  );
}

const GROUPS: { id: SecondaryGroup; label: string; sample: string }[] = [
  { id: 'g65', label: '6ème et 5ème', sample: '6ème' },
  { id: 'g43', label: '4ème et 3ème', sample: '4ème' },
  { id: 'lycee', label: 'Lycée (2nde, 1ère, Terminale)', sample: '2nde A' },
];

/** Matières et coefficients du secondaire (Direction) : panneau repliable de la page Bulletins Secondaires. */
export function SecondarySubjectsPanel({ schoolSlug }: { schoolSlug: string }) {
  const [open, setOpen] = useState(false);
  const [draft, setDraftRaw] = useState<Curriculum | null>(null);
  const [msg, setMsg] = useState('');
  const dirty = useRef(false);
  // Une saisie non enregistrée n'est jamais écrasée par un rafraîchissement automatique des données.
  const setDraft = (d: Curriculum | null) => {
    dirty.current = true;
    setDraftRaw(d);
  };

  useEffect(() => {
    const load = () => {
      if (dirty.current) return;
      setDraftRaw(JSON.parse(JSON.stringify(getCurriculum(schoolSlug))));
    };
    dirty.current = false;
    load();
    window.addEventListener(DATA_UPDATED_EVENT, load);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, load);
  }, [schoolSlug]);

  if (!draft) return null;
  const save = () => {
    dirty.current = false;
    // On enregistre sur la version la plus récente (le primaire a pu changer entre-temps).
    const latest = getCurriculum(schoolSlug);
    saveCurriculum(schoolSlug, { ...latest, secondary: draft.secondary });
    window.dispatchEvent(new Event(DATA_UPDATED_EVENT));
    setMsg('✓ Matières et coefficients enregistrés.');
    window.setTimeout(() => setMsg(''), 2500);
  };

  return (
    <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-3.5 space-y-3 print:hidden">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center justify-between gap-2 text-left cursor-pointer">
        <span className="flex items-center gap-2 text-xs font-extrabold text-slate-900">
          <Settings2 className="w-4 h-4 text-emerald-700" /> Matières et coefficients du secondaire
        </span>
        <span className="flex items-center gap-1 text-[11px] font-bold text-emerald-800">
          {open ? 'Fermer' : 'Modifier'} <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>
      {open && (
        <div className="space-y-3 text-xs">
          {msg && <p className="px-3 py-2 rounded-xl bg-white border border-emerald-200 font-bold text-emerald-900">{msg}</p>}
          {GROUPS.map((g) => {
            const custom = draft.secondary[g.id];
            return (
              <div key={g.id} className="rounded-xl bg-white border border-slate-200 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <p className="font-bold text-slate-800">
                    {g.label} {custom ? <span className="text-emerald-700">· personnalisé</span> : <span className="text-slate-400">· liste par défaut</span>}
                  </p>
                  {custom ? (
                    <button type="button" onClick={() => { const s = { ...draft.secondary }; delete s[g.id]; setDraft({ ...draft, secondary: s }); }} className="text-[11px] font-bold text-slate-500 hover:text-rose-700 cursor-pointer">
                      Revenir à la liste par défaut
                    </button>
                  ) : (
                    <button type="button" onClick={() => setDraft({ ...draft, secondary: { ...draft.secondary, [g.id]: defaultSubjectsForClass(g.sample).map((s) => ({ ...s })) } })} className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer">
                      Personnaliser
                    </button>
                  )}
                </div>
                {custom ? (
                  <SubjectEditor list={custom} onChange={(l) => setDraft({ ...draft, secondary: { ...draft.secondary, [g.id]: l } })} />
                ) : (
                  <p className="text-[11px] text-slate-500">{defaultSubjectsForClass(g.sample).map((s) => s.name).join(', ')}</p>
                )}
              </div>
            );
          })}
          <button type="button" onClick={save} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer">
            <Check className="w-3.5 h-3.5" /> Enregistrer
          </button>
        </div>
      )}
    </div>
  );
}
