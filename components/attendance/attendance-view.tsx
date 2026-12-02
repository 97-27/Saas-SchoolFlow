'use client';

import { ParentContact } from '@/components/ui/parent-contact';
import { schoolPhonesText } from '@/lib/data/school-phones';
import { sortStudentsAlpha } from '@/lib/utils/alpha';
import { getSubjectsForClass } from '@/components/grades/grades-view';
import React, { useState, useMemo, useEffect } from 'react';
import { Student, School } from '@/lib/data/types';
import { formatDate } from '@/lib/utils/formatters';
import { getLiveStudents, getLiveSchool, getLiveInvoices, getLiveStaffUsers, DATA_UPDATED_EVENT } from '@/lib/data/live-store';
import { splitTeachingList } from '@/lib/data/teaching';
import { extraClassNames, refreshExtraClasses } from '@/lib/data/school-structure';
import { getBoarderStudentIds } from '@/lib/data/boarding';
import { canNotifyParents } from '@/lib/auth/roles';
import { GenderBadge } from '@/components/ui/badge';
import { FrenchDateInput } from '@/components/ui/french-date-input';
import {
  Clock,
  Users,
  Search,
  CheckCircle2,
  XCircle,
  AlertCircle,
  MessageCircle,
  Save,
  Building2,
  Layers,
  CheckCheck,
  Lock,
  Unlock,
  ShieldAlert,
  X,
} from 'lucide-react';

interface AttendanceViewProps {
  initialStudents: Student[];
  school: School;
  schoolSlug: string;
}

type AttendanceStatus = 'present' | 'absent' | 'late';
/**
 * notifiedAt / notifiedBy : le parent a été averti par WhatsApp (date et auteur). Enregistré avec
 * l'appel, donc dans Supabase (cloud-kv) et dans les Archives des années : l'école peut prouver,
 * même des années plus tard, qu'elle a prévenu la famille.
 */
type AttendanceRec = {
  status: AttendanceStatus;
  reason: string;
  notifiedAt?: string;
  notifiedBy?: string;
  /** Secondaire : matière du cours et enseignant qui a fait l'appel (visibles par la Direction). */
  subject?: string;
  teacher?: string;
  recordedAt?: string;
};

// Toutes les classes font l'appel avant le cours : Maternelle, Primaire et Collège.
// (Mêmes intitulés que les fiches élèves.)
const BASE_CYCLES = [
  { id: 'maternelle', label: 'Maternelle', classes: ['Maternelle (P.S.)', 'Maternelle (M.S.)', 'Maternelle (G.S.)'] },
  { id: 'primaire', label: 'Primaire (CP1 à CM2)', classes: ['CP1', 'CP2', 'CE1', 'CE2', 'CM1', 'CM2'] },
  { id: 'secondaire', label: 'Secondaire (6ème à Terminale)', classes: ['6ème', '5ème', '4ème', '3ème', '2nde A', '2nde C', '1ère A', '1ère D', 'Tle A', 'Tle D'] },
] as const;
type CycleId = (typeof BASE_CYCLES)[number]['id'];

const timeSlots = [
  { id: 'slot-1', label: 'De 08h à 10h', period: 'Matin Session 1', time: '08h00 - 10h00' },
  { id: 'slot-2', label: 'De 10h à 12h (Midi)', period: 'Matin Session 2', time: '10h00 - 12h00' },
  { id: 'slot-3', label: 'De 14h à 16h', period: 'Après-midi Session 1', time: '14h00 - 16h00' },
  { id: 'slot-4', label: 'De 16h à 17h30', period: 'Après-midi Session 2', time: '16h00 - 17h30' },
];

export function AttendanceView({
  initialStudents,
  school,
  schoolSlug,
}: AttendanceViewProps) {
  const [students, setStudents] = useState<Student[]>(initialStudents);
  const [currentSchool, setCurrentSchool] = useState<School>(school);
  // Classes ajoutées par la Direction : ajoutées à la fin de leur cycle.
  const [extraTick, setExtraTick] = useState(0);
  useEffect(() => {
    const on = () => {
      refreshExtraClasses(schoolSlug);
      setExtraTick((t) => t + 1);
    };
    on();
    window.addEventListener(DATA_UPDATED_EVENT, on);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, on);
  }, [schoolSlug]);
  const CYCLES = useMemo(
    () => BASE_CYCLES.map((c) => ({ id: c.id, label: c.label, classes: [...c.classes, ...extraClassNames(c.id)] as readonly string[] })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [extraTick]
  );
  const [selectedDate, setSelectedDate] = useState<string>(() => new Date().toISOString().split('T')[0]);
  const [selectedSlot, setSelectedSlot] = useState<string>('slot-1');
  const [selectedCycleTab, setSelectedCycleTab] = useState<CycleId>('maternelle');
  const [selectedClass, setSelectedClass] = useState<string>('Maternelle (P.S.)');
  const [searchQuery, setSearchQuery] = useState('');
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [statusFilter, setStatusFilter] = useState<'all' | 'present' | 'absent' | 'late'>('all');
  // Internes (déjà dans l'établissement) / externes (viennent de l'extérieur).
  const [residenceFilter, setResidenceFilter] = useState<'all' | 'interne' | 'externe'>('all');
  const [boarderIds, setBoarderIds] = useState<Set<string>>(new Set());
  // Alertes WhatsApp aux parents : Direction seulement (pas les enseignants).
  const [canAlertParents, setCanAlertParents] = useState(false);
  useEffect(() => {
    try {
      const session = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || 'null');
      setCanAlertParents(canNotifyParents(session?.roleId));
    } catch {
      setCanAlertParents(false);
    }
  }, []);

  // Un enseignant ne voit QUE ses classes et ses matières, telles que la Direction les a
  // enregistrées dans « Administration & Codes ». null = pas de restriction (Direction, éducateurs…).
  const [teacherScope, setTeacherScope] = useState<{ classes: string[]; subjects: string[] } | null>(null);
  useEffect(() => {
    const load = () => {
      try {
        const session = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || 'null');
        if (session?.roleId !== 'enseignant') {
          setTeacherScope(null);
          return;
        }
        const me = getLiveStaffUsers(schoolSlug).find(
          (u) => u.roleId === 'enseignant' && ((session.staffId && u.id === session.staffId) || (session.authCode && String(u.authCode).toUpperCase() === String(session.authCode).toUpperCase()))
        );
        const isAll = (v: string) => /^toutes?\b/i.test(v);
        const classes = splitTeachingList(me?.assignedClasses || '').filter((c) => !isAll(c));
        const subjects = splitTeachingList(me?.subjectOrGrade || '').filter((c) => !isAll(c));
        setTeacherScope({ classes, subjects });
      } catch {
        setTeacherScope(null);
      }
    };
    load();
    window.addEventListener(DATA_UPDATED_EVENT, load);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, load);
  }, [schoolSlug]);
  const classAllowed = (cls: string) =>
    !teacherScope || teacherScope.classes.length === 0 || teacherScope.classes.some((a) => cls === a || cls.startsWith(a));

  // Sécurité : Verrouillage de la session d'appel
  const lockKey = `schoolflow_attendance_locked_${schoolSlug}_${selectedDate}_${selectedSlot}_${selectedClass}`;
  const [isSessionLocked, setIsSessionLocked] = useState<boolean>(false);
  const [showUnlockModal, setShowUnlockModal] = useState<boolean>(false);
  const [unlockReason, setUnlockReason] = useState<string>('');
  const [unlockTeacherName, setUnlockTeacherName] = useState<string>('');

  // Réouverture d'un appel verrouillé : le Fondateur, le DGA et le Directeur rouvrent directement ;
  // les autres demandent un code à la Direction (dans l'application), le code revient ici.
  type UnlockReq = { id: string; scope: string; label: string; name: string; reason: string; at: string; status: string; code?: string; grantedBy?: string };
  const [unlockMgr, setUnlockMgr] = useState(false);
  const [unlockReqs, setUnlockReqs] = useState<UnlockReq[]>([]);
  const [unlockCode, setUnlockCode] = useState('');
  const [unlockBusy, setUnlockBusy] = useState(false);
  const [unlockMsg, setUnlockMsg] = useState('');
  const unlockCall = async (method: 'GET' | 'POST', payload?: any) => {
    const res = await fetch('/api/unlock-requests', {
      method,
      cache: 'no-store',
      ...(payload ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) } : {}),
    });
    const j = await res.json().catch(() => null);
    if (!res.ok || !j?.success) throw new Error(j?.error || 'Action impossible. Réessayez.');
    return j;
  };
  const refreshUnlock = async () => {
    try {
      const j = await unlockCall('GET');
      setUnlockMgr(!!j.manager);
      setUnlockReqs(j.items || []);
    } catch {}
  };
  useEffect(() => {
    refreshUnlock();
    const t = setInterval(refreshUnlock, 8000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const sessionLabel = () => {
    try {
      const s = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || 'null');
      return s?.fullName || s?.name || s?.roleId || '';
    } catch {
      return '';
    }
  };
  const myUnlockReq = unlockReqs.find((r) => r.scope === lockKey && (r.status === 'pending' || r.status === 'granted' || r.status === 'locked'));
  const unlockFeedback = async (fn: () => Promise<void>) => {
    setUnlockBusy(true);
    setUnlockMsg('');
    try {
      await fn();
    } catch (e: any) {
      setUnlockMsg(e?.message || 'Action impossible.');
    } finally {
      setUnlockBusy(false);
    }
  };

  // Map des présences : [slotId_date_studentId] -> { status, reason }. Persistée dans
  // localStorage (clé propre à l'école) : sans cette persistance, "Valider & Verrouiller
  // l'Appel" n'écrivait qu'un simple drapeau de verrouillage, jamais les présences/absences
  // elles-mêmes — un rechargement de page effaçait silencieusement tout l'appel du jour, malgré
  // le message "sauvegardée et sécurisée avec succès".
  const attendanceStorageKey = `schoolflow_attendance_records_v1_${schoolSlug}`;

  // Lit toujours la version la plus fraîche depuis localStorage juste avant de fusionner un
  // changement, plutôt que de se fier à la copie en mémoire chargée une seule fois au montage :
  // sans cela, un enseignant qui ouvre l'appel d'une classe pendant qu'un autre enseignant (autre
  // onglet/appareil) enregistre l'appel d'une autre classe voit sa propre sauvegarde réécrire
  // l'intégralité de la carte des présences avec sa copie périmée, effaçant silencieusement les
  // présences que l'autre venait d'enregistrer.
  const readFreshAttendanceMap = (): Record<string, AttendanceRec> => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = localStorage.getItem(attendanceStorageKey);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  };
  const persistAttendanceMap = (map: Record<string, AttendanceRec>) => {
    if (typeof window === 'undefined') return;
    try {
      localStorage.setItem(attendanceStorageKey, JSON.stringify(map));
    } catch (e) {}
  };

  const [attendanceMap, setAttendanceMap] = useState<Record<string, AttendanceRec>>(
    readFreshAttendanceMap
  );

  // Synchronisation des élèves et de l'école
  useEffect(() => {
    const refresh = () => {
      const live = getLiveStudents(initialStudents, schoolSlug);
      setStudents(live);
      setCurrentSchool(getLiveSchool(schoolSlug, school));
      setBoarderIds(getBoarderStudentIds(live, schoolSlug, getLiveInvoices([], schoolSlug)));
    };
    refresh();

    const handleUpdate = refresh;
    window.addEventListener(DATA_UPDATED_EVENT, handleUpdate);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, handleUpdate);
  }, [initialStudents, schoolSlug, school]);

  // Vérifier si la session courante est verrouillée (et suivre les appels faits sur un autre
  // appareil : présences et verrous arrivent de la base via cloud-kv).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const readLock = () => {
      try {
        setIsSessionLocked(localStorage.getItem(lockKey) === 'true');
      } catch (e) {
        setIsSessionLocked(false);
      }
    };
    readLock();
    const handleCloud = (e: Event) => {
      const keys: string[] = (e as CustomEvent)?.detail?.keys || [];
      if (keys.includes(lockKey)) readLock();
      if (keys.includes(attendanceStorageKey)) setAttendanceMap(readFreshAttendanceMap());
    };
    window.addEventListener(DATA_UPDATED_EVENT, handleCloud);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, handleCloud);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lockKey, attendanceStorageKey]);

  // Classes du cycle choisi (Maternelle, Primaire ou Collège)
  const visibleCycles = useMemo(
    () => CYCLES.filter((c) => (c.classes as readonly string[]).some(classAllowed)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [teacherScope, CYCLES]
  );
  const displayedClasses = useMemo<readonly string[]>(() => {
    return (CYCLES.find((c) => c.id === selectedCycleTab)?.classes || []).filter(classAllowed);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCycleTab, teacherScope, CYCLES]);
  // La sélection reste toujours dans les classes autorisées (enseignant : seulement les siennes).
  useEffect(() => {
    if (!teacherScope || visibleCycles.length === 0) return;
    if (!classAllowed(selectedClass)) {
      const cycle = visibleCycles[0];
      setSelectedCycleTab(cycle.id);
      setSelectedClass((cycle.classes as readonly string[]).find(classAllowed) || cycle.classes[0]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [teacherScope, visibleCycles, selectedClass]);

  // Élèves de la classe choisie
  const classStudents = useMemo(() => {
    return sortStudentsAlpha(students.filter((s) => s.grade === selectedClass));
  }, [students, selectedClass]);

  // Initialisation par défaut de la feuille d'appel pour ce créneau et cette date : tout élève
  // sans présence déjà saisie démarre "présent" par défaut, jamais présumé absent — un vrai
  // appel n'a pas encore été pris tant que l'enseignant n'a rien coché.
  useEffect(() => {
    // Se resynchronise depuis la version la plus fraîche à chaque changement de classe/date/
    // créneau (et non depuis la copie en mémoire chargée au montage) pour refléter tout de suite
    // les présences déjà enregistrées par un autre enseignant/onglet entre-temps.
    setAttendanceMap(readFreshAttendanceMap());
  }, [classStudents, selectedDate, selectedSlot]);

  // Secondaire (collège / lycée) : plusieurs professeurs, donc l'enseignant choisit d'abord sa matière.
  const isSecondary = selectedCycleTab === 'secondaire';
  const [selectedSubject, setSelectedSubject] = useState('');
  // Un enseignant ne choisit que SES matières (celles enregistrées par la Direction) : le message
  // aux parents nomme alors la bonne matière (Français, Arabe, Anglais, Physique…).
  const teacherSubjects = teacherScope?.subjects || [];
  const subjectChoices = useMemo(() => {
    const all = isSecondary ? getSubjectsForClass(selectedClass).map((s) => s.name) : [];
    // Toutes les matières attribuées par la Direction sont proposées à l'enseignant, sans les filtrer
    // par le programme de la classe (un nom légèrement différent faisait disparaître une matière).
    if (teacherSubjects.length === 0) return all;
    return teacherSubjects;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSecondary, selectedClass, teacherScope]);
  const showSubjectPicker = isSecondary || teacherSubjects.length > 0;
  useEffect(() => {
    if (!showSubjectPicker) setSelectedSubject('');
    else if (selectedSubject && !subjectChoices.includes(selectedSubject)) setSelectedSubject('');
    else if (!selectedSubject && subjectChoices.length === 1) setSelectedSubject(subjectChoices[0]);
  }, [showSubjectPicker, subjectChoices, selectedSubject]);
  const needSubject = showSubjectPicker && !selectedSubject;
  const sessionActor = (() => {
    try {
      const s = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || 'null');
      return String(s?.pureName || s?.fullName || s?.role || '').trim();
    } catch {
      return '';
    }
  })();
  const metaForRecord = () => ({
    ...(showSubjectPicker && selectedSubject ? { subject: selectedSubject } : {}),
    teacher: sessionActor,
    recordedAt: new Date().toISOString(),
  });

  // Changer le statut d'un élève (si non verrouillé)
  const setStudentStatus = (studentId: string, status: AttendanceStatus) => {
    if (isSessionLocked) {
      alert("Cette session d'appel est verrouillée pour des raisons de sécurité. Veuillez demander un déverrouillage pour modifier.");
      return;
    }
    if (needSubject) {
      alert("Choisissez d'abord la matière du cours (ex. Physique-Chimie) avant de faire l'appel.");
      return;
    }
    const key = `${selectedDate}_${selectedSlot}_${studentId}`;
    const fresh = readFreshAttendanceMap();
    const next = {
      ...fresh,
      [key]: {
        ...fresh[key],
        status,
        reason: status === 'present' ? '' : fresh[key]?.reason || (status === 'absent' ? 'Non justifié' : ''),
        ...metaForRecord(),
      },
    };
    setAttendanceMap(next);
    persistAttendanceMap(next);
  };

  // Bouton « OK » du motif : le motif est (ré)enregistré avec la matière et l'enseignant, tout de
  // suite, sans attendre la validation de l'appel. La Direction le voit et il part dans le message.
  const [reasonSaved, setReasonSaved] = useState<Record<string, boolean>>({});
  const confirmReason = (key: string) => {
    const fresh = readFreshAttendanceMap();
    if (!fresh[key]) return;
    const next = { ...fresh, [key]: { ...fresh[key], ...metaForRecord() } };
    setAttendanceMap(next);
    persistAttendanceMap(next);
    setReasonSaved((r) => ({ ...r, [key]: true }));
  };

  // Marquer toute la classe comme présente
  const markAllPresent = () => {
    if (isSessionLocked) return;
    if (needSubject) {
      alert("Choisissez d'abord la matière du cours avant de faire l'appel.");
      return;
    }
    const fresh = readFreshAttendanceMap();
    const next = { ...fresh };
    classStudents.forEach((stu) => {
      const key = `${selectedDate}_${selectedSlot}_${stu.id}`;
      next[key] = { ...fresh[key], status: 'present', reason: '', ...metaForRecord() };
    });
    setAttendanceMap(next);
    persistAttendanceMap(next);
  };

  // Enregistrer et verrouiller la session
  const handleSaveAndLock = () => {
    if (needSubject) {
      alert("Choisissez d'abord la matière du cours avant de valider l'appel.");
      return;
    }
    // L'appel validé est écrit en entier (présents compris), avec la matière et l'enseignant :
    // la Direction voit ainsi exactement ce qui a été fait, sans avoir à interroger l'enseignant.
    const fresh = readFreshAttendanceMap();
    const full = { ...fresh };
    classStudents.forEach((stu) => {
      const key = `${selectedDate}_${selectedSlot}_${stu.id}`;
      full[key] = { ...(fresh[key] || { status: 'present' as AttendanceStatus, reason: '' }), ...metaForRecord() };
    });
    setAttendanceMap(full);
    persistAttendanceMap(full);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(lockKey, 'true');
      } catch (e) {
        // ignore
      }
    }
    setIsSessionLocked(true);
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 5000);
  };

  // Confirmer le déverrouillage avec motif
  const handleConfirmUnlock = (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockReason.trim()) return;

    if (typeof window !== 'undefined') {
      try {
        // 'false' plutôt qu'un effacement : le déverrouillage part ainsi en base (cloud-kv).
        localStorage.setItem(lockKey, 'false');
      } catch (e) {
        // ignore
      }
    }
    setIsSessionLocked(false);
    setShowUnlockModal(false);
    setUnlockReason('');
    setUnlockTeacherName('');
  };

  // Créneau actif
  const currentSlotObj = useMemo(() => {
    return timeSlots.find((s) => s.id === selectedSlot) || timeSlots[0];
  }, [selectedSlot]);

  // Filtrage des élèves
  const filteredStudents = useMemo(() => {
    return classStudents.filter((stu) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        q === '' ||
        stu.fullName.toLowerCase().includes(q) ||
        stu.matricule.toLowerCase().includes(q) ||
        stu.studentNumber.toLowerCase().includes(q);

      const key = `${selectedDate}_${selectedSlot}_${stu.id}`;
      const record = attendanceMap[key] || { status: 'present', reason: '' };
      const matchesStatus = statusFilter === 'all' || record.status === statusFilter;
      const isBoarder = boarderIds.has(stu.id);
      const matchesResidence =
        residenceFilter === 'all' || (residenceFilter === 'interne' ? isBoarder : !isBoarder);

      return matchesSearch && matchesStatus && matchesResidence;
    });
  }, [classStudents, searchQuery, selectedDate, selectedSlot, attendanceMap, statusFilter, residenceFilter, boarderIds]);

  const boarderCount = useMemo(() => classStudents.filter((s) => boarderIds.has(s.id)).length, [classStudents, boarderIds]);

  // Statistiques du créneau
  const stats = useMemo(() => {
    let present = 0;
    let absent = 0;
    let late = 0;

    classStudents.forEach((stu) => {
      const key = `${selectedDate}_${selectedSlot}_${stu.id}`;
      const rec = attendanceMap[key];
      if (rec?.status === 'absent') absent++;
      else if (rec?.status === 'late') late++;
      else present++;
    });

    const total = classStudents.length;
    const rate = total > 0 ? (((present + late) / total) * 100).toFixed(0) : '100';

    return { total, present, absent, late, rate };
  }, [classStudents, selectedDate, selectedSlot, attendanceMap]);

  // Trace de l'avertissement envoyé au parent (même après verrouillage de l'appel : prévenir la
  // famille ne modifie pas l'appel lui-même).
  const markParentNotified = (studentId: string) => {
    const key = `${selectedDate}_${selectedSlot}_${studentId}`;
    let by = '';
    try {
      const s = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || 'null');
      by = String(s?.pureName || s?.fullName || s?.role || '').trim();
    } catch (e) {}
    const fresh = readFreshAttendanceMap();
    if (!fresh[key]) return;
    const next = { ...fresh, [key]: { ...fresh[key], notifiedAt: new Date().toISOString(), notifiedBy: by } };
    setAttendanceMap(next);
    persistAttendanceMap(next);
  };

  const notifiedLabel = (rec: AttendanceRec | undefined) =>
    rec?.notifiedAt
      ? `Parent averti le ${new Date(rec.notifiedAt).toLocaleDateString('fr-FR')} à ${new Date(rec.notifiedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}${rec.notifiedBy ? ` par ${rec.notifiedBy}` : ''}`
      : '';

  // Générateur de message WhatsApp DISTINCT pour Retard vs Absence
  const generateParentWhatsAppUrl = (stu: Student, isLate: boolean, customReason: string) => {
    const parentPhone = (stu.whatsappPhone || stu.guardianPhone || '').replace(/\D/g, '');
    const cleanPhone = parentPhone.startsWith('225') ? parentPhone : `225${parentPhone}`;
    const dateFormatted = formatDate(selectedDate);

    let text = '';

    // Secondaire : le message nomme la matière et l'enseignant qui a fait l'appel.
    const rec = attendanceMap[`${selectedDate}_${selectedSlot}_${stu.id}`];
    const courseText = rec?.subject
      ? `cours de *${rec.subject}*${rec.teacher ? ` (enseignant : *${rec.teacher}*)` : ''}, ${currentSlotObj.time}`
      : `cours de *${currentSlotObj.label}* (*${currentSlotObj.time}*)`;

    if (isLate) {
      text =
        `*⚠️ ${currentSchool.name.toUpperCase()} — NOTIFICATION DE RETARD SCOLAIRE*\n\n` +
        `Bonjour Cher Parent (${stu.guardianName}),\n\n` +
        `Nous vous informons par la présente que votre enfant *${stu.fullName}* (Classe de *${stu.grade}*) est arrivé(e) en *RETARD* le *${dateFormatted}* lors du ${courseText}${
          customReason ? ` — Détail / Motif : ${customReason}` : ''
        }.\n\n` +
        `📞 Merci de sensibiliser votre enfant sur l'importance du respect des horaires et de la ponctualité aux cours.\n` +
        `Vie Scolaire : ${schoolPhonesText(currentSchool)}.\n\n` +
        `_Direction des Études — ${currentSchool.shortName || currentSchool.name}_`;
    } else {
      text =
        `*⚠️ ${currentSchool.name.toUpperCase()} — NOTIFICATION D'ABSENCE SCOLAIRE*\n\n` +
        `Bonjour Cher Parent (${stu.guardianName}),\n\n` +
        `Nous vous informons par la présente que votre enfant *${stu.fullName}* (Classe de *${stu.grade}*) a été marqué(e) *ABSENT(E)* le *${dateFormatted}* lors du ${courseText}${
          customReason ? ` — Motif : ${customReason}` : ''
        }.\n\n` +
        `📞 Merci de contacter immédiatement la Vie Scolaire au ${
          schoolPhonesText(currentSchool)
        } afin de justifier cette absence.\n\n` +
        `_Direction des Études — ${currentSchool.shortName || currentSchool.name}_`;
    }

    return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(text)}`;
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Direction : demandes de réouverture d'appel envoyées par les enseignants */}
      {unlockMgr && unlockReqs.filter((r) => r.status !== 'used').length > 0 && (
        <div className="bg-white p-4 rounded-2xl border border-amber-300 shadow-xs space-y-2">
          <p className="text-sm font-extrabold text-slate-900 font-heading">Demandes de réouverture d’appel</p>
          {unlockReqs
            .filter((r) => r.status !== 'used')
            .map((r) => (
              <div key={r.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div className="min-w-0 text-xs">
                  <p className="font-bold text-slate-900">{r.name} — {r.label}</p>
                  <p className="text-slate-600">« {r.reason} »</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {r.code && <span className="px-3 py-1.5 rounded-xl bg-slate-900 text-white font-mono text-base font-extrabold tracking-[0.25em]">{r.code}</span>}
                  <button
                    type="button"
                    disabled={unlockBusy}
                    onClick={() =>
                      unlockFeedback(async () => {
                        await unlockCall('POST', { action: 'grant', id: r.id, by: sessionLabel(), renew: r.status === 'locked' });
                        await refreshUnlock();
                      })
                    }
                    className="px-3 py-2 rounded-xl text-xs font-bold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 cursor-pointer"
                  >
                    {r.status === 'granted' ? 'Code envoyé à l’enseignant' : r.status === 'locked' ? 'Nouveau code' : 'Donner le code'}
                  </button>
                </div>
              </div>
            ))}
          {unlockMsg && <p className="text-xs font-semibold text-rose-700">{unlockMsg}</p>}
        </div>
      )}
      {/* 1. Header principal */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 print:hidden">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl lg:text-2xl font-extrabold text-slate-900 tracking-tight font-heading">
              Présences & Absences (Secondaire)
            </h1>
            <span className="inline-flex px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200 shadow-2xs">
              {currentSchool.academicYear}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1 font-sans">
            Pointage horaire des cours, alertes WhatsApp ciblées (Retards & Absences)
          </p>
        </div>

        {/* Actions Rapides & Verrouillage */}
        <div className="flex items-center gap-2 flex-wrap">
          {!isSessionLocked ? (
            <>
              <button
                type="button"
                onClick={markAllPresent}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 transition-all shadow-2xs cursor-pointer"
              >
                <CheckCheck className="w-3.5 h-3.5 text-emerald-600" />
                <span>Tous Présents</span>
              </button>

              <button
                type="button"
                onClick={handleSaveAndLock}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 shadow-sm shadow-emerald-600/30 transition-all transform hover:-translate-y-0.5 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>Valider & Verrouiller l&apos;Appel</span>
              </button>
            </>
          ) : (
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-emerald-100 text-emerald-900 border border-emerald-300 shadow-2xs">
                <Lock className="w-3.5 h-3.5 text-emerald-700" />
                <span>Appel Validé & Verrouillé ({currentSlotObj.label})</span>
              </span>

              <button
                type="button"
                onClick={() => setShowUnlockModal(true)}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-amber-900 bg-amber-50 hover:bg-amber-100 border border-amber-300 transition-all cursor-pointer"
                title="Demander une autorisation pour modifier"
              >
                <Unlock className="w-3.5 h-3.5 text-amber-700" />
                <span>Demander Déverrouillage</span>
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Alerte de confirmation de sauvegarde */}
      {savedSuccess && (
        <div className="fixed bottom-4 right-4 left-4 sm:left-auto sm:max-w-sm z-[100] shadow-2xl bg-emerald-50 border border-emerald-200 text-emerald-800 p-4 rounded-2xl flex items-center justify-between text-xs font-semibold animate-in fade-in">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              La feuille d&apos;appel de la classe <strong>{selectedClass}</strong> pour le créneau <strong>{currentSlotObj.label}</strong> ({formatDate(selectedDate)}) a été validée, sauvegardée et sécurisée avec succès !
            </span>
          </div>
          <button type="button" onClick={() => setSavedSuccess(false)} className="text-emerald-700 font-bold">
            ✕
          </button>
        </div>
      )}

      {/* 2. Sélection du Créneau Horaire & Date Picker Élégant */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-3">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <span className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
            <Clock className="w-4 h-4 text-emerald-600" />
            <span>1. Choisissez la date et le créneau horaire du cours :</span>
          </span>

          {/* SÉLECTEUR DE DATE FRANÇAIS HAUT DE GAMME */}
          <div className="w-full sm:w-60">
            <FrenchDateInput
              value={selectedDate}
              onChange={setSelectedDate}
              placeholder="Date de l'appel (JJ/MM/AAAA)"
            />
          </div>
        </div>

        {/* 4 Boutons de Créneaux */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {timeSlots.map((slot) => {
            const isSelected = selectedSlot === slot.id;
            return (
              <button
                key={slot.id}
                type="button"
                onClick={() => setSelectedSlot(slot.id)}
                className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex items-center justify-between ${
                  isSelected
                    ? 'bg-slate-900 text-white border-slate-900 shadow-md'
                    : 'bg-slate-50/80 text-slate-700 border-slate-200 hover:bg-slate-100'
                }`}
              >
                <div>
                  <span className="text-xs font-black block font-heading">{slot.label}</span>
                  <span className={`text-[10.5px] block ${isSelected ? 'text-emerald-300' : 'text-slate-500'}`}>
                    {slot.period} ({slot.time})
                  </span>
                </div>
                <div
                  className={`w-7 h-7 rounded-xl flex items-center justify-center font-bold text-xs ${
                    isSelected ? 'bg-emerald-600 text-white' : 'bg-white text-slate-400 border border-slate-200'
                  }`}
                >
                  ✓
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Matière du cours (secondaire) : l'enseignant la choisit avant l'appel ; elle figure dans le message aux parents */}
      {showSubjectPicker && (
        <div className={`rounded-2xl border p-3.5 flex flex-col sm:flex-row sm:items-center gap-2.5 ${needSubject ? 'bg-amber-50 border-amber-300' : 'bg-emerald-50 border-emerald-200'}`}>
          <label htmlFor="att-subject" className="text-xs font-extrabold text-slate-800 font-heading shrink-0">
            Matière du cours *
          </label>
          <select
            id="att-subject"
            value={selectedSubject}
            onChange={(e) => setSelectedSubject(e.target.value)}
            className="flex-1 px-3 py-2 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-900 cursor-pointer"
          >
            <option value="">— Choisir la matière (Français, Mathématiques, Physique-Chimie…) —</option>
            {subjectChoices.map((s) => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          {needSubject && <span className="text-[11px] font-semibold text-amber-800">Choisissez la matière avant de faire l’appel.</span>}
        </div>
      )}

      {/* Appels du jour, tels que les enseignants les ont faits (Direction, Secrétaire…) */}
      {(() => {
        const prefix = `${selectedDate}_`;
        const byId = new Map(students.map((s) => [s.id, s]));
        const slotLabel = (id: string) => timeSlots.find((t) => t.id === id)?.time || id;
        type Row = { stu: Student; status: AttendanceStatus; slot: string; subject?: string; teacher?: string; reason: string };
        const rows: Row[] = [];
        const roll = new Map<string, { teacher?: string; subject?: string; recordedAt?: string; present: number; absent: number; late: number; cls: string; slot: string }>();
        Object.entries(attendanceMap).forEach(([k, rec]) => {
          if (!k.startsWith(prefix)) return;
          const parts = k.slice(prefix.length).split('_');
          const slot = parts[0];
          const stu = byId.get(parts.slice(1).join('_'));
          if (!stu || !rec) return;
          // Un enseignant ne voit que les appels faits par lui-même, jamais ceux de ses collègues.
          if (teacherScope && (!classAllowed(stu.grade) || (rec.teacher && sessionActor && rec.teacher !== sessionActor))) return;
          const rk = `${slot}|${stu.grade}|${rec.subject || ''}|${rec.teacher || ''}`;
          const cur = roll.get(rk) || { teacher: rec.teacher, subject: rec.subject, recordedAt: rec.recordedAt, present: 0, absent: 0, late: 0, cls: stu.grade, slot };
          cur[rec.status] += 1;
          roll.set(rk, cur);
          if (rec.status !== 'present') rows.push({ stu, status: rec.status, slot, subject: rec.subject, teacher: rec.teacher, reason: rec.reason });
        });
        if (roll.size === 0) return null;
        // Un élève = UNE ligne pour la journée (jamais compté deux fois selon les heures de cours).
        const perStudent = new Map<string, { stu: Student; absent: boolean; details: Row[] }>();
        rows.forEach((r) => {
          const cur = perStudent.get(r.stu.id) || { stu: r.stu, absent: false, details: [] as Row[] };
          if (r.status === 'absent') cur.absent = true;
          cur.details.push(r);
          perStudent.set(r.stu.id, cur);
        });
        const aggregated = Array.from(perStudent.values()).sort(
          (a, b) => a.stu.grade.localeCompare(b.stu.grade, 'fr') || a.stu.fullName.localeCompare(b.stu.fullName, 'fr')
        );
        const absentStudents = aggregated.filter((a) => a.absent).length;
        const lateOnlyStudents = aggregated.length - absentStudents;
        const sortedRows = aggregated;
        return (
          <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-3 print:hidden">
            <div>
              <h2 className="text-sm font-extrabold text-slate-900 font-heading">Appels du {formatDate(selectedDate)} — vue Direction</h2>
              <p className="text-[11px] text-slate-500">Ce que chaque enseignant a enregistré : classe, matière, créneau, absents et retards.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              {Array.from(roll.values()).map((r, i) => (
                <span key={i} className="px-2.5 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-700">
                  <b className="text-slate-900">{r.cls}</b>
                  {r.subject ? ` · ${r.subject}` : ''} · {slotLabel(r.slot)}
                  {r.teacher ? ` · ${r.teacher}` : ''} — ✓ {r.present} · ✗ {r.absent} · ⏱ {r.late}
                </span>
              ))}
            </div>
            {sortedRows.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs min-w-[560px]">
                  <thead>
                    <tr className="bg-slate-100/90 text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
                      <th className="py-2 px-3">Élève</th>
                      <th className="py-2 px-3">Classe</th>
                      <th className="py-2 px-3">Statut</th>
                      <th className="py-2 px-3">Matière / Enseignant</th>
                      <th className="py-2 px-3">Créneau</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {sortedRows.map((r, i) => (
                      <tr key={i}>
                        <td className="py-2 px-3 font-bold text-slate-900">{r.stu.fullName}</td>
                        <td className="py-2 px-3 text-slate-600">{r.stu.grade}</td>
                        <td className="py-2 px-3">
                          <span className={`px-2 py-0.5 rounded-full text-[10.5px] font-bold border ${r.absent ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-amber-50 text-amber-800 border-amber-200'}`}>
                            {r.absent ? 'Absent' : 'En retard'}
                          </span>
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          {r.details.map((d, k) => (
                            <span key={k} className="block">
                              {d.status === 'late' ? '⏱ ' : ''}{[d.subject, d.teacher].filter(Boolean).join(' — ') || '—'}
                            </span>
                          ))}
                        </td>
                        <td className="py-2 px-3 text-slate-600">
                          {r.details.map((d, k) => (
                            <span key={k} className="block">{slotLabel(d.slot)}</span>
                          ))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot>
                    <tr className="bg-slate-900 text-white text-xs font-extrabold">
                      <td className="py-2.5 px-3" colSpan={5}>
                        Total du jour : {absentStudents} élève(s) absent(s)
                        {lateOnlyStudents > 0 ? ` · ${lateOnlyStudents} seulement en retard` : ''} — chaque élève n’est compté qu’une fois, quel que soit le nombre d’heures manquées.
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            ) : (
              <p className="text-xs font-semibold text-emerald-700">Aucun absent ni retard enregistré pour le moment.</p>
            )}
          </div>
        );
      })()}

      {/* 3. Sélection du Cycle & de la Classe */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
        {/* Cycle Header */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 border-b border-slate-100 pb-3">
          {visibleCycles.map((tab) => {
            const isActive = selectedCycleTab === tab.id;
            const count = students.filter((s) => (tab.classes as readonly string[]).includes(s.grade) && classAllowed(s.grade)).length;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setSelectedCycleTab(tab.id);
                  setSelectedClass((tab.classes as readonly string[]).find(classAllowed) || tab.classes[0]);
                }}
                className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  isActive ? 'bg-emerald-600 text-white shadow-2xs' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                <Building2 className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
                <span className={`px-1.5 rounded-md text-[10px] font-mono ${isActive ? 'bg-white/20' : 'bg-white border border-slate-200'}`}>
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Classes Buttons */}
        <div>
          <span className="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-2">
            2. Choisissez la Classe pour l&apos;Appel :
          </span>
          <div className="flex items-center gap-2 flex-wrap">
            {displayedClasses.map((cls) => {
              const countInClass = students.filter((s) => s.grade === cls).length;
              const isSelected = selectedClass === cls;
              return (
                <button
                  key={cls}
                  type="button"
                  onClick={() => setSelectedClass(cls)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-2 ${
                    isSelected
                      ? 'bg-slate-900 text-white shadow-2xs'
                      : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                  }`}
                >
                  <span>{cls}</span>
                  <span
                    className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono ${
                      isSelected ? 'bg-emerald-600 text-white' : 'bg-white text-slate-600 border border-slate-200'
                    }`}
                  >
                    {countInClass}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 4. Statistiques de l'Appel sur ce créneau */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
        <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
          <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">Effectif Classe</span>
          <span className="text-2xl font-black text-slate-950 font-heading">{stats.total} élèves</span>
          <span className="text-[10px] text-slate-500 block">{selectedClass} • {currentSlotObj.label}</span>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-emerald-200/80 shadow-xs bg-emerald-50/20">
          <span className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider block">Présents en classe</span>
          <span className="text-2xl font-black text-emerald-900 font-heading">{stats.present} élèves</span>
          <span className="text-[10px] text-emerald-700 block">{stats.rate}% Taux de présence</span>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-rose-200/80 shadow-xs bg-rose-50/20">
          <span className="text-[11px] font-bold text-rose-800 uppercase tracking-wider block">Absents Signalés</span>
          <span className="text-2xl font-black text-rose-900 font-heading">{stats.absent} absents</span>
          <span className="text-[10px] text-rose-700 font-bold block">Alerte WhatsApp Absence</span>
        </div>

        <div className="bg-white rounded-2xl p-4 border border-amber-200/80 shadow-xs bg-amber-50/20">
          <span className="text-[11px] font-bold text-amber-800 uppercase tracking-wider block">Retards Constatés</span>
          <span className="text-2xl font-black text-amber-900 font-heading">{stats.late} retards</span>
          <span className="text-[10px] text-amber-700 font-bold block">Alerte WhatsApp Retard</span>
        </div>
      </div>

      {/* 5. Feuille d'Appel Interactive */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs overflow-hidden">
        {/* Toolbar */}
        <div className="p-4 bg-slate-50/80 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm sm:text-base font-bold text-slate-900 font-heading">
                Feuille d&apos;Appel — {selectedClass} • {currentSlotObj.label} ({formatDate(selectedDate)})
              </h2>
              {isSessionLocked && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-300">
                  🔒 Verrouillée
                </span>
              )}
            </div>
            <p className="text-xs text-slate-400">
              {isSessionLocked
                ? 'Cette session a été validée. Pour modifier les présences, demandez une autorisation de réouverture.'
                : 'Pointez chaque élève en 1 clic. Des alertes WhatsApp distinctes sont générées pour les absences et les retards.'}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <div className="relative w-56">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Rechercher élève..."
                className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>

            <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 gap-1" role="group" aria-label="Internes ou externes">
              {([
                { id: 'all', label: 'Tous', count: classStudents.length },
                { id: 'interne', label: 'Internat', count: boarderCount },
                { id: 'externe', label: 'Externes', count: classStudents.length - boarderCount },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setResidenceFilter(opt.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                    residenceFilter === opt.id ? 'bg-slate-900 text-white shadow-2xs' : 'text-slate-600 hover:bg-slate-200'
                  }`}
                >
                  <span>{opt.label}</span>
                  <span className={`px-1.5 rounded-md text-[10px] font-mono ${residenceFilter === opt.id ? 'bg-emerald-600 text-white' : 'bg-white border border-slate-200'}`}>
                    {opt.count}
                  </span>
                </button>
              ))}
            </div>

            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="px-3 py-1.5 text-xs rounded-xl bg-white border border-slate-200 font-semibold text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 cursor-pointer"
            >
              <option value="all">Tous statuts</option>
              <option value="present">Présents uniquement</option>
              <option value="absent">Absents uniquement</option>
              <option value="late">Retards uniquement</option>
            </select>
          </div>
        </div>

        {/* Tableau d'Appel */}
        <div className="overflow-x-auto scrollbar-top">
          <table className="w-full text-left border-collapse min-w-[950px]">
            <thead>
              <tr className="bg-slate-100/90 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3.5 pl-6 pr-3 w-12 text-center">N°</th>
                <th className="py-3.5 px-3">Matricule & Élève</th>
                <th className="py-3.5 px-3 text-center">Genre</th>
                <th className="py-3.5 px-3 text-center min-w-[260px]">Statut d&apos;Appel du Cours</th>
                <th className="py-3.5 px-3">Observation / Motif</th>
                <th className="py-3.5 pr-6 px-3 text-center min-w-[200px]">Alerte Immédiate Parent</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredStudents.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-400">
                    Aucun élève trouvé pour la classe {selectedClass}.
                  </td>
                </tr>
              ) : (
                filteredStudents.map((stu, idx) => {
                  const key = `${selectedDate}_${selectedSlot}_${stu.id}`;
                  const record = attendanceMap[key] || { status: 'present', reason: '' };
                  const isAbsent = record.status === 'absent';
                  const isLate = record.status === 'late';
                  const isPresent = record.status === 'present';

                  return (
                    <tr
                      key={stu.id}
                      className={`transition-colors ${
                        isAbsent ? 'bg-rose-50/40' : isLate ? 'bg-amber-50/30' : 'hover:bg-slate-50/60'
                      }`}
                    >
                      {/* N° d'ordre */}
                      <td className="py-3.5 pl-6 pr-3 text-center font-mono font-bold text-slate-400 text-[11px]">
                        {(idx + 1).toString().padStart(2, '0')}
                      </td>

                      {/* Élève */}
                      <td className="py-3.5 px-3">
                        <span className="font-extrabold text-slate-950 block font-heading uppercase text-xs">
                          {stu.fullName}
                        </span>
                        <span className="font-mono text-[10.5px] text-slate-400 font-medium">
                          {stu.studentNumber} • {stu.matricule}
                        </span>
                        <span
                          className={`mt-1 flex w-fit items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                            boarderIds.has(stu.id)
                              ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                              : 'bg-slate-50 text-slate-600 border-slate-200'
                          }`}
                        >
                          {boarderIds.has(stu.id) ? 'Internat' : 'Externe'}
                        </span>
                      </td>

                      {/* Genre */}
                      <td className="py-3.5 px-3 text-center">
                        <GenderBadge gender={stu.gender} />
                      </td>

                      {/* 3 Boutons de statut Présent / Absent / Retard */}
                      <td className="py-3.5 px-3 text-center">
                        <div className="inline-flex items-center p-1 rounded-xl bg-slate-100 border border-slate-200 gap-1">
                          {/* Présent */}
                          <button
                            type="button"
                            disabled={isSessionLocked}
                            onClick={() => setStudentStatus(stu.id, 'present')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                              isSessionLocked ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'
                            } flex items-center gap-1 ${
                              isPresent
                                ? 'bg-emerald-600 text-white shadow-2xs'
                                : 'text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Présent</span>
                          </button>

                          {/* Absent */}
                          <button
                            type="button"
                            disabled={isSessionLocked}
                            onClick={() => setStudentStatus(stu.id, 'absent')}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${
                              isSessionLocked ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'
                            } flex items-center gap-1 ${
                              isAbsent
                                ? 'bg-rose-600 text-white shadow-2xs'
                                : 'text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Absent</span>
                          </button>

                          {/* Retard */}
                          <button
                            type="button"
                            disabled={isSessionLocked}
                            onClick={() => setStudentStatus(stu.id, 'late')}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-bold transition-all ${
                              isSessionLocked ? 'opacity-70 cursor-not-allowed' : 'cursor-pointer'
                            } flex items-center gap-1 ${
                              isLate
                                ? 'bg-amber-600 text-white shadow-2xs'
                                : 'text-slate-600 hover:bg-slate-200'
                            }`}
                          >
                            <AlertCircle className="w-3.5 h-3.5" />
                            <span>Retard</span>
                          </button>
                        </div>
                      </td>

                      {/* Observation */}
                      <td className="py-3.5 px-3">
                        {isAbsent || isLate ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              type="text"
                              disabled={isSessionLocked}
                              value={record.reason}
                              onChange={(e) => {
                                const val = e.target.value;
                                const fresh = readFreshAttendanceMap();
                                const next = { ...fresh, [key]: { ...fresh[key], reason: val, ...metaForRecord() } };
                                setAttendanceMap(next);
                                persistAttendanceMap(next);
                                setReasonSaved((r) => ({ ...r, [key]: false }));
                              }}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  confirmReason(key);
                                }
                              }}
                              placeholder={isAbsent ? 'Motif d’absence...' : 'Minutes de retard / motif...'}
                              className={`w-full px-2.5 py-1 text-xs rounded-lg border border-slate-300 bg-white font-medium focus:ring-2 focus:ring-emerald-500/20 ${
                                isSessionLocked ? 'bg-slate-50 cursor-not-allowed text-slate-500' : ''
                              }`}
                            />
                            {!isSessionLocked && (
                              <button
                                type="button"
                                onClick={() => confirmReason(key)}
                                className={`shrink-0 px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${
                                  reasonSaved[key] ? 'bg-emerald-600 text-white border-emerald-700' : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-100'
                                }`}
                                title="Enregistrer ce motif : la Direction le verra et il sera joint au message aux parents"
                              >
                                {reasonSaved[key] ? '✓ Enregistré' : 'OK'}
                              </button>
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-400 text-xs italic">Présent au cours</span>
                        )}
                      </td>

                      {/* Bouton d'Alerte WhatsApp DISTINCT pour Retard ou Absence */}
                      <td className="py-3.5 pr-6 px-3 text-center">
                        {(isAbsent || isLate) && boarderIds.has(stu.id) ? (
                          // Interne : déjà dans l'établissement, la Direction n'appelle pas ses parents.
                          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                            <Building2 className="w-3.5 h-3.5" />
                            <span>Interne — pas d’appel au parent</span>
                          </span>
                        ) : (isAbsent || isLate) && !canAlertParents ? (
                          <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-slate-50 text-slate-500 border border-slate-200">
                            <Lock className="w-3.5 h-3.5" />
                            <span>Alerte parent : Direction</span>
                          </span>
                        ) : isAbsent ? (
                          <a
                            href={generateParentWhatsAppUrl(stu, false, record.reason)}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => markParentNotified(stu.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 shadow-sm shadow-rose-600/30 transition-all cursor-pointer"
                            title="Alerter le parent de l'absence par WhatsApp"
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>Alerter Absence (WhatsApp)</span>
                          </a>
                        ) : isLate ? (
                          <a
                            href={generateParentWhatsAppUrl(stu, true, record.reason)}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => markParentNotified(stu.id)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-amber-950 bg-amber-200 hover:bg-amber-300 border border-amber-400 shadow-sm shadow-amber-500/20 transition-all cursor-pointer"
                            title="Notifier le retard au parent par WhatsApp"
                          >
                            <MessageCircle className="w-3.5 h-3.5 text-amber-800" />
                            <span>Notifier Retard (WhatsApp)</span>
                          </a>
                        ) : null}
                        {(isAbsent || isLate) && canAlertParents && !boarderIds.has(stu.id) && (
                          <div className="mt-1.5 flex justify-center">
                            <ParentContact phone={stu.guardianPhone} whatsapp={stu.whatsappPhone} email={stu.guardianEmail} name={stu.guardianName} showNumber={false} size="xs" />
                          </div>
                        )}
                        {(isAbsent || isLate) && notifiedLabel(record) && (
                          <span className="mt-1.5 flex items-center justify-center gap-1 text-[10px] font-semibold text-emerald-700">
                            <CheckCheck className="w-3 h-3 shrink-0" />
                            <span>{notifiedLabel(record)}</span>
                          </span>
                        )}
                        {!isAbsent && !isLate && (
                          <span className="text-emerald-700 text-xs font-medium flex items-center justify-center gap-1">
                            <CheckCircle2 className="w-3 h-3" />
                            <span>Conforme</span>
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* ================= MODALE DE DEMANDE DE DÉVERROUILLAGE / SÉCURITÉ ================= */}
      {showUnlockModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-md w-full p-6 sm:p-7 space-y-5 animate-in zoom-in-95">
            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center font-bold shrink-0">
                  <ShieldAlert className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-950 font-heading">
                    Déverrouillage Sécurisé de l&apos;Appel
                  </h3>
                  <p className="text-xs text-slate-500">
                    Session {currentSlotObj.label} • {selectedClass}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowUnlockModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {!unlockMgr && (
              <div className="space-y-3 text-xs">
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 leading-relaxed">
                  Cet appel est validé et verrouillé. Pour le rouvrir, la Direction (Fondateur, DGA ou Directeur) doit vous remettre un code : envoyez-lui votre demande ici.
                </div>
                {!myUnlockReq || myUnlockReq.status === 'locked' ? (
                  <>
                    <input
                      type="text"
                      value={unlockTeacherName}
                      onChange={(e) => setUnlockTeacherName(e.target.value)}
                      placeholder="Votre nom"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium"
                    />
                    <textarea
                      rows={3}
                      value={unlockReason}
                      onChange={(e) => setUnlockReason(e.target.value)}
                      placeholder="Motif : ex. un élève présent a été marqué absent par erreur…"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium resize-none"
                    />
                    <button
                      type="button"
                      disabled={unlockBusy || unlockReason.trim().length < 3 || unlockTeacherName.trim().length < 2}
                      onClick={() =>
                        unlockFeedback(async () => {
                          await unlockCall('POST', {
                            action: 'request',
                            scope: lockKey,
                            label: `${selectedClass} • ${currentSlotObj.label} • ${selectedDate}`,
                            name: unlockTeacherName,
                            reason: unlockReason,
                          });
                          await refreshUnlock();
                        })
                      }
                      className="w-full px-4 py-2 rounded-xl font-bold text-white bg-amber-600 hover:bg-amber-700 disabled:opacity-50 cursor-pointer text-xs"
                    >
                      {unlockBusy ? 'Envoi…' : 'Envoyer la demande à la Direction'}
                    </button>
                  </>
                ) : myUnlockReq.status === 'pending' ? (
                  <p className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 font-semibold">
                    Demande envoyée. En attente du code de la Direction… (cette fenêtre se met à jour toute seule)
                  </p>
                ) : (
                  <div className="space-y-2">
                    <p className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold">
                      Code remis par la Direction{myUnlockReq.grantedBy ? ` (${myUnlockReq.grantedBy})` : ''} :{' '}
                      <span className="font-mono tracking-widest text-base">{myUnlockReq.code}</span>
                    </p>
                    <input
                      value={unlockCode || myUnlockReq.code || ''}
                      onChange={(e) => setUnlockCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      inputMode="numeric"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono tracking-widest"
                    />
                    <button
                      type="button"
                      disabled={unlockBusy}
                      onClick={() =>
                        unlockFeedback(async () => {
                          await unlockCall('POST', { action: 'redeem', id: myUnlockReq.id, code: unlockCode || myUnlockReq.code });
                          try {
                            localStorage.setItem(lockKey, 'false');
                          } catch {}
                          setIsSessionLocked(false);
                          setShowUnlockModal(false);
                          setUnlockCode('');
                          setUnlockReason('');
                          await refreshUnlock();
                        })
                      }
                      className="w-full px-4 py-2 rounded-xl font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer text-xs"
                    >
                      Rouvrir l’appel
                    </button>
                  </div>
                )}
                {unlockMsg && <p className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-semibold">{unlockMsg}</p>}
              </div>
            )}
            {unlockMgr && <form onSubmit={handleConfirmUnlock} className="space-y-4 text-xs">
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 leading-relaxed">
                Par mesure de sécurité administrative et d&apos;intégrité des données, toute modification d&apos;une feuille d&apos;appel déjà clôturée doit être justifiée.
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">
                  Nom de l&apos;Enseignant / Responsable :
                </label>
                <input
                  type="text"
                  required
                  value={unlockTeacherName}
                  onChange={(e) => setUnlockTeacherName(e.target.value)}
                  placeholder="Ex : M. KOUAMÉ Kouadio (Professeur de Mathématiques)"
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:ring-2 focus:ring-amber-500/20 font-medium"
                />
              </div>

              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">
                  Motif de la rectification d&apos;appel :
                </label>
                <textarea
                  required
                  rows={3}
                  value={unlockReason}
                  onChange={(e) => setUnlockReason(e.target.value)}
                  placeholder="Ex : Arrivée tardive justifiée d'un élève avec billet de la Vie Scolaire..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-300 focus:ring-2 focus:ring-amber-500/20 font-medium resize-none"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowUnlockModal(false)}
                  className="px-4 py-2 rounded-xl font-semibold text-slate-600 hover:bg-slate-100 transition-all cursor-pointer text-xs"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl font-bold text-white bg-amber-600 hover:bg-amber-700 shadow-md shadow-amber-600/30 transition-all cursor-pointer text-xs"
                >
                  Valider la Réouverture
                </button>
              </div>
            </form>}
          </div>
        </div>
      )}
    </div>
  );
}
