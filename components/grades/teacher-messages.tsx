'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { Megaphone } from 'lucide-react';
import {
  DATA_UPDATED_EVENT,
  TEACHER_MSG_DEFAULTS,
  getGradesPortalStatus,
  saveGradesPortalStatus,
  getLiveSchool,
  type TeacherMsgId,
} from '@/lib/data/live-store';
import { defaultSchool, mockSchools } from '@/lib/data/mock-data';
import { getTeacherScope } from '@/lib/data/teacher-scope';

const BUILT_IN: TeacherMsgId[] = ['entry', 'close'];

/** Identifiants des messages : les deux prévus d'abord, puis ceux ajoutés par la Direction (dans l'ordre de création). */
function messageIds(msgs: Record<string, unknown>): TeacherMsgId[] {
  const extra = Object.keys(msgs)
    .filter((k) => !BUILT_IN.includes(k))
    .sort();
  return [...BUILT_IN, ...extra];
}
const labelOf = (id: TeacherMsgId, msgs: Record<string, { label?: string }>) =>
  TEACHER_MSG_DEFAULTS[id]?.label || msgs[id]?.label || 'Message';

/** Messages actuellement cochés par la Direction (texte vide ignoré). */
function activeMessages(slug: string): { id: TeacherMsgId; label: string; text: string }[] {
  const msgs = getGradesPortalStatus(slug).teacherMsgs || {};
  return messageIds(msgs)
    .map((id) => ({
      id,
      label: labelOf(id, msgs),
      text: String(msgs[id]?.text ?? TEACHER_MSG_DEFAULTS[id]?.text ?? '').trim(),
      on: !!msgs[id]?.on,
    }))
    .filter((m) => m.on && m.text)
    .map(({ id, label, text }) => ({ id, label, text }));
}

/** Direction : cocher les messages affichés aux enseignants à chaque connexion. */
export function TeacherMessagesPanel({ schoolSlug }: { schoolSlug: string }) {
  const [msgs, setMsgs] = useState(() => getGradesPortalStatus(schoolSlug).teacherMsgs || {});
  useEffect(() => {
    const load = () => setMsgs(getGradesPortalStatus(schoolSlug).teacherMsgs || {});
    load();
    window.addEventListener(DATA_UPDATED_EVENT, load);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, load);
  }, [schoolSlug]);

  const persist = (next: typeof msgs) => {
    setMsgs(next);
    const cur = getGradesPortalStatus(schoolSlug);
    const school = getLiveSchool(schoolSlug, mockSchools[schoolSlug] || defaultSchool);
    saveGradesPortalStatus(schoolSlug, {
      ...cur,
      teacherMsgs: next,
      updatedBy: school.directorName || school.founderName || 'Direction des Études',
      updatedAt: new Date().toLocaleDateString('fr-FR'),
    });
  };
  const get = (id: TeacherMsgId) => ({ on: !!msgs[id]?.on, text: msgs[id]?.text ?? TEACHER_MSG_DEFAULTS[id]?.text ?? '' });
  const ids = messageIds(msgs);
  const addMessage = () => {
    const id = `m${Date.now()}`;
    persist({ ...msgs, [id]: { on: false, text: '', label: `Message ${ids.length - BUILT_IN.length + 1}` } });
  };
  const removeMessage = (id: TeacherMsgId) => {
    const next = { ...msgs };
    delete next[id];
    persist(next);
  };

  return (
    <details className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 group">
      <summary className="cursor-pointer flex items-center gap-2 font-extrabold text-slate-900">
        <Megaphone className="w-4 h-4 text-emerald-600" /> Messages aux enseignants (à chaque connexion)
        <span className="ml-auto text-[11px] font-bold text-slate-500">{ids.filter((i) => get(i).on).length} actif(s)</span>
      </summary>
      <div className="mt-2 space-y-2.5">
        <p className="text-[11px] text-slate-500">Chaque message coché s’affiche au milieu de l’écran de l’enseignant à sa connexion, l’un après l’autre. Décochez-le : il disparaît. Vous pouvez en ajouter autant que nécessaire.</p>
        {ids.map((id) => {
          const m = get(id);
          const custom = !BUILT_IN.includes(id);
          return (
            <div key={id} className="rounded-lg border border-slate-200 p-2 space-y-1.5">
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-2 font-bold text-slate-800 cursor-pointer flex-1 min-w-0">
                  <input type="checkbox" checked={m.on} onChange={(e) => persist({ ...msgs, [id]: { ...msgs[id], on: e.target.checked, text: m.text } })} className="w-4 h-4 accent-emerald-600" />
                  <span className="truncate">{labelOf(id, msgs)}</span>
                </label>
                {custom && (
                  <button type="button" onClick={() => removeMessage(id)} className="px-2 py-0.5 rounded-lg border border-rose-200 text-rose-700 bg-rose-50 text-[11px] font-bold cursor-pointer">
                    Supprimer
                  </button>
                )}
              </div>
              <textarea
                key={`${id}-${m.text}`}
                defaultValue={m.text}
                rows={2}
                placeholder={custom ? 'Écrivez votre message…' : ''}
                onBlur={(e) => e.target.value !== m.text && persist({ ...msgs, [id]: { ...msgs[id], on: m.on, text: e.target.value } })}
                className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 text-xs text-slate-800"
              />
            </div>
          );
        })}
        <button type="button" onClick={addMessage} className="px-3 py-1.5 rounded-lg border border-emerald-300 bg-emerald-50 text-emerald-800 text-xs font-bold cursor-pointer">
          + Ajouter un message
        </button>
      </div>
    </details>
  );
}

/** Vrai quand la Direction a coché le message « clôture » : l'ancien rappel des notes non clôturées n'a alors lieu d'être. */
export function closeMessageActive(slug: string): boolean {
  return !!getGradesPortalStatus(slug).teacherMsgs?.close?.on;
}

/** Direction (Fondateur, DGA, Directeur) : prévenue à la connexion des demandes de réouverture des notes du primaire. */
export function ReopenRequestsAlert({ schoolSlug }: { schoolSlug: string }) {
  const [count, setCount] = useState(0);
  const router = useRouter();

  useEffect(() => {
    const check = () => {
      try {
        const role = String(JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || '{}').roleId || '');
        if (!['fondateur', 'fondateur_adjoint', 'directeur'].includes(role)) return;
        const store = JSON.parse(localStorage.getItem(`schoolflow_primary_notes_v1_${schoolSlug === 'college-excellence' ? 'epc-manoi' : schoolSlug}`) || '{}') as Record<string, Record<string, string>>;
        const n = Object.entries(store).filter(([k, v]) => k.startsWith('vals|') && v?.v === '1' && v?.req === '1').length;
        if (n === 0) return;
        const login = String(JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || '{}').loginTime || '');
        const seenKey = `sf_reopen_seen_${schoolSlug}`;
        if (sessionStorage.getItem(seenKey) === `${login}|${n}`) return;
        sessionStorage.setItem(seenKey, `${login}|${n}`);
        setCount(n);
      } catch {}
    };
    const t = window.setTimeout(check, 3000);
    window.addEventListener(DATA_UPDATED_EVENT, check);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener(DATA_UPDATED_EVENT, check);
    };
  }, [schoolSlug]);

  if (count === 0 || typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[640] bg-slate-900/70 p-4 flex items-center justify-center print:hidden" role="alertdialog" aria-modal="true" aria-label="Demandes de réouverture">
      <div className="w-full max-w-sm rounded-3xl bg-white shadow-2xl overflow-hidden">
        <div className="p-4 text-center space-y-1 bg-amber-50 border-b border-amber-200">
          <Megaphone className="w-8 h-8 mx-auto text-amber-600" />
          <p className="text-base font-extrabold text-slate-900 font-heading">{count} demande(s) de réouverture</p>
          <p className="text-xs text-slate-600">Des enseignants demandent à modifier leurs notes du primaire.</p>
        </div>
        <div className="p-3 grid grid-cols-2 gap-2">
          <button type="button" onClick={() => setCount(0)} className="py-2.5 rounded-xl bg-slate-100 text-slate-700 text-sm font-bold cursor-pointer">Plus tard</button>
          <button
            type="button"
            onClick={() => {
              setCount(0);
              router.push(`/${schoolSlug}/admin/primaire`);
            }}
            className="py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-bold cursor-pointer"
          >
            Voir
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
}

/** Enseignants : fenêtre au milieu de l'écran à la connexion tant qu'un message est coché. */
export function TeacherLoginMessages({ schoolSlug }: { schoolSlug: string }) {
  const [list, setList] = useState<{ id: string; label: string; text: string }[]>([]);
  const [idx, setIdx] = useState(0);

  useEffect(() => {
    const check = () => {
      try {
        if (!getTeacherScope(schoolSlug)) return;
        const found = activeMessages(schoolSlug);
        const login = String(JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || '{}').loginTime || '');
        const sig = `${login}|${JSON.stringify(found)}`;
        const seenKey = `sf_tmsg_seen_${schoolSlug}`;
        if (found.length === 0) {
          setList([]);
          return;
        }
        if (sessionStorage.getItem(seenKey) === sig) return;
        sessionStorage.setItem(seenKey, sig);
        setIdx(0);
        setList(found);
      } catch {}
    };
    const t = window.setTimeout(check, 2500);
    window.addEventListener(DATA_UPDATED_EVENT, check);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener(DATA_UPDATED_EVENT, check);
    };
  }, [schoolSlug]);

  if (list.length === 0 || typeof document === 'undefined') return null;
  // Les messages s'affichent un par un : l'enseignant ferme le premier, le suivant apparaît, et ainsi de suite.
  const current = list[Math.min(idx, list.length - 1)];
  const last = idx >= list.length - 1;
  return createPortal(
    <div className="fixed inset-0 z-[650] bg-slate-900/70 p-4 flex items-center justify-center print:hidden" role="alertdialog" aria-modal="true" aria-label="Message de la Direction">
      <div className="w-full max-w-sm max-h-[88dvh] flex flex-col rounded-3xl bg-white shadow-2xl overflow-hidden">
        <div className="p-4 text-center space-y-1 bg-emerald-50 border-b border-emerald-200">
          <Megaphone className="w-8 h-8 mx-auto text-emerald-600" />
          <p className="text-base font-extrabold text-slate-900 font-heading">Message de la Direction</p>
          {list.length > 1 && <p className="text-[11px] font-bold text-emerald-700">{idx + 1} / {list.length}</p>}
        </div>
        <div className="overflow-y-auto p-4 space-y-0.5">
          <p className="text-[11px] font-bold uppercase text-emerald-700">{current.label}</p>
          <p className="text-sm text-slate-800 whitespace-pre-line break-words">{current.text}</p>
        </div>
        <button
          type="button"
          onClick={() => {
            if (last) {
              setList([]);
              setIdx(0);
            } else setIdx((n) => n + 1);
          }}
          className="m-3 py-2.5 rounded-xl bg-emerald-600 text-white text-sm font-bold cursor-pointer"
        >
          {last ? 'J’ai compris' : 'Suivant'}
        </button>
      </div>
    </div>,
    document.body
  );
}
