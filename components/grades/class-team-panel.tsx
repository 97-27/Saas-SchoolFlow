'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, ChevronDown, UserCheck, Users } from 'lucide-react';
import { DATA_UPDATED_EVENT } from '@/lib/data/live-store';
import { getSubjectsForClass } from '@/components/grades/grades-view';
import { classesOfCycle } from '@/lib/data/school-structure';
import { onlyActiveClasses, isConduite, readClassTeam, saveClassTeam, teacherNamesFor, teachersOfClass, type ClassTeam } from '@/lib/data/teacher-scope';
import type { School } from '@/lib/data/types';

/**
 * ÉQUIPE PÉDAGOGIQUE (Direction) : le professeur principal de chaque classe (la Conduite est notée
 * par la Direction) et la trace des matières qui n'ont encore AUCUN professeur dans « Administration & Codes ».
 */
export function ClassTeamPanel({ schoolSlug, school }: { schoolSlug: string; school: School }) {
  const [open, setOpen] = useState(false);
  const [team, setTeam] = useState<ClassTeam>({});
  const [tick, setTick] = useState(0);
  const [msg, setMsg] = useState('');

  useEffect(() => {
    const load = () => {
      setTeam(readClassTeam(schoolSlug));
      setTick((t) => t + 1);
    };
    load();
    window.addEventListener(DATA_UPDATED_EVENT, load);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, load);
  }, [schoolSlug]);

  const classes = useMemo(() => onlyActiveClasses(schoolSlug, classesOfCycle(school, 'secondaire')), [school, schoolSlug, tick]);

  // Trace : pour chaque classe, les matières sans professeur et l'absence de professeur principal.
  const gaps = useMemo(
    () =>
      classes.map((cls) => ({
        cls,
        missing: getSubjectsForClass(cls)
          .filter((s) => !isConduite(s.name) && !teacherNamesFor(schoolSlug, cls, s.name))
          .map((s) => s.name),
        noMain: !team[cls]?.mainId,
        hasTeachers: teachersOfClass(schoolSlug, cls).length > 0,
      })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [classes, team, schoolSlug, tick]
  );
  const totalIssues = gaps.reduce((n, g) => n + g.missing.length + (g.noMain ? 1 : 0), 0);

  const setMain = (cls: string, staffId: string) => {
    const t = teachersOfClass(schoolSlug, cls).find((u) => u.id === staffId);
    const next = { ...team };
    if (!t) delete next[cls];
    else next[cls] = { mainId: t.id, mainName: t.fullName };
    saveClassTeam(schoolSlug, next);
    setTeam(next);
    window.dispatchEvent(new Event(DATA_UPDATED_EVENT));
    setMsg(t ? `✓ ${t.fullName} est professeur principal de ${cls}.` : `Professeur principal retiré pour ${cls}.`);
    window.setTimeout(() => setMsg(''), 3500);
  };

  return (
    <div className={`rounded-2xl border p-3.5 space-y-3 print:hidden ${totalIssues ? 'border-amber-300 bg-amber-50/50' : 'border-emerald-200 bg-emerald-50/40'}`}>
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center justify-between gap-2 text-left cursor-pointer">
        <span className="flex items-center gap-2 text-xs font-extrabold text-slate-900">
          <Users className="w-4 h-4 text-emerald-700" /> Équipe pédagogique par classe : professeur principal et matières sans professeur
        </span>
        <span className="flex items-center gap-1.5 text-[11px] font-bold">
          {totalIssues > 0 ? (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-200 text-amber-900"><AlertTriangle className="w-3 h-3" /> {totalIssues} à compléter</span>
          ) : (
            <span className="px-2 py-0.5 rounded-full bg-emerald-200 text-emerald-900">Complet</span>
          )}
          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${open ? 'rotate-180' : ''}`} />
        </span>
      </button>

      {open && (
        <div className="space-y-2.5 text-xs">
          {msg && <p className="px-3 py-2 rounded-xl bg-white border border-emerald-200 font-bold text-emerald-900">{msg}</p>}
          <p className="text-slate-600 leading-snug">
            Les professeurs viennent des fiches de « Administration & Codes » (classes et matières cochées). La <b>Conduite</b> est notée par la Direction uniquement.
          </p>
          {gaps.map((g) => {
            const candidates = teachersOfClass(schoolSlug, g.cls);
            return (
              <div key={g.cls} className="rounded-xl bg-white border border-slate-200 p-2.5 space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-extrabold text-slate-900">{g.cls}</p>
                  <label className="flex items-center gap-1.5">
                    <UserCheck className="w-3.5 h-3.5 text-emerald-700" />
                    <span className="font-bold text-slate-600">Prof. principal :</span>
                    <select
                      value={team[g.cls]?.mainId || ''}
                      onChange={(e) => setMain(g.cls, e.target.value)}
                      className={`px-2 py-1 rounded-lg border text-xs font-bold bg-white ${g.noMain ? 'border-amber-400 text-amber-900' : 'border-slate-300 text-slate-900'}`}
                    >
                      <option value="">— À désigner —</option>
                      {candidates.map((u) => (
                        <option key={u.id} value={u.id}>{u.fullName}</option>
                      ))}
                    </select>
                  </label>
                </div>
                {!g.hasTeachers && <p className="text-[11px] font-semibold text-amber-800">⚠ Aucun enseignant n’a cette classe dans sa fiche.</p>}
                {g.missing.length > 0 ? (
                  <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1">
                    ⚠ Matières sans professeur : <b>{g.missing.join(', ')}</b>
                  </p>
                ) : (
                  g.hasTeachers && <p className="text-[11px] text-emerald-800">✓ Toutes les matières ont un professeur.</p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
