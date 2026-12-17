'use client';

import React from 'react';
import { ALL_PAGES, CUSTOM_ROLE_PAGES, FOUNDER_ONLY_PAGES, ROLE_BLOCKED_PAGES, isCustomRole, isFounderRole } from '@/lib/auth/roles';
import { isPrimaryLevel, splitTeachingList, isAllSubjects } from '@/lib/data/teaching';

export const PAGE_LABELS: Record<string, string> = {
  dashboard: 'Tableau de bord',
  inscriptions: 'Inscriptions',
  eleves: 'Élèves (vue d’ensemble)',
  documents: 'Documents scolaires',
  cantine: 'Cantine',
  transport: 'Transport',
  internat: 'Internat',
  versements: 'Suivi des versements',
  depenses: 'Dépenses',
  rapports: 'Rapports & Statistiques',
  reductions: 'Réductions spéciales',
  salaires: 'Salaires du personnel',
  classes: 'Classes & Niveaux',
  presences: 'Présences & Absences',
  notes: 'Notes du secondaire',
  primaire: 'Notes & bulletins du primaire',
  bulletins: 'Bulletins du secondaire',
  distinctions: 'Tableaux d’honneur',
  coffre: 'Coffre-fort',
  communication: 'Messagerie & Diffusions',
  'bulletins-parents': 'Notes & Bulletins Parents',
  personnel: 'Enseignants & Personnel',
  pointage: 'Pointage du personnel',
  cartes: 'Cartes scolaires & Scan',
  sante: 'Santé & Suivi médical',
  'notes-diverses': 'Notes diverses',
  'eleves-supprimes': 'Élèves supprimés',
  archives: 'Archives des années',
};

/** Pages qu'on peut ouvrir à ce profil (d'après son poste et, pour un enseignant, ses classes). */
export function grantablePages(roleId: string, classes: string): string[] {
  const list = splitTeachingList(classes).filter((c) => !isAllSubjects(c));
  return ALL_PAGES.filter((p) => {
    if (!PAGE_LABELS[p] || FOUNDER_ONLY_PAGES.includes(p) || (ROLE_BLOCKED_PAGES[roleId] || []).includes(p)) return false;
    if (isCustomRole(roleId) && !CUSTOM_ROLE_PAGES.includes(p)) return false;
    if (roleId !== 'enseignant' || !list.length) return true;
    if (p === 'primaire') return list.some(isPrimaryLevel);
    if (p === 'notes') return !list.every(isPrimaryLevel);
    return true;
  });
}

/** Cases à cocher des pages d'UN membre, dans la fiche de ce membre. */
export function ProfileAccess({
  roleId,
  classes,
  pages,
  write,
  applyAll,
  onPages,
  onWrite,
  onApplyAll,
}: {
  roleId: string;
  classes: string;
  pages: string[];
  write: boolean;
  applyAll: boolean;
  onPages: (p: string[]) => void;
  onWrite: (v: boolean) => void;
  onApplyAll: (v: boolean) => void;
}) {
  if (isFounderRole(roleId)) {
    return <p className="p-3 rounded-2xl bg-amber-50 border border-amber-200 text-[11px] font-bold text-amber-900">Fondateur et DGA : toutes les pages.</p>;
  }
  const options = grantablePages(roleId, classes);
  const count = options.filter((p) => pages.includes(p)).length;
  const fixedWrite = isCustomRole(roleId) || roleId === 'directeur' || roleId === 'comptable';
  return (
    <div className="p-3 rounded-2xl bg-white border-2 border-emerald-200 space-y-2">
      <p className="text-xs font-extrabold text-slate-900">
        Pages que ce membre peut voir ({count}) <span className="font-medium text-slate-500">— cochez ou décochez</span>
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
        {options.map((p) => {
          const on = pages.includes(p);
          return (
            <label key={p} className={`flex items-center gap-2 px-2.5 py-2 rounded-lg border text-[11px] font-bold cursor-pointer ${on ? 'bg-emerald-50 border-emerald-300 text-emerald-900' : 'bg-white border-slate-200 text-slate-500'}`}>
              <input type="checkbox" checked={on} onChange={(e) => onPages(e.target.checked ? [...pages, p] : pages.filter((x) => x !== p))} className="w-4 h-4 accent-emerald-600 shrink-0" />
              <span className="min-w-0">{PAGE_LABELS[p]}</span>
            </label>
          );
        })}
      </div>
      {!fixedWrite && (
        <label className="flex items-center gap-2 text-[11px] font-bold text-slate-800 cursor-pointer">
          <input type="checkbox" checked={write} onChange={(e) => onWrite(e.target.checked)} className="w-4 h-4 accent-emerald-600" />
          Peut modifier les élèves, photos et fiches (pas les encaissements)
        </label>
      )}
      <label className="flex items-center gap-2 text-[11px] font-bold text-slate-800 cursor-pointer pt-1.5 border-t border-slate-100">
        <input type="checkbox" checked={applyAll} onChange={(e) => onApplyAll(e.target.checked)} className="w-4 h-4 accent-emerald-600" />
        Appliquer ces pages à tous les membres du même poste
      </label>
    </div>
  );
}
