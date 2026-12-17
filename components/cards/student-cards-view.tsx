'use client';
import { ParentContact } from '@/components/ui/parent-contact';
import { FrenchDateInput } from '@/components/ui/french-date-input';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CreditCard, Printer, ScanLine, Search, Camera, CameraOff, MessageCircle, CheckCircle2, AlertTriangle, Users, X } from 'lucide-react';
import type { School, Student } from '@/lib/data/types';
import {
  DATA_UPDATED_EVENT,
  flushPendingPhotos,
  getLiveSchool,
  getLiveStaffUsers,
  getLiveStudents,
  getStudentDocumentRecord,
  getUnsentPhotoIds,
  saveStudentPhoto,
  updateRegisteredStudent,
} from '@/lib/data/live-store';
import { roleCanWrite } from '@/lib/auth/roles';
import { pullCloudKv } from '@/lib/data/cloud-kv';
import { currentStaffId, readPageOverrides } from '@/lib/data/page-access';
import {
  CARD_CSS,
  CARDS_PER_PAGE,
  frDate,
  hasRealBirthDate,
  parentPhone,
  parseQrPayload,
  printDocumentHtml,
  qrPayload,
  studentRowHtml,
  teacherPagesHtml,
  teacherQrPayload,
  teacherRowHtml,
  parseTeacherQr,
  TEACHER_CSS,
  type TeacherBadgeInfo,
  schoolContact,
  sheetsHtml,
  whatsappNumber,
} from '@/components/cards/card-design';

type ScanRecord = { at: string; by?: string; late?: boolean; notifiedAt?: string; exitAt?: string; exitBy?: string; exitReason?: string; exitNotifiedAt?: string };
type ScanMode = 'arrivee' | 'sortie' | 'motif';
/** Motifs de sortie : le parent reçoit un message prêt à l'emploi avec le motif. */
const EXIT_REASONS: { id: string; label: string; text: string }[] = [
  { id: 'fin_classes', label: 'Fin des cours', text: 'sorti(e) de l’école à la fin des cours' },
  { id: 'scolarite', label: 'Scolarité', text: 'renvoyé(e) à la maison pour un problème de scolarité (versement non à jour). Il/elle arrivera dans quelques minutes' },
  { id: 'malade', label: 'Malade', text: 'autorisé(e) à rentrer à la maison car il/elle est malade' },
  { id: 'retard', label: 'Retards', text: 'renvoyé(e) à la maison à cause de ses retards répétés. Il/elle arrivera dans quelques minutes' },
  { id: 'comportement', label: 'Comportement', text: 'renvoyé(e) à la maison à cause de son comportement. Il/elle arrivera dans quelques minutes' },
  { id: 'autre', label: 'Autre raison', text: 'sorti(e) de l’école' },
];
const MOTIF_REASONS = EXIT_REASONS.filter((r) => r.id !== 'fin_classes');
type ScanMap = Record<string, ScanRecord>;

const todayIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

async function makeQr(text: string): Promise<string> {
  const mod: any = await import('qrcode');
  const toDataURL = mod.toDataURL || mod.default?.toDataURL;
  return toDataURL(text, { errorCorrectionLevel: 'M', margin: 1, width: 360, color: { dark: '#0f172a', light: '#ffffff' } });
}

export function StudentCardsView({ initialStudents, school, schoolSlug }: { initialStudents: Student[]; school: School; schoolSlug: string }) {
  const slug = (schoolSlug === 'college-excellence' ? 'epc-manoi' : schoolSlug) || 'epc-manoi';
  const [tab, setTab] = useState<'cartes' | 'enseignants' | 'photos' | 'scan'>('cartes');
  const [students, setStudents] = useState<Student[]>(initialStudents);
  const [currentSchool, setCurrentSchool] = useState<School>(school);
  const [roleId, setRoleId] = useState('');

  useEffect(() => {
    const load = () => {
      setStudents(getLiveStudents(initialStudents, slug));
      setCurrentSchool(getLiveSchool(slug, school));
    };
    load();
    try {
      setRoleId(JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || '{}').roleId || '');
    } catch {}
    window.addEventListener(DATA_UPDATED_EVENT, load);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, load);
  }, [initialStudents, slug, school]);

  const sorted = useMemo(
    () => [...students].sort((a, b) => (a.grade || '').localeCompare(b.grade || '', 'fr') || (a.lastName || a.fullName).localeCompare(b.lastName || b.fullName, 'fr')),
    [students]
  );

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
            <CreditCard className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl lg:text-2xl font-extrabold text-slate-900 tracking-tight font-heading">Cartes scolaires & Scan</h1>
            <p className="text-xs text-slate-500">
              {sorted.length} élèves • une carte (recto + verso avec QR) est prête pour chaque élève inscrit
            </p>
          </div>
        </div>
        <div className="flex items-center bg-white p-0.5 rounded-xl border border-slate-200 shadow-2xs self-start">
          {(
            [
              ['cartes', 'Cartes', CreditCard],
              ['enseignants', 'Badges du personnel', Users],
              ['photos', 'Photos', Camera],
              ['scan', 'Scanner (arrivées & sorties)', ScanLine],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${
                tab === id ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'cartes' ? (
        <CardsTab students={sorted} school={currentSchool} slug={slug} canEdit={roleCanWrite(roleId, readPageOverrides(slug), currentStaffId(slug))} />
      ) : tab === 'enseignants' ? (
        <TeachersTab school={currentSchool} slug={slug} />
      ) : tab === 'photos' ? (
        <PhotosTab students={sorted} slug={slug} canEdit={roleCanWrite(roleId, readPageOverrides(slug), currentStaffId(slug))} />
      ) : (
        <ScanTab students={sorted} school={currentSchool} slug={slug} />
      )}
    </div>
  );
}

/* ═════════════════════════ ONGLET CARTES ═════════════════════════ */

function CardsTab({ students, school, slug, canEdit }: { students: Student[]; school: School; slug: string; canEdit: boolean }) {
  const [grade, setGrade] = useState('Toutes les classes');
  const [query, setQuery] = useState('');
  const [qrs, setQrs] = useState<Record<string, string>>({});
  const [showFix, setShowFix] = useState(false);
  const [printing, setPrinting] = useState(false);
  // Cartes cochées pour l'impression : seules celles-ci sortent (rangées l'une après l'autre sur la feuille A4).
  const [picked, setPicked] = useState<string[]>([]);
  const pickedSet = useMemo(() => new Set(picked), [picked]);
  const toPrint = useMemo(() => (picked.length ? students.filter((s) => pickedSet.has(s.id)) : []), [students, picked.length, pickedSet]);
  const togglePick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const grades = useMemo(() => ['Toutes les classes', ...Array.from(new Set(students.map((s) => s.grade).filter(Boolean)))], [students]);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return students.filter(
      (s) =>
        (grade === 'Toutes les classes' || s.grade === grade) &&
        (!q || s.fullName.toLowerCase().includes(q) || (s.studentNumber || '').toLowerCase().includes(q) || (s.matricule || '').toLowerCase().includes(q))
    );
  }, [students, grade, query]);

  const [page, setPage] = useState(0);
  const pageCount = Math.max(1, Math.ceil(list.length / CARDS_PER_PAGE));
  const curPage = Math.min(page, pageCount - 1);
  const preview = list.slice(curPage * CARDS_PER_PAGE, (curPage + 1) * CARDS_PER_PAGE);
  useEffect(() => setPage(0), [grade, query]);
  const missingPlace = list.filter((s) => !s.placeOfBirth).length;
  const missingBirth = list.filter((s) => !hasRealBirthDate(s)).length;
  const countByClass = (pred: (s: Student) => boolean) => {
    const m = new Map<string, number>();
    for (const s of list) if (pred(s)) m.set(s.grade || 'Sans classe', (m.get(s.grade || 'Sans classe') || 0) + 1);
    return Array.from(m.entries()).sort((a, b) => a[0].localeCompare(b[0], 'fr')).map(([g, n]) => `${g} (${n})`).join(', ');
  };

  const ensureQrs = useCallback(
    async (items: Student[]) => {
      const next: Record<string, string> = {};
      for (const s of items) {
        if (qrs[s.id]) continue;
        try {
          next[s.id] = await makeQr(qrPayload(slug, s.id));
        } catch {}
      }
      if (Object.keys(next).length) setQrs((prev) => ({ ...prev, ...next }));
      return { ...qrs, ...next };
    },
    [qrs, slug]
  );

  useEffect(() => {
    void ensureQrs(preview);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grade, query, students.length, curPage]);

  const handlePrint = async () => {
    const printList = picked.length ? toPrint : list;
    if (printList.length === 0) return;
    // La fenêtre s'ouvre tout de suite (clic de l'utilisateur) ; les QR sont préparés ensuite.
    const w = window.open('', '_blank');
    if (!w) {
      alert('Le navigateur a bloqué la fenêtre d’impression : autorisez les fenêtres pop-up pour ce site, puis réessayez.');
      return;
    }
    setPrinting(true);
    w.document.write('<p style="font-family:Arial;padding:20px">Préparation des cartes…</p>');
    try {
      const all = await ensureQrs(printList);
      const html = printDocumentHtml(sheetsHtml(printList, school, all), `Cartes scolaires — ${school.shortName || school.name}`);
      w.document.open();
      w.document.write(html.replace('<head>', `<head><base href="${location.origin}/">`));
      w.document.close();
      // Laisse les logos / photos se charger avant d'ouvrir l'impression.
      const imgs = Array.from(w.document.images);
      await Promise.race([
        Promise.all(imgs.map((im) => (im.complete ? Promise.resolve() : new Promise((r) => { im.onload = im.onerror = () => r(null); })))),
        new Promise((r) => setTimeout(r, 6000)),
      ]);
      w.focus();
      w.print();
    } catch {
      w.close();
      alert('Impossible de préparer les cartes. Réessayez.');
    } finally {
      setPrinting(false);
    }
  };

  // Message en haut de l'écran : l'enregistrement est TOUJOURS confirmé ou signalé en échec.
  const [saveMsg, setSaveMsg] = useState<{ kind: 'saving' | 'ok' | 'bad'; text: string } | null>(null);
  const saveTimer = useRef<number | null>(null);
  // Ce que la personne vient de saisir reste affiché tout de suite (même si la liste se rafraîchit entre-temps).
  const [typed, setTyped] = useState<Record<string, { dateOfBirth?: string; placeOfBirth?: string }>>({});
  const saveIdentity = (s: Student, patch: Partial<Student>) => {
    setTyped((t) => ({
      ...t,
      [s.id]: {
        ...t[s.id],
        ...(patch.dateOfBirth !== undefined ? { dateOfBirth: patch.dateOfBirth } : {}),
        ...(patch.placeOfBirth !== undefined ? { placeOfBirth: patch.placeOfBirth } : {}),
      },
    }));
    const updated: Student = { ...s, ...patch, updatedAt: new Date().toISOString() };
    const what = patch.dateOfBirth !== undefined ? 'La date de naissance' : 'Le lieu de naissance';
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    setSaveMsg({ kind: 'saving', text: `Enregistrement de ${s.fullName}…` });
    updateRegisteredStudent(updated, slug, {
      onResult: (r) => {
        if (r === 'ok') {
          // Contrôle de sécurité : si, quelques secondes plus tard, la fiche locale n'a pas gardé la valeur,
          // elle est réenregistrée une fois (la saisie ne se perd plus en silence).
          window.setTimeout(() => {
            try {
              const now = getLiveStudents([], slug).find((x) => x.id === s.id);
              const lost =
                (patch.dateOfBirth !== undefined && now && now.dateOfBirth !== patch.dateOfBirth) ||
                (patch.placeOfBirth !== undefined && now && (now.placeOfBirth || '') !== patch.placeOfBirth);
              if (now && lost) updateRegisteredStudent({ ...now, ...patch, updatedAt: new Date().toISOString() }, slug);
            } catch {}
          }, 2500);
          setSaveMsg({ kind: 'ok', text: `${what} de ${s.fullName} est enregistré(e) en base.` });
          saveTimer.current = window.setTimeout(() => setSaveMsg(null), 3500);
        } else if (r === 'pending') {
          setSaveMsg({ kind: 'bad', text: `${what} de ${s.fullName} n’a PAS encore été envoyé(e) (connexion). Il sera renvoyé automatiquement : ne fermez pas la page et vérifiez ensuite.` });
        } else {
          setSaveMsg({ kind: 'bad', text: `${what} de ${s.fullName} n’a PAS été enregistré(e). Ressaisissez-le(la) ; si le problème continue, rechargez la page.` });
        }
      },
    });
  };

  return (
    <div className="space-y-5">
      {saveMsg && (
        <div
          role="status"
          className={`fixed top-3 left-1/2 -translate-x-1/2 z-[2000] w-[calc(100%-24px)] max-w-lg px-4 py-3 rounded-2xl shadow-2xl border-2 text-xs sm:text-sm font-bold flex items-start gap-2 ${
            saveMsg.kind === 'ok'
              ? 'bg-emerald-600 text-white border-emerald-700'
              : saveMsg.kind === 'saving'
                ? 'bg-slate-900 text-white border-slate-700'
                : 'bg-rose-600 text-white border-rose-800'
          }`}
        >
          {saveMsg.kind === 'bad' ? <AlertTriangle className="w-5 h-5 shrink-0" /> : saveMsg.kind === 'ok' ? <CheckCircle2 className="w-5 h-5 shrink-0" /> : <span className="w-5 h-5 shrink-0 rounded-full border-2 border-white/40 border-t-white animate-spin" />}
          <span className="flex-1">{saveMsg.text}</span>
          {saveMsg.kind === 'bad' && (
            <button type="button" onClick={() => setSaveMsg(null)} aria-label="Fermer" className="cursor-pointer opacity-80 hover:opacity-100">
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}
      <div className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-200/80 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row gap-3 lg:items-center justify-between">
          <div className="flex flex-col sm:flex-row gap-2.5 flex-1">
            <div className="relative sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Nom, numéro ou matricule…"
                className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
              />
            </div>
            <select
              value={grade}
              onChange={(e) => setGrade(e.target.value)}
              className="px-3 py-2 text-xs font-medium rounded-xl bg-white border border-slate-200 text-slate-700 cursor-pointer"
            >
              {grades.map((g) => (
                <option key={g}>{g}</option>
              ))}
            </select>
          </div>
          <button
            type="button"
            onClick={handlePrint}
            disabled={printing || (picked.length ? toPrint.length === 0 : list.length === 0)}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 shadow-sm shadow-emerald-600/30 disabled:opacity-50 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            {printing ? 'Préparation…' : picked.length ? `Imprimer les ${picked.length} carte${picked.length > 1 ? 's' : ''} cochée${picked.length > 1 ? 's' : ''}` : `Imprimer ${list.length} carte${list.length > 1 ? 's' : ''} (A4, ${CARDS_PER_PAGE} par page)`}
          </button>
        </div>

        {(missingPlace > 0 || missingBirth > 0) && (
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-900 flex flex-col sm:flex-row sm:items-center gap-2 justify-between">
            <span className="flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 text-amber-600 mt-0.5" />
              <span className="space-y-1">
                <span className="block">Ces informations restent en pointillés sur la carte :</span>
                {missingPlace > 0 && (
                  <span className="block">
                    <b>{missingPlace} sans lieu de naissance</b> — {countByClass((s) => !s.placeOfBirth)}
                  </span>
                )}
                {missingBirth > 0 && (
                  <span className="block">
                    <b>{missingBirth} sans date de naissance réelle</b> — {countByClass((s) => !hasRealBirthDate(s))}
                  </span>
                )}
              </span>
            </span>
            <button type="button" onClick={() => setShowFix((v) => !v)} className="px-3 py-1.5 rounded-lg bg-amber-600 text-white font-bold cursor-pointer whitespace-nowrap">
              {showFix ? 'Masquer' : 'Compléter les fiches'}
            </button>
          </div>
        )}

        {showFix && (
          <div className="max-h-[420px] overflow-y-auto border border-slate-200 rounded-2xl">
            {!canEdit && <p className="p-3 text-xs text-slate-500">Seuls le Fondateur, le DGA, le Directeur et le Comptable peuvent modifier les fiches.</p>}
            <table className="w-full text-xs">
              <thead className="sticky top-0 bg-slate-50">
                <tr className="text-left text-[11px] uppercase tracking-wider text-slate-500">
                  <th className="py-2 px-3">Élève</th>
                  <th className="py-2 px-3">Classe</th>
                  <th className="py-2 px-3">Parent / contact</th>
                  <th className="py-2 px-3">Date de naissance</th>
                  <th className="py-2 px-3">Lieu de naissance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {list.map((s) => (
                  <tr key={s.id}>
                    <td className="py-2 px-3 font-bold text-slate-900">{s.fullName}</td>
                    <td className="py-2 px-3 text-slate-600">{s.grade}</td>
                    <td className="py-2 px-3">
                      <div className="min-w-[170px] space-y-1">
                        <p className="font-semibold text-slate-800 truncate">{s.guardianName || '—'}</p>
                        <ParentContact phone={s.guardianPhone} whatsapp={s.whatsappPhone} email={s.guardianEmail} name={s.guardianName} size="xs" />
                      </div>
                    </td>
                    <td className="py-2 px-3">
                      <div className="min-w-[150px]">
                        <FrenchDateInput
                          startYear={2014}
                          disabled={!canEdit}
                          value={typed[s.id]?.dateOfBirth ?? (hasRealBirthDate(s) ? s.dateOfBirth || '' : '')}
                          onChange={(v) => v && v !== (typed[s.id]?.dateOfBirth ?? (hasRealBirthDate(s) ? s.dateOfBirth : '')) && saveIdentity(s, { dateOfBirth: v })}
                        />
                      </div>
                    </td>
                    <td className="py-2 px-3">
                      <input
                        type="text"
                        disabled={!canEdit}
                        key={`${s.id}-${typed[s.id]?.placeOfBirth ?? s.placeOfBirth ?? ''}`}
                        defaultValue={typed[s.id]?.placeOfBirth ?? s.placeOfBirth ?? ''}
                        placeholder="Ville / village"
                        maxLength={60}
                        onBlur={(e) => e.target.value.trim() !== (typed[s.id]?.placeOfBirth ?? s.placeOfBirth ?? '') && saveIdentity(s, { placeOfBirth: e.target.value.trim() })}
                        className="w-full min-w-[150px] px-2 py-1 rounded-lg border border-slate-300 text-xs disabled:bg-slate-50"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-200/80 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold text-slate-900 font-heading">
            Aperçu — page {curPage + 1} / {pageCount} ({list.length} carte{list.length > 1 ? 's' : ''} au total)
          </h2>
          {pageCount > 1 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={curPage === 0}
                onClick={() => setPage(curPage - 1)}
                className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-200 bg-white text-slate-700 disabled:opacity-40"
              >
                ← Précédent
              </button>
              {Array.from({ length: pageCount }, (_, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => setPage(i)}
                  className={`w-8 h-8 rounded-lg text-xs font-bold border ${
                    i === curPage ? 'bg-emerald-700 border-emerald-700 text-white' : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  {i + 1}
                </button>
              ))}
              <button
                type="button"
                disabled={curPage >= pageCount - 1}
                onClick={() => setPage(curPage + 1)}
                className="px-3 py-1.5 rounded-lg text-xs font-bold border border-slate-200 bg-white text-slate-700 disabled:opacity-40"
              >
                Suivant →
              </button>
            </div>
          )}
        </div>
        {preview.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">Aucun élève ne correspond.</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
              <span className="px-2 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200">{picked.length} carte(s) cochée(s)</span>
              <button type="button" onClick={() => setPicked((p) => Array.from(new Set([...p, ...preview.map((s) => s.id)])))} className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 cursor-pointer">Cocher cette page</button>
              <button type="button" onClick={() => setPicked((p) => Array.from(new Set([...p, ...list.map((s) => s.id)])))} className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 cursor-pointer">Cocher toute la liste ({list.length})</button>
              <button type="button" disabled={!picked.length} onClick={() => setPicked([])} className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 cursor-pointer disabled:opacity-40">Tout décocher</button>
              <span className="text-slate-500 font-medium">Cochez les élèves à imprimer : leurs cartes sortent l’une après l’autre, sans trou sur la feuille. Aucune case cochée = toute la liste.</span>
            </div>
            <div className="overflow-x-auto bg-slate-100 rounded-2xl p-3">
              <style>{CARD_CSS}</style>
              <div style={{ minWidth: '190mm' }} className="space-y-1">
                {preview.map((s) => (
                  <label key={s.id} className={`flex items-center gap-2 rounded-xl p-1 cursor-pointer ${pickedSet.has(s.id) ? 'bg-emerald-100 ring-2 ring-emerald-500' : ''}`}>
                    <input type="checkbox" checked={pickedSet.has(s.id)} onChange={() => togglePick(s.id)} className="w-5 h-5 accent-emerald-600 shrink-0" aria-label={`Cocher ${s.fullName}`} />
                    <div className="flex-1 min-w-0" dangerouslySetInnerHTML={{ __html: studentRowHtml(s, school, qrs[s.id] || '') }} />
                  </label>
                ))}
              </div>
            </div>
          </>
        )}
        <p className="text-[11px] text-slate-500">
          Au moment d’imprimer, choisissez « Enregistrer en PDF » ou votre imprimante, format A4, marges « Aucune » ou « Par défaut », échelle 100 %.
        </p>
      </div>
    </div>
  );
}

/* ═════════════════════════ ONGLET BADGES ENSEIGNANTS ═════════════════════════ */

const teacherPhotosKey = (slug: string) => `schoolflow_teacher_photos_v1_${slug}`;
function readTeacherPhotos(slug: string): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(teacherPhotosKey(slug)) || '{}') || {};
  } catch {
    return {};
  }
}

/** Badges du personnel : par défaut tout compte de l'école en a un, sauf le Fondateur et le DGA ; la Direction ajoute ou retire des comptes. */
const staffBadgesKey = (slug: string) => `schoolflow_staff_badges_v1_${slug}`;
function readBadgeOverrides(slug: string): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(staffBadgesKey(slug)) || '{}') || {};
  } catch {
    return {};
  }
}
const NO_BADGE_BY_DEFAULT = ['fondateur', 'fondateur_adjoint'];
const NOT_STAFF = ['parent', 'eleve'];
function isBadgeIncluded(roleId: string, id: string, overrides: Record<string, boolean>): boolean {
  if (id in overrides) return !!overrides[id];
  return !NO_BADGE_BY_DEFAULT.includes(roleId);
}

type StaffBadgeInfo = TeacherBadgeInfo & { included: boolean };

function teacherInfos(slug: string): StaffBadgeInfo[] {
  try {
    const photos = readTeacherPhotos(slug);
    const overrides = readBadgeOverrides(slug);
    return getLiveStaffUsers(slug)
      .filter((u) => !NOT_STAFF.includes(u.roleId))
      .map((u) => ({
        roleId: u.roleId,
        roleLabel: u.role,
        included: isBadgeIncluded(u.roleId, u.id, overrides),
        id: u.id,
        fullName: u.fullName,
        subject: u.subjectOrGrade,
        classes: u.assignedClasses,
        address: u.address,
        phone: u.phone,
        avatar: photos[u.id] || undefined, // photo d'identité ajoutée ici (jamais celle de l'espace de connexion)
        matricule: u.matricule,
      }))
      .sort((a, b) => a.fullName.localeCompare(b.fullName, 'fr'));
  } catch {
    return [];
  }
}

function TeachersTab({ school, slug }: { school: School; slug: string }) {
  const [teachers, setTeachers] = useState<StaffBadgeInfo[]>([]);
  const [qrs, setQrs] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [printing, setPrinting] = useState(false);
  const [query, setQuery] = useState('');
  useEffect(() => {
    const load = () => setTeachers(teacherInfos(slug));
    load();
    window.addEventListener(DATA_UPDATED_EVENT, load);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, load);
  }, [slug]);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return teachers.filter((t) => t.included && (!q || t.fullName.toLowerCase().includes(q) || (t.subject || '').toLowerCase().includes(q) || (t.roleLabel || '').toLowerCase().includes(q)));
  }, [teachers, query]);
  const excluded = useMemo(() => teachers.filter((t) => !t.included), [teachers]);
  // Ajouter / retirer un compte de la liste des badges (la valeur par défaut dépend du poste).
  const setIncluded = (t: StaffBadgeInfo, value: boolean) => {
    const map = { ...readBadgeOverrides(slug), [t.id]: value };
    try {
      localStorage.setItem(staffBadgesKey(slug), JSON.stringify(map));
    } catch {}
    setTeachers(teacherInfos(slug));
    setPicked((p) => p.filter((x) => x !== t.id));
  };
  const pickedSet = useMemo(() => new Set(picked), [picked]);
  const toPrint = picked.length ? teachers.filter((t) => pickedSet.has(t.id)) : list;

  const ensureQrs = useCallback(
    async (items: TeacherBadgeInfo[]) => {
      const next: Record<string, string> = {};
      for (const t of items) {
        if (qrs[t.id]) continue;
        try {
          next[t.id] = await makeQr(teacherQrPayload(slug, t.id));
        } catch {}
      }
      if (Object.keys(next).length) setQrs((prev) => ({ ...prev, ...next }));
      return { ...qrs, ...next };
    },
    [qrs, slug]
  );
  useEffect(() => {
    void ensureQrs(list);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list]);

  const handlePrint = async () => {
    if (toPrint.length === 0) return;
    const w = window.open('', '_blank');
    if (!w) {
      alert('Le navigateur a bloqué la fenêtre d’impression : autorisez les fenêtres pop-up pour ce site, puis réessayez.');
      return;
    }
    setPrinting(true);
    w.document.write('<p style="font-family:Arial;padding:20px">Préparation des badges…</p>');
    try {
      const all = await ensureQrs(toPrint);
      const html = printDocumentHtml(teacherPagesHtml(toPrint, school, all).join(''), `Badges du personnel — ${school.shortName || school.name}`);
      w.document.open();
      w.document.write(html.replace('<head>', `<head><base href="${location.origin}/">`));
      w.document.close();
      const imgs = Array.from(w.document.images);
      await Promise.race([
        Promise.all(imgs.map((im) => (im.complete ? Promise.resolve() : new Promise((r) => { im.onload = im.onerror = () => r(null); })))),
        new Promise((r) => setTimeout(r, 6000)),
      ]);
      w.focus();
      w.print();
    } catch {
      w.close();
      alert('Impossible de préparer les badges. Réessayez.');
    } finally {
      setPrinting(false);
    }
  };

  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  // Photo d'identité : un clic sur l'icône ouvre la galerie (ou l'appareil photo) ; réduite puis gardée en base.
  const [photoMsg, setPhotoMsg] = useState('');
  const setTeacherPhoto = async (t: TeacherBadgeInfo, file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setPhotoMsg('Choisissez un fichier image (JPG, PNG ou WEBP).');
      return;
    }
    try {
      const small = await resizePhoto(file);
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Lecture impossible'));
        reader.readAsDataURL(small);
      });
      const map = { ...readTeacherPhotos(slug), [t.id]: dataUrl };
      localStorage.setItem(teacherPhotosKey(slug), JSON.stringify(map));
      setTeachers(teacherInfos(slug));
      setPhotoMsg(`Photo de ${t.fullName} enregistrée.`);
    } catch {
      setPhotoMsg('Impossible d’enregistrer cette photo. Essayez un autre fichier.');
    }
  };

  return (
    <div className="space-y-5">
      <div className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-200/80 shadow-xs space-y-3">
        <div className="flex flex-col lg:flex-row gap-3 lg:items-center justify-between">
          <div className="relative sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nom ou matière…" className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500" />
          </div>
          <button
            type="button"
            onClick={handlePrint}
            disabled={printing || toPrint.length === 0}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-indigo-700 to-indigo-500 hover:from-indigo-800 hover:to-indigo-600 shadow-sm disabled:opacity-50 cursor-pointer"
          >
            <Printer className="w-4 h-4" />
            {printing ? 'Préparation…' : picked.length ? `Imprimer les ${picked.length} badge(s) coché(s)` : `Imprimer ${list.length} badge(s)`}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
          <span className="px-2 py-1 rounded-lg bg-indigo-50 text-indigo-800 border border-indigo-200">{picked.length} badge(s) coché(s)</span>
          <button type="button" onClick={() => setPicked(list.map((t) => t.id))} className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 cursor-pointer">Tout cocher</button>
          <button type="button" disabled={!picked.length} onClick={() => setPicked([])} className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white text-slate-700 cursor-pointer disabled:opacity-40">Tout décocher</button>
          <span className="text-slate-500 font-medium">Badge indigo : en-tête de l’école, photo, matière, classes, domicile ; au verso, QR centré et numéros de l’école. Scanné, il affiche « Enseignant arrivé ».</span>
        </div>
        {photoMsg && <p className="text-xs font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-xl px-3 py-2">{photoMsg}</p>}
        {teachers.length === 0 && <p className="text-xs text-slate-500 py-6 text-center">Aucun compte du personnel : créez-les dans Administration &amp; Codes.</p>}
        {list.length > 0 && (
          <div className="overflow-x-auto bg-slate-100 rounded-2xl p-3">
            <style>{CARD_CSS + TEACHER_CSS}</style>
            <div style={{ minWidth: '190mm' }} className="space-y-1">
              {list.map((t) => (
                <div key={t.id} className={`flex items-center gap-2 rounded-xl p-1 ${pickedSet.has(t.id) ? 'bg-indigo-100 ring-2 ring-indigo-500' : ''}`}>
                  <input type="checkbox" checked={pickedSet.has(t.id)} onChange={() => toggle(t.id)} className="w-5 h-5 accent-indigo-600 shrink-0 cursor-pointer" aria-label={`Cocher ${t.fullName}`} />
                  <label
                    title={t.avatar ? 'Changer la photo' : 'Ajouter la photo'}
                    className="relative w-14 h-14 shrink-0 rounded-xl bg-white border-2 border-dashed border-indigo-300 hover:border-indigo-500 overflow-hidden flex items-center justify-center cursor-pointer"
                  >
                    {t.avatar ? <img src={t.avatar} alt="" className="w-full h-full object-cover" /> : <Camera className="w-6 h-6 text-indigo-500" />}
                    <span className="absolute bottom-0 inset-x-0 text-[8px] font-extrabold text-center text-white bg-indigo-600/90">{t.avatar ? 'Changer' : 'Photo'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        void setTeacherPhoto(t, e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <div className="flex-1 min-w-0" dangerouslySetInnerHTML={{ __html: teacherRowHtml(t, school, qrs[t.id] || '') }} />
                  <button type="button" onClick={() => setIncluded(t, false)} title="Retirer ce compte de la liste des badges" className="shrink-0 px-2 py-1 rounded-lg text-[10px] font-bold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 cursor-pointer">
                    Retirer
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
        {excluded.length > 0 && (
          <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3 space-y-2">
            <p className="text-[11px] font-extrabold text-slate-700">Comptes sans badge ({excluded.length}) : le Fondateur et le DGA n’en ont pas par défaut, vous pouvez leur en ajouter un.</p>
            <div className="flex flex-wrap gap-1.5">
              {excluded.map((t) => (
                <button key={t.id} type="button" onClick={() => setIncluded(t, true)} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-indigo-800 bg-white border border-indigo-200 hover:bg-indigo-50 cursor-pointer">
                  + {t.fullName} <span className="text-slate-500 font-medium">({t.roleLabel || t.roleId})</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
/* ═════════════════════════ ONGLET PHOTOS ═════════════════════════ */

/**
 * Réduit la photo (fichier de l'appareil ou photo déjà enregistrée) à 320 px max et ≈ 20 Ko : légère
 * pour le stockage, la synchronisation et la carte. L'orientation de l'appareil photo est respectée quand le
 * navigateur le permet (photos de téléphone), et un fond blanc remplace la transparence des PNG.
 */
async function resizePhoto(source: Blob): Promise<Blob> {
  let width = 0;
  let height = 0;
  let draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void = () => {};
  let release = () => {};
  if (typeof createImageBitmap === 'function') {
    try {
      const bmp = await createImageBitmap(source, { imageOrientation: 'from-image' } as any);
      width = bmp.width;
      height = bmp.height;
      draw = (ctx, w, h) => ctx.drawImage(bmp, 0, 0, w, h);
      release = () => bmp.close?.();
    } catch {
      width = 0;
    }
  }
  if (!width) {
    const url = URL.createObjectURL(source);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image illisible'));
      el.src = url;
    }).finally(() => URL.revokeObjectURL(url));
    width = img.naturalWidth || img.width;
    height = img.naturalHeight || img.height;
    draw = (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h);
  }
  if (!width || !height) throw new Error('Image illisible');
  if (!width || !height) throw new Error('Image illisible');
  // Compression progressive : on essaie des dimensions et des qualités de plus en plus basses
  // jusqu'à passer sous PHOTO_TARGET_BYTES (≈ 20 Ko, soit 10 à 20 fois moins qu'une photo brute).
  // WebP quand le navigateur le sait (20 à 30 % plus léger), sinon JPEG.
  let best: Blob | null = null;
  try {
    for (const side of PHOTO_SIDES) {
      const ratio = Math.min(1, side / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Image illisible');
      ctx.imageSmoothingQuality = 'high';
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      draw(ctx, canvas.width, canvas.height);
      for (const quality of PHOTO_QUALITIES) {
        let blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', quality));
        if (!blob || blob.type !== 'image/webp') blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
        if (!blob) continue;
        if (!best || blob.size < best.size) best = blob;
        if (blob.size <= PHOTO_TARGET_BYTES) return blob;
      }
    }
  } finally {
    release();
  }
  if (!best) throw new Error('Image illisible');
  return best;
}

/** Cible de poids d'une photo d'élève et paliers de réduction (voir resizePhoto). */
const PHOTO_TARGET_BYTES = 20 * 1024;
const PHOTO_SIDES = [320, 280, 240, 200];
const PHOTO_QUALITIES = [0.78, 0.64, 0.5];


function PhotosTab({ students, slug, canEdit }: { students: Student[]; slug: string; canEdit: boolean }) {
  const [grade, setGrade] = useState('Toutes les classes');
  const [query, setQuery] = useState('');
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [busyIds, setBusyIds] = useState<string[]>([]);
  const [failedIds, setFailedIds] = useState<string[]>([]);
  const [unsentIds, setUnsentIds] = useState<string[]>([]);
  const [optimizing, setOptimizing] = useState<{ done: number; total: number } | null>(null);
  const [msg, setMsg] = useState('');
  const grades = useMemo(() => ['Toutes les classes', ...Array.from(new Set(students.map((s) => s.grade).filter(Boolean)))], [students]);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    return students.filter(
      (s) =>
        (grade === 'Toutes les classes' || s.grade === grade) &&
        (!onlyMissing || !s.avatar) &&
        (!q || s.fullName.toLowerCase().includes(q) || (s.studentNumber || '').toLowerCase().includes(q) || (s.matricule || '').toLowerCase().includes(q))
    );
  }, [students, grade, query, onlyMissing]);
  const withPhoto = students.filter((s) => s.avatar).length;

  // Photos encore en attente d'envoi sur cet appareil (réseau coupé, refus du serveur…).
  useEffect(() => {
    const refresh = () => setUnsentIds(getUnsentPhotoIds(slug));
    refresh();
    window.addEventListener(DATA_UPDATED_EVENT, refresh);
    const timer = window.setInterval(() => {
      if (getUnsentPhotoIds(slug).length > 0) void flushPendingPhotos(slug).then(refresh);
    }, 15000);
    return () => {
      window.removeEventListener(DATA_UPDATED_EVENT, refresh);
      window.clearInterval(timer);
    };
  }, [slug]);

  const setBusy = (id: string, on: boolean) =>
    setBusyIds((prev) => (on ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id)));
  const setFailed = (id: string, on: boolean) =>
    setFailedIds((prev) => (on ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id)));

  /** Prépare, téléverse puis enregistre la photo ; false si une étape échoue (rien n'est perdu). */
  const storePhoto = async (s: Student, source: Blob): Promise<boolean> => {
    const small = await resizePhoto(source);
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Lecture impossible'));
      reader.readAsDataURL(small);
    });
    // La photo s'affiche IMMÉDIATEMENT (avant l'envoi) ; le téléversement, l'enregistrement et les
    // nouveaux essais se font ensuite en arrière-plan (voir saveStudentPhoto).
    return saveStudentPhoto(s, dataUrl, slug);
  };

  const pick = async (s: Student, file?: File | null) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setMsg('Choisissez un fichier image (JPG, PNG ou WEBP).');
      return;
    }
    setBusy(s.id, true);
    setFailed(s.id, false);
    setMsg(`Photo de ${s.fullName} affichée — envoi au serveur en cours…`);
    try {
      const ok = await storePhoto(s, file);
      setMsg(
        ok
          ? `Photo de ${s.fullName} enregistrée sur le serveur : elle apparaît sur tous les appareils.`
          : `La photo de ${s.fullName} est gardée sur cet appareil et sera renvoyée automatiquement dès que la connexion le permet.`
      );
    } catch {
      setFailed(s.id, true);
      setMsg('Impossible de lire cette photo. Essayez un autre fichier.');
    } finally {
      setBusy(s.id, false);
      setUnsentIds(getUnsentPhotoIds(slug));
    }
  };

  const retryUnsent = async () => {
    setMsg('Nouvel envoi des photos en attente…');
    const ok = await flushPendingPhotos(slug);
    setUnsentIds(getUnsentPhotoIds(slug));
    setMsg(ok ? 'Toutes les photos sont enregistrées sur le serveur.' : 'Certaines photos n’ont toujours pas pu être envoyées. Vérifiez la connexion.');
  };

  // Anciennes photos stockées en texte lourd dans la fiche : converties en images légères sur le serveur.
  const heavyPhotos = useMemo(() => students.filter((s) => s.avatar && s.avatar.startsWith('data:') && /^[0-9a-f-]{36}$/i.test(s.id)), [students]);
  const optimizeAll = async () => {
    const todo = heavyPhotos;
    setOptimizing({ done: 0, total: todo.length });
    let failed = 0;
    for (let i = 0; i < todo.length; i++) {
      try {
        const blob = await (await fetch(todo[i].avatar!)).blob();
        if (!(await storePhoto(todo[i], blob))) failed++;
      } catch {
        failed++;
      }
      setOptimizing({ done: i + 1, total: todo.length });
    }
    setOptimizing(null);
    setUnsentIds(getUnsentPhotoIds(slug));
    setMsg(failed === 0 ? `${todo.length} photo(s) optimisées.` : `${todo.length - failed} photo(s) optimisées, ${failed} à reprendre (bouton « Optimiser » de nouveau).`);
  };

  return (
    <div className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-200/80 shadow-xs space-y-4">
      <div className="flex flex-col lg:flex-row gap-3 lg:items-center justify-between">
        <div className="flex flex-col sm:flex-row gap-2.5 flex-1">
          <div className="relative sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Nom, numéro ou matricule…" className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500" />
          </div>
          <select value={grade} onChange={(e) => setGrade(e.target.value)} className="px-3 py-2 text-xs font-medium rounded-xl bg-white border border-slate-200 text-slate-700 cursor-pointer">
            {grades.map((g) => (
              <option key={g}>{g}</option>
            ))}
          </select>
          <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-700 cursor-pointer">
            <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} className="w-4 h-4 accent-emerald-600" />
            Sans photo seulement
          </label>
        </div>
        <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold self-start">
          {withPhoto} / {students.length} photos
        </span>
      </div>
      {!canEdit && <p className="text-xs text-slate-500">Seuls le Fondateur, le DGA, le Directeur et le Comptable peuvent ajouter des photos.</p>}
      {msg && <p className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-800">{msg}</p>}
      {canEdit && unsentIds.length > 0 && (
        <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900 flex flex-wrap items-center gap-2">
          <span>{unsentIds.length} photo(s) sont gardées sur cet appareil mais pas encore enregistrées sur le serveur.</span>
          <button type="button" onClick={() => void retryUnsent()} className="px-2.5 py-1 rounded-lg bg-amber-600 text-white font-bold cursor-pointer hover:bg-amber-700">
            Renvoyer maintenant
          </button>
        </div>
      )}
      {canEdit && heavyPhotos.length > 0 && (
        <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-700 flex flex-wrap items-center gap-2">
          <span>
            {heavyPhotos.length} ancienne(s) photo(s) sont en format lourd (lent à charger, parfois absentes sur les autres appareils).
          </span>
          <button
            type="button"
            disabled={!!optimizing}
            onClick={() => void optimizeAll()}
            className="px-2.5 py-1 rounded-lg bg-slate-800 text-white font-bold cursor-pointer hover:bg-slate-900 disabled:opacity-50"
          >
            {optimizing ? `Optimisation ${optimizing.done} / ${optimizing.total}…` : 'Optimiser'}
          </button>
        </div>
      )}
      {list.length === 0 ? (
        <p className="text-xs text-slate-500 py-6 text-center">Aucun élève ne correspond.</p>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-6 gap-3">
          {list.map((s) => (
            <div key={s.id} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-2.5 flex flex-col items-center gap-2 text-center">
              <div className="w-full aspect-[3/4] rounded-xl overflow-hidden bg-white border border-slate-200 flex items-center justify-center text-slate-300 text-2xl font-extrabold">
                {s.avatar ? (
                  <img
                    src={s.avatar}
                    alt={s.fullName}
                    loading="lazy"
                    decoding="async"
                    className="w-full h-full object-cover"
                    onError={(e) => {
                      // Photo illisible : on cache l'image cassée, les initiales restent visibles derrière.
                      (e.currentTarget as HTMLImageElement).style.visibility = 'hidden';
                    }}
                  />
                ) : (
                  (s.firstName || '?')[0]
                )}
              </div>
              <p className="text-[11px] font-bold text-slate-900 leading-tight break-words">{s.fullName}</p>
              <p className="text-[10px] text-slate-500">{s.grade}</p>
              {s.avatar && unsentIds.includes(s.id) && <p className="text-[10px] font-bold text-amber-700">Pas encore sur le serveur</p>}
              {failedIds.includes(s.id) && !s.avatar && <p className="text-[10px] font-bold text-red-600">Envoi échoué</p>}
              {canEdit && (
                <label className={`w-full inline-flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-[11px] font-bold text-white cursor-pointer ${failedIds.includes(s.id) ? 'bg-red-600 hover:bg-red-700' : s.avatar ? 'bg-slate-700 hover:bg-slate-800' : 'bg-emerald-600 hover:bg-emerald-700'} ${busyIds.includes(s.id) ? 'opacity-50 pointer-events-none' : ''}`}>
                  <Camera className="w-3.5 h-3.5" />
                  {busyIds.includes(s.id) ? 'Envoi…' : failedIds.includes(s.id) ? 'Réessayer' : s.avatar ? 'Changer la photo' : 'Ajouter la photo'}
                  <input type="file" accept="image/*" className="hidden" onChange={(e) => { void pick(s, e.target.files?.[0]); e.target.value = ''; }} />
                </label>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ═════════════════════════ ONGLET SCAN ═════════════════════════ */

type TeacherScanMap = Record<string, { at: string; by?: string }>;
const money = (n: number) => `${Math.round(n).toLocaleString('fr-FR')} F`;

function ScanTab({ students, school, slug }: { students: Student[]; school: School; slug: string }) {
  const scansKey = `schoolflow_arrival_scans_v1_${slug}`;
  const teacherKey = `schoolflow_teacher_scans_v1_${slug}`;
  const [scans, setScans] = useState<ScanMap>({});
  const [tScans, setTScans] = useState<TeacherScanMap>({});
  const [active, setActive] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  // Arrivée (par défaut), motif de sortie ou sortie : le même scanner enregistre les entrées et les sorties.
  const [mode, setMode] = useState<ScanMode>('arrivee');
  const modeRef = useRef<ScanMode>('arrivee');
  modeRef.current = mode;
  const [manual, setManual] = useState('');
  // Fiche plein écran de l'élève (ou de l'enseignant) scanné : la caméra est ARRÊTÉE pendant ce temps.
  const [pending, setPending] = useState<Student | null>(null);
  const [pendingTeacher, setPendingTeacher] = useState<TeacherBadgeInfo | null>(null);
  const [status, setStatus] = useState<'present' | 'retard' | null>(null);
  const [openedAt, setOpenedAt] = useState('');
  const [exitReason, setExitReason] = useState('scolarite');
  const [viewDay, setViewDay] = useState(todayIso());
  const resumeRef = useRef(false);
  const sessionScans = useRef<ScanMap>({});
  const sessionTScans = useRef<TeacherScanMap>({});
  const docsOf = (s: Student) => {
    try {
      return getStudentDocumentRecord(s.id, slug);
    } catch {
      return null;
    }
  };
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const lastRef = useRef<{ text: string; t: number }>({ text: '', t: 0 });
  const studentsRef = useRef(students);
  studentsRef.current = students;

  const readScans = useCallback((): ScanMap => {
    try {
      return JSON.parse(localStorage.getItem(scansKey) || '{}') || {};
    } catch {
      return {};
    }
  }, [scansKey]);
  const readTeacherScans = useCallback((): TeacherScanMap => {
    try {
      return JSON.parse(localStorage.getItem(teacherKey) || '{}') || {};
    } catch {
      return {};
    }
  }, [teacherKey]);

  useEffect(() => {
    const reload = () => {
      // Garde-fou : un scan enregistré sur CET appareil ne disparaît jamais de l'écran (même si une
      // lecture de la base arrive à contretemps) ; on le réécrit, il repart alors en base.
      let stored = readScans();
      const lost = Object.entries(sessionScans.current).filter(([k, v]) => !stored[k] || (v.exitAt && !stored[k].exitAt));
      if (lost.length) {
        stored = { ...stored, ...Object.fromEntries(lost) };
        try {
          localStorage.setItem(scansKey, JSON.stringify(stored));
        } catch {}
      }
      setScans(stored);
      let tStored = readTeacherScans();
      const tLost = Object.entries(sessionTScans.current).filter(([k]) => !tStored[k]);
      if (tLost.length) {
        tStored = { ...tStored, ...Object.fromEntries(tLost) };
        try {
          localStorage.setItem(teacherKey, JSON.stringify(tStored));
        } catch {}
      }
      setTScans(tStored);
    };
    reload();
    window.addEventListener(DATA_UPDATED_EVENT, reload);
    // EN DIRECT : tant que cet écran est ouvert, on relit la base toutes les 4 s (au lieu de 15 s) pour
    // que les scans faits sur les autres téléphones fassent monter le nombre de présents ici aussi.
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void pullCloudKv();
    }, 4000);
    return () => {
      window.removeEventListener(DATA_UPDATED_EVENT, reload);
      window.clearInterval(timer);
    };
  }, [readScans, readTeacherScans, scansKey, teacherKey]);

  const day = todayIso();
  const rec = (id: string, d = viewDay) => scans[`${d}_${id}`];
  const mine = (id: string) => scans[`${todayIso()}_${id}`];
  const presentList = students.filter((s) => rec(s.id));
  const lateList = presentList.filter((s) => rec(s.id)?.late);
  const exitList = presentList.filter((s) => rec(s.id)?.exitAt);
  const absentees = students.filter((s) => !rec(s.id));
  const teachersAll = useMemo(() => teacherInfos(slug), [slug, tScans]);
  const teachersIn = teachersAll.filter((t) => tScans[`${viewDay}_${t.id}`]);

  const sessionName = () => {
    try {
      const s = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || '{}');
      return s.fullName || s.name || s.roleId || '';
    } catch {
      return '';
    }
  };

  const flash = (text: string) => {
    setToast(text);
    window.setTimeout(() => setToast(''), 3500);
  };

  const stop = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setActive(false);
  }, []);
  useEffect(() => stop, [stop]);

  /** Ouvre la fiche plein écran : la caméra s'arrête (elle reprend à la fermeture si elle tournait). */
  const openStudent = useCallback(
    (s: Student) => {
      resumeRef.current = resumeRef.current || !!streamRef.current;
      stop();
      setError('');
      setStatus(null);
      setOpenedAt(new Date().toISOString());
      setPendingTeacher(null);
      setPending(s);
      // Relit la base : l'arrivée a pu être scannée sur un autre téléphone.
      void pullCloudKv(true);
    },
    [stop]
  );
  const openTeacher = useCallback(
    (t: TeacherBadgeInfo) => {
      resumeRef.current = resumeRef.current || !!streamRef.current;
      stop();
      setError('');
      setOpenedAt(new Date().toISOString());
      setPending(null);
      setPendingTeacher(t);
    },
    [stop]
  );

  const start = useCallback(async () => {
    setError('');
    try {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error('La caméra n’est pas disponible sur cet appareil / ce navigateur (ouvrez le site en HTTPS dans Chrome).');
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false });
      streamRef.current = stream;
      setActive(true);
      const video = videoRef.current!;
      video.srcObject = stream;
      video.setAttribute('playsinline', 'true');
      await video.play();

      const Detector = (window as any).BarcodeDetector;
      const detector = Detector ? new Detector({ formats: ['qr_code'] }) : null;
      let jsQR: any = null;
      if (!detector) jsQR = (await import('jsqr')).default;
      const canvas = document.createElement('canvas');
      const ctx = canvas.getContext('2d', { willReadFrequently: true } as any) as CanvasRenderingContext2D | null;
      const loop = async () => {
        if (streamRef.current !== stream) return;
        try {
          if (video.readyState >= 2) {
            if (detector) {
              const found = await detector.detect(video);
              if (found?.[0]?.rawValue) handleTextRef.current(found[0].rawValue);
            } else if (ctx && video.videoWidth) {
              canvas.width = video.videoWidth;
              canvas.height = video.videoHeight;
              ctx.drawImage(video, 0, 0);
              const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
              const code = jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' });
              if (code?.data) handleTextRef.current(code.data);
            }
          }
        } catch {}
        if (streamRef.current === stream) setTimeout(loop, 200);
      };
      loop();
    } catch (e: any) {
      stop();
      setError(
        e?.name === 'NotAllowedError'
          ? 'Caméra refusée. Touchez le cadenas à gauche de l’adresse → Autorisations → Caméra → Autoriser, puis réessayez.'
          : e?.message || 'Impossible d’ouvrir la caméra.'
      );
    }
  }, [stop]);

  const handleText = (text: string) => {
    const now = Date.now();
    if (lastRef.current.text === text && now - lastRef.current.t < 2500) return;
    lastRef.current = { text, t: now };
    const tq = parseTeacherQr(text);
    if (tq) {
      const t = teacherInfos(slug).find((x) => x.id === tq.staffId);
      if (!t) {
        setError('Enseignant introuvable : le badge est peut-être d’une autre école ou d’une personne supprimée.');
        return;
      }
      openTeacher(t);
      return;
    }
    const parsed = parseQrPayload(text);
    if (!parsed) {
      setError('Ce QR code n’est pas une carte ou un badge SchoolFlow.');
      return;
    }
    const student = studentsRef.current.find((s) => s.id === parsed.studentId);
    if (!student) {
      setError('Élève introuvable : la carte est peut-être d’une autre école ou d’un élève supprimé.');
      return;
    }
    openStudent(student);
  };
  const handleTextRef = useRef(handleText);
  handleTextRef.current = handleText;

  /** Ferme la fiche plein écran puis relance la caméra si elle tournait avant le scan. */
  const closeSheet = () => {
    setPending(null);
    setPendingTeacher(null);
    setStatus(null);
    if (resumeRef.current) {
      resumeRef.current = false;
      void start();
    }
  };

  /** « OK » : enregistre l'heure (présent ou retard) ; AUCUN message n'est envoyé sur le champ. */
  const saveArrival = (s: Student) => {
    if (!status) return;
    const fresh = readScans();
    const key = `${todayIso()}_${s.id}`;
    if (!fresh[key]) {
      const r: ScanRecord = { at: openedAt || new Date().toISOString(), by: sessionName(), ...(status === 'retard' ? { late: true } : {}) };
      const next = { ...fresh, [key]: r };
      sessionScans.current[key] = r;
      try {
        localStorage.setItem(scansKey, JSON.stringify(next));
      } catch {}
      setScans(next);
      flash(`${s.fullName} : ${status === 'retard' ? 'retard' : 'présent(e)'} à ${hhmm(r.at)} enregistré.`);
    }
    closeSheet();
  };

  const saveExit = (s: Student, reason: string) => {
    const fresh = readScans();
    const key = `${todayIso()}_${s.id}`;
    // Arrivée introuvable : la sortie est tout de même enregistrée (marquée « sans arrivée »).
    const existing = fresh[key] || { at: openedAt || new Date().toISOString(), by: sessionName(), noArrival: true };
    if (existing.exitAt) return;
    const next = { ...fresh, [key]: { ...existing, exitAt: openedAt || new Date().toISOString(), exitBy: sessionName(), exitReason: reason } };
    sessionScans.current[key] = next[key];
    try {
      localStorage.setItem(scansKey, JSON.stringify(next));
    } catch {}
    setScans(next);
    flash(`Sortie de ${s.fullName} enregistrée.`);
    closeSheet();
  };

  const saveTeacher = (t: TeacherBadgeInfo) => {
    const fresh = readTeacherScans();
    const key = `${todayIso()}_${t.id}`;
    if (!fresh[key]) {
      const next = { ...fresh, [key]: { at: openedAt || new Date().toISOString(), by: sessionName() } };
      sessionTScans.current[key] = next[key];
      try {
        localStorage.setItem(teacherKey, JSON.stringify(next));
      } catch {}
      setTScans(next);
      flash(`Enseignant arrivé : ${t.fullName} (${hhmm(next[key].at)}).`);
    }
    closeSheet();
  };

  const manualMatches = useMemo((): { kind: 'e' | 't'; s?: Student; t?: TeacherBadgeInfo }[] => {
    const q = manual.trim().toLowerCase();
    if (q.length < 2) return [];
    return [
      ...students.filter((s) => s.fullName.toLowerCase().includes(q) || (s.studentNumber || '').toLowerCase() === q || (s.matricule || '').toLowerCase() === q).slice(0, 6).map((s) => ({ kind: 'e' as const, s })),
      ...teachersAll.filter((t) => t.fullName.toLowerCase().includes(q)).slice(0, 3).map((t) => ({ kind: 't' as const, t })),
    ];
  }, [manual, students, teachersAll]);

  /* Textes des messages (envoyés APRÈS, depuis le résumé du jour). */
  const greet = (s: Student) => `Bonjour ${s.guardianName ? `Cher parent (${s.guardianName})` : 'Cher parent'},\n\n`;
  const sign = () => `${school.name}${schoolContact(school) ? ` — ${schoolContact(school)}` : ''}`;
  const dayLabel = frDate(viewDay);
  const lateText = (s: Student) => `${greet(s)}Votre enfant ${s.fullName} (${s.grade}) est arrivé(e) en retard à l'école ce ${dayLabel} à ${hhmm(rec(s.id)!.at)}.\n\nMerci de veiller à sa ponctualité.\n${sign()}`;
  const absentText = (s: Student) => `${greet(s)}Nous vous informons que votre enfant ${s.fullName} (${s.grade}) n'est pas arrivé(e) à l'école ce ${dayLabel}.\n\nMerci de nous en indiquer la raison${schoolContact(school) ? ` au ${schoolContact(school)}` : ''}.\n${school.name}`;
  const exitText = (s: Student) => {
    const r = rec(s.id)!;
    const why = EXIT_REASONS.find((x) => x.id === r.exitReason) || EXIT_REASONS[EXIT_REASONS.length - 1];
    return `${greet(s)}Votre enfant ${s.fullName} (${s.grade}) a été ${why.text}. Heure de sortie : ${hhmm(r.exitAt!)} ce ${dayLabel}.\n\n${sign()}`;
  };

  /** Ligne de liste : nom à gauche (largeur fixe), boutons à droite, toujours alignés d'une ligne à l'autre. */
  const Row = ({ s, info, text, subject }: { s: Student; info?: string; text: string; subject: string }) => (
    <div className="py-2 grid grid-cols-1 sm:grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-1.5 items-center">
      <div className="min-w-0">
        <p className="text-xs font-bold text-slate-900 truncate" title={s.fullName}>{s.fullName}</p>
        <p className="text-[11px] text-slate-500 truncate">
          {s.grade}
          {info ? ` • ${info}` : ''}
        </p>
      </div>
      <ParentContact phone={s.guardianPhone} whatsapp={s.whatsappPhone} email={s.guardianEmail} name={s.guardianName} full message={text} subject={subject} showNumber={false} size="xs" />
    </div>
  );

  const [section, setSection] = useState<'absents' | 'retards' | 'sorties' | 'presents'>('absents');
  const sectionList = section === 'absents' ? absentees : section === 'retards' ? lateList : section === 'sorties' ? exitList : presentList;

  // Fiche de l'élève (plein écran)
  const sheetStudent = pending;
  const sheet = sheetStudent
    ? (() => {
        const s = sheetStudent;
        const d = docsOf(s);
        const total = Number((s as any).tuitionAmount) || 0;
        const paid = Number((s as any).paidAmount) || 0;
        const left = Number((s as any).balanceRemaining ?? Math.max(0, total - paid)) || 0;
        const already = mine(s.id);
        const chip = (ok: boolean, label: string) => (
          <span key={label} className={`px-2.5 py-1.5 rounded-xl text-xs font-bold border ${ok ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
            {ok ? '✔' : '✘'} {label}
          </span>
        );
        return (
          <div className="fixed inset-0 z-[150] bg-white overflow-y-auto">
            <div className="min-h-full max-w-2xl mx-auto p-4 sm:p-6 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <span className={`px-3 py-1.5 rounded-xl text-xs font-extrabold text-white ${mode === 'arrivee' ? 'bg-emerald-600' : mode === 'motif' ? 'bg-rose-600' : 'bg-indigo-600'}`}>
                  {mode === 'arrivee' ? 'ARRIVÉE' : mode === 'motif' ? 'SORTIE AVEC MOTIF' : 'SORTIE'} • {hhmm(openedAt || new Date().toISOString())}
                </span>
                <button type="button" onClick={closeSheet} className="px-3 py-1.5 rounded-xl text-xs font-extrabold bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer inline-flex items-center gap-1.5">
                  <X className="w-4 h-4" /> Fermer
                </button>
              </div>

              <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5">
                <div className="w-40 h-52 sm:w-44 sm:h-56 rounded-3xl overflow-hidden bg-slate-100 border-2 border-slate-200 flex items-center justify-center text-slate-500 text-6xl font-extrabold shrink-0">
                  {s.avatar ? <img src={s.avatar} alt="" className="w-full h-full object-cover" /> : (s.firstName || '?')[0]}
                </div>
                <div className="min-w-0 text-center sm:text-left space-y-1.5">
                  <p className="text-2xl sm:text-3xl font-black text-slate-900 leading-tight break-words">{s.fullName}</p>
                  <p className="text-lg sm:text-xl text-slate-700">Classe : <b>{s.grade}</b></p>
                  <p className="text-base text-slate-700">N° <b>{s.studentNumber || '—'}</b> • Mat. <b>{s.matricule || '—'}</b></p>
                  <p className="text-base text-slate-700">Parent : <b>{s.guardianName || '—'}</b></p>
                  <p className="text-base text-slate-700 font-mono">{parentPhone(s) || 'aucun numéro'}</p>
                </div>
              </div>

              <div className="rounded-3xl border-2 border-slate-200 bg-slate-50 p-4 space-y-3">
                <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500">Scolarité de l’année</p>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-2xl bg-white border border-slate-200 p-2.5">
                    <p className="text-[11px] font-bold text-slate-500">Scolarité</p>
                    <p className="text-lg sm:text-2xl font-black text-slate-900 leading-tight">{money(total)}</p>
                  </div>
                  <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-2.5">
                    <p className="text-[11px] font-bold text-emerald-700">Déjà versé</p>
                    <p className="text-lg sm:text-2xl font-black text-emerald-800 leading-tight">{money(paid)}</p>
                  </div>
                  <div className={`rounded-2xl border p-2.5 ${left > 0 ? 'bg-rose-50 border-rose-300' : 'bg-emerald-50 border-emerald-200'}`}>
                    <p className={`text-[11px] font-bold ${left > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>Reste à payer</p>
                    <p className={`text-lg sm:text-2xl font-black leading-tight ${left > 0 ? 'text-rose-700' : 'text-emerald-800'}`}>{left > 0 ? money(left) : 'Soldée ✔'}</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {d && chip(d.hasBirthCertificate, 'Extrait de naissance')}
                  {d && chip(d.hasReportCard, 'Bulletin précédent')}
                  {d && chip(d.hasRegistrationForm, 'Fiche d’inscription')}
                  {d && d.otherDocs.map((o) => chip(true, o.title))}
                </div>
              </div>

              {mode === 'arrivee' ? (
                already ? (
                  <p className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-sm font-bold text-amber-800">
                    Déjà pointé à {hhmm(already.at)} aujourd’hui{already.late ? ' (en retard)' : ''}.
                  </p>
                ) : (
                  <div className="grid grid-cols-2 gap-3">
                    <button type="button" onClick={() => setStatus('present')} className={`py-5 rounded-2xl text-lg font-black border-4 cursor-pointer ${status === 'present' ? 'bg-emerald-600 text-white border-emerald-800' : 'bg-white text-emerald-700 border-emerald-300'}`}>
                      Présent
                    </button>
                    <button type="button" onClick={() => setStatus('retard')} className={`py-5 rounded-2xl text-lg font-black border-4 cursor-pointer ${status === 'retard' ? 'bg-amber-500 text-white border-amber-700' : 'bg-white text-amber-700 border-amber-300'}`}>
                      En retard
                    </button>
                  </div>
                )
              ) : mode === 'motif' ? (
                <div className="space-y-2">
                  <p className="text-xs font-extrabold uppercase tracking-wider text-slate-500">Motif de la sortie</p>
                  <div className="grid grid-cols-2 gap-2">
                    {MOTIF_REASONS.map((r) => (
                      <button key={r.id} type="button" onClick={() => setExitReason(r.id)} className={`py-3 rounded-2xl text-sm font-extrabold border-2 cursor-pointer ${exitReason === r.id ? 'bg-indigo-600 text-white border-indigo-600' : 'bg-white text-slate-600 border-slate-200'}`}>
                        {r.label}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {mode !== 'arrivee' && !already && <p className="p-3 rounded-2xl bg-rose-50 border border-rose-200 text-sm font-semibold text-rose-700">Aucune arrivée trouvée aujourd’hui pour cet élève. Vous pouvez quand même enregistrer sa sortie.</p>}
              {mode !== 'arrivee' && already?.exitAt && <p className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-sm font-bold text-amber-800">Sortie déjà enregistrée à {hhmm(already.exitAt)}.</p>}

              <div className="mt-auto grid grid-cols-2 gap-3 pt-2">
                <button type="button" onClick={closeSheet} className="py-4 rounded-2xl text-base font-extrabold bg-slate-100 text-slate-700 hover:bg-slate-200 cursor-pointer">
                  Annuler
                </button>
                <button
                  type="button"
                  disabled={mode === 'arrivee' ? !status || !!already : !!already?.exitAt}
                  onClick={() => (mode === 'arrivee' ? saveArrival(s) : saveExit(s, mode === 'sortie' ? 'fin_classes' : exitReason))}
                  className="py-4 rounded-2xl text-base font-black text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-40 cursor-pointer"
                >
                  OK — Enregistrer
                </button>
              </div>
              <p className="text-[11px] text-slate-400 text-center">Aucun message n’est envoyé maintenant : retrouvez retards, absences et sorties dans le résumé du jour pour prévenir les parents.</p>
            </div>
          </div>
        );
      })()
    : null;

  const tSheet = pendingTeacher
    ? (() => {
        const t = pendingTeacher;
        const already = tScans[`${todayIso()}_${t.id}`];
        return (
          <div className="fixed inset-0 z-[150] bg-indigo-50 overflow-y-auto">
            <div className="min-h-full max-w-2xl mx-auto p-4 sm:p-6 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-2">
                <span className="px-3 py-1.5 rounded-xl text-xs font-extrabold text-white bg-indigo-700">ENSEIGNANT • {hhmm(openedAt || new Date().toISOString())}</span>
                <button type="button" onClick={closeSheet} className="px-3 py-1.5 rounded-xl text-xs font-extrabold bg-white text-slate-700 hover:bg-slate-100 cursor-pointer inline-flex items-center gap-1.5">
                  <X className="w-4 h-4" /> Fermer
                </button>
              </div>
              <div className="flex flex-col sm:flex-row items-center sm:items-start gap-5">
                <div className="w-40 h-52 rounded-3xl overflow-hidden bg-white border-2 border-indigo-200 flex items-center justify-center text-indigo-500 text-6xl font-extrabold shrink-0">
                  {t.avatar ? <img src={t.avatar} alt="" className="w-full h-full object-cover" /> : (t.fullName || '?')[0]}
                </div>
                <div className="min-w-0 text-center sm:text-left space-y-1.5">
                  <p className="text-2xl sm:text-3xl font-black text-slate-900 leading-tight break-words">{t.fullName}</p>
                  <p className="text-lg text-slate-700">Matière : <b>{t.subject || '—'}</b></p>
                  <p className="text-base text-slate-700">Classes : <b>{t.classes || '—'}</b></p>
                  <p className="text-base text-slate-700">Domicile : <b>{t.address || '—'}</b></p>
                  <p className="text-base text-slate-700 font-mono">{t.phone || ''}</p>
                </div>
              </div>
              {already ? (
                <p className="p-4 rounded-2xl bg-amber-50 border border-amber-300 text-base font-bold text-amber-800">Déjà pointé(e) à {hhmm(already.at)} aujourd’hui.</p>
              ) : (
                <p className="p-4 rounded-2xl bg-white border-2 border-indigo-200 text-center text-xl font-black text-indigo-800">Enseignant arrivé à {hhmm(openedAt || new Date().toISOString())}</p>
              )}
              <div className="mt-auto grid grid-cols-2 gap-3 pt-2">
                <button type="button" onClick={closeSheet} className="py-4 rounded-2xl text-base font-extrabold bg-white text-slate-700 hover:bg-slate-100 cursor-pointer">
                  Annuler
                </button>
                <button type="button" disabled={!!already} onClick={() => saveTeacher(t)} className="py-4 rounded-2xl text-base font-black text-white bg-indigo-700 hover:bg-indigo-800 disabled:opacity-40 cursor-pointer">
                  OK — Enseignant arrivé
                </button>
              </div>
            </div>
          </div>
        );
      })()
    : null;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      {sheet}
      {tSheet}
      {toast && (
        <div role="status" className="fixed top-3 left-1/2 -translate-x-1/2 z-[2000] w-[calc(100%-24px)] max-w-md px-4 py-3 rounded-2xl shadow-2xl bg-emerald-600 text-white text-sm font-bold flex items-center gap-2">
          <CheckCircle2 className="w-5 h-5 shrink-0" /> {toast}
        </div>
      )}
      <div className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-200/80 shadow-xs space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-extrabold text-slate-900 font-heading flex items-center gap-2">
            <ScanLine className="w-4 h-4 text-emerald-600" /> Scanner • {frDate(day)}
          </h2>
          <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-800 border border-emerald-200 text-[11px] font-bold">
            {students.filter((s) => scans[`${day}_${s.id}`]).length} / {students.length} arrivés
          </span>
        </div>

        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Arrivée ou sortie">
          {(
            [
              ['arrivee', 'Arrivée'],
              ['sortie', 'Sortie'],
              ['motif', 'Motif'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => {
                setMode(id);
                setError('');
              }}
              className={`py-2 rounded-xl text-xs font-extrabold border-2 cursor-pointer ${
                mode === id ? (id === 'arrivee' ? 'bg-emerald-600 text-white border-emerald-600' : id === 'motif' ? 'bg-rose-600 text-white border-rose-600' : 'bg-indigo-600 text-white border-indigo-600') : 'bg-white text-slate-600 border-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="relative rounded-2xl overflow-hidden bg-slate-900 aspect-[4/3] flex items-center justify-center">
          <video ref={videoRef} muted playsInline className={`w-full h-full object-cover ${active ? '' : 'hidden'}`} />
          {!active && <p className="text-xs text-slate-300 px-6 text-center">Appuyez sur « Démarrer la caméra » puis présentez le QR de la carte de l’élève ou du badge de l’enseignant.</p>}
          {active && <div className="absolute inset-[18%] border-2 border-amber-400 rounded-2xl pointer-events-none" />}
        </div>

        <div className="flex gap-2">
          {!active ? (
            <button type="button" onClick={() => void start()} className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer">
              <Camera className="w-4 h-4" /> Démarrer la caméra
            </button>
          ) : (
            <button type="button" onClick={stop} className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 cursor-pointer">
              <CameraOff className="w-4 h-4" /> Arrêter la caméra
            </button>
          )}
        </div>

        {error && <p className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold">{error}</p>}

        <div className="space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Sans caméra : chercher l’élève ou l’enseignant</p>
          <input
            value={manual}
            onChange={(e) => setManual(e.target.value)}
            placeholder="Nom, numéro (ID-014) ou matricule…"
            className="w-full px-3.5 py-2.5 text-xs rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
          />
          {manualMatches.map((m) => (
            <button
              key={m.kind + (m.s?.id || m.t?.id)}
              type="button"
              onClick={() => {
                setManual('');
                if (m.s) openStudent(m.s);
                else if (m.t) openTeacher(m.t);
              }}
              className="w-full text-left px-3 py-2 rounded-xl border border-slate-200 hover:bg-emerald-50 text-xs cursor-pointer"
            >
              <span className="font-bold text-slate-900">{m.s?.fullName || m.t?.fullName}</span>{' '}
              <span className="text-slate-500">• {m.s ? m.s.grade : 'Enseignant'}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="space-y-5">
        <div className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-200/80 shadow-xs space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold text-slate-900 font-heading flex items-center gap-2">
              <Users className="w-4 h-4 text-amber-600" /> Résumé du jour
            </h2>
            <input type="date" value={viewDay} max={todayIso()} onChange={(e) => e.target.value && setViewDay(e.target.value)} className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 bg-white font-bold" aria-label="Date du résumé" />
          </div>
          <div className="grid grid-cols-4 gap-1.5" role="tablist">
            {(
              [
                ['absents', 'Absents', absentees.length, 'bg-rose-600 border-rose-600'],
                ['retards', 'Retards', lateList.length, 'bg-amber-500 border-amber-500'],
                ['sorties', 'Sorties', exitList.length, 'bg-indigo-600 border-indigo-600'],
                ['presents', 'Présents', presentList.length, 'bg-emerald-600 border-emerald-600'],
              ] as const
            ).map(([id, label, n, c]) => (
              <button
                key={id}
                type="button"
                onClick={() => setSection(id)}
                className={`py-2 rounded-xl text-[11px] font-extrabold border-2 cursor-pointer leading-tight ${section === id ? `${c} text-white` : 'bg-white text-slate-600 border-slate-200'}`}
              >
                {label}
                <span className="block text-sm font-black">{n}</span>
              </button>
            ))}
          </div>
          <p className="text-[11px] text-slate-500">
            {section === 'absents' && (presentList.length === 0 ? 'Aucun élève scanné à cette date : la liste ci-dessous n’est pas fiable.' : 'Élèves non scannés ce jour : prévenez les parents par appel, WhatsApp, SMS ou Gmail.')}
            {section === 'retards' && 'Élèves arrivés en retard, avec l’heure enregistrée.'}
            {section === 'sorties' && 'Élèves sortis avec l’heure et le motif.'}
            {section === 'presents' && 'Élèves présents et leur heure d’arrivée.'}
          </p>
          <div className="max-h-[420px] overflow-y-auto divide-y divide-slate-100">
            {sectionList.length === 0 && <p className="py-4 text-xs text-slate-500 text-center">Aucun élève dans cette liste.</p>}
            {sectionList.map((s) =>
              section === 'absents' ? (
                <Row key={s.id} s={s} text={absentText(s)} subject={`Absence de ${s.fullName}`} />
              ) : section === 'retards' ? (
                <Row key={s.id} s={s} info={`arrivé(e) à ${hhmm(rec(s.id)!.at)}`} text={lateText(s)} subject={`Retard de ${s.fullName}`} />
              ) : section === 'sorties' ? (
                <Row key={s.id} s={s} info={`sorti(e) à ${hhmm(rec(s.id)!.exitAt!)}`} text={exitText(s)} subject={`Sortie de ${s.fullName}`} />
              ) : (
                <Row key={s.id} s={s} info={`${rec(s.id)!.late ? 'en retard' : 'à l’heure'} • ${hhmm(rec(s.id)!.at)}`} text={`${greet(s)}Votre enfant ${s.fullName} (${s.grade}) est bien arrivé(e) à l'école ce ${dayLabel} à ${hhmm(rec(s.id)!.at)}.\n\n${sign()}`} subject={`Arrivée de ${s.fullName}`} />
              )
            )}
          </div>
        </div>

        <div className="bg-white p-4 sm:p-5 rounded-3xl border border-slate-200/80 shadow-xs space-y-2">
          <h2 className="text-sm font-extrabold text-slate-900 font-heading">Enseignants arrivés ({teachersIn.length} / {teachersAll.length})</h2>
          {teachersIn.length === 0 && <p className="text-xs text-slate-500">Aucun enseignant scanné ce jour.</p>}
          <div className="divide-y divide-slate-100">
            {teachersIn.map((t) => (
              <div key={t.id} className="py-1.5 grid grid-cols-[minmax(0,1fr)_auto] gap-3 items-center text-xs">
                <span className="font-bold text-slate-900 truncate">{t.fullName}</span>
                <span className="font-mono font-bold text-indigo-700">{hhmm(tScans[`${viewDay}_${t.id}`].at)}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
