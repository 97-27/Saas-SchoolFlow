'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { TeacherMessagesPanel } from './teacher-messages';
import { Award, BookOpen, FileText, Plus, Printer, Settings2, Trash2, RotateCcw, Check, Download } from 'lucide-react';
import { downloadCsv } from '@/lib/utils/csv-download';
import { askConfirm } from '@/components/ui/confirm-dialog';
import { sortStudentsAlpha } from '@/lib/utils/alpha';
import { addBulletinEvent, currentActor } from '@/lib/data/bulletin-publish';
import { isForeignLanguage, getTeacherScope, classAllowed, subjectAllowedIn, teachesPrimary, onlyActiveClasses } from '@/lib/data/teacher-scope';
import { WindowControl } from '@/components/grades/window-control';
import { serverNow, startServerClock } from '@/lib/client/server-clock';
import {
  getLiveSchool,
  getLiveStudents,
  DATA_UPDATED_EVENT,
  saveValidatedClassRankings,
  clearValidatedClassRankings,
  getGradesPortalStatus,
  saveGradesPortalStatus,
  isBulletinValidationOpen,
  isPrimaryEntryOpen,
  isAveragesOpen,
  type GradesPortalStatus,
} from '@/lib/data/live-store';
import { defaultSchool, mockSchools } from '@/lib/data/mock-data';
import { MATERNELLE_CLASSES, PRIMAIRE_CLASSES, classesOfCycle, cycleActive, readClassEntries, refreshExtraClasses, saveExtraClasses } from '@/lib/data/school-structure';
import { SubjectEditor } from '@/components/grades/subjects-config';
import { PrintSchoolHeader } from '@/components/print/school-print-header';
import { RESTRICTED_TERM_ROLES, TermLockNotice, TermUnlockRequests, isTermClosed, useTermUnlock } from '@/components/grades/term-lock';
import {
  DEFAULT_PRIMARY_SUBJECTS,
  appreciationFor,
  applyCurriculumToTeaching,
  distinctionFor,
  getCurriculum,
  num,
  primaryAverage,
  primarySubjectsFor,
  primaryTotals,
  countsInAverage,
  rankLabel,
  saveCurriculum,
  type Curriculum,
  type Subj,
} from '@/lib/data/curriculum';
import type { School, Student } from '@/lib/data/types';

/**
 * NOTES & BULLETINS DE LA MATERNELLE ET DU PRIMAIRE — notes par matière, moyenne, rang, appréciation,
 * distinctions (félicitations, tableau d'honneur, encouragements) et bulletin A4 en PORTRAIT.
 * Chaque matière peut avoir son propre barème (sur 5, 30, 50, 100…) ; la moyenne est ramenée sur 10 ou 20.
 */

const notesKey = (slug: string) => `schoolflow_primary_notes_v1_${slug === 'college-excellence' ? 'epc-manoi' : slug}`;
type NotesStore = Record<string, Record<string, string>>; // `${term}|${studentId}` → { matière: note, _app: observation }
const TERMS = ['Trimestre 1', 'Trimestre 2', 'Trimestre 3'];

const readNotes = (slug: string): NotesStore => {
  try {
    const p = JSON.parse(localStorage.getItem(notesKey(slug)) || '{}');
    return p && typeof p === 'object' ? p : {};
  } catch {
    return {};
  }
};

/** Moyennes, rangs et statistiques d'une classe pour une période (partagé avec l'espace des parents). */
export function computePrimary(classStudents: Student[], notes: NotesStore, term: string, subjects: Subj[], scale: number) {
  const rows = classStudents.map((s) => {
    const marks = notes[`${term}|${s.id}`] || {};
    return { s, marks, avg: primaryAverage(marks, subjects, scale) };
  });
  const ranked = rows.filter((r) => r.avg !== null).sort((a, b) => (b.avg as number) - (a.avg as number));
  const rankOf = new Map<string, { rank: number; ex: boolean }>();
  ranked.forEach((r) => {
    const same = ranked.filter((x) => Math.abs((x.avg as number) - (r.avg as number)) < 1e-9);
    rankOf.set(r.s.id, { rank: ranked.findIndex((x) => Math.abs((x.avg as number) - (r.avg as number)) < 1e-9) + 1, ex: same.length > 1 });
  });
  const avgs = ranked.map((r) => r.avg as number);
  const subjectAvg: Record<string, number | null> = {};
  for (const x of subjects) {
    const vals = classStudents.map((s) => num(notes[`${term}|${s.id}`]?.[x.name])).filter((v): v is number => v !== null);
    subjectAvg[x.name] = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
  }
  return {
    rows,
    rankOf,
    subjectAvg,
    ranked: ranked.length,
    classAvg: avgs.length ? avgs.reduce((a, b) => a + b, 0) / avgs.length : null,
    best: avgs.length ? Math.max(...avgs) : null,
    worst: avgs.length ? Math.min(...avgs) : null,
  };
}

/** Bulletin d'un enfant du primaire pour l'espace parent : null tant que la Direction ne l'a pas publié. */
export function primaryBulletinFor(slug: string, child: Student, allStudents: Student[], term: string, ignorePublish = false): BulletinProps | null {
  const notes = readNotes(slug);
  if (!ignorePublish && notes[`pub|${term}|${child.grade}`]?.v !== '1') return null;
  const cur = getCurriculum(slug);
  const classStudents = sortStudentsAlpha(allStudents.filter((s) => s.grade === child.grade && s.status !== 'transferred'));
  const r = computePrimary(classStudents, notes, term, primarySubjectsFor(cur, child.grade), cur.primaryScale);
  const row = r.rows.find((x) => x.s.id === child.id);
  if (!row) return null;
  return {
    school: getLiveSchool(slug, mockSchools[slug] || defaultSchool),
    student: child,
    cls: child.grade,
    term,
    scale: cur.primaryScale,
    subjects: primarySubjectsFor(cur, child.grade),
    marks: row.marks,
    avg: row.avg,
    rank: r.rankOf.get(child.id),
    ranked: r.ranked,
    total: classStudents.length,
    classAvg: r.classAvg,
    best: r.best,
    worst: r.worst,
    subjectAvg: r.subjectAvg,
    slug,
    onObservation: () => {},
    readOnly: true,
  };
}

const fmt = (n: number | null, d = 2) => (n === null ? '—' : n.toFixed(d).replace('.', ',').replace(/,00$/, ''));

type Tab = 'saisie' | 'bulletins' | 'config';

const canConfigEarly = (role: string) => ['fondateur', 'fondateur_adjoint', 'directeur'].includes(role);

export function PrimaryNotesView({ schoolSlug }: { schoolSlug: string }) {
  const [school, setSchool] = useState<School>(() => getLiveSchool(schoolSlug, mockSchools[schoolSlug] || defaultSchool));
  const [students, setStudents] = useState<Student[]>([]);
  const [cls, setCls] = useState<string>(PRIMAIRE_CLASSES[0]);
  const [term, setTerm] = useState<string>(() => (TERMS.includes(school?.currentTerm || '') ? (school.currentTerm as string) : TERMS[0]));
  const [tab, setTab] = useState<Tab>('saisie');
  const [cur, setCur] = useState<Curriculum>(() => getCurriculum(schoolSlug));
  const [notes, setNotes] = useState<NotesStore>({});
  const [role, setRole] = useState('');
  const [toast, setToast] = useState('');
  // Élèves cochés pour l'impression (vide = toute la classe).
  const [picked, setPicked] = useState<string[]>([]);

  useEffect(() => {
    const load = () => {
      setSchool(getLiveSchool(schoolSlug, mockSchools[schoolSlug] || defaultSchool));
      setStudents(getLiveStudents([], schoolSlug));
      const c = getCurriculum(schoolSlug);
      setCur(c);
      applyCurriculumToTeaching(c);
      setNotes(readNotes(schoolSlug));
    };
    load();
    try {
      setRole(String(JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || '{}').roleId || ''));
    } catch {}
    window.addEventListener(DATA_UPDATED_EVENT, load);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, load);
  }, [schoolSlug]);

  // Maternelle et primaire : seulement les classes avec des élèves ou ajoutées par la Direction.
  const primaryClasses = useMemo(() => {
    refreshExtraClasses(schoolSlug);
    const scope = getTeacherScope(schoolSlug);
    const all = (['maternelle', 'primaire'] as const).flatMap((c) => (c === 'maternelle' || cycleActive(school, c) ? classesOfCycle(school, c) : []));
    const hidden = (cur.notesHidden || []).map((x) => x.toLowerCase());
    return onlyActiveClasses(schoolSlug, all).filter((c) => classAllowed(scope, c) && !hidden.includes(c.toLowerCase()));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [schoolSlug, students, school, cur]);

  useEffect(() => {
    if (primaryClasses.length > 0 && !primaryClasses.includes(cls)) setCls(primaryClasses[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [primaryClasses]);
  const noPrimaryAccess = role === 'enseignant' && !teachesPrimary(getTeacherScope(schoolSlug));

  const canConfig = ['fondateur', 'fondateur_adjoint', 'directeur'].includes(role);
  const scale = cur.primaryScale;
  const subjects = useMemo(() => primarySubjectsFor(cur, cls), [cur, cls]);

  // Un enseignant ne voit et ne saisit que ses matières ; la moyenne porte toujours sur toutes.
  const scope = role === 'enseignant' ? getTeacherScope(schoolSlug) : null;
  const mySubjects = subjects.filter((x) => subjectAllowedIn(scope, cls, x.name));
  // Titulaire : note toutes les matières de la classe (les langues étrangères ne comptent pas).
  const allSubjects = subjects.every((x) => isForeignLanguage(x.name) || mySubjects.includes(x));
  const maxOf = (name: string) => subjects.find((x) => x.name === name)?.max || scale;

  const classStudents = useMemo(() => sortStudentsAlpha(students.filter((s) => s.grade === cls && s.status !== 'transferred')), [students, cls]);

  const say = (m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(''), 2500);
  };

  const persistNotes = (next: NotesStore) => {
    setNotes(next);
    try {
      localStorage.setItem(notesKey(schoolSlug), JSON.stringify(next));
    } catch {}
  };

  // Trimestre terminé : l'enseignant a besoin de l'autorisation de la Direction pour modifier.
  const termUnlock = useTermUnlock(RESTRICTED_TERM_ROLES.includes(role), term, isTermClosed(school.termEnds, term));

  // ── Validation des notes par l'enseignant (autorisée seulement quand la Direction ouvre la validation) ──
  const [portal, setPortal] = useState<GradesPortalStatus>(() => getGradesPortalStatus(schoolSlug));
  const [nowTick, setNowTick] = useState(() => {
    startServerClock();
    return serverNow();
  });
  useEffect(() => {
    const load = () => setPortal(getGradesPortalStatus(schoolSlug));
    load();
    window.addEventListener(DATA_UPDATED_EVENT, load);
    const t = window.setInterval(() => setNowTick(serverNow()), 5000);
    return () => {
      window.removeEventListener(DATA_UPDATED_EVENT, load);
      window.clearInterval(t);
    };
  }, [schoolSlug]);
  const validationOpen = isBulletinValidationOpen(portal, nowTick);
  const primaryEntryOpen = isPrimaryEntryOpen(portal, nowTick);
  const updatePortal = (patch: Partial<GradesPortalStatus>) => {
    const next = { ...portal, ...patch, updatedBy: school.directorName || school.founderName || 'Direction des Études', updatedAt: new Date().toLocaleDateString('fr-FR') };
    setPortal(next);
    saveGradesPortalStatus(schoolSlug, next);
  };
  const validKey = `val|${term}|${cls}`;
  const meId = scope?.staffId || '';
  const myValidKey = `valt|${term}|${cls}|${meId}`;
  const myValidated = notes[myValidKey]?.v === '1';
  const teacherVals = Object.entries(notes)
    .filter(([k, v]) => k.startsWith(`valt|${term}|${cls}|`) && v.v === '1')
    .map(([, v]) => ({ by: v.by || 'Enseignant', subjects: String(v.subjects || '').split('|') }));
  const pendingSubjects = subjects.filter((x) => !teacherVals.some((t) => t.subjects.includes(x.name)));
  // Classe validée : par la Direction, ou parce que chaque matière a été validée par son enseignant.
  const validated = notes[validKey]?.v === '1' || (subjects.length > 0 && pendingSubjects.length === 0);
  const honKey = `hon|${term}|${cls}`;
  const honored = notes[honKey]?.v === '1';
  // Moyennes et rangs : la Direction les voit toujours ; les enseignants quand elle les a ouvertes.
  const averagesOpen = isAveragesOpen(portal, nowTick);
  // L'enseignant voit moyennes et rangs quand la Direction les a ouverts ET qu'il a clôturé ses notes.
  const showResults = canConfigEarly(role) || (averagesOpen && myValidated);
  // Validation matière par matière : une matière se valide dès que toutes les notes de tous les élèves sont saisies.
  const subjValKey = (n: string) => `vals|${term}|${cls}|${n}`;
  const subjValidated = (n: string) => notes[subjValKey(n)]?.v === '1';
  const subjLocked = (n: string) => !canConfigEarly(role) && subjValidated(n);
  // Matières validées dont l'enseignant demande la réouverture (vue Direction).
  const teacherReq = subjects.filter((x) => notes[subjValKey(x.name)]?.v === '1' && notes[subjValKey(x.name)]?.req === '1');
  // Bulletins : la Direction toujours ; l'enseignant de la classe quand elle les a activés.
  const bulletinsShared = !!portal.primaryBulletinsForTeachers;
  const showBulletins = canConfigEarly(role) || (role === 'enseignant' ? bulletinsShared && primaryClasses.includes(cls) : validated);
  const entryLocked = termUnlock.locked || (!canConfigEarly(role) && (!primaryEntryOpen || myValidated || notes[validKey]?.v === '1'));
  const setMark = (studentId: string, field: string, value: string) => {
    if (entryLocked || (field !== '_app' && subjLocked(field))) return;
    const k = `${term}|${studentId}`;
    let v = value;
    if (field !== '_app') {
      v = value.replace(',', '.').replace(/[^0-9.]/g, '');
      const n = num(v);
      if (n !== null && n > maxOf(field)) v = String(maxOf(field));
    }
    const latest = readNotes(schoolSlug);
    persistNotes({ ...latest, [k]: { ...(latest[k] || {}), [field]: v } });
  };

  // Moyennes + rangs de la classe pour le trimestre choisi.
  const results = useMemo(() => computePrimary(classStudents, notes, term, subjects, scale), [classStudents, notes, term, subjects, scale]);

  // Publication aux parents (par classe et par période) : sans elle, les parents ne voient pas le bulletin.
  const pubKey = `pub|${term}|${cls}`;
  const published = notes[pubKey]?.v === '1';
  // Tableau d'honneur : les 3 premières places (ex æquo compris) de la classe, enregistrées comme pour le
  // secondaire (page « Tableaux d'Honneur »). Mis à jour tant que le bulletin de la classe est publié.
  const laureateList = () =>
    results.rows
      .map((r) => ({ r, k: results.rankOf.get(r.s.id) }))
      .filter((x) => x.k && x.k.rank <= 3 && x.r.avg !== null)
      .sort((a, b) => (a.k as { rank: number }).rank - (b.k as { rank: number }).rank)
      .map(({ r, k }) => ({
        fullName: r.s.fullName || `${r.s.lastName} ${r.s.firstName}`,
        grade: cls,
        matricule: r.s.matricule,
        average: (r.avg as number).toFixed(2),
        scale,
        rank: (k as { rank: number }).rank,
        rankSuffix: (k as { rank: number }).rank === 1 ? 'er' : 'ème',
        title: (k as { rank: number }).rank === 1 ? '1er de la Classe' : `${(k as { rank: number }).rank}ème de la Classe`,
        isBlank: false,
      }));
  const laureateSig = JSON.stringify(laureateList().map((l) => [l.matricule, l.rank, l.average]));
  useEffect(() => {
    // Le tableau d'honneur n'est mis à jour que si la Direction l'a validé (jamais automatiquement).
    if (!honored || classStudents.length === 0) return;
    const list = laureateList();
    if (list.length > 0) saveValidatedClassRankings(cls, term, list, schoolSlug);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [honored, laureateSig, cls, term]);

  // Manques de notes : l'enseignant doit avoir saisi TOUTES les notes de TOUS les élèves avant de valider.
  const missingBySubject = useMemo(() => {
    const out: Record<string, number> = {};
    for (const s of classStudents) {
      const m = notes[`${term}|${s.id}`] || {};
      for (const x of mySubjects) if (num(m[x.name]) === null) out[x.name] = (out[x.name] || 0) + 1;
    }
    return out;
  }, [classStudents, notes, term, mySubjects]);
  const missingMarks = Object.values(missingBySubject).reduce((a, b) => a + b, 0);
  const incompleteSubjects = Object.keys(missingBySubject);

  // L'enseignant valide ses notes (la Direction doit avoir ouvert la validation) : moyennes et rangs
  // apparaissent alors sur les bulletins. La Direction peut rouvrir la saisie.
  const validateNotes = () => {
    if (canConfig) {
      const actor = currentActor();
      persistNotes({ ...readNotes(schoolSlug), [validKey]: { v: '1', by: actor.name } });
      say(`✓ Notes de ${cls} (${term}) validées.`);
      return;
    }
    // « Clôturer mes notes » : toutes mes matières doivent déjà être validées une à une.
    if (classStudents.length === 0) return say('Aucun élève dans cette classe.');
    const notDone = mySubjects.filter((x) => !subjValidated(x.name)).map((x) => x.name);
    if (notDone.length > 0) return say(`Validez d’abord : ${notDone.join(', ')}.`);
    const actor = currentActor();
    persistNotes({ ...readNotes(schoolSlug), [myValidKey]: { v: '1', by: actor.name, subjects: mySubjects.map((x) => x.name).join('|') } });
    say(`✓ Vos notes de ${cls} sont clôturées.`);
  };
  // Valide UNE matière : possible seulement quand tous les élèves ont leur note.
  const validateSubject = (name: string) => {
    if (classStudents.length === 0) return say('Aucun élève dans cette classe.');
    const miss = missingBySubject[name] || 0;
    if (miss > 0) return say(`Il manque ${miss} note(s) en ${name}.`);
    const actor = currentActor();
    // req / skip écrits explicitement : la fusion case par case du serveur garde sinon l'ancienne valeur.
    persistNotes({ ...readNotes(schoolSlug), [subjValKey(name)]: { v: '1', by: actor.name, req: '0', skip: '0' } });
    say(`✓ ${name} validée.`);
  };
  // Matière sans aucune note, tenue par un autre enseignant : marquée « non concernée » (compte comme faite).
  const skipSubject = (name: string) => {
    if ((missingBySubject[name] || 0) !== classStudents.length) return say('Cette matière a déjà des notes : validez-la.');
    const actor = currentActor();
    persistNotes({ ...readNotes(schoolSlug), [subjValKey(name)]: { v: '1', by: actor.name, skip: '1', req: '0' } });
    say(`${name} : non concernée.`);
  };
  // L'enseignant demande à la Direction de rouvrir une matière validée.
  const requestReopen = (name: string) => {
    const latest = readNotes(schoolSlug);
    persistNotes({ ...latest, [subjValKey(name)]: { ...(latest[subjValKey(name)] || { v: '1' }), req: '1' } });
    say('Demande envoyée à la Direction.');
  };
  // La Direction rouvre une seule matière : sa validation, celle de la classe, la publication et l'honneur sont retirées.
  const reopenSubject = (name: string, t: string = term, c: string = cls) => {
    if (!canConfig) return;
    const next: NotesStore = {
      ...readNotes(schoolSlug),
      [`vals|${t}|${c}|${name}`]: { v: '0', req: '0', skip: '0' },
      [`val|${t}|${c}`]: { v: '0' },
      [`pub|${t}|${c}`]: { v: '0' },
      [`hon|${t}|${c}`]: { v: '0' },
    };
    Object.keys(next)
      .filter((k) => k.startsWith(`valt|${t}|${c}|`) && String(next[k].subjects || '').split('|').includes(name))
      .forEach((k) => (next[k] = { ...next[k], v: '0' }));
    persistNotes(next);
    clearValidatedClassRankings(c, t, schoolSlug);
    say(`${name} (${c}) rouverte : l’enseignant peut modifier ses notes, puis la valider à nouveau.`);
  };
  // Toutes les demandes de réouverture en attente (toutes classes et périodes) : visibles de la Direction.
  const allReopenRequests = Object.entries(notes)
    .filter(([k, v]) => k.startsWith('vals|') && v.v === '1' && v.req === '1')
    .map(([k, v]) => {
      const [, t, c, ...rest] = k.split('|');
      return { t, c, name: rest.join('|'), by: v.by || 'Un enseignant' };
    });
  const reopenNotes = () => {
    if (!canConfig) return;
    const next = { ...readNotes(schoolSlug), [validKey]: { v: '0' }, [pubKey]: { v: '0' }, [honKey]: { v: '0' } };
    Object.keys(next).filter((k) => k.startsWith(`valt|${term}|${cls}|`) || k.startsWith(`vals|${term}|${cls}|`)).forEach((k) => (next[k] = { v: '0', req: '0', skip: '0' }));
    persistNotes(next);
    clearValidatedClassRankings(cls, term, schoolSlug);
    say('Saisie rouverte : les notes redeviennent modifiables par l’enseignant. Publication et tableau d’honneur retirés.');
  };

  const togglePublish = () => {
    // Seuls le Fondateur, le DGA et le Directeur publient ; il faut que les notes soient validées.
    if (!canConfig) return;
    if (!published && !validated) return say('Les notes de cette classe ne sont pas encore validées.');
    const actor = currentActor();
    if (!published) addBulletinEvent(schoolSlug, { by: actor.name, roleLabel: actor.roleLabel, cls, term, kind: 'validated' });
    persistNotes({ ...readNotes(schoolSlug), [pubKey]: { v: published ? '0' : '1' } });
    say(published ? 'Bulletins retirés de l’espace des parents.' : `✓ Bulletins de ${cls} publiés aux parents (${term}).`);
  };

  // Tableau d'honneur / diplômes : validés à part par la Direction, après vérification des bulletins.
  const toggleHonor = () => {
    if (!canConfig) return;
    if (!honored && !validated) return say('Les notes de cette classe ne sont pas encore validées.');
    if (honored) {
      persistNotes({ ...readNotes(schoolSlug), [honKey]: { v: '0' } });
      clearValidatedClassRankings(cls, term, schoolSlug);
      say('Tableau d’honneur retiré.');
      return;
    }
    const list = laureateList();
    if (list.length === 0) return say('Aucun lauréat : aucune moyenne calculée.');
    persistNotes({ ...readNotes(schoolSlug), [honKey]: { v: '1' } });
    saveValidatedClassRankings(cls, term, list, schoolSlug);
    say(`✓ Tableau d’honneur de ${cls} validé : les diplômes sont disponibles.`);
  };

  const printNow = () => window.setTimeout(() => window.print(), 80);

  // Téléchargement Excel de la classe : rang, matricule, nom, une colonne par matière, moyenne.
  const exportPrimaryCsv = () => {
    const head = [
      ...(showResults ? ['Rang'] : []),
      'Matricule',
      'Nom et prénoms',
      ...mySubjects.map((x) => `${x.name} (/${maxOf(x.name)})`),
      ...(showResults ? [`Moyenne (/${scale})`] : []),
    ];
    const body = [...results.rows]
      .sort((a, b) => (results.rankOf.get(a.s.id)?.rank ?? 9999) - (results.rankOf.get(b.s.id)?.rank ?? 9999) || a.s.fullName.localeCompare(b.s.fullName, 'fr'))
      .map((r) => [
        ...(showResults ? [results.rankOf.get(r.s.id)?.rank ?? ''] : []),
        r.s.matricule || r.s.studentNumber,
        r.s.fullName,
        ...mySubjects.map((x) => r.marks[x.name] ?? ''),
        ...(showResults ? [r.avg === null ? '' : r.avg.toFixed(2).replace('.', ',')] : []),
      ]);
    downloadCsv(`notes-${cls}-${term}.csv`, [[`Notes — ${cls} — ${term}`], head, ...body]);
  };

  // ── Configuration ──
  const [draft, setDraftRaw] = useState<Curriculum | null>(null);
  const draftDirty = React.useRef(false);
  const [cfgCls, setCfgCls] = useState('');
  // Toute saisie de l'utilisateur marque le brouillon « modifié » : les rafraîchissements automatiques
  // des données ne doivent jamais l'écraser (c'est ce qui faisait disparaître les matières ajoutées).
  // Enregistrement AUTOMATIQUE : chaque ajout, suppression ou modification de matière est sauvegardé
  // aussitôt (légèrement différé pendant la frappe) — il n'y a plus de bouton « Enregistrer ».
  const saveTimer = React.useRef<number | null>(null);
  const pendingDraft = React.useRef<Curriculum | null>(null);
  const flushDraft = () => {
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const d = pendingDraft.current;
    pendingDraft.current = null;
    if (!d) return;
    saveCurriculum(schoolSlug, d);
    setCur(getCurriculum(schoolSlug));
    window.dispatchEvent(new Event(DATA_UPDATED_EVENT));
  };
  const setDraft = (d: Curriculum | null) => {
    draftDirty.current = true;
    setDraftRaw(d);
    pendingDraft.current = d;
    if (saveTimer.current) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(flushDraft, 500);
  };
  useEffect(() => {
    flushDraft();
    draftDirty.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab]);
  useEffect(() => {
    if (tab === 'config' && !draftDirty.current) setDraftRaw(JSON.parse(JSON.stringify(cur)));
  }, [tab, cur]);
  useEffect(() => () => flushDraft(), []); // eslint-disable-line react-hooks/exhaustive-deps


  const tabBtn = (id: Tab, label: string, Icon: any) => (
    <button
      key={id}
      type="button"
      onClick={() => setTab(id)}
      className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold cursor-pointer border ${tab === id ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'}`}
    >
      <Icon className="w-3.5 h-3.5" /> {label}
    </button>
  );

  useEffect(() => {
    setPicked([]);
  }, [cls, term]);
  useEffect(() => {
    try {
      const g = JSON.parse(sessionStorage.getItem('sf_goto_notes') || 'null');
      if (!g || g.page !== 'primaire') return;
      sessionStorage.removeItem('sf_goto_notes');
      setCls(g.cls);
      setTerm(g.term);
    } catch {}
  }, []);
  const shown = !showBulletins ? [] : picked.length > 0 ? results.rows.filter((r) => picked.includes(r.s.id)) : results.rows;
  const allPicked = results.rows.length > 0 && picked.length === results.rows.length;
  const togglePick = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
  const subjectAvg = results.subjectAvg;
  // Téléphone : bulletin d'un élève ouvert dans une fenêtre.
  const [openId, setOpenId] = useState('');
  const opened = shown.find((r) => r.s.id === openId);
  const sheet = (r: (typeof results.rows)[number]) => (
    <BulletinSheet
      school={school}
      student={r.s}
      cls={cls}
      term={term}
      scale={scale}
      subjects={subjects}
      marks={r.marks}
      avg={r.avg}
      rank={results.rankOf.get(r.s.id)}
      ranked={results.ranked}
      total={classStudents.length}
      classAvg={results.classAvg}
      best={results.best}
      worst={results.worst}
      subjectAvg={subjectAvg}
      slug={schoolSlug}
      onObservation={(v) => setMark(r.s.id, '_app', v)}
    />
  );

  if (noPrimaryAccess) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center space-y-1">
        <p className="text-sm font-extrabold text-amber-900">Cette page concerne le primaire</p>
        <p className="text-xs text-amber-800">Vos classes (enregistrées par la Direction) ne comprennent ni maternelle ni primaire.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4 text-xs">
      <style>{`@media print { @page { size: A4 portrait; margin: 6mm } .pn-screen { display:none !important } .pn-print { display:block !important } .pn-sheet { height: 284mm; max-height: 284mm; overflow: hidden; box-sizing: border-box; break-inside: avoid; page-break-inside: avoid; page-break-after: always; break-after: page } .pn-sheet:last-child { page-break-after: auto; break-after: auto } }`}</style>

      <div className="pn-screen space-y-4 print:hidden">
        <div>
          <h1 className="text-lg font-extrabold text-slate-900 font-heading">Notes & Bulletins du Primaire</h1>
          <p className="text-xs text-slate-500">Maternelle à CM2 — barème par matière, moyenne sur {scale}, rang, appréciation et bulletin A4 portrait.</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {tabBtn('saisie', 'Saisie des notes', BookOpen)}
          {(role !== 'enseignant' || showBulletins) && tabBtn('bulletins', 'Bulletins A4', FileText)}
          {canConfig && tabBtn('config', 'Matières & barème', Settings2)}
        </div>

        {tab !== 'config' && (
          <div className="grid grid-cols-2 gap-2 max-w-md">
            <label className="space-y-1">
              <span className="font-bold text-slate-600 block">Classe</span>
              <select value={cls} onChange={(e) => setCls(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 bg-white">
                {primaryClasses.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="font-bold text-slate-600 block">Période</span>
              <select value={term} onChange={(e) => setTerm(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 bg-white">
                {TERMS.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
          </div>
        )}

        {toast && <p className="px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">{toast}</p>}
        {tab !== 'config' && <TermLockNotice term={term} unlock={termUnlock} />}
        <TermUnlockRequests enabled={canConfig} />

        {/* ─── VALIDATION DES NOTES (enseignant) — ouverte et fermée par la Direction ─── */}
        {tab !== 'config' && (
          <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 space-y-2">
            {canConfig && (
              <WindowControl
                label="Saisie des notes du primaire (enseignants)"
                mode={portal.primaryEntryMode || 'open'}
                start={portal.primaryEntryStart}
                end={portal.primaryEntryEnd}
                isOpen={primaryEntryOpen}
                canEdit
                openLabel="OUVERTE"
                closedLabel="FERMÉE"
                onChange={(p) => updatePortal({ ...(p.mode ? { primaryEntryMode: p.mode } : {}), ...(p.start !== undefined ? { primaryEntryStart: p.start } : {}), ...(p.end !== undefined ? { primaryEntryEnd: p.end } : {}) })}
              />
            )}
            {!canConfig && mySubjects.length > 0 && classStudents.length > 0 && (
              <div className="space-y-1.5">
                <p className="font-extrabold text-slate-900">Validation de mes matières — {cls}</p>
                <ul className="space-y-1">
                  {mySubjects.map((x) => {
                    const miss = missingBySubject[x.name] || 0;
                    const done = subjValidated(x.name);
                    return (
                      <li key={x.name} className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 px-2.5 py-1.5">
                        <span className="font-bold text-slate-800 flex-1 min-w-[8rem]">{x.name}</span>
                        {done ? (
                          <>
                            <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">✓ Validée</span>
                            {notes[subjValKey(x.name)]?.req === '1' ? (
                              <span className="text-[11px] font-semibold text-amber-800">Réouverture demandée</span>
                            ) : (
                              <button type="button" onClick={() => requestReopen(x.name)} className="px-2 py-1 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 font-bold cursor-pointer">
                                Demander à modifier
                              </button>
                            )}
                          </>
                        ) : miss === 0 ? (
                          <button type="button" onClick={() => validateSubject(x.name)} className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-white bg-emerald-600 hover:bg-emerald-700 font-bold cursor-pointer">
                            <Check className="w-3.5 h-3.5" /> Valider {x.name}
                          </button>
                        ) : (
                          <>
                            <span className="text-[11px] text-slate-500">{miss} note(s) à saisir</span>
                            {/* Matière tenue par un autre enseignant (EPS, arabe…) : aucune note ici → « non concernée »,
                                pour ne pas bloquer la clôture. */}
                            {miss === classStudents.length && (
                              <button type="button" onClick={() => skipSubject(x.name)} className="px-2 py-1 rounded-lg border border-slate-300 bg-slate-50 text-slate-700 font-bold cursor-pointer">
                                Pas ma matière
                              </button>
                            )}
                          </>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
            {canConfig && allReopenRequests.length > 0 && (
              <div className="space-y-1">
                <p className="font-extrabold text-amber-900">🔔 {allReopenRequests.length} demande(s) de réouverture des notes</p>
                {allReopenRequests.map((r) => (
                  <p key={`${r.t}|${r.c}|${r.name}`} className="flex flex-wrap items-center gap-2 px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-900">
                    <span className="flex-1 min-w-[10rem]"><b>{r.by}</b> demande à modifier <b>{r.name}</b> — {r.c}, {r.t}.</span>
                    <button type="button" onClick={() => reopenSubject(r.name, r.t, r.c)} className="px-2.5 py-1 rounded-lg bg-white border border-amber-300 font-bold cursor-pointer">Approuver et rouvrir</button>
                  </p>
                ))}
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {!canConfig && myValidated ? (
                <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">✓ Vos notes de {cls} sont validées</span>
              ) : validated ? (
                <span className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 font-bold">
                  ✓ Notes de {cls} validées{notes[validKey]?.by ? ` par ${notes[validKey].by}` : ''}
                </span>
              ) : (
                <span className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 font-bold">
                  Notes de {cls} non validées{missingMarks > 0 ? ` — ${missingMarks} note(s) manquante(s)` : ' — toutes les notes sont saisies'}
                </span>
              )}
              {/* Enseignant : « Clôturer mes notes » n'apparaît que lorsque TOUTES ses matières sont validées. */}
              {!canConfig && !validated && !myValidated && mySubjects.length > 0 && mySubjects.every((x) => subjValidated(x.name)) && (
                <button
                  type="button"
                  onClick={validateNotes}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" /> Clôturer mes notes de {cls}
                </button>
              )}
              {/* Direction : bouton actif tant que rien n'est validé ; grisé dès que l'enseignant (ou la Direction) a validé. */}
              {canConfig && (
                <button
                  type="button"
                  onClick={validated ? undefined : validateNotes}
                  disabled={validated}
                  title={validated ? 'Notes déjà validées' : `Valider les notes de ${cls}`}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold ${
                    validated ? 'bg-slate-200 text-slate-500 cursor-not-allowed' : 'text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer'
                  }`}
                >
                  <Check className="w-3.5 h-3.5" />
                  {validated
                    ? `Validé par ${notes[validKey]?.v === '1' ? notes[validKey]?.by || 'la Direction' : teacherVals.map((t) => t.by).join(', ') || 'l’enseignant'}`
                    : `Valider les notes de ${cls}`}
                </button>
              )}
              {validated && canConfig && (
                <button type="button" onClick={reopenNotes} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-amber-800 bg-amber-50 border border-amber-300 hover:bg-amber-100 cursor-pointer">
                  <RotateCcw className="w-3.5 h-3.5" /> Rouvrir la saisie
                </button>
              )}
            </div>
            {!canConfig && !validated && !myValidated && mySubjects.length > 0 && (
              <p className="text-[11px] text-slate-500">
                Chaque matière se valide dès que tous les élèves ont leur note. Quand toutes vos matières sont validées, le bouton « Clôturer mes notes » apparaît.
              </p>
            )}
            {!canConfig && !primaryEntryOpen && (
              <p className="px-3 py-2 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 font-semibold">
                La saisie des notes du primaire est actuellement fermée par la Direction.
              </p>
            )}
          </div>
        )}

        {tab !== 'config' && canConfig && <TeacherMessagesPanel schoolSlug={schoolSlug} />}
        {tab !== 'config' && canConfig && (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-3.5 py-2.5">
            <div className="min-w-0">
              <p className="text-xs font-extrabold text-slate-900">Les enseignants peuvent consulter les bulletins</p>
              <p className="text-[11px] text-slate-500">{bulletinsShared ? 'Autorisé : ils voient les bulletins de leurs classes.' : 'Non autorisé : ils ne voient que leurs notes.'}</p>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={bulletinsShared}
              aria-label="Les enseignants peuvent consulter les bulletins"
              onClick={() => updatePortal({ primaryBulletinsForTeachers: !bulletinsShared })}
              className={`relative w-11 h-6 rounded-full shrink-0 transition-colors cursor-pointer ${bulletinsShared ? 'bg-emerald-600' : 'bg-slate-300'}`}
            >
              <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white shadow transition-all ${bulletinsShared ? 'left-[22px]' : 'left-0.5'}`} />
            </button>
          </div>
        )}
        {tab !== 'config' && (
          <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5">
            <WindowControl
              label="Moyennes (enseignants)"
              mode={portal.averagesMode || 'closed'}
              start={portal.averagesStart}
              end={portal.averagesEnd}
              isOpen={averagesOpen}
              canEdit={canConfig}
              openLabel="OUVERTES"
              closedLabel="FERMÉES"
              onChange={(p) => updatePortal({ ...(p.mode ? { averagesMode: p.mode } : {}), ...(p.start !== undefined ? { averagesStart: p.start } : {}), ...(p.end !== undefined ? { averagesEnd: p.end } : {}) })}
            />
          </div>
        )}

        {tab !== 'config' && canConfig && (
          <div className="rounded-xl border border-slate-200 bg-white px-3 py-2.5 space-y-1">
            <p className="font-extrabold text-slate-900">Validations des enseignants — {cls}, {term}</p>
            {teacherVals.length === 0 ? <p className="text-slate-500">Aucun enseignant n’a encore validé.</p> : teacherVals.map((t, i) => (
              <p key={i} className="text-emerald-800"><b>✓ {t.by}</b> a validé : {t.subjects.join(', ')}</p>
            ))}
            {subjects.filter((x) => subjValidated(x.name)).map((x) => (
              <p key={x.name} className="flex flex-wrap items-center gap-2 text-slate-700">
                <span>✓ <b>{x.name}</b> validée par {notes[subjValKey(x.name)]?.by || 'l’enseignant'}</span>
                <button type="button" onClick={() => reopenSubject(x.name)} className="px-2 py-0.5 rounded-lg border border-amber-300 bg-amber-50 text-amber-800 font-bold cursor-pointer">Rouvrir</button>
              </p>
            ))}
            {teacherVals.length > 0 && pendingSubjects.length > 0 && <p className="text-amber-800">En attente : {pendingSubjects.map((x) => x.name).join(', ')}</p>}
            <details>
              <summary className="cursor-pointer font-bold text-slate-600">Toutes les classes validées ce trimestre</summary>
              {Array.from(Object.entries(notes)
                .filter(([k, v]) => k.startsWith(`valt|${term}|`) && v.v === '1')
                .reduce((m, [k, v]) => m.set(v.by || 'Enseignant', [...(m.get(v.by || 'Enseignant') || []), k.split('|')[2]]), new Map<string, string[]>()))
                .map(([by, list]) => <p key={by} className="text-slate-700"><b>{by}</b> : {list.join(', ')}</p>)}
            </details>
          </div>
        )}

        {/* ─── SAISIE ─── */}
        {tab === 'saisie' && (
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            {classStudents.length === 0 ? (
              <p className="p-6 text-center text-slate-400">Aucun élève inscrit en {cls}.</p>
            ) : mySubjects.length === 0 ? (
              <p className="p-6 text-center text-amber-800">Aucune de vos matières ({scope?.subjects.join(', ') || 'aucune'}) ne figure parmi celles de {cls} ({subjects.map((x) => x.name).join(', ')}). La Direction doit corriger votre fiche ou « Matières & barème ».</p>
            ) : (
              <>
              <ul className="md:hidden divide-y divide-slate-100">
                {results.rows.map((r) => {
                  const rk = results.rankOf.get(r.s.id);
                  return (
                    <li key={r.s.id} className="p-3 space-y-2">
                      <p className="font-extrabold text-slate-900 text-[13px]">{r.s.lastName} {r.s.firstName}</p>
                      <div className="grid grid-cols-2 gap-2">
                        {mySubjects.map((s) => (
                          <label key={s.name} className="flex flex-col justify-between gap-1 min-w-0">
                            <span className="text-[11px] font-bold text-slate-600 leading-tight">{s.name} <span className="text-slate-400">/{maxOf(s.name)}</span></span>
                            <input
                              value={r.marks[s.name] ?? ''}
                              inputMode="decimal"
                              disabled={entryLocked || subjLocked(s.name)}
                              onChange={(e) => setMark(r.s.id, s.name, e.target.value)}
                              className="w-full min-w-0 px-2 py-2 rounded-lg border border-slate-300 text-center text-base font-bold text-slate-900 focus:border-emerald-600 disabled:bg-slate-100"
                            />
                          </label>
                        ))}
                      </div>
                      {showResults && (
                        <p className="flex justify-between rounded-lg bg-emerald-50 px-2.5 py-1.5 font-bold text-emerald-900">
                          <span>Moyenne : {fmt(r.avg)} / {scale}</span>
                          <span>Rang : {rk ? rankLabel(rk.rank, rk.ex, r.s.gender === 'male') : '—'}</span>
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
              <div className="hidden md:block overflow-x-auto">
              <table className="w-full min-w-[640px]">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 text-left">
                    <th className="px-3 py-2 font-bold">Élève</th>
                    {mySubjects.map((s) => (
                      <th key={s.name} className="px-2 py-2 font-bold text-center whitespace-nowrap">
                        {s.name}
                        <span className="block text-[10px] font-semibold text-slate-400">/{maxOf(s.name)}</span>
                      </th>
                    ))}
                    <th className="px-2 py-2 font-bold text-center whitespace-nowrap">Moyenne</th>
                    <th className="px-2 py-2 font-bold text-center whitespace-nowrap">Rang</th>
                  </tr>
                </thead>
                <tbody>
                  {results.rows.map((r) => {
                    const rk = results.rankOf.get(r.s.id);
                    return (
                      <tr key={r.s.id} className="border-t border-slate-100">
                        <td className="px-3 py-1.5 font-bold text-slate-900 whitespace-nowrap">{r.s.lastName} {r.s.firstName}</td>
                        {mySubjects.map((s) => (
                          <td key={s.name} className="px-1.5 py-1 text-center">
                            <input
                              value={r.marks[s.name] ?? ''}
                              inputMode="decimal"
                              disabled={entryLocked || subjLocked(s.name)}
                              onChange={(e) => setMark(r.s.id, s.name, e.target.value)}
                              className="w-14 disabled:bg-slate-100 px-1.5 py-1.5 rounded-lg border border-slate-300 text-center font-bold text-slate-900 focus:border-emerald-600"
                            />
                          </td>
                        ))}
                        <td className="px-2 py-1 text-center font-extrabold text-emerald-800">{showResults ? fmt(r.avg) : '—'}</td>
                        <td className="px-2 py-1 text-center font-bold text-slate-700">{showResults && rk ? rankLabel(rk.rank, rk.ex, r.s.gender === 'male') : '—'}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
              </>
            )}
            <div className="px-3 py-2 border-t border-slate-100 flex justify-end">
              <button
                type="button"
                onClick={exportPrimaryCsv}
                disabled={classStudents.length === 0 || mySubjects.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Télécharger en Excel
              </button>
            </div>
            <p className="px-3 py-2 text-[11px] text-slate-500 border-t border-slate-100">
              Les notes s’enregistrent automatiquement.{showResults ? <> Moyenne de la classe : <b>{fmt(results.classAvg)}</b> / {scale}.</> : ' Moyennes et rangs visibles après la clôture de vos notes, si la Direction les a ouverts.'}
            </p>
          </div>
        )}

        {/* ─── BULLETINS ─── */}
        {tab === 'bulletins' && (
          <div className="space-y-3">
            {!showBulletins ? (
              <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-amber-900 font-semibold">
                {role === 'enseignant' ? 'Les bulletins s’afficheront quand la Direction les aura activés.' : `Les bulletins de ${cls} seront disponibles dès que les notes auront été validées (onglet « Saisie des notes »).`}
              </p>
            ) : (
              <>
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" onClick={printNow} disabled={shown.length === 0} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 cursor-pointer">
                    <Printer className="w-3.5 h-3.5" /> {picked.length > 0 ? `Imprimer la sélection (${shown.length})` : `Imprimer toute la classe (${shown.length})`}
                  </button>
                  {canConfig && (
                    <>
                      <button type="button" onClick={togglePublish} className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold cursor-pointer border ${published ? 'bg-amber-50 text-amber-800 border-amber-300' : 'bg-white text-emerald-800 border-emerald-300 hover:bg-emerald-50'}`}>
                        {published ? 'Retirer des parents' : 'Publier aux parents'}
                      </button>
                      <button type="button" onClick={toggleHonor} className={`inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold cursor-pointer border ${honored ? 'bg-amber-50 text-amber-800 border-amber-300' : 'bg-white text-emerald-800 border-emerald-300 hover:bg-emerald-50'}`}>
                        <Award className="w-3.5 h-3.5" /> {honored ? 'Retirer le tableau d’honneur' : 'Valider le tableau d’honneur et les diplômes'}
                      </button>
                    </>
                  )}
                  <span className="text-[11px] font-semibold text-slate-500">
                    {published ? '✓ Visibles par les parents' : 'Non publiés'} · {honored ? '✓ Tableau d’honneur validé' : 'Tableau d’honneur non validé'}
                  </span>
                </div>
                {/* Choix des élèves à imprimer (rien de coché = toute la classe) */}
                <details className="rounded-xl border border-slate-200 bg-white">
                  <summary className="px-3 py-2 font-bold text-slate-700 cursor-pointer select-none">
                    Choisir les élèves à imprimer {picked.length > 0 ? `(${picked.length} coché${picked.length > 1 ? 's' : ''})` : '(toute la classe)'}
                  </summary>
                  <div className="px-3 pb-3 space-y-1 max-h-64 overflow-y-auto">
                    <label className="flex items-center gap-2 py-1 font-bold text-slate-800 cursor-pointer">
                      <input type="checkbox" checked={allPicked} onChange={() => setPicked(allPicked ? [] : results.rows.map((r) => r.s.id))} className="w-4 h-4 accent-emerald-600" />
                      Tout sélectionner
                    </label>
                    {results.rows.map((r) => (
                      <label key={r.s.id} className="flex items-center gap-2 py-0.5 text-slate-800 cursor-pointer">
                        <input type="checkbox" checked={picked.includes(r.s.id)} onChange={() => togglePick(r.s.id)} className="w-4 h-4 accent-emerald-600" />
                        {r.s.lastName} {r.s.firstName}
                      </label>
                    ))}
                  </div>
                </details>
              </>
            )}
            <div className="space-y-4">
              {showBulletins && shown.length === 0 && <p className="text-slate-400">Aucun élève dans cette classe.</p>}
              {shown.length > 0 && (
                <ul className="md:hidden rounded-2xl border border-slate-200 bg-white divide-y divide-slate-100">
                  {shown.map((r) => (
                    <li key={r.s.id}>
                      <button type="button" onClick={() => setOpenId(r.s.id)} className="w-full flex items-center justify-between gap-3 px-3 py-3 text-left cursor-pointer">
                        <span className="font-bold text-slate-900 min-w-0">{r.s.lastName} {r.s.firstName}</span>
                        <span className="shrink-0 px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold">Voir</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              {opened && (
                <div className="md:hidden fixed inset-0 z-[100] bg-slate-900/70 p-2 flex items-center justify-center" role="dialog" aria-modal="true" onClick={() => setOpenId('')}>
                  <div className="w-full max-w-lg max-h-[92dvh] flex flex-col rounded-2xl bg-white overflow-hidden" onClick={(e) => e.stopPropagation()}>
                    <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-200">
                      <p className="font-extrabold text-slate-900 truncate">{opened.s.lastName} {opened.s.firstName}</p>
                      <button type="button" onClick={() => setOpenId('')} className="px-3 py-1.5 rounded-lg bg-slate-100 font-bold text-slate-700 cursor-pointer">Fermer</button>
                    </div>
                    <div className="overflow-y-auto overscroll-contain">{sheet(opened)}</div>
                  </div>
                </div>
              )}
              {shown.map((r) => (
                <div key={r.s.id} className="hidden md:block mx-auto w-full max-w-[210mm] rounded-xl border border-slate-300 bg-white shadow-sm overflow-hidden">
                  {sheet(r)}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ─── CONFIGURATION ─── */}
        {tab === 'config' && canConfig && draft && (
          <div className="space-y-4 max-w-2xl">
            <div className="rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
              <p className="font-extrabold text-slate-900">Maternelle et primaire — barème et matières</p>
              <div className="space-y-1">
                <span className="font-bold text-slate-600 block">Maternelle dans la saisie des notes</span>
                <p className="text-[11px] text-slate-500">Cochée : la classe figure dans la saisie des notes des enseignants. Décochée : elle n’y figure plus.</p>
                <div className="flex flex-wrap gap-3">
                  {MATERNELLE_CLASSES.map((m) => {
                    const enrolled = students.some((s) => s.grade === m);
                    const added = readClassEntries(schoolSlug).some((e) => e.name === m && !e.hidden);
                    const hiddenNow = (draft.notesHidden || []).some((x) => x.toLowerCase() === m.toLowerCase());
                    const on = (enrolled || added) && !hiddenNow;
                    return (
                      <label key={m} className="inline-flex items-center gap-1.5 font-bold text-slate-800 cursor-pointer">
                        <input
                          type="checkbox"
                          className="w-4 h-4 accent-emerald-600"
                          checked={on}
                          onChange={() => {
                            const others = (draft.notesHidden || []).filter((x) => x.toLowerCase() !== m.toLowerCase());
                            if (on) {
                              setDraft({ ...draft, notesHidden: [...others, m] });
                              return;
                            }
                            setDraft({ ...draft, notesHidden: others });
                            if (!enrolled && !added) {
                              const rest = readClassEntries(schoolSlug).filter((e) => e.name !== m);
                              saveExtraClasses(schoolSlug, [...rest, { name: m, cycle: 'maternelle' }]);
                              setStudents(getLiveStudents([], schoolSlug));
                              window.dispatchEvent(new Event(DATA_UPDATED_EVENT));
                            }
                          }}
                        />
                        {m}
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-600">Moyenne sur :</span>
                {[10, 20].map((n) => (
                  <button key={n} type="button" onClick={() => setDraft({ ...draft, primaryScale: n as 10 | 20 })} className={`px-3 py-1.5 rounded-lg font-bold border cursor-pointer ${draft.primaryScale === n ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-700 border-slate-300'}`}>
                    {n}
                  </button>
                ))}
              </div>
              <div className="space-y-1">
                <span className="font-bold text-slate-600">Matières de :</span>
                <div className="flex flex-wrap gap-1.5">
                  {[{ id: '', label: 'Toutes les classes (liste commune)' }, ...primaryClasses.map((c) => ({ id: c, label: c }))].map((o) => {
                    const custom = o.id !== '' && !!draft.primaryByClass?.[o.id]?.length;
                    return (
                      <button key={o.id || 'all'} type="button" onClick={() => setCfgCls(o.id)} className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold border cursor-pointer ${cfgCls === o.id ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'}`}>
                        {o.label}{custom ? ' ●' : ''}
                      </button>
                    );
                  })}
                </div>
                <p className="text-[11px] text-slate-500">● = classe avec ses propres matières. Les autres classes suivent la liste commune.</p>
                <p className="text-[11px] text-slate-500">« Sur » = barème de la matière (5, 10, 30, 50, 100…). Vide = sur {draft.primaryScale}. La moyenne = total des points ÷ total des barèmes, ramené sur {draft.primaryScale}.</p>
              </div>
              {cfgCls === '' ? (
                <>
                  <SubjectEditor noCoeff scale={draft.primaryScale} list={draft.primarySubjects} onChange={(l) => setDraft({ ...draft, primarySubjects: l })} />
                  <button type="button" onClick={() => setDraft({ ...draft, primarySubjects: DEFAULT_PRIMARY_SUBJECTS.map((s) => ({ ...s })) })} className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer">
                    <RotateCcw className="w-3 h-3" /> Remettre Français, Mathématiques, Éveil au milieu, EPS
                  </button>
                </>
              ) : draft.primaryByClass?.[cfgCls] ? (
                <>
                  <SubjectEditor noCoeff scale={draft.primaryScale}
                    list={draft.primaryByClass[cfgCls]}
                    onChange={(l) => setDraft({ ...draft, primaryByClass: { ...(draft.primaryByClass || {}), [cfgCls]: l } })}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const next = { ...(draft.primaryByClass || {}) };
                      delete next[cfgCls];
                      setDraft({ ...draft, primaryByClass: next });
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-slate-500 hover:text-rose-700 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" /> {cfgCls} suit de nouveau la liste commune
                  </button>
                </>
              ) : (
                <div className="space-y-2">
                  <p className="text-slate-600">{cfgCls} utilise la liste commune : {draft.primarySubjects.map((s) => s.name).join(', ')}.</p>
                  <button
                    type="button"
                    onClick={() => setDraft({ ...draft, primaryByClass: { ...(draft.primaryByClass || {}), [cfgCls]: draft.primarySubjects.map((s) => ({ ...s })) } })}
                    className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 cursor-pointer"
                  >
                    Personnaliser les matières de {cfgCls}
                  </button>
                </div>
              )}
            </div>

            <p className="text-[11px] font-semibold text-emerald-700">✓ Les matières et le barème s’enregistrent automatiquement.</p>

            {/* Effacer les notes : pour la classe choisie ci-dessus et le trimestre choisi ici */}
            <div className="rounded-2xl border border-rose-200 bg-rose-50/40 p-4 space-y-2">
              <p className="font-extrabold text-rose-900">Effacer des notes</p>
              {cfgCls === '' ? (
                <p className="text-slate-600">Choisissez d’abord une classe ci-dessus pour effacer ses notes.</p>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <select value={term} onChange={(e) => setTerm(e.target.value)} className="px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 bg-white">
                    {TERMS.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                  <button
                    type="button"
                    onClick={async () => {
                      if (!(await askConfirm(`Effacer TOUTES les notes du primaire de ${cfgCls} pour ${term} ? Cette action est définitive.`, { confirmLabel: 'Tout effacer' }))) return;
                      const next = { ...readNotes(schoolSlug) };
                      students.filter((s) => s.grade === cfgCls).forEach((s) => delete next[`${term}|${s.id}`]);
                      next[`val|${term}|${cfgCls}`] = { v: '0' };
                      Object.keys(next).filter((k) => k.startsWith(`valt|${term}|${cfgCls}|`)).forEach((k) => (next[k] = { ...next[k], v: '0' }));
                      next[`pub|${term}|${cfgCls}`] = { v: '0' };
                      next[`hon|${term}|${cfgCls}`] = { v: '0' };
                      persistNotes(next);
                      clearValidatedClassRankings(cfgCls, term, schoolSlug);
                      say(`Notes de ${cfgCls} (${term}) effacées.`);
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-rose-700 bg-white border border-rose-300 hover:bg-rose-100 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Effacer les notes de {cfgCls} ({term})
                  </button>
                </div>
              )}
            </div>
            <p className="text-[11px] text-slate-500">Les matières du secondaire se règlent dans la page « Bulletins Secondaires ».</p>
          </div>
        )}
      </div>

      {/* ─── ZONE D'IMPRESSION : un bulletin A4 portrait par page ─── */}
      {tab === 'bulletins' && (
        <div className="pn-print hidden">
          {shown.map((r) => (
            <div key={r.s.id} className="pn-sheet">
              {sheet(r)}
            </div>
          ))}
        </div>
      )}
    </div>
  );

}

export type BulletinProps = {
  readOnly?: boolean;
  school: School;
  student: Student;
  cls: string;
  term: string;
  scale: number;
  subjects: Subj[];
  marks: Record<string, string>;
  avg: number | null;
  rank?: { rank: number; ex: boolean };
  ranked: number;
  total: number;
  classAvg: number | null;
  best: number | null;
  worst: number | null;
  subjectAvg: Record<string, number | null>;
  slug: string;
  onObservation: (v: string) => void;
};

/** Bulletin d'un élève : une feuille A4 en portrait (210 × 297 mm), texte compact, sans grandes marges. */
export function BulletinSheet(p: BulletinProps) {
  const { school, student: s, scale } = p;
  const male = s.gender === 'male';
  const appreciation = appreciationFor(p.avg, scale);
  const distinction = distinctionFor(p.avg, scale);
  const totals = primaryTotals(p.marks, p.subjects, scale);
  return (
    <div className="p-4 sm:p-5 text-slate-900 bg-white text-[11px] leading-snug" style={{ aspectRatio: undefined }}>
      <PrintSchoolHeader school={school} showEmblem />
      <div className="text-center py-1.5">
        <p className="text-sm font-black uppercase tracking-wide">Bulletin de notes — {p.term}</p>
        <p className="text-[10px] text-slate-600">Année scolaire {school.academicYear}</p>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 print:grid-cols-2 gap-x-4 gap-y-1 rounded-lg border border-slate-300 p-2">
        <p><span className="text-slate-500">Nom et prénoms : </span><b className="uppercase">{s.lastName} {s.firstName}</b></p>
        <p><span className="text-slate-500">Matricule : </span><b>{s.matricule || '—'}</b></p>
        <p><span className="text-slate-500">Classe : </span><b>{p.cls}</b> <span className="text-slate-500">· Effectif : </span><b>{p.total}</b></p>
        <p><span className="text-slate-500">Sexe : </span><b>{male ? 'Masculin' : 'Féminin'}</b>{s.dateOfBirth ? <> <span className="text-slate-500">· Né(e) le : </span><b>{s.dateOfBirth}</b></> : null}</p>
      </div>

      <table className="w-full mt-2 border-collapse">
        <thead>
          <tr className="bg-slate-100">
            <th className="border border-slate-400 px-2 py-0.5 text-left">Matières</th>
            <th className="border border-slate-400 px-1 py-0.5 sm:w-20 print:w-20">Note</th>
            <th className="border border-slate-400 px-1 py-0.5 sm:w-24 print:w-24">Moy. classe</th>
            <th className="border border-slate-400 px-1 sm:px-2 py-0.5 sm:w-32 print:w-32">Appréciation</th>
          </tr>
        </thead>
        <tbody>
          {p.subjects.map((x) => {
            const n = num(p.marks[x.name]);
            return (
              <tr key={x.name}>
                <td className="border border-slate-300 px-2 py-0.5 font-semibold">{x.name}{countsInAverage(x) ? '' : <span className="font-normal text-slate-400 text-[9px]"> (hors moyenne)</span>}</td>
                <td className="border border-slate-300 px-1 py-0.5 text-center font-bold">{fmt(n)} <span className="font-semibold text-slate-500">/ {x.max || scale}</span></td>
                <td className="border border-slate-300 px-1 py-0.5 text-center text-slate-600">{fmt(p.subjectAvg[x.name] ?? null)}</td>
                <td className="border border-slate-300 px-2 py-0.5 text-center">{n === null ? '' : appreciationFor(n, x.max || scale)}</td>
              </tr>
            );
          })}
          <tr className="bg-slate-100 font-black">
            <td className="border border-slate-400 px-2 py-0.5">Total des points</td>
            <td className="border border-slate-400 px-1 py-0.5 text-center">{totals.max ? `${fmt(totals.points)} / ${totals.max}` : '—'}</td>
            <td className="border border-slate-400" colSpan={2} />
          </tr>
        </tbody>
      </table>

      <div className="grid grid-cols-3 gap-2 mt-2">
        <div className="rounded-lg border-2 border-emerald-700 p-2 text-center">
          <p className="text-[9px] font-bold uppercase text-slate-500">Moyenne générale</p>
          <p className="text-base font-black text-emerald-800">{fmt(p.avg)} <span className="text-[10px] font-bold text-slate-500">/ {scale}</span></p>
        </div>
        <div className="rounded-lg border-2 border-emerald-700 p-2 text-center">
          <p className="text-[9px] font-bold uppercase text-slate-500">Rang</p>
          <p className="text-base font-black text-emerald-800">{p.rank ? rankLabel(p.rank.rank, p.rank.ex, male) : '—'} <span className="text-[10px] font-bold text-slate-500">/ {p.ranked || p.total}</span></p>
        </div>
        <div className="rounded-lg border-2 border-emerald-700 p-2 text-center">
          <p className="text-[9px] font-bold uppercase text-slate-500">Appréciation</p>
          <p className="text-sm font-black text-emerald-800">{appreciation || '—'}</p>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-2 mt-2 text-center text-[10px]">
        <p className="rounded border border-slate-300 py-1">Moyenne de la classe : <b>{fmt(p.classAvg)}</b></p>
        <p className="rounded border border-slate-300 py-1">Plus forte moyenne : <b>{fmt(p.best)}</b></p>
        <p className="rounded border border-slate-300 py-1">Plus faible moyenne : <b>{fmt(p.worst)}</b></p>
      </div>

      <div className="mt-2 rounded-lg border border-slate-300 p-2 space-y-1">
        <p className="font-bold">Distinction : <span className={distinction ? 'text-emerald-800' : 'text-slate-400'}>{distinction || 'Aucune'}</span></p>
        <p className="font-bold">Observations du maître / de la maîtresse :</p>
        <textarea
          value={p.marks._app || ''}
          readOnly={p.readOnly}
          onChange={(e) => p.onObservation(e.target.value)}
          rows={2}
          placeholder="Saisir une observation (facultatif)…"
          className="w-full resize-none bg-transparent text-[11px] outline-none placeholder:text-slate-300 print:placeholder-transparent"
        />
      </div>

      <div className="grid grid-cols-3 gap-2 mt-3 text-center text-[10px] font-bold">
        <div className="h-16 rounded-lg border border-slate-300 pt-1">Le Parent / Tuteur</div>
        <div className="h-16 rounded-lg border border-slate-300 pt-1">L’Enseignant(e)</div>
        <div className="h-16 rounded-lg border border-slate-300 pt-1 flex flex-col items-center">
          <span>Le Directeur / La Directrice</span>
          {/* Cachet du Directeur uniquement s'il a été enregistré dans Paramètres (jamais celui de la comptabilité). */}
          {school.directorStampUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={school.directorStampUrl} alt="Cachet du Directeur" className="max-h-11 max-w-full object-contain" />
          ) : null}
        </div>
      </div>
    </div>
  );
}
