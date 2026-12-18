'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePathname, useRouter } from 'next/navigation';
import { ClipboardCheck } from 'lucide-react';
import { getLiveStudents } from '@/lib/data/live-store';
import { getGradesSubmission } from '@/lib/data/grades-submissions';
import { getTeacherScope, classAllowed, subjectAllowedIn, type TeacherScope } from '@/lib/data/teacher-scope';
import { cycleOfGrade } from '@/lib/data/school-structure';
import { closeMessageActive } from '@/components/grades/teacher-messages';

type Pending = { page: 'notes' | 'primaire'; cls: string; subject: string; term: string };

const filled = (v: unknown) => String(v ?? '').trim() !== '';

/** Notes saisies par cet enseignant mais pas encore clôturées (secondaire) ou validées (primaire). */
function findPending(slug: string, scope: TeacherScope): Pending[] {
  const out: Pending[] = [];
  const prefix = `schoolflow_grades_${slug}_`;
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i) || '';
    const m = key.startsWith(prefix) ? key.slice(prefix.length).match(/^([^_]+)_(.+)_(Trimestre_\d)$/) : null;
    if (!m) continue;
    const cls = m[1];
    const subject = m[2].replace(/_/g, ' ');
    const term = m[3].replace(/_/g, ' ');
    if (!classAllowed(scope, cls) || !subjectAllowedIn(scope, cls, subject)) continue;
    try {
      const rows = Object.values(JSON.parse(localStorage.getItem(key) || '{}')) as Record<string, unknown>[];
      const hasNote = rows.some((e) => e && Object.entries(e).some(([f, v]) => /^(int|dev|comp)/.test(f) && filled(v)));
      if (hasNote && !getGradesSubmission(slug, cls, subject, term as never)) out.push({ page: 'notes', cls, subject, term });
    } catch {}
  }
  try {
    const store = JSON.parse(localStorage.getItem(`schoolflow_primary_notes_v1_${slug === 'college-excellence' ? 'epc-manoi' : slug}`) || '{}') as Record<string, Record<string, string>>;
    const grades = new Map(getLiveStudents([], slug).map((s) => [s.id, s.grade]));
    const seen = new Set<string>();
    for (const [key, marks] of Object.entries(store)) {
      const [term, studentId, extra] = key.split('|');
      const cls = extra === undefined ? grades.get(studentId) : undefined;
      if (!cls || seen.has(`${term}|${cls}`) || !classAllowed(scope, cls)) continue;
      const cycle = cycleOfGrade(cls);
      if (cycle !== 'primaire' && cycle !== 'maternelle') continue;
      if (store[`val|${term}|${cls}`]?.v === '1' || store[`valt|${term}|${cls}|${scope.staffId}`]?.v === '1') continue;
      if (!Object.entries(marks).some(([f, v]) => !f.startsWith('_') && filled(v) && subjectAllowedIn(scope, cls, f))) continue;
      seen.add(`${term}|${cls}`);
      out.push({ page: 'primaire', cls, subject: '', term });
    }
  } catch {}
  return out;
}

/**
 * Fenêtre au milieu de l'écran : à l'ouverture de l'application et à l'arrivée sur le Pointage, l'enseignant
 * est invité à clôturer les notes qu'il a saisies.
 */
export function UnclosedNotesReminder({ schoolSlug }: { schoolSlug: string }) {
  const pathname = usePathname();
  const router = useRouter();
  const [list, setList] = useState<Pending[]>([]);
  const onPointage = pathname.endsWith('/pointage');

  useEffect(() => {
    try {
      const scope = getTeacherScope(schoolSlug);
      if (!scope) return;
      // Ancien rappel : plus rien ne s'affiche tant que la Direction n'a pas coché le message « Clôture des notes ».
      if (!closeMessageActive(schoolSlug)) return;
      const login = String(JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || '{}').loginTime || '');
      const seenKey = `sf_unclosed_seen_${schoolSlug}`;
      if (!onPointage && sessionStorage.getItem(seenKey) === login) return;
      const found = findPending(schoolSlug, scope);
      if (found.length === 0) return;
      sessionStorage.setItem(seenKey, login);
      setList(found);
    } catch {}
  }, [schoolSlug, onPointage]);

  if (list.length === 0 || typeof document === 'undefined') return null;

  const go = (p: Pending) => {
    sessionStorage.setItem('sf_goto_notes', JSON.stringify(p));
    setList([]);
    const target = `/${schoolSlug}/admin/${p.page}`;
    // Déjà sur la page : on la recharge pour ouvrir la bonne classe.
    if (pathname === target) window.location.reload();
    else router.push(target);
  };

  return createPortal(
    <div className="fixed inset-0 z-[600] bg-slate-900/70 p-4 flex items-center justify-center print:hidden" role="alertdialog" aria-modal="true" aria-label="Notes non clôturées">
      <div className="w-full max-w-sm max-h-[88dvh] flex flex-col rounded-3xl bg-white shadow-2xl overflow-hidden">
        <div className="p-4 text-center space-y-1 bg-amber-50 border-b border-amber-200">
          <ClipboardCheck className="w-8 h-8 mx-auto text-amber-600" />
          <p className="text-base font-extrabold text-slate-900 font-heading">Vous n’avez pas clôturé vos notes</p>
          <p className="text-xs text-slate-600">Vérifiez-les puis clôturez-les.</p>
        </div>
        <ul className="overflow-y-auto divide-y divide-slate-100">
          {list.map((p) => (
            <li key={`${p.page}|${p.cls}|${p.subject}|${p.term}`} className="flex items-center gap-3 p-3">
              <span className="flex-1 min-w-0 text-xs text-slate-800">
                <b className="block">{p.cls}{p.subject ? ` — ${p.subject}` : ''}</b>
                {p.term}
              </span>
              <button type="button" onClick={() => go(p)} className="shrink-0 px-3 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold cursor-pointer">
                Clôturer
              </button>
            </li>
          ))}
        </ul>
        <button type="button" onClick={() => setList([])} className="m-3 py-2.5 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer">
          Plus tard
        </button>
      </div>
    </div>,
    document.body
  );
}
