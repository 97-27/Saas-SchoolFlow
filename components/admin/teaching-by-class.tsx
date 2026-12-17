'use client';

import React from 'react';
import { Check } from 'lucide-react';
import { isAllSubjects, isPrimaryLevel, isSpecialistSubject, splitTeachingList } from '@/lib/data/teaching';

export type ByClass = Record<string, string[]>;

const isNursery = (c: string) => /matern|petite|moyenne|grande|^\s*(ps|ms|gs)\b/i.test(c);

/** « Toutes les matières (Primaire) » pour un titulaire ; les matières pour un spécialiste. */
export function primaryLabel(classes: string[], subjects: string): string {
  const nursery = classes.filter(isNursery).length;
  const level = !classes.length || !nursery ? 'Primaire' : nursery === classes.length ? 'Maternelle' : 'Maternelle et primaire';
  const list = splitTeachingList(subjects).filter((s) => !isAllSubjects(s));
  const specialist = list.length > 0 && !splitTeachingList(subjects).some(isAllSubjects) && list.every(isSpecialistSubject);
  return `${specialist ? list.join(', ') : 'Toutes les matières'} (${level})`;
}

/** Colonne « Attributions & Matières » d'un enseignant. */
export function TeachingSummary({ subjects, classes, byClass }: { subjects: string; classes: string; byClass?: ByClass }) {
  const all = splitTeachingList(classes).filter((c) => !isAllSubjects(c));
  const secondary = all.filter((c) => !isPrimaryLevel(c));
  const primary = all.filter(isPrimaryLevel);
  const line = 'block text-[11px] font-bold text-emerald-900 max-w-[240px] break-words';
  if (!secondary.length) return <span className={line}>{primaryLabel(primary, subjects)}</span>;
  const list = splitTeachingList(subjects).filter((s) => !isAllSubjects(s));
  const detailed = secondary.filter((c) => byClass?.[c]?.length);
  return (
    <>
      {detailed.length ? (
        detailed.map((c) => (
          <span key={c} className={line}>
            {c} : <span className="font-medium text-slate-700">{byClass![c].join(', ')}</span>
          </span>
        ))
      ) : (
        <>
          <span className={line}>{list.length ? list.join(', ') : 'Matières à choisir'}</span>
          <span className="block text-[10.5px] text-slate-500 max-w-[240px] break-words">{secondary.join(', ')}</span>
        </>
      )}
      {primary.length > 0 && <span className={line}>{primaryLabel(primary, subjects)}</span>}
    </>
  );
}

/** Fiche d'un professeur : les matières de CHAQUE classe du secondaire. */
export function SubjectsByClass({ classes, options, value, onChange }: { classes: string; options: string[]; value: ByClass; onChange: (v: ByClass) => void }) {
  const all = splitTeachingList(classes).filter((c) => !isAllSubjects(c));
  const secondary = all.filter((c) => !isPrimaryLevel(c));
  const primary = all.filter(isPrimaryLevel);
  const subjects = options.filter((s) => !isAllSubjects(s));
  const toggle = (c: string, s: string) => {
    const cur = value[c] || [];
    onChange({ ...value, [c]: cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s] });
  };
  return (
    <div className="space-y-2">
      <p className="font-bold text-slate-700">Matières par classe *</p>
      {primary.length > 0 && (
        <p className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-900">✓ {primary.join(', ')} : toutes les matières, automatiquement.</p>
      )}
      {secondary.map((c) => (
        <div key={c} className="p-2.5 rounded-xl bg-white border border-slate-300 space-y-1.5">
          <p className="text-xs font-extrabold text-slate-900">{c}</p>
          <div className="flex flex-wrap gap-1.5">
            {subjects.map((s) => {
              const on = (value[c] || []).includes(s);
              return (
                <button
                  key={s}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggle(c, s)}
                  className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer inline-flex items-center gap-1 ${on ? 'bg-emerald-600 text-white border-emerald-700' : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50'}`}
                >
                  {on && <Check className="w-3 h-3" />}
                  {s}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}
