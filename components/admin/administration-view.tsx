'use client';

import { CUSTOM_ROLE_PREFIX, effectivePages, roleCanWrite, allowedPages, ASSIGNABLE_ROLES, USER_KEY_PREFIX, customRoles, isCustomRole, isFounderRole } from '@/lib/auth/roles';
import { readPageOverrides, savePageOverrides } from '@/lib/data/page-access';
import { isFemaleName } from '@/lib/data/teaching';
import React, { useState, useEffect } from 'react';
import {
  StaffUser,
  getLiveStaffUsers,
  saveLiveStaffUsers,
  getLiveStudents,
  updateStaffAuthCode,
  updateFullStaffUser,
  addLiveStaffUser,
  deleteLiveStaffUser,
  getLiveSchool,
  saveLiveSchool,
  DATA_UPDATED_EVENT,
  syncSchoolDataWithServer,
} from '@/lib/data/live-store';
import {
  KeyRound,
  Users,
  ShieldCheck,
  Search,
  Plus,
  Copy,
  Check,
  Smartphone,
  Edit2,
  Lock,
  Unlock,
  X,
  BookOpen,
  CheckCircle2,
  UserCheck,
  Shield,
  Eye,
  GraduationCap,
  Trash2,
  Share2,
} from 'lucide-react';
import { FiguresPolicyCard } from '@/components/ui/masked-figure';
import { askConfirm } from '@/components/ui/confirm-dialog';
import { AdaptiveSelect } from '@/components/ui/adaptive-select';
import { TEACHER_SUBJECTS, TEACHER_CLASSES, splitTeachingList, teacherRoleTitle, cleanTeacherTitle, isPrimaryLevel, isSpecialistSubject, isAllSubjects, groupCycleOf } from '@/lib/data/teaching';
import { ProfileAccess, grantablePages } from '@/components/admin/profile-access';
import { PostesCard } from '@/components/admin/postes-card';
import { PrimaryPick, SubjectsByClass, TeachingSummary, type ByClass } from '@/components/admin/teaching-by-class';
import { TeachingCatalogCard } from '@/components/admin/teaching-catalog-card';
import { getCurriculum, saveCurriculum, applyCurriculumToTeaching } from '@/lib/data/curriculum';
import { getExtraClasses, readTeachingClasses, saveTeachingClasses, syncClassCatalog } from '@/lib/data/school-structure';

/** Cases à cocher des matières / classes d'un enseignant (valeur « A, B, C »). */
const ALL_SUBJECTS_LABEL = 'Toutes les matières (Enseignant Titulaire / Polyvalent)';

function TeachingChips({
  allLabel,
  options,
  value,
  onChange,
  columns = false,
  allowCustom = false,
  customPlaceholder = 'Ajouter un élément…',
  onCreate,
  createPlaceholder = '',
  cycleChoice = false,
  onRename,
  onRemove,
}: {
  /** Choix unique « Toutes les matières » (enseignant polyvalent) : évite de tout cocher un à un. */
  allLabel?: string;
  /** Modifier / supprimer un élément du catalogue de l'école (matières). */
  onRename?: (oldName: string, newName: string) => void;
  onRemove?: (name: string) => void;
  /** Création d'un NOUVEL élément du catalogue de l'école (matière ou classe), réservé à la Direction. */
  onCreate?: (name: string, cycle?: string) => boolean | void;
  createPlaceholder?: string;
  cycleChoice?: boolean;
  options: string[];
  value: string;
  onChange: (v: string) => void;
  columns?: boolean;
  /** Permet d'ajouter librement d'autres éléments (ex. « Cantine », « Surveillance »). */
  allowCustom?: boolean;
  customPlaceholder?: string;
}) {
  const [draft, setDraft] = useState('');
  const [newName, setNewName] = useState('');
  const [newCycle, setNewCycle] = useState('primaire');
  const [manage, setManage] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [editText, setEditText] = useState('');
  const createNow = () => {
    const n = newName.trim().replace(/\s+/g, ' ').replace(/,/g, ' ');
    if (n.length < 2 || !onCreate) return;
    const ok = onCreate(n, newCycle);
    if (ok !== false) {
      setNewName('');
      // La nouvelle matière / classe est cochée d'office pour cet enseignant.
      if (!splitTeachingList(value).some((s) => s.toLowerCase() === n.toLowerCase())) onChange([...splitTeachingList(value), n].join(', '));
    }
  };
  const allOn = !!allLabel && /^toutes les mati/i.test(String(value || '').trim());
  const selected = allOn ? [] : splitTeachingList(value);
  const customs = selected.filter((s) => !options.includes(s));
  const emit = (next: string[]) =>
    onChange([...options.filter((o) => next.includes(o)), ...next.filter((x) => !options.includes(x))].join(', '));
  const toggle = (opt: string) => {
    const next = selected.includes(opt) ? selected.filter((s) => s !== opt) : [...selected, opt];
    emit(next);
  };
  const addCustom = () => {
    const item = draft.trim().replace(/\s+/g, ' ').replace(/,/g, ' ');
    if (!item) return;
    if (!selected.some((s) => s.toLowerCase() === item.toLowerCase())) emit([...selected, item]);
    setDraft('');
  };
  return (
    <div className="space-y-2">
    <div className={`${columns ? 'grid grid-cols-3 sm:grid-cols-4 gap-1.5' : 'flex flex-wrap gap-1.5'} p-2.5 rounded-xl bg-white border border-slate-300`}>
      {allLabel && (
        <button
          type="button"
          onClick={() => onChange(allOn ? '' : allLabel)}
          className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-extrabold cursor-pointer inline-flex items-center gap-1 ${allOn ? 'bg-emerald-700 text-white border-emerald-800' : 'bg-emerald-50 text-emerald-900 border-emerald-300 hover:bg-emerald-100'}`}
        >
          {allOn && <Check className="w-3 h-3 shrink-0" />}
          <span>Toutes les matières</span>
        </button>
      )}
      {allowCustom &&
        customs.map((opt) => (
          <button
            key={`custom-${opt}`}
            type="button"
            onClick={() => emit(selected.filter((s) => s !== opt))}
            title="Retirer"
            className="px-2 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer inline-flex items-center gap-1 bg-emerald-600 text-white border-emerald-700"
          >
            <Check className="w-3 h-3 shrink-0" />
            <span className="truncate">{opt}</span>
            <X className="w-3 h-3 shrink-0 opacity-80" />
          </button>
        ))}
      {manage && (onRename || onRemove)
        ? options.map((opt) => (
            <div key={`m-${opt}`} className="inline-flex items-center gap-1 pl-2 pr-1 py-1 rounded-lg border border-slate-300 bg-slate-50 text-[11px] font-bold text-slate-800">
              {editing === opt ? (
                <>
                  <input autoFocus value={editText} onChange={(e) => setEditText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); if (editText.trim().length > 1) onRename?.(opt, editText.trim()); setEditing(null); } if (e.key === 'Escape') setEditing(null); }} className="w-28 px-1.5 py-0.5 rounded border border-emerald-400 text-[11px] font-semibold" />
                  <button type="button" onClick={() => { if (editText.trim().length > 1) onRename?.(opt, editText.trim()); setEditing(null); }} className="p-1 text-emerald-700 cursor-pointer" aria-label="Valider"><Check className="w-3 h-3" /></button>
                </>
              ) : (
                <>
                  <span className="truncate max-w-[10rem]">{opt}</span>
                  {onRename && <button type="button" onClick={() => { setEditing(opt); setEditText(opt); }} className="p-1 text-slate-500 hover:text-emerald-700 cursor-pointer" aria-label="Modifier">✎</button>}
                  {onRemove && <button type="button" onClick={() => onRemove(opt)} className="p-1 text-rose-500 hover:text-rose-700 cursor-pointer" aria-label="Supprimer"><X className="w-3 h-3" /></button>}
                </>
              )}
            </div>
          ))
        : options.map((opt) => {
        const on = selected.includes(opt);
        return (
          <button
            key={opt}
            type="button"
            onClick={() => toggle(opt)}
            className={`px-2 py-1.5 rounded-lg border text-[11px] font-bold transition-all cursor-pointer inline-flex items-center ${
              columns ? 'justify-center' : ''
            } gap-1 ${on ? 'bg-emerald-600 text-white border-emerald-700' : 'bg-white text-slate-700 border-slate-200 hover:bg-emerald-50 hover:border-emerald-300'}`}
          >
            {on && <Check className="w-3 h-3 shrink-0" />}
            <span className="truncate">{opt}</span>
          </button>
        );
      })}
      {allowCustom && options.length === 0 && customs.length === 0 && (
        <span className="text-[11px] text-slate-400">Aucun élément ajouté pour le moment.</span>
      )}
    </div>
    {(onRename || onRemove) && (
      <button type="button" onClick={() => { setManage((v) => !v); setEditing(null); }} className="text-[11px] font-bold text-emerald-700 hover:underline cursor-pointer">
        {manage ? '✓ Terminer la gestion des matières' : '✎ Modifier / supprimer des matières'}
      </button>
    )}
    {onCreate && (
      <div className="flex flex-wrap gap-2 p-2 rounded-xl bg-emerald-50/60 border border-emerald-200">
        <input
          type="text"
          autoComplete="off"
          maxLength={40}
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              createNow();
            }
          }}
          placeholder={createPlaceholder}
          className="flex-1 min-w-[140px] px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-900 focus:border-emerald-600 bg-white"
        />
        {cycleChoice && (
          <select value={newCycle} onChange={(e) => setNewCycle(e.target.value)} className="px-2 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white">
            <option value="maternelle">Maternelle</option>
            <option value="primaire">Primaire</option>
            <option value="secondaire">Secondaire</option>
          </select>
        )}
        <button type="button" onClick={createNow} className="px-3 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer inline-flex items-center gap-1">
          <Plus className="w-3.5 h-3.5" /> Créer
        </button>
      </div>
    )}
    {allowCustom && (
      <div className="flex gap-2">
        <input
          type="text"
          autoComplete="off"
          maxLength={40}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              addCustom();
            }
          }}
          placeholder={customPlaceholder}
          className="flex-1 px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold text-slate-900 focus:border-emerald-600 bg-white"
        />
        <button
          type="button"
          onClick={addCustom}
          className="px-3 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer inline-flex items-center gap-1"
        >
          <Plus className="w-3.5 h-3.5" /> Ajouter
        </button>
      </div>
    )}
    </div>
  );
}

/** Nombre au hasard réellement imprévisible (jamais Math.random pour un code d'accès). */
function secureInt(maxExclusive: number): number {
  const a = new Uint32Array(1);
  crypto.getRandomValues(a);
  return a[0] % maxExclusive;
}

interface AdministrationViewProps {
  schoolSlug: string;
}

/** Ordre hiérarchique d'affichage des membres (décision de l'établissement, 11/2026). */
const HIERARCHY_RANK: Record<string, number> = {
  fondateur: 0,
  fondateur_adjoint: 1,
  directeur: 2,
  secretaire: 3,
  comptable: 4,
  assistant_direction: 5,
  informaticien: 6,
  educateur: 7,
  enseignant: 8,
};

/** Postes proposés à la création / modification, dans le même ordre hiérarchique. */
const ROLE_OPTIONS: { value: string; label: string }[] = [
  { value: 'fondateur_adjoint', label: '🏛️ Fondateur adjoint (DGA)' },
  { value: 'secretaire', label: '📝 Secrétaire de Direction' },
  { value: 'comptable', label: '💼 Comptable' },
  { value: 'assistant_direction', label: '📋 Assistant(e) de Direction' },
  { value: 'informaticien', label: '💻 Informaticien' },
  { value: 'educateur', label: '🛡️ Éducateur' },
  { value: 'enseignant', label: '👨‍🏫 Enseignant (primaire) / Professeur (secondaire)' },
];

export function AdministrationView({ schoolSlug }: AdministrationViewProps) {
  const [staffList, setStaffList] = useState<StaffUser[]>(() => getLiveStaffUsers(schoolSlug));
  const [searchTerm, setSearchTerm] = useState('');
  const [activeTab, setActiveTab] = useState<'all' | 'enseignants' | 'administration'>('all');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Modale d'ajout — Postes nécessitant un code d'authentification uniquement
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [newFullName, setNewFullName] = useState('');
  const [newRole, setNewRole] = useState<string>('enseignant');
  const [newMatricule, setNewMatricule] = useState('');
  // Enseignant : matières et classes COCHÉES par la Direction (plus de « toutes » par défaut) ;
  // à la connexion, l'enseignant doit cocher les mêmes (vérifié par le serveur).
  const [newSubject, setNewSubject] = useState('');
  const [newClasses, setNewClasses] = useState('');
  const [newDiploma, setNewDiploma] = useState('');
  // Poste hors corps enseignant : attributions libres (ex. « Cantine », « Surveillance »).
  const [newAttributions, setNewAttributions] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newAuthCode, setNewAuthCode] = useState('');

  // Modale de Fiche Détaillée & Plus d'Informations (Empêche le défilement horizontal et permet une vue exhaustive)
  const [selectedStaffDetail, setSelectedStaffDetail] = useState<StaffUser | null>(null);

  // Modale de confirmation de révocation d'un compte (remplace window.confirm)
  const [staffToDelete, setStaffToDelete] = useState<StaffUser | null>(null);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [isDeletingStaff, setIsDeletingStaff] = useState(false);

  // Postes créés par la Direction (page « Accès par poste »).
  const [customPostes, setCustomPostes] = useState<{ id: string; label: string }[]>([]);
  useEffect(() => {
    const load = () => setCustomPostes(customRoles(readPageOverrides(schoolSlug)));
    load();
    window.addEventListener(DATA_UPDATED_EVENT, load);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, load);
  }, [schoolSlug]);

  // Profil connecté (pour savoir qui il peut supprimer)
  const [viewer, setViewer] = useState<{ roleId: string; code: string }>({ roleId: '', code: '' });
  useEffect(() => {
    try {
      const parsed = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || '{}');
      setViewer({ roleId: String(parsed.roleId || ''), code: String(parsed.authCode || '').toUpperCase() });
    } catch (e) {}
  }, []);

  // Création d'un poste directement depuis ce formulaire (Fondateur / DGA) : le poste est ensuite
  // sélectionné pour le nouveau membre ; ses pages se cochent dans « Accès par poste ».
  const [showNewPoste, setShowNewPoste] = useState(false);
  const [newPosteName, setNewPosteName] = useState('');
  const canCreatePoste = isFounderRole(viewer.roleId) || viewer.roleId === 'directeur';

  // Catalogue de l'école : la Direction crée ici une matière ou une classe ; elle est aussitôt proposée
  // dans les fiches des enseignants ET dans l'espace de connexion de l'enseignant (lien /api/auth/directory).
  const [, setCatalogTick] = useState(0);
  useEffect(() => {
    const load = () => {
      applyCurriculumToTeaching(getCurriculum(schoolSlug));
      syncClassCatalog(getLiveSchool(schoolSlug));
      setCatalogTick((t) => t + 1);
    };
    load();
    // Une modification faite sur un autre appareil est reprise ici dès son arrivée.
    window.addEventListener(DATA_UPDATED_EVENT, load);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, load);
  }, [schoolSlug]);
  // Les matières sont celles de l'école : toute matière (même « Français ») peut être renommée ou supprimée.
  const saveCatalog = (next: string[]) => {
    const cur = getCurriculum(schoolSlug);
    saveCurriculum(schoolSlug, { ...cur, teacherCatalog: next, teacherSubjects: cur.teacherSubjects.filter((x) => next.includes(x)) });
    setCatalogTick((t) => t + 1);
  };
  const renameSubject = (oldName: string, newName: string) => {
    const base = getCurriculum(schoolSlug).teacherCatalog ?? [...TEACHER_SUBJECTS];
    if (base.some((s) => s.toLowerCase() === newName.toLowerCase() && s !== oldName)) {
      showToast(`« ${newName} » existe déjà.`);
      return;
    }
    saveCatalog(base.map((s) => (s === oldName ? newName : s)));
    showToast(`✓ « ${oldName} » devient « ${newName} » dans la liste. Les fiches déjà enregistrées gardent l’ancien nom jusqu’à leur modification.`);
  };
  const removeSubject = async (name: string) => {
    if (!(await askConfirm(`Retirer « ${name} » de la liste des matières de l’école ? Les fiches d’enseignants déjà enregistrées ne changent pas.`, { confirmLabel: 'Retirer' }))) return;
    const base = getCurriculum(schoolSlug).teacherCatalog ?? [...TEACHER_SUBJECTS];
    saveCatalog(base.filter((s) => s !== name));
    showToast(`« ${name} » retirée de la liste.`);
  };
  const createSubject = (name: string): boolean => {
    if (TEACHER_SUBJECTS.some((s) => s.toLowerCase() === name.toLowerCase())) {
      showToast(`« ${name} » existe déjà : cochez-la dans la liste.`);
      return true;
    }
    const cur = getCurriculum(schoolSlug);
    if (cur.teacherCatalog) saveCatalog([...cur.teacherCatalog, name]);
    else {
      saveCurriculum(schoolSlug, { ...cur, teacherSubjects: [...cur.teacherSubjects, name] });
      setCatalogTick((t) => t + 1);
    }
    showToast(`✓ Matière « ${name} » créée : elle apparaît dans l’espace des enseignants.`);
    return true;
  };
  const createClass = (name: string, cycle?: string): boolean => {
    if (TEACHER_CLASSES.some((c) => c.toLowerCase() === name.toLowerCase())) {
      showToast(`« ${name} » existe déjà : cochez-la dans la liste.`);
      return true;
    }
    const cyc = (['maternelle', 'primaire', 'secondaire'].includes(String(cycle)) ? cycle : 'primaire') as 'maternelle' | 'primaire' | 'secondaire';
    // Classe réservée à l'ENSEIGNEMENT : proposée dans les fiches du personnel, jamais dans les classes des élèves.
    saveTeachingClasses(schoolSlug, [...readTeachingClasses(schoolSlug), { name, cycle: cyc }]);
    syncClassCatalog(getLiveSchool(schoolSlug));
    setCatalogTick((t) => t + 1);
    showToast(`✓ « ${name} » ajoutée pour les enseignants (elle n’apparaît pas dans les classes des élèves).`);
    return true;
  };
  // Primaire / maternelle seulement : « Toutes les matières » (sauf spécialiste). Dès qu'une classe du
  // secondaire est ajoutée, les matières sont à choisir.
  const autoSubjects = (classes: string, subjects: string) => {
    const cls = splitTeachingList(classes);
    const list = splitTeachingList(subjects);
    if (cls.length && cls.every(isPrimaryLevel)) return list.length && list.every(isSpecialistSubject) ? subjects : ALL_SUBJECTS_LABEL;
    return isAllSubjects(subjects) ? '' : subjects;
  };

  // Classes réellement présentes dans l'école (élèves inscrits), plus celles créées par la Direction.
  const teachingExtra = readTeachingClasses(schoolSlug).map((c) => c.name);
  const concrete = TEACHER_CLASSES.filter((c) => !groupCycleOf(c) && !teachingExtra.includes(c));
  const fromStudents = Array.from(new Set(getLiveStudents([], schoolSlug).map((x) => String(x.grade || '')).filter(Boolean)));
  const activeNames = fromStudents.length
    ? Array.from(new Set([...fromStudents, ...getExtraClasses().map((c) => c.name)])).filter((c) => !teachingExtra.includes(c))
    : concrete;
  const classOptions = (value: string) => {
    const chosen = splitTeachingList(value);
    // Même liste qu'à la connexion ; un ancien choix groupé reste visible pour pouvoir le décocher.
    return Array.from(new Set([...activeNames, ...teachingExtra, ...chosen]));
  };

  /** Applique un changement de matière / classe à toutes les fiches enseignants concernées. */
  const updateTeachers = (field: 'subjectOrGrade' | 'assignedClasses', oldName: string, newName: string | null) => {
    const changed: StaffUser[] = [];
    const next = staffList.map((s) => {
      if (s.roleId !== 'enseignant') return s;
      const list = splitTeachingList(s[field] || '');
      if (!list.some((x) => x.toLowerCase() === oldName.toLowerCase())) return s;
      const value = list.flatMap((x) => (x.toLowerCase() !== oldName.toLowerCase() ? [x] : newName ? [newName] : [])).join(', ');
      const u: StaffUser = { ...s, [field]: value };
      if (field === 'subjectOrGrade' && s.teachingByClass) {
        u.teachingByClass = Object.fromEntries(
          Object.entries(s.teachingByClass).map(([cls, subs]) => [cls, subs.flatMap((x) => (x.toLowerCase() !== oldName.toLowerCase() ? [x] : newName ? [newName] : []))])
        );
      }
      changed.push(u);
      return u;
    });
    if (changed.length) {
      saveLiveStaffUsers(next, schoolSlug, changed);
      setStaffList(next);
    }
    return changed.length;
  };

  const catalogSubjects = () => getCurriculum(schoolSlug).teacherCatalog ?? [...TEACHER_SUBJECTS];
  const addCatalogSubject = (name: string) => {
    const base = catalogSubjects();
    if (/toutes les mati/i.test(name)) return showToast('« Toutes les matières » existe déjà : c’est automatique pour le primaire.');
    if (base.some((s) => s.toLowerCase() === name.toLowerCase())) return showToast(`« ${name} » existe déjà.`);
    saveCatalog([...base, name]);
    showToast(`✓ « ${name} » ajoutée : elle apparaît à la connexion des enseignants.`);
  };
  const renameCatalogSubject = (oldName: string, newName: string) => {
    const base = catalogSubjects();
    if (base.some((s) => s.toLowerCase() === newName.toLowerCase() && s !== oldName)) return showToast(`« ${newName} » existe déjà.`);
    saveCatalog(base.map((s) => (s === oldName ? newName : s)));
    const n = updateTeachers('subjectOrGrade', oldName, newName);
    showToast(`✓ « ${oldName} » devient « ${newName} » (${n} fiche${n > 1 ? 's' : ''} mise${n > 1 ? 's' : ''} à jour).`);
  };
  const removeCatalogSubject = async (name: string) => {
    const n = staffList.filter((s) => s.roleId === 'enseignant' && splitTeachingList(s.subjectOrGrade || '').some((x) => x.toLowerCase() === name.toLowerCase())).length;
    if (!(await askConfirm(`Supprimer « ${name} » ? Elle sera retirée de la connexion et de ${n} fiche${n > 1 ? 's' : ''} enseignant.`, { confirmLabel: 'Supprimer' }))) return;
    saveCatalog(catalogSubjects().filter((s) => s !== name));
    updateTeachers('subjectOrGrade', name, null);
    showToast(`✓ « ${name} » supprimée.`);
  };
  const removeTeachingClass = async (name: string) => {
    if (!(await askConfirm(`Supprimer la classe « ${name} » de l’espace des enseignants ?`, { confirmLabel: 'Supprimer' }))) return;
    saveTeachingClasses(schoolSlug, readTeachingClasses(schoolSlug).filter((c) => c.name !== name));
    syncClassCatalog(getLiveSchool(schoolSlug));
    updateTeachers('assignedClasses', name, null);
    setCatalogTick((t) => t + 1);
    showToast(`✓ « ${name} » supprimée.`);
  };

  const refreshPostes = () => setCustomPostes(customRoles(readPageOverrides(schoolSlug)));
  const createPosteFromCard = (raw: string) => {
    const name = raw.trim().replace(/\s+/g, ' ');
    if (name.length < 3) return showToast('Le nom du poste doit avoir 3 lettres au moins.');
    const slugPart = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
    const id = `${CUSTOM_ROLE_PREFIX}${slugPart || Date.now()}`;
    const all = readPageOverrides(schoolSlug);
    if (all[id]) return showToast('Un poste porte déjà ce nom.');
    savePageOverrides(schoolSlug, { ...all, [id]: { custom: true, label: name, add: ['pointage'] } });
    refreshPostes();
    showToast(`✓ Poste « ${name} » créé. Ajoutez ses membres, puis cochez leurs pages dans leur fiche.`);
  };
  const renamePoste = (id: string, raw: string) => {
    const name = raw.trim().replace(/\s+/g, ' ');
    const all = readPageOverrides(schoolSlug);
    if (name.length < 3 || !all[id]?.custom) return;
    if (customPostes.some((c) => c.id !== id && c.label.toLowerCase() === name.toLowerCase())) return showToast('Un autre poste porte déjà ce nom.');
    savePageOverrides(schoolSlug, { ...all, [id]: { ...all[id], label: name } });
    staffList.filter((s) => s.roleId === id).forEach((s) => updateFullStaffUser({ ...s, role: name }, schoolSlug, false));
    refreshPostes();
  };
  const deletePoste = async (id: string) => {
    const label = customPostes.find((c) => c.id === id)?.label || id;
    const n = staffList.filter((s) => s.roleId === id).length;
    if (!(await askConfirm(`Supprimer le poste « ${label} » ?${n ? ` Ses ${n} membre(s) ne pourront plus se connecter.` : ''}`, { confirmLabel: 'Supprimer' }))) return;
    const all = { ...readPageOverrides(schoolSlug) };
    delete all[id];
    savePageOverrides(schoolSlug, all);
    refreshPostes();
  };

  const createPosteHere = () => {
    if (!canCreatePoste) return;
    const name = newPosteName.trim().replace(/\s+/g, ' ');
    if (name.length < 3) return;
    const slugPart = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
    const id = `${CUSTOM_ROLE_PREFIX}${slugPart || Date.now()}`;
    const current = readPageOverrides(schoolSlug);
    if (!current[id]) {
      savePageOverrides(schoolSlug, { ...current, [id]: { custom: true, label: name, add: ['pointage'] } });
    }
    setCustomPostes(customRoles(readPageOverrides(schoolSlug)));
    setNewRole(id);
    setNewAuthCode(generateRandomCode(id as any));
    setNewMatricule(generateMatricule(id as any));
    setNewPosteName('');
    setShowNewPoste(false);
  };

  // Modale d'édition Complète du Membre
  const [editingStaff, setEditingStaff] = useState<StaffUser | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editRole, setEditRole] = useState<string>('enseignant');
  // Intitulé du poste affiché (libre : ex. « Assistant de classe » pour un ancien enseignant).
  const [editRoleTitle, setEditRoleTitle] = useState('');
  const [editMatricule, setEditMatricule] = useState('');
  const [editSubject, setEditSubject] = useState('');
  const [editClasses, setEditClasses] = useState('');
  const [editDiploma, setEditDiploma] = useState('');
  const [editAttributions, setEditAttributions] = useState('');
  const [editAddress, setEditAddress] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editAuthCodeValue, setEditAuthCodeValue] = useState('');
  const [editStatus, setEditStatus] = useState<'Actif' | 'En attente' | 'Verrouillé'>('Actif');

  const [editByClass, setEditByClass] = useState<ByClass>({});
  const [newByClass, setNewByClass] = useState<ByClass>({});
  const [byClassTouched, setByClassTouched] = useState(false);
  const secondaryOf = (classes: string) => splitTeachingList(classes).filter((c) => !isAllSubjects(c) && !isPrimaryLevel(c));
  const unionByClass = (byClass: ByClass, classes: string) => Array.from(new Set(secondaryOf(classes).flatMap((c) => byClass[c] || []))).join(', ');
  const primaryOf = (classes: string) => splitTeachingList(classes).filter((c) => !isAllSubjects(c) && isPrimaryLevel(c));
  const pickByClass = (byClass: ByClass, classes: string): ByClass => ({
    ...Object.fromEntries(secondaryOf(classes).map((c) => [c, byClass[c] || []])),
    ...Object.fromEntries(primaryOf(classes).filter((c) => (byClass[c] || []).length).map((c) => [c, byClass[c]])),
  });
  const [editGender, setEditGender] = useState<'H' | 'F'>('H');
  const [newGender, setNewGender] = useState<'H' | 'F'>('H');
  const [editPages, setEditPages] = useState<string[]>([]);
  const [editWrite, setEditWrite] = useState(false);
  const [accessTouched, setAccessTouched] = useState(false);
  const [applyAllPoste, setApplyAllPoste] = useState(false);
  const [editError, setEditError] = useState('');
  const genderOf = (s: StaffUser): 'H' | 'F' =>
    readPageOverrides(schoolSlug)[`mat_${s.matricule}`]?.gender || (/^enseignante/i.test(s.role || '') || isFemaleName(s.fullName) ? 'F' : 'H');
  const titleOf = (s: StaffUser) =>
    s.role && !/^(enseignant|professeur)/i.test(s.role) ? s.role : teacherRoleTitle(s.assignedClasses, genderOf(s) === 'F');
  const saveGender = (matricule: string, gender: 'H' | 'F') => {
    const all = readPageOverrides(schoolSlug);
    if (matricule) savePageOverrides(schoolSlug, { ...all, [`mat_${matricule}`]: { gender } });
  };

  // Feedback Toast
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  const showToast = (msg: string) => {
    setToastMessage(msg);
    setTimeout(() => {
      setToastMessage(null);
    }, 4000);
  };

  // Recharger la liste en temps réel
  useEffect(() => {
    setStaffList(getLiveStaffUsers(schoolSlug));
    // Les codes affichés doivent être ceux de la BASE : relecture immédiate à l'ouverture.
    syncSchoolDataWithServer(schoolSlug, true);
    const handleUpdate = () => {
      setStaffList(getLiveStaffUsers(schoolSlug));
    };
    window.addEventListener(DATA_UPDATED_EVENT, handleUpdate);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, handleUpdate);
  }, [schoolSlug]);

  // Copier le code dans le presse-papier
  const handleCopyCode = (code: string, id: string) => {
    if (typeof navigator !== 'undefined') {
      navigator.clipboard.writeText(code);
      setCopiedId(id);
      showToast(`Code d'authentification ${code} copié dans le presse-papier !`);
      setTimeout(() => setCopiedId(null), 2000);
    }
  };

  // Matricule automatique : préfixe du poste + numéro suivant libre (ex. CPT-002). Le Fondateur et
  // le DGA ont un « matricule professionnel » (ils ne sont pas embauchés), les autres un
  // « matricule d'embauche ». Modifiable avant d'enregistrer.
  const MATRICULE_PREFIX: Record<string, string> = {
    fondateur: 'FND',
    fondateur_adjoint: 'DGA',
    directeur: 'DIR',
    informaticien: 'INF',
    assistant_direction: 'AST',
    educateur: 'EDU',
    comptable: 'CPT',
    secretaire: 'SEC',
    enseignant: 'ENS',
  };
  const generateMatricule = (role: string) => {
    const prefix = MATRICULE_PREFIX[role] || 'EMP';
    const used = new Set(staffList.map((s) => String(s.matricule || '').trim().toUpperCase()));
    let n = 1;
    while (used.has(`${prefix}-${String(n).padStart(3, '0')}`)) n++;
    return `${prefix}-${String(n).padStart(3, '0')}`;
  };
  const matriculeLabel = (role: string) =>
    role === 'fondateur' || role === 'fondateur_adjoint' ? 'Matricule professionnel' : 'Matricule d’embauche';

  // Générer un code lisible et robuste selon le poste
  const generateRandomCode = (role: string) => {
    const existing = new Set(staffList.map((s) => String(s.authCode || '').toUpperCase()));
    // Enseignant : code personnel à 4 chiffres (il se connecte avec son numéro + ce code).
    if (role === 'enseignant') {
      let pin = '';
      do {
        pin = String(1000 + secureInt(9000));
      } while (existing.has(pin));
      return pin;
    }
    const prefix =
      role === 'enseignant'
        ? 'ENS'
        : role === 'assistant_direction'
        ? 'AST'
        : role === 'educateur'
        ? 'EDU'
        : role === 'comptable'
        ? 'CPT'
        : role === 'secretaire'
        ? 'SEC'
        : role === 'fondateur_adjoint'
        ? 'DGA'
        : role === 'informaticien'
        ? 'INF'
        : 'STF';
    const existingCodes = new Set(staffList.map((s) => s.authCode));
    let candidate = '';
    do {
      candidate = `${prefix}-${1000 + secureInt(9000)}`;
    } while (existingCodes.has(candidate));
    return candidate;
  };

  // Ouvrir la modale d'édition complète (Accessible au Fondateur, Directeur et Personnel)
  const openEditModal = (staff: StaffUser) => {
    setEditingStaff(staff);
    setEditFullName(staff.fullName);
    const validRoles: string[] = [
      'fondateur', 'fondateur_adjoint', 'directeur', 'informaticien', 'enseignant', 'secretaire', 'comptable', 'assistant_direction', 'educateur'
    ];
    setEditRole(validRoles.includes(staff.roleId as any) || isCustomRole(staff.roleId) ? (staff.roleId as any) : 'enseignant');
    setEditRoleTitle(staff.role || '');
    // Le vrai matricule enregistré (vide s'il n'a jamais été saisi : à compléter).
    setEditMatricule(/^EMP-[0-9A-F]{6}$/i.test(staff.matricule || '') ? '' : staff.matricule || '');
    setEditSubject(
      staff.subjectOrGrade ||
      (staff.roleId === 'fondateur'
        ? 'Présidence & Conseil d’Administration'
        : staff.roleId === 'directeur'
        ? 'Direction Générale des Études'
        : 'Toutes les matières (Enseignant Titulaire / Polyvalent)')
    );
    setEditClasses(staff.assignedClasses || 'Toutes les classes');
    // Attributions libres d'un poste hors enseignement : on retire les textes par défaut.
    setEditAttributions(
      ['Administration', 'Administration Générale', 'Direction Générale des Études', 'Présidence & Conseil d’Administration'].includes(staff.subjectOrGrade || '') ||
        /^Toutes les matières/i.test(staff.subjectOrGrade || '')
        ? ''
        : staff.subjectOrGrade || ''
    );
    setEditDiploma(staff.diplomaOrExperience || '');
    setEditAddress(staff.address || '');

    // Si l'email est une valeur par défaut fictive, le laisser vide pour que l'utilisateur renseigne son vrai email
    const currentMail = staff.email && !staff.email.includes('etablissement.ci') && !staff.email.includes('epc-manoi.ci')
      ? staff.email
      : (staff.email?.trim() || '');
    setEditEmail(currentMail);
    setEditPhone(staff.phone || '');
    setEditAuthCodeValue(staff.authCode || (staff.roleId === 'fondateur' ? 'FND-2026' : 'DIR-2026'));
    setEditStatus(staff.status);
    const overrides = readPageOverrides(schoolSlug);
    const known = splitTeachingList(staff.subjectOrGrade || '').filter((s) => !isAllSubjects(s));
    setEditByClass(
      staff.teachingByClass && Object.keys(staff.teachingByClass).length
        ? staff.teachingByClass
        : Object.fromEntries(secondaryOf(staff.assignedClasses || '').map((c) => [c, known]))
    );
    setByClassTouched(false);
    setEditGender(genderOf(staff));
    setEditPages(effectivePages(staff.roleId, overrides, staff.id));
    setEditWrite(roleCanWrite(staff.roleId, overrides, staff.id));
    setAccessTouched(false);
    setApplyAllPoste(false);
    setEditError('');
  };

  /** Enregistre les pages cochées : pour ce membre, ou pour tout son poste. */
  const saveAccess = (user: StaffUser) => {
    if ((!accessTouched && !applyAllPoste) || isFounderRole(user.roleId)) return;
    const all = { ...readPageOverrides(schoolSlug) };
    const allowed = grantablePages(user.roleId, user.roleId === 'enseignant' ? user.assignedClasses || '' : '');
    // Les pages non proposées ici (ex. l'autre page de notes) gardent leur réglage.
    const pages = Array.from(new Set([...editPages.filter((p) => allowed.includes(p)), ...effectivePages(user.roleId, all, user.id).filter((p) => !allowed.includes(p))]));
    const key = USER_KEY_PREFIX + user.id;
    if (applyAllPoste) {
      staffList.filter((s) => s.roleId === user.roleId).forEach((s) => delete all[USER_KEY_PREFIX + s.id]);
      delete all[key];
      if (isCustomRole(user.roleId)) {
        all[user.roleId] = { ...all[user.roleId], custom: true, add: pages };
      } else if (ASSIGNABLE_ROLES.includes(user.roleId)) {
        const base = allowedPages(user.roleId);
        all[user.roleId] = { add: pages.filter((p) => !base.includes(p)), remove: base.filter((p) => !pages.includes(p)), write: editWrite };
      }
    } else {
      all[key] = { pages, write: editWrite };
    }
    savePageOverrides(schoolSlug, all);
  };

  // Basculer statut Actif / Verrouillé (Accès immédiatement bloqué si verrouillé)
  const toggleStatus = (staff: StaffUser) => {
    const nextStatus = staff.status === 'Actif' ? 'Verrouillé' : 'Actif';
    const updated = staffList.map((s) => (s.id === staff.id ? { ...s, status: nextStatus as any } : s));
    saveLiveStaffUsers(updated, schoolSlug, updated.filter((s) => s.id === staff.id));
    showToast(
      nextStatus === 'Verrouillé'
        ? `🔒 Compte de ${staff.fullName} verrouillé. L'accès lui est désormais strictement bloqué.`
        : `✅ Compte de ${staff.fullName} réactivé avec succès.`
    );
  };

  // Le code et les coordonnées du Fondateur ne sont visibles, copiables et modifiables QUE par
  // le Fondateur lui-même (le Fondateur adjoint gère tous les autres comptes).
  const isFounderAccountLocked = (member: StaffUser) => member.roleId === 'fondateur' && viewer.roleId !== 'fondateur';
  const isCodeHidden = (member: StaffUser) => isFounderAccountLocked(member) || /^MASQUE-/i.test(member.authCode || '');
  const shownCode = (member: StaffUser) =>
    isCodeHidden(member)
      ? 'Confidentiel'
      : member.authCode || (member.roleId === 'fondateur' ? 'FND-2026' : member.roleId === 'directeur' ? 'DIR-2026' : '—');

  // Partager les accès officiels sur WhatsApp
  const handleShareWhatsApp = (staff: StaffUser) => {
    if (isCodeHidden(staff)) {
      showToast('Le code du Fondateur ne peut être partagé que par le Fondateur lui-même.');
      return;
    }
    const school = getLiveSchool(schoolSlug);
    const cleanPhone = (staff.phone || '').replace(/[^0-9]/g, '');
    const loginUrl = typeof window !== 'undefined' ? `${window.location.origin}/${schoolSlug}/login` : `https://saas-school-flow-12xh.vercel.app/${schoolSlug}/login`;
    const message = `👋 *Bonjour ${staff.fullName}*,\n\nVoici vos accès officiels sur la plateforme *SchoolFlow Africa* de l’établissement *${school.shortName || school.name}* :\n\n👤 *Poste / Rôle* : ${staff.role}\n🆔 *Matricule* : ${staff.matricule || 'Attribué'}\n🔑 *Code d'Authentification* : *${staff.authCode}*\n🌐 *Lien de Connexion Direct* : ${loginUrl}\n\n_(Gardez ce code strictement personnel et confidentiel pour accéder à votre espace de travail)._`;

    const waUrl = cleanPhone
      ? `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`
      : `https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`;
    window.open(waUrl, '_blank');
    showToast(`Lien et code de ${staff.fullName} prêts sur WhatsApp`);
  };

  // Qui peut supprimer qui (même règle que le serveur) :
  //  • Fondateur : tout membre ;
  //  • Fondateur adjoint (DGA) : tout membre SAUF le Fondateur et un autre DGA ;
  //  • personne ne supprime son propre compte, ni une fiche de démonstration.
  const canDeleteMember = (member: StaffUser): boolean => {
    if (member.id === 'staff-founder' || member.id === 'staff-001') return false;
    if (viewer.code && member.authCode && member.authCode.toUpperCase() === viewer.code) return false;
    if (viewer.roleId === 'fondateur') return true;
    if (viewer.roleId === 'fondateur_adjoint') return member.roleId !== 'fondateur' && member.roleId !== 'fondateur_adjoint';
    return false;
  };
  const needsNameConfirmation = (member: StaffUser | null) =>
    member?.roleId === 'directeur' || member?.roleId === 'fondateur' || member?.roleId === 'fondateur_adjoint';
  const normalizeName = (s: string) =>
    s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\b(mr|mme|m)\b\.?/g, '').replace(/\s+/g, ' ').trim();

  // Supprimer / Révoquer un profil et son code
  const handleDeleteStaff = (staff: StaffUser) => {
    if (!canDeleteMember(staff)) {
      showToast(
        staff.roleId === 'fondateur'
          ? 'Seul le Fondateur peut gérer son propre compte.'
          : staff.roleId === 'fondateur_adjoint'
          ? 'Seul le Fondateur peut supprimer un Fondateur adjoint (DGA).'
          : "Vous n'avez pas le droit de supprimer ce compte."
      );
      return;
    }
    setDeleteConfirmName('');
    setDeleteError(null);
    setStaffToDelete(staff);
  };

  const confirmDeleteStaff = async () => {
    if (!staffToDelete || isDeletingStaff) return;
    if (needsNameConfirmation(staffToDelete) && normalizeName(deleteConfirmName) !== normalizeName(staffToDelete.fullName)) {
      setDeleteError('Le nom saisi ne correspond pas. Retapez le nom exact pour confirmer.');
      return;
    }
    setIsDeletingStaff(true);
    const error = await deleteLiveStaffUser(staffToDelete.id, schoolSlug);
    setIsDeletingStaff(false);
    if (error) {
      setDeleteError(error);
      return;
    }
    setStaffList(getLiveStaffUsers(schoolSlug));
    showToast(`Compte et code de ${staffToDelete.fullName} révoqués avec succès.`);
    setStaffToDelete(null);
  };

  // Sauvegarder l'édition complète d'un membre (Fondateur, Directeur, Personnel)
  const editAccessOk = () => !accessTouched || isFounderRole(editRole) || editPages.length > 0;
  const handleSaveFullEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStaff) return;
    setEditError('');
    const refuse = (msg: string) => {
      setEditError(msg);
      showToast(msg);
    };
    if (!editFullName.trim()) return refuse('Saisissez le nom et les prénoms.');
    if (editEmail.trim() && !/^\S+@\S+\.\S+$/.test(editEmail.trim())) return refuse('Adresse email incomplète : corrigez-la ou laissez la case vide.');
    if (!editAccessOk()) return refuse('Cochez au moins une page pour ce membre.');
    const codeTyped = editAuthCodeValue.trim().toUpperCase();
    if (editRole === 'enseignant' && codeTyped && codeTyped !== String(editingStaff.authCode || '').trim().toUpperCase() && !/^\d{4}$/.test(codeTyped)) {
      return refuse('Le nouveau code d’un enseignant doit avoir exactement 4 chiffres.');
    }
    if (isFounderAccountLocked(editingStaff)) {
      showToast('Le compte du Fondateur ne peut être modifié que par le Fondateur lui-même.');
      return;
    }
    const mat = editMatricule.trim().toUpperCase();
    if (mat && staffList.some((s) => s.id !== editingStaff.id && String(s.matricule || '').trim().toUpperCase() === mat)) {
      return refuse(`⚠️ Le matricule ${mat} est déjà attribué à un autre membre.`);
    }
    if (editRole === 'enseignant' && byClassTouched) {
      const empty = secondaryOf(editClasses).find((c) => !(editByClass[c] || []).length);
      if (empty) return refuse(`⚠️ Cochez au moins une matière pour la classe ${empty}.`);
    }
    if (editRole === 'enseignant' && (!splitTeachingList(editSubject).length || !splitTeachingList(editClasses).length)) {
      return refuse('⚠️ Cochez au moins une matière ET une classe pour cet enseignant.');
    }

    const roleTitleMap: Record<string, string> = {
      fondateur: 'Fondateur (Contrôle Total)',
      fondateur_adjoint: 'Fondateur adjoint (DGA)',
      directeur: 'Directeur des Études (Contrôle)',
      informaticien: 'Informaticien',
      assistant_direction: 'Assistant(e) de Direction',
      educateur: 'Éducateur',
      comptable: 'Comptable',
      secretaire: 'Secrétaire de Direction',
      enseignant: teacherRoleTitle(editClasses, editGender === 'F'),
      parent: 'Parent d’Élève (Espace Famille)',
    };

    const updatedUser: StaffUser = {
      ...editingStaff,
      fullName: editFullName.trim(),
      role:
        (editRole === 'enseignant'
          ? !editRoleTitle.trim() || /^(enseignant|professeur)/i.test(editRoleTitle.trim())
            ? teacherRoleTitle(editClasses, editGender === 'F')
            : editRoleTitle.trim()
          : editRoleTitle.trim()) ||
        roleTitleMap[editRole] ||
        customPostes.find((c) => c.id === editRole)?.label ||
        editingStaff.role ||
        'Membre du Personnel',
      roleId: editRole,
      matricule: editMatricule.trim().toUpperCase(),
      subjectOrGrade:
        editRole === 'enseignant'
          ? editSubject.trim()
          : editAttributions.trim() ||
            (editRole === 'fondateur'
              ? 'Présidence & Conseil d’Administration'
              : editRole === 'directeur'
              ? 'Direction Générale des Études'
              : 'Administration Générale'),
      assignedClasses: editRole === 'enseignant' ? editClasses.trim() : 'Toutes',
      diplomaOrExperience: editDiploma.trim(),
      address: editAddress.trim(),
      teachingByClass:
        editRole !== 'enseignant' || !(secondaryOf(editClasses).length || primaryOf(editClasses).length)
          ? {}
          : byClassTouched
          ? pickByClass(editByClass, editClasses)
          : editingStaff.teachingByClass,
      email: editEmail.trim(), // Permet d'enregistrer l'adresse email réelle
      phone: editPhone.trim(),
      authCode: editAuthCodeValue.trim().toUpperCase(),
      status: editStatus,
    };

    // Le code ne part en base que s'il a réellement été modifié dans cette fiche.
    const codeChanged =
      updatedUser.authCode !== String(editingStaff.authCode || '').trim().toUpperCase() &&
      !/^MASQUE-/i.test(updatedUser.authCode);
    saveGender(updatedUser.matricule || '', editGender);
    saveAccess(updatedUser);
    updateFullStaffUser(updatedUser, schoolSlug, codeChanged);

    // Mettre à jour les paramètres de l'école si le Fondateur ou le Directeur a été modifié
    try {
      const curSchool = getLiveSchool(schoolSlug);
      let schoolChanged = false;
      const nextSchool = { ...curSchool };
      if (editRole === 'fondateur') {
        if (editFullName.trim() && nextSchool.founderName !== editFullName.trim()) {
          nextSchool.founderName = editFullName.trim();
          schoolChanged = true;
        }
      } else if (editRole === 'directeur') {
        if (
          editFullName.trim() &&
          (nextSchool.directorName !== editFullName.trim() || nextSchool.studiesDirectorName !== editFullName.trim())
        ) {
          nextSchool.directorName = editFullName.trim();
          nextSchool.studiesDirectorName = editFullName.trim();
          schoolChanged = true;
        }
      }
      if (schoolChanged) {
        saveLiveSchool(nextSchool, schoolSlug);
      }

      // Synchroniser la session active si le compte en cours d'édition correspond à la session active
      const activeRaw = localStorage.getItem('schoolflow_active_session_v2');
      if (activeRaw) {
        const parsed = JSON.parse(activeRaw);
        if (parsed.authCode === updatedUser.authCode) {
          parsed.fullName = updatedUser.fullName;
          parsed.pureName = updatedUser.fullName;
          parsed.email = updatedUser.email;
          parsed.phone = updatedUser.phone;
          localStorage.setItem('schoolflow_active_session_v2', JSON.stringify(parsed));
          window.dispatchEvent(new Event(DATA_UPDATED_EVENT));
        }
      }
    } catch (err) {
      console.warn('Erreur mise à jour école/session:', err);
    }

    showToast(`✅ Informations de ${updatedUser.fullName} enregistrées avec succès !`);
    setEditingStaff(null);
  };

  // Ajouter un nouveau membre (Email et Adresse retirés à la saisie, email alimenté lors de la connexion)
  const handleAddStaffSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFullName.trim()) return;

    // Matricule d'embauche, téléphone et email : obligatoires (le membre se connecte avec son
    // matricule + son code ; téléphone et email s'affichent sur son profil).
    const matricule = newMatricule.trim().toUpperCase();
    if (!matricule) {
      showToast("⚠️ Saisissez le matricule d'embauche du membre.");
      return;
    }
    if (staffList.some((s) => String(s.matricule || '').trim().toUpperCase() === matricule)) {
      showToast(`⚠️ Le matricule ${matricule} est déjà attribué à un autre membre.`);
      return;
    }
    if (newPhone.replace(/\D/g, '').length < 8) {
      showToast('⚠️ Saisissez le numéro de téléphone du membre.');
      return;
    }
    if (!/^\S+@\S+\.\S+$/.test(newEmail.trim())) {
      showToast("⚠️ Saisissez l'adresse email du membre.");
      return;
    }

    const emptyClass = newRole === 'enseignant' ? secondaryOf(newClasses).find((c) => !(newByClass[c] || []).length) : undefined;
    if (emptyClass) {
      showToast(`⚠️ Cochez au moins une matière pour la classe ${emptyClass}.`);
      return;
    }
    if (newRole === 'enseignant' && (!splitTeachingList(newSubject).length || !splitTeachingList(newClasses).length)) {
      showToast('⚠️ Cochez au moins une matière ET une classe pour cet enseignant.');
      return;
    }

    const manualCode = newAuthCode.trim().toUpperCase();
    if (manualCode && staffList.some((s) => s.authCode === manualCode)) {
      showToast(`⚠️ Le code ${manualCode} est déjà utilisé par un autre membre du personnel.`);
      return;
    }
    const generatedCode = manualCode || generateRandomCode(newRole);
    const roleTitleMap: Record<string, string> = {
      fondateur_adjoint: 'Fondateur adjoint (DGA)',
      informaticien: 'Informaticien',
      assistant_direction: 'Assistant(e) de Direction',
      educateur: 'Éducateur',
      comptable: 'Comptable',
      secretaire: 'Secrétaire de Direction',
      enseignant: teacherRoleTitle(newClasses, newGender === 'F'),
    };

    const cleanSlug = schoolSlug || 'schoolflow';
    const autoEmail = newEmail.trim() || `${newFullName.trim().toLowerCase().replace(/[^a-z0-9]/g, '.')}@${cleanSlug}.ci`;

    const newStaffMember: StaffUser = {
      id: `staff-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
      fullName: newFullName.trim(),
      role: roleTitleMap[newRole] || customPostes.find((c) => c.id === newRole)?.label || 'Membre du Personnel',
      roleId: newRole,
      matricule,
      subjectOrGrade: newRole === 'enseignant' ? newSubject.trim() : newAttributions.trim() || 'Administration',
      assignedClasses: newRole === 'enseignant' ? newClasses.trim() : 'Toutes',
      teachingByClass: newRole === 'enseignant' ? pickByClass(newByClass, newClasses) : {},
      diplomaOrExperience: newDiploma.trim() || 'Diplôme d’État & Expérience reconnue',
      address: newAddress.trim() || 'Abidjan, Côte d’Ivoire',
      joinDate: '01/09/2026',
      email: newEmail.trim(),
      phone: newPhone.trim(),
      authCode: generatedCode.toUpperCase(),
      status: 'Actif',
      lastLogin: 'Jamais connecté',
    };

    saveGender(matricule, newGender);
    addLiveStaffUser(newStaffMember, schoolSlug);
    showToast(`Compte créé pour ${newStaffMember.fullName} — Matricule ${matricule}, Code ${newStaffMember.authCode}`);

    // Reset
    setNewFullName('');
    setNewMatricule('');
    setNewSubject('');
    setNewClasses('');
    setNewByClass({});
    setNewDiploma('');
    setNewAddress('');
    setNewEmail('');
    setNewPhone('');
    setNewAuthCode('');
    setIsAddModalOpen(false);
  };

  // Filtrage
  const filteredStaff = staffList.filter((s) => {
    const matchesSearch =
      s.fullName.toLowerCase().includes(searchTerm.toLowerCase()) ||
      s.email.toLowerCase().includes(searchTerm.toLowerCase()) ||
      s.authCode.toLowerCase().includes(searchTerm.toLowerCase()) ||
      (s.subjectOrGrade && s.subjectOrGrade.toLowerCase().includes(searchTerm.toLowerCase())) ||
      (s.assignedClasses && s.assignedClasses.toLowerCase().includes(searchTerm.toLowerCase()));

    const matchesRole = roleFilter === 'all' || s.roleId === roleFilter;

    const matchesTab =
      activeTab === 'all' ||
      (activeTab === 'enseignants' && s.roleId === 'enseignant') ||
      (activeTab === 'administration' && s.roleId !== 'enseignant');

    return matchesSearch && matchesRole && matchesTab;
  }).sort((a, b) => {
    // Ordre hiérarchique (décision de l'établissement 11/2026) ; à poste égal, ordre alphabétique.
    const ra = HIERARCHY_RANK[a.roleId] ?? 99;
    const rb = HIERARCHY_RANK[b.roleId] ?? 99;
    return ra !== rb ? ra - rb : a.fullName.localeCompare(b.fullName, 'fr');
  });

  // Statistiques
  const totalUsers = staffList.length;
  const teachersCount = staffList.filter((s) => s.roleId === 'enseignant').length;
  const adminCount = staffList.filter((s) => s.roleId !== 'enseignant' && s.roleId !== 'parent').length;
  const activeCount = staffList.filter((s) => s.status === 'Actif').length;

  return (
    <div className="space-y-3">

      {/* ================= EN-TÊTE DE PAGE ================= */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 bg-white px-3 py-2.5 rounded-2xl border border-slate-200/80 shadow-xs">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 shrink-0 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-base sm:text-lg font-extrabold text-slate-900 tracking-tight font-heading">
                Administration &amp; Codes
              </h1>
              <p className="text-[11px] text-slate-500 font-sans">
                Personnel, matricules et codes d&apos;accès
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              setNewAuthCode(generateRandomCode(newRole));
              setNewMatricule(generateMatricule(newRole));
              setNewSubject('');
              setNewClasses('');
              setIsAddModalOpen(true);
            }}
            className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold text-white bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 shadow-sm shadow-emerald-600/30 transition-all cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Ajouter un membre</span>
          </button>
        </div>
      </div>

      {isFounderRole(viewer.roleId) && (
        <TeachingCatalogCard
          subjects={TEACHER_SUBJECTS.filter((s) => !/toutes les mati/i.test(s))}
          studentClasses={activeNames}
          extraClasses={teachingExtra}
          onAddSubject={addCatalogSubject}
          onRenameSubject={renameCatalogSubject}
          onRemoveSubject={removeCatalogSubject}
          onAddClass={(name, cycle) => createClass(name, cycle)}
          onRemoveClass={removeTeachingClass}
        />
      )}

      {isFounderRole(viewer.roleId) && (
        <PostesCard
          postes={customPostes.map((c) => ({ ...c, members: staffList.filter((s) => s.roleId === c.id).length }))}
          onCreate={createPosteFromCard}
          onRename={renamePoste}
          onDelete={deletePoste}
        />
      )}

      {/* ================= CHIFFRES OUVERTS AU COMPTABLE (Fondateur / DGA) ================= */}
      {(viewer.roleId === 'fondateur' || viewer.roleId === 'fondateur_adjoint') && <FiguresPolicyCard schoolSlug={schoolSlug} />}

      {/* ================= 4 CARTES KPI STATISTIQUES ================= */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2 [&>div]:!p-2.5 [&>div>div]:!mb-0 [&>div>div>div:first-child]:!w-8 [&>div>div>div:first-child]:!h-8 [&>div>div]:!gap-2 [&_h3]:!text-[10px] [&_h3]:!leading-tight [&_span]:!text-lg [&>div>p]:hidden">

        {/* Total Utilisateurs */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/70 shadow-xs flex flex-col justify-between">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Total Personnel
              </h3>
              <span className="text-2xl font-extrabold text-slate-900 font-heading">
                {totalUsers}
              </span>
            </div>
          </div>
          <p className="text-[11px] text-slate-500">Membres et profils répertoriés</p>
        </div>

        {/* Enseignants */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/70 shadow-xs flex flex-col justify-between">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
              <BookOpen className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Corps Enseignant
              </h3>
              <span className="text-2xl font-extrabold text-slate-900 font-heading">
                {teachersCount}
              </span>
            </div>
          </div>
          <p className="text-[11px] text-slate-500">Professeurs avec code d&apos;accès actif</p>
        </div>

        {/* Direction & Administration */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/70 shadow-xs flex flex-col justify-between">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-xl bg-amber-50 text-amber-600 flex items-center justify-center shrink-0">
              <Shield className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Pôle Gestion & Secrétariat
              </h3>
              <span className="text-2xl font-extrabold text-slate-900 font-heading">
                {adminCount}
              </span>
            </div>
          </div>
          <p className="text-[11px] text-slate-500">Comptable, Secrétaire, Assistante, IT</p>
        </div>

        {/* Codes Actifs */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/70 shadow-xs flex flex-col justify-between">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 rounded-xl bg-teal-50 text-teal-600 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                Codes Authentifiés
              </h3>
              <span className="text-2xl font-extrabold text-teal-700 font-heading">
                {activeCount} / {totalUsers}
              </span>
            </div>
          </div>
          <p className="text-[11px] text-teal-700 font-semibold">Comptes autorisés et actifs</p>
        </div>

      </div>

      {/* ================= ONGLETS DE NAVIGATION & GESTION ================= */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-2">
        <button
          type="button"
          onClick={() => { setActiveTab('all'); setRoleFilter('all'); }}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'all'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          Tous les Utilisateurs ({totalUsers})
        </button>

        <button
          type="button"
          onClick={() => { setActiveTab('enseignants'); setRoleFilter('enseignant'); }}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'enseignants'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <BookOpen className="w-3.5 h-3.5" />
          <span>Corps Enseignant & Codes ({teachersCount})</span>
        </button>

        <button
          type="button"
          onClick={() => { setActiveTab('administration'); setRoleFilter('all'); }}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'administration'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'text-slate-600 hover:bg-slate-100'
          }`}
        >
          <Shield className="w-3.5 h-3.5" />
          <span>Administration & Secrétariat ({adminCount})</span>
        </button>
      </div>

      {/* ================= TABLEAU DE GESTION DU PERSONNEL & CODES SANS BARRE DE DÉFILEMENT PARASITE ================= */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs overflow-hidden">

        {/* BARRE D'OUTILS & FILTRES */}
        <div className="p-4 sm:p-5 border-b border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3 bg-slate-50/50">
          <div className="relative w-full sm:w-88">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input autoComplete="off" data-lpignore="true" data-form-type="other"
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Rechercher enseignant, matière, classe, email ou code..."
              className="w-full pl-9 pr-4 py-2 rounded-xl bg-white border border-slate-200 text-xs font-medium focus:border-emerald-600 focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <select
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 focus:border-emerald-600 focus:outline-none cursor-pointer"
            >
              <option value="all">Tous les postes avec code</option>
              <option value="fondateur_adjoint">Fondateurs adjoints (DGA)</option>
              <option value="secretaire">Secrétaires</option>
              <option value="comptable">Comptables</option>
              <option value="assistant_direction">Assistant(e) Direction</option>
              <option value="informaticien">Informaticiens</option>
              <option value="educateur">Éducateurs</option>
              <option value="enseignant">Enseignants / Professeurs</option>
              {customPostes.map((c) => (
                <option key={c.id} value={c.id}>{c.label}</option>
              ))}
            </select>
          </div>
        </div>

        {/* TABLE DES MEMBRES ET CODES (Affichage fluide de toutes les colonnes sans défilement horizontal) */}
        <div className="overflow-x-auto scrollbar-top">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-100/90 border-b border-slate-200 text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                <th className="py-3 px-3.5">Membre</th>
                <th className="py-3 px-2.5 text-center">Poste & Matricule</th>
                <th className="py-3 px-2.5">Attributions & Matières</th>
                <th className="py-3 px-2.5 text-center">Code d&apos;Authentification</th>
                <th className="py-3 px-2 text-center">Statut d&apos;Accès</th>
                <th className="py-3 px-2.5 text-center">Dernière Connexion</th>
                <th className="py-3 px-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-sans">
              {filteredStaff.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-8 text-center text-slate-400">
                    Aucun membre trouvé pour ces critères de recherche.
                  </td>
                </tr>
              ) : (
                filteredStaff.map((member) => (
                  <tr key={member.id} className="hover:bg-emerald-50/40 transition-colors">

                    {/* 1. Nom, Avatar & Adresse */}
                    <td className="py-3 px-3.5">
                      <div className="flex items-center gap-2.5">
                        <div className="w-9 h-9 rounded-xl bg-slate-100 text-slate-800 font-extrabold flex items-center justify-center shrink-0 border border-slate-200 shadow-2xs text-xs">
                          {member.fullName.slice(0, 2).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <strong className="block text-slate-900 font-bold font-heading text-xs truncate max-w-[200px]">
                            {member.fullName}
                          </strong>
                          <span className="text-[10.5px] text-slate-500 font-medium block truncate max-w-[200px]">
                            {member.address || 'Abidjan, Côte d’Ivoire'}
                          </span>
                        </div>
                      </div>
                    </td>

                    {/* 2. Poste & Matricule */}
                    <td className="py-3 px-2.5 text-center">
                      <div className="inline-flex items-center justify-center">
                        <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold border whitespace-nowrap shadow-2xs ${
                          member.roleId === 'fondateur'
                            ? 'bg-amber-50 text-amber-900 border-amber-300 font-extrabold'
                            : member.roleId === 'directeur'
                            ? 'bg-emerald-50 text-emerald-950 border-emerald-300 font-extrabold'
                            : member.roleId === 'enseignant'
                            ? 'bg-emerald-50 text-emerald-900 border-emerald-200/80'
                            : member.roleId === 'secretaire'
                            ? 'bg-purple-50 text-purple-800 border-purple-200'
                            : member.roleId === 'comptable'
                            ? 'bg-blue-50 text-blue-800 border-blue-200'
                            : member.roleId === 'assistant_direction'
                            ? 'bg-teal-50 text-teal-800 border-teal-200'
                            : member.roleId === 'educateur'
                            ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                            : member.roleId === 'fondateur_adjoint'
                            ? 'bg-amber-50 text-amber-800 border-amber-200 font-extrabold'
                            : member.roleId === 'informaticien'
                            ? 'bg-cyan-50 text-cyan-800 border-cyan-200'
                            : 'bg-slate-100 text-slate-800 border-slate-200'
                        }`}>
                          <span>
                            {member.roleId === 'fondateur'
                              ? '👑 Fondateur (Contrôle Total)'
                              : member.roleId === 'directeur'
                              ? '👑 Directeur des Études (Contrôle)'
                              : member.roleId === 'enseignant'
                              ? `${genderOf(member) === 'F' ? '👩‍🏫' : '👨‍🏫'} ${titleOf(member)}`
                              : member.roleId === 'secretaire'
                              ? '📝 Secrétaire'
                              : member.roleId === 'comptable'
                              ? '💼 Comptable'
                              : member.roleId === 'assistant_direction'
                              ? '📋 Assistante'
                              : member.roleId === 'educateur'
                              ? '🛡️ Éducateur'
                              : member.roleId === 'fondateur_adjoint'
                              ? '🏛️ Fondateur adjoint'
                              : member.roleId === 'informaticien'
                              ? '💻 Informaticien'
                              : member.role}
                          </span>
                          <span className="font-mono text-[10px] opacity-75 border-l border-current/30 pl-1.5">
                            {member.matricule || 'Matricule à saisir'}
                          </span>
                        </span>
                      </div>
                    </td>

                    {/* 3. Attributions & Matières */}
                    <td className="py-3 px-2.5">
                      {member.roleId === 'enseignant' ? (
                        <TeachingSummary subjects={member.subjectOrGrade || ''} classes={member.assignedClasses || ''} byClass={member.teachingByClass} />
                      ) : (
                        <>
                          <span className="font-bold text-slate-800 block text-[11px] truncate max-w-[190px]">
                            {member.role}
                          </span>
                          <span className="text-[10.5px] text-slate-500 block truncate max-w-[190px]">
                            {member.subjectOrGrade && !/^(Administration( Générale)?|Direction Générale des Études|Présidence.*|Toutes les matières.*)$/i.test(member.subjectOrGrade)
                              ? member.subjectOrGrade
                              : `Ligne : ${member.phone || 'Non renseignée'}`}
                          </span>
                        </>
                      )}
                    </td>

                    {/* 4. Code d'authentification (Requis pour tous les membres : Fondateur, Directeur et Personnel) */}
                    <td className="py-3 px-2.5 text-center">
                      <div className="inline-flex items-center gap-1.5 bg-slate-50 px-2.5 py-1 rounded-xl border border-slate-200 shadow-2xs whitespace-nowrap">
                        <KeyRound className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span className="font-mono font-black text-slate-900 tracking-wider text-xs">
                          {shownCode(member)}
                        </span>
                        {!isCodeHidden(member) && (
                        <button
                          type="button"
                          onClick={() => handleCopyCode(member.authCode || (member.roleId === 'fondateur' ? 'FND-2026' : 'DIR-2026'), member.id)}
                          className="p-0.5 text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 rounded-md transition-colors cursor-pointer"
                          title="Copier le code d'authentification"
                        >
                          {copiedId === member.id ? (
                            <Check className="w-3.5 h-3.5 text-emerald-600" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                        )}
                      </div>
                    </td>

                    {/* 5. Statut d'Accès */}
                    <td className="py-3 px-2 text-center">
                      {member.roleId === 'directeur' || member.roleId === 'fondateur' || member.id === 'staff-founder' || member.id === 'staff-001' ? (
                        <span className="inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-full text-[10.5px] font-bold bg-emerald-100/80 text-emerald-800 border border-emerald-300 shadow-2xs whitespace-nowrap">
                          <CheckCircle2 className="w-3 h-3 text-emerald-700" />
                          <span>👑 Permanent</span>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => toggleStatus(member)}
                          className={`inline-flex items-center justify-center gap-1 px-2.5 py-1 rounded-full text-[10.5px] font-bold border transition-all hover:scale-105 cursor-pointer whitespace-nowrap ${
                            member.status === 'Actif'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 shadow-2xs'
                              : 'bg-rose-50 text-rose-700 border-rose-200 shadow-2xs'
                          }`}
                          title={member.status === 'Actif' ? 'Cliquez pour verrouiller et bloquer l’accès' : 'Cliquez pour réactiver le compte'}
                        >
                          {member.status === 'Actif' ? (
                            <Unlock className="w-3 h-3 text-emerald-600" />
                          ) : (
                            <Lock className="w-3 h-3 text-rose-600" />
                          )}
                          <span>{member.status}</span>
                        </button>
                      )}
                    </td>

                    {/* 6. Dernière Connexion */}
                    <td className="py-3 px-2.5 text-center whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-slate-50 border border-slate-200 text-[11px] font-mono font-semibold text-slate-700">
                        <span className={`w-1.5 h-1.5 rounded-full ${member.status === 'Actif' ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`} />
                        <span>{member.lastLogin || '01/09/2026 à 11:05'}</span>
                      </div>
                    </td>

                    {/* 7. Actions (Voir coordonnées, Modifier, Supprimer) */}
                    <td className="py-3 px-3.5 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1 justify-end">
                        {/* 1. Consulter fiche complète & Coordonnées (Accessible pour tous : Fondateur, Directeur, Personnel) */}
                        <button
                          type="button"
                          onClick={() => setSelectedStaffDetail(member)}
                          className="p-1.5 text-slate-700 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg transition-colors border border-slate-200 cursor-pointer shadow-2xs"
                          title="Voir les coordonnées complètes"
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>

                        {/* 2. Modifier : le compte du Fondateur n'est modifiable que par lui-même */}
                        {!isFounderAccountLocked(member) && (
                        <button
                          type="button"
                          onClick={() => openEditModal(member)}
                          className="p-1.5 text-slate-600 hover:text-blue-700 hover:bg-blue-50 rounded-lg transition-colors border border-slate-200 cursor-pointer shadow-2xs"
                          title="Modifier les coordonnées et informations"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        )}

                        {/* 3. Révoquer / Supprimer : Fondateur → tout le monde ; Fondateur adjoint → tous sauf le Fondateur */}
                        {canDeleteMember(member) && (
                          <button
                            type="button"
                            onClick={() => handleDeleteStaff(member)}
                            className="p-1.5 text-slate-400 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors border border-slate-200 cursor-pointer shadow-2xs"
                            title="Révoquer définitivement ce compte et son code d'accès"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </td>

                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

      </div>

      {/* ================= MODALE 1 : FICHE COMPLÈTE & PLUS D'INFORMATIONS DU MEMBRE DU PERSONNEL ================= */}
      {selectedStaffDetail && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-lg w-full p-6 sm:p-7 space-y-4 animate-in zoom-in-95">

            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-800 font-black text-lg flex items-center justify-center shadow-xs">
                  {selectedStaffDetail.fullName.slice(0, 2).toUpperCase()}
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900 font-heading">
                    {selectedStaffDetail.fullName}
                  </h3>
                  <p className="text-xs text-emerald-700 font-bold">
                    {selectedStaffDetail.role}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setSelectedStaffDetail(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Corps de la fiche */}
            <div className="space-y-3 text-xs">

              {/* Informations Spécifiques selon le Rôle (Fondateur, Directeur, Enseignant, Personnel) */}
              {selectedStaffDetail.roleId === 'fondateur' ? (
                <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200/80 space-y-2">
                  <h4 className="font-bold text-amber-950 text-xs flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-amber-700" />
                    <span>Statut Juridique & Attributions du Promoteur</span>
                  </h4>
                  <div className="grid grid-cols-2 gap-2 text-slate-700 pt-1">
                    <div>
                      <span className="text-slate-500 text-[11px] block">Statut Légal :</span>
                      <strong className="text-amber-950 font-bold">Fondateur (Contrôle Total)</strong>
                    </div>
                    <div>
                      <span className="text-slate-500 text-[11px] block">Réf. Promoteur & Mandat :</span>
                      <strong className="text-amber-950 font-mono font-bold">FND-001 (Promoteur Légal)</strong>
                    </div>
                    <div className="col-span-2 pt-1 border-t border-amber-200/60 flex items-center justify-between">
                      <span className="text-slate-500 text-[11px]">Mandat de Fondation :</span>
                      <strong className="text-amber-950 font-medium">Fondateur de l&apos;Établissement (Depuis 2026)</strong>
                    </div>
                  </div>
                </div>
              ) : selectedStaffDetail.roleId === 'directeur' ? (
                <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200/80 space-y-2">
                  <h4 className="font-bold text-emerald-950 text-xs flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-700" />
                    <span>Direction Générale & Pédagogique</span>
                  </h4>
                  <div className="grid grid-cols-2 gap-2 text-slate-700 pt-1">
                    <div>
                      <span className="text-slate-500 text-[11px] block">Fonction Officielle :</span>
                      <strong className="text-emerald-950 font-bold">Directeur des Études (Contrôle)</strong>
                    </div>
                    <div>
                      <span className="text-slate-500 text-[11px] block">Réf. Direction :</span>
                      <strong className="text-emerald-950 font-mono font-bold">{selectedStaffDetail.matricule || 'DIR-001'}</strong>
                    </div>
                    <div className="col-span-2 pt-1 border-t border-emerald-200/60 flex items-center justify-between">
                      <span className="text-slate-500 text-[11px]">Date de prise de fonction :</span>
                      <strong className="text-emerald-950 font-mono">{selectedStaffDetail.joinDate || '01/09/2026'}</strong>
                    </div>
                  </div>
                </div>
              ) : selectedStaffDetail.roleId === 'enseignant' ? (
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                  <h4 className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                    <GraduationCap className="w-4 h-4 text-emerald-600" />
                    <span>Attributions Pédagogiques</span>
                  </h4>
                  <div className="grid grid-cols-2 gap-2 text-slate-600 pt-1">
                    <div>
                      <span className="text-slate-400 text-[11px] block">Matières Enseignées :</span>
                      <strong className="text-slate-900">{selectedStaffDetail.subjectOrGrade || 'Toutes les matières (Enseignant Polyvalent)'}</strong>
                    </div>
                    <div>
                      <span className="text-slate-400 text-[11px] block">Classes Assignées :</span>
                      <strong className="text-slate-900">{selectedStaffDetail.assignedClasses || 'Toutes les classes'}</strong>
                    </div>
                    <div className="col-span-2 pt-1 border-t border-slate-200/60">
                      <span className="text-slate-400 text-[11px] block">Diplôme & Expérience :</span>
                      <strong className="text-slate-900">{selectedStaffDetail.diplomaOrExperience || 'Diplôme d’État & Certification Pédagogique'}</strong>
                    </div>
                    <div className="col-span-2 pt-1 border-t border-slate-200/60 flex items-center justify-between">
                      <span className="text-slate-400 text-[11px]">Date d&apos;embauche :</span>
                      <strong className="text-slate-900 font-mono">{selectedStaffDetail.joinDate || '01/09/2026'}</strong>
                    </div>
                  </div>
                </div>
              ) : (
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2">
                  <h4 className="font-bold text-slate-900 text-xs flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-600" />
                    <span>Informations Administratives du Poste</span>
                  </h4>
                  <div className="grid grid-cols-2 gap-2 text-slate-600 pt-1">
                    <div>
                      <span className="text-slate-400 text-[11px] block">Fonction / Rôle :</span>
                      <strong className="text-slate-900">{selectedStaffDetail.role}</strong>
                    </div>
                    <div>
                      <span className="text-slate-400 text-[11px] block">Matricule d&apos;Embauche :</span>
                      <strong className="text-slate-900 font-mono">{selectedStaffDetail.matricule || `EMP-${selectedStaffDetail.authCode}`}</strong>
                    </div>
                    <div className="col-span-2 pt-1 border-t border-slate-200/60 flex items-center justify-between">
                      <span className="text-slate-400 text-[11px]">Date d&apos;embauche :</span>
                      <strong className="text-slate-900 font-mono">{selectedStaffDetail.joinDate || '01/09/2026'}</strong>
                    </div>
                  </div>
                </div>
              )}

              {/* Coordonnées de Résidence */}
              {selectedStaffDetail.address && (
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-1">
                  <span className="text-slate-400 text-[11px] block">Adresse de Résidence :</span>
                  <strong className="text-slate-900 text-xs">{selectedStaffDetail.address}</strong>
                </div>
              )}

              {/* Code d'Authentification Sécurisé (Requis pour Fondateur, Directeur et Collaborateurs) */}
              <div className="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-bold text-emerald-900 block flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-emerald-700" />
                    <span>Code d&apos;Authentification Officiel :</span>
                  </span>
                  <span className="font-mono font-black text-sm text-emerald-950 tracking-widest">
                    {shownCode(selectedStaffDetail)}
                  </span>
                </div>
                {!isCodeHidden(selectedStaffDetail) && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleCopyCode(selectedStaffDetail.authCode || (selectedStaffDetail.roleId === 'fondateur' ? 'FND-2026' : 'DIR-2026'), selectedStaffDetail.id)}
                    className="px-3 py-1.5 rounded-xl bg-white border border-emerald-300 text-emerald-800 font-bold hover:bg-emerald-100 flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copier</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShareWhatsApp(selectedStaffDetail)}
                    className="px-3 py-1.5 rounded-xl bg-emerald-600 text-white font-bold hover:bg-emerald-700 flex items-center gap-1.5 cursor-pointer shadow-2xs"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>WhatsApp</span>
                  </button>
                </div>
                )}
              </div>

            </div>

            <div className="pt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  const s = selectedStaffDetail;
                  setSelectedStaffDetail(null);
                  openEditModal(s);
                }}
                className="px-3 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 flex items-center gap-1.5 cursor-pointer shadow-md shadow-emerald-600/20"
              >
                <Edit2 className="w-3.5 h-3.5" />
                <span>Modifier les Coordonnées</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedStaffDetail(null)}
                className="px-3 py-2 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 cursor-pointer"
              >
                Fermer la Fiche
              </button>
            </div>

          </div>
        </div>
      )}

      {/* ================= MODALE 2 : AJOUTER UN UTILISATEUR & ATTRIBUER UN CODE ================= */}
      {isAddModalOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-3 sm:pt-6 pb-3 bg-slate-950/80 backdrop-blur-sm animate-in fade-in overflow-y-auto">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-lg w-full p-5 sm:p-6 space-y-3.5 animate-in zoom-in-95 max-h-[94vh] overflow-y-auto">

            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center">
                  <UserCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-slate-900 font-heading">
                    Ajouter un Utilisateur & Définir son Code
                  </h3>
                  <p className="text-xs text-slate-500">
                    Attribuez le poste, les matières et le code d&apos;authentification officiel
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setIsAddModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* autoComplete="off" : sans cela, Chrome prend « Nom + Matricule » pour un numéro de
                voyageur et propose de l'enregistrer dans ses adresses. */}
            <form onSubmit={handleAddStaffSubmit} autoComplete="off" className="space-y-3 text-xs">

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Nom & Prénoms du Membre *</label>
                  <input autoComplete="off" data-lpignore="true" data-form-type="other"
                    type="text"
                    required
                    value={newFullName}
                    onChange={(e) => setNewFullName(e.target.value)}
                    placeholder="Ex : M. Cissé Bakary"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 focus:border-emerald-600 text-xs"
                  />
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-700 block">{matriculeLabel(newRole)} *</label>
                    <button
                      type="button"
                      onClick={() => setNewMatricule(generateMatricule(newRole))}
                      className="text-[10px] font-bold text-emerald-700 hover:underline cursor-pointer"
                    >
                      Générer
                    </button>
                  </div>
                  <input autoComplete="off" data-lpignore="true" data-form-type="other"
                    type="text"
                    required
                    value={newMatricule}
                    onChange={(e) => setNewMatricule(e.target.value.toUpperCase())}
                    placeholder="Ex : CPT-002"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 font-mono font-bold text-slate-900 uppercase focus:border-emerald-600 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Téléphone *</label>
                  <input autoComplete="off" data-lpignore="true" data-form-type="other"
                    type="tel"
                    required
                    value={newPhone}
                    onChange={(e) => setNewPhone(e.target.value)}
                    placeholder="Ex : +225 07 48 92 11 00"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 font-mono font-bold text-slate-900 focus:border-emerald-600 text-xs"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Adresse email *</label>
                  <input autoComplete="off" data-lpignore="true" data-form-type="other"
                    type="email"
                    required
                    value={newEmail}
                    onChange={(e) => setNewEmail(e.target.value)}
                    placeholder="Ex : nom.prenom@gmail.com"
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 font-semibold text-slate-900 focus:border-emerald-600 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-700 block">Poste / Fonction (Code Requis) *</label>
                    {canCreatePoste && (
                      <button
                        type="button"
                        onClick={() => setShowNewPoste((v) => !v)}
                        className="text-[10px] font-bold text-emerald-700 hover:underline cursor-pointer"
                      >
                        {showNewPoste ? 'Annuler' : '＋ Créer un poste'}
                      </button>
                    )}
                  </div>
                  {showNewPoste && (
                    <div className="flex gap-1.5 p-2 rounded-xl bg-emerald-50 border border-emerald-200">
                      <input
                        autoComplete="off"
                        data-lpignore="true"
                        data-form-type="other"
                        type="text"
                        value={newPosteName}
                        onChange={(e) => setNewPosteName(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            createPosteHere();
                          }
                        }}
                        maxLength={40}
                        placeholder="Nom du poste (ex : Assistante de classe)"
                        className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-slate-300 font-semibold text-slate-900 focus:border-emerald-600"
                      />
                      <button
                        type="button"
                        onClick={createPosteHere}
                        className="px-3 py-2 rounded-lg text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer"
                      >
                        Créer
                      </button>
                    </div>
                  )}
                  <AdaptiveSelect
                    value={newRole}
                    onChange={(e) => {
                      const r = e.target.value as any;
                      // « Autre poste / Divers » : ouvre la saisie du nom du poste (cantine, gardien…).
                      if (r === '__autre') {
                        setShowNewPoste(true);
                        return;
                      }
                      setNewRole(r);
                      setNewAuthCode(generateRandomCode(r));
                      setNewMatricule(generateMatricule(r));
                    }}
                    className="w-full px-3.5 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 focus:border-emerald-600 cursor-pointer text-xs"
                  >
                    {[...ROLE_OPTIONS, ...customPostes.map((c) => ({ value: c.id, label: '🧩 ' + c.label })), ...(canCreatePoste ? [{ value: '__autre', label: '➕ Autre poste / Divers (cantine, gardien…)' }] : [])].map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </AdaptiveSelect>
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Adresse de Résidence</label>
                  <input autoComplete="off" data-lpignore="true" data-form-type="other"
                    type="text"
                    value={newAddress}
                    onChange={(e) => setNewAddress(e.target.value)}
                    placeholder="Ex : Cocody Angré, Abidjan"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-emerald-600"
                  />
                </div>
              </div>

              <label className="block space-y-1 font-bold text-slate-700">
                Sexe
                <select value={newGender} onChange={(e) => setNewGender(e.target.value as 'H' | 'F')} className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-800 bg-white">
                  <option value="H">Homme</option>
                  <option value="F">Femme</option>
                </select>
              </label>

              {/* Informations Pédagogiques STRICTEMENT réservées au profil Enseignant */}
              {newRole === 'enseignant' && (
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-3 animate-in fade-in">
                  <div className="flex items-center gap-2 pb-1 border-b border-slate-200/60">
                    <BookOpen className="w-4 h-4 text-emerald-600" />
                    <span className="font-bold text-slate-900 text-xs">Attributions Pédagogiques</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {secondaryOf(newClasses).length ? (
                      <div className="sm:col-span-2 order-last">
                        <SubjectsByClass
                          classes={newClasses}
                          options={TEACHER_SUBJECTS.filter((s) => !/toutes les mati/i.test(s))}
                          value={newByClass}
                          onChange={(v) => { setNewByClass(v); setNewSubject(unionByClass(v, newClasses)); }}
                        />
                      </div>
                    ) : (
                      <div className="space-y-1 sm:col-span-2">
                      <label className="font-bold text-slate-700 block">Matières enseignées * <span className="font-medium text-slate-500">(cochez)</span></label>
                      <TeachingChips options={TEACHER_SUBJECTS.filter((s) => !/toutes les mati/i.test(s))} value={newSubject} onChange={setNewSubject} allLabel={ALL_SUBJECTS_LABEL} />
                      <p className="text-[10px] text-slate-500">Les matières se créent dans « Matières & barème », les classes dans « Classes & Niveaux » : ici on les attribue seulement à ce profil.</p>
                      <PrimaryPick classes={primaryOf(newClasses)} value={newByClass} onChange={setNewByClass} />
                    </div>
                    )}

                    <div className="space-y-1 sm:col-span-2">
                      <label className="font-bold text-slate-700 block">Classes prises en charge * <span className="font-medium text-slate-500">(cochez)</span></label>
                      <TeachingChips options={classOptions(newClasses)} value={newClasses} onChange={(v) => { setNewClasses(v); setNewSubject((s) => autoSubjects(v, s)); }} columns />
                      <p className="text-[10px] text-slate-500">À la connexion, l’enseignant doit cocher exactement ces matières et ces classes.</p>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Diplôme & Expérience Pédagogique</label>
                    <input autoComplete="off" data-lpignore="true" data-form-type="other"
                      type="text"
                      value={newDiploma}
                      onChange={(e) => setNewDiploma(e.target.value)}
                      placeholder="Ex : CAPES / Master Pédagogique (8 ans exp.)"
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-emerald-600 bg-white"
                    />
                  </div>
                </div>
              )}

              {/* Postes hors enseignement : attributions libres (ex. « Cantine ») */}
              {newRole !== 'enseignant' && (
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2 animate-in fade-in">
                  <label className="font-bold text-slate-900 text-xs block">
                    Attributions du poste <span className="font-medium text-slate-500">(ex. Cantine, Surveillance, Accueil — facultatif)</span>
                  </label>
                  <TeachingChips options={[]} value={newAttributions} onChange={setNewAttributions} allowCustom customPlaceholder="Ex : Cantine" />
                </div>
              )}

              {/* Code d'authentification généré */}
              <div className="p-3.5 rounded-2xl bg-emerald-50/80 border border-emerald-200 space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-emerald-950 block text-[11px] flex items-center gap-1.5">
                    <KeyRound className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Code d&apos;Authentification Officiel *</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setNewAuthCode(generateRandomCode(newRole))}
                    className="text-[10.5px] font-bold text-emerald-700 hover:text-emerald-950 underline cursor-pointer"
                  >
                    Régénérer aléatoire
                  </button>
                </div>

                <input autoComplete="off" data-lpignore="true" data-form-type="other"
                  type="text"
                  required
                  value={newAuthCode}
                  onChange={(e) => setNewAuthCode(e.target.value.toUpperCase())}
                  className="w-full px-3.5 py-2 rounded-xl bg-white border border-emerald-300 font-mono font-extrabold text-xs text-emerald-950 uppercase tracking-widest"
                />
                <p className="text-[10px] text-emerald-800">
                  Ce code sera obligatoirement requis pour que ce membre puisse ouvrir sa session.
                </p>
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsAddModalOpen(false)}
                  className="px-4 py-2 rounded-xl font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer text-xs"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 rounded-xl font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-md shadow-emerald-600/30 transition-all cursor-pointer text-xs"
                >
                  Enregistrer & Valider le Code
                </button>
              </div>

            </form>

          </div>
        </div>
      )}

      {/* ================= MODALE 3 : MODIFIER LES INFORMATIONS DU MEMBRE ================= */}
      {editingStaff && (
        <div className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-3 sm:pt-6 pb-3 bg-slate-950/80 backdrop-blur-sm animate-in fade-in overflow-y-auto">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-xl w-full p-5 sm:p-6 space-y-3.5 animate-in zoom-in-95 max-h-[94vh] overflow-y-auto">

            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold">
                  <Edit2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-extrabold text-slate-900 font-heading">
                    {isFounderAccountLocked(editingStaff) ? 'Fiche du Fondateur' : 'Modifier les Informations & Code'}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Membre : <strong>{editingStaff.fullName}</strong>
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setEditingStaff(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isFounderAccountLocked(editingStaff) && (
              <div className="p-3 rounded-2xl bg-amber-50 border border-amber-300 text-xs text-amber-900 flex items-start gap-2">
                <Lock className="w-4 h-4 shrink-0 text-amber-600" />
                <span>
                  <strong>Lecture seule.</strong> Le compte du Fondateur (coordonnées et code) ne peut être modifié que par le
                  Fondateur lui-même. Son code reste confidentiel.
                </span>
              </div>
            )}

            <form onSubmit={handleSaveFullEdit} noValidate autoComplete="off" className="space-y-3.5 text-xs">
              <fieldset disabled={isFounderAccountLocked(editingStaff)} className="space-y-3.5 min-w-0 disabled:opacity-80">

              {/* Nom & Prénoms + Rôle */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">
                    Nom et Prénoms *
                  </label>
                  <input autoComplete="off" data-lpignore="true" data-form-type="other"
                    type="text"
                    required
                    value={editFullName}
                    onChange={(e) => setEditFullName(e.target.value)}
                    placeholder="Ex : M. Konate Lassina Mouhamed"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-900 focus:border-emerald-600"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Poste / Rôle d&apos;Accès *</label>
                  {editingStaff.roleId === 'fondateur' ? (
                    <div className="w-full px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 font-black text-xs flex items-center gap-1.5 shadow-2xs">
                      <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0" />
                      <span>👑 Fondateur (Contrôle Total)</span>
                    </div>
                  ) : editingStaff.roleId === 'directeur' ? (
                    <div className="w-full px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-950 font-black text-xs flex items-center gap-1.5 shadow-2xs">
                      <ShieldCheck className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span>👑 Directeur des Études (Contrôle)</span>
                    </div>
                  ) : (
                    <AdaptiveSelect
                      value={editRole}
                      onChange={(e) => {
                        const v = e.target.value;
                        setEditRole(v as any);
                        setEditPages(effectivePages(v, readPageOverrides(schoolSlug)));
                        setEditWrite(roleCanWrite(v, readPageOverrides(schoolSlug)));
                        setAccessTouched(true);
                        if (v !== 'enseignant' && editingStaff.roleId === 'enseignant') setEditAttributions('');
                        // L'intitulé suit le nouveau poste (modifiable juste en dessous).
                        const opt = [...ROLE_OPTIONS, ...customPostes.map((c) => ({ value: c.id, label: c.label }))].find((o) => o.value === v);
                        if (opt) setEditRoleTitle(opt.label.replace(/^\S+\s/u, '').trim());
                      }}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold text-slate-800 focus:border-emerald-600 cursor-pointer"
                    >
                      {[...ROLE_OPTIONS, ...customPostes.map((c) => ({ value: c.id, label: '🧩 ' + c.label }))].map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </AdaptiveSelect>
                  )}
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Sexe</label>
                  <select
                    value={editGender}
                    onChange={(e) => {
                      const g = e.target.value as 'H' | 'F';
                      setEditGender(g);
                      if (editRole === 'enseignant' && /^(enseignant|professeur)/i.test(editRoleTitle)) setEditRoleTitle(teacherRoleTitle(editClasses, g === 'F'));
                    }}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-800 bg-white"
                  >
                    <option value="H">Homme</option>
                    <option value="F">Femme</option>
                  </select>
                </div>
                {editingStaff.roleId !== 'fondateur' && editingStaff.roleId !== 'directeur' && (
                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Intitulé du poste affiché</label>
                    <input
                      autoComplete="off"
                      type="text"
                      maxLength={60}
                      value={editRoleTitle}
                      onChange={(e) => setEditRoleTitle(e.target.value)}
                      placeholder="Ex : Assistant(e) de classe"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold text-slate-800 focus:border-emerald-600"
                    />
                  </div>
                )}
              </div>

              {/* Matricule / Réf & Email */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-700 block">{matriculeLabel(editRole)} *</label>
                    {!isFounderAccountLocked(editingStaff) && (
                      <button
                        type="button"
                        onClick={() => setEditMatricule(generateMatricule(editRole))}
                        className="text-[10px] font-bold text-emerald-700 hover:underline cursor-pointer"
                      >
                        Générer
                      </button>
                    )}
                  </div>
                  <input autoComplete="off" data-lpignore="true" data-form-type="other"
                    type="text"
                    required
                    value={editMatricule}
                    onChange={(e) => setEditMatricule(e.target.value.toUpperCase())}
                    placeholder={editingStaff.roleId === 'fondateur' ? 'Ex : FND-001' : editingStaff.roleId === 'directeur' ? 'Ex : DIR-001' : 'Ex : CPT-002'}
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold text-slate-900 uppercase focus:border-emerald-600"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Adresse de Résidence</label>
                  <input autoComplete="off" data-lpignore="true" data-form-type="other"
                    type="text"
                    value={editAddress}
                    onChange={(e) => setEditAddress(e.target.value)}
                    placeholder="Ex : Abidjan, Côte d'Ivoire"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-emerald-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Téléphone *</label>
                  <input autoComplete="off" data-lpignore="true" data-form-type="other"
                    type="tel"
                    required
                    value={editPhone}
                    onChange={(e) => setEditPhone(e.target.value)}
                    placeholder="Ex : +225 07 48 92 11 00"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-mono font-bold text-slate-900 focus:border-emerald-600"
                  />
                </div>
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Adresse email *</label>
                  <input autoComplete="off" data-lpignore="true" data-form-type="other"
                    type="email"
                    required
                    value={editEmail}
                    onChange={(e) => setEditEmail(e.target.value)}
                    placeholder="Ex : nom.prenom@gmail.com"
                    className="w-full px-3 py-2 rounded-xl border border-slate-300 font-semibold text-slate-900 focus:border-emerald-600"
                  />
                </div>
              </div>


              {/* Attributions Pédagogiques STRICTEMENT réservées au profil Enseignant */}
              {editRole === 'enseignant' && (
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-3 animate-in fade-in">
                  <div className="flex items-center gap-2 pb-1 border-b border-slate-200/60">
                    <BookOpen className="w-4 h-4 text-emerald-600" />
                    <span className="font-bold text-slate-900 text-xs">Attributions Pédagogiques (Enseignant)</span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {secondaryOf(editClasses).length ? (
                      <div className="sm:col-span-2 order-last">
                        <SubjectsByClass
                          classes={editClasses}
                          options={TEACHER_SUBJECTS.filter((s) => !/toutes les mati/i.test(s))}
                          value={editByClass}
                          onChange={(v) => { setEditByClass(v); setByClassTouched(true); setEditSubject(unionByClass(v, editClasses)); }}
                        />
                      </div>
                    ) : (
                      <div className="space-y-1 sm:col-span-2">
                      <label className="font-bold text-slate-700 block">Matières enseignées * <span className="font-medium text-slate-500">(cochez)</span></label>
                      <TeachingChips options={TEACHER_SUBJECTS.filter((s) => !/toutes les mati/i.test(s))} value={editSubject} onChange={setEditSubject} allLabel={ALL_SUBJECTS_LABEL} />
                      <PrimaryPick classes={primaryOf(editClasses)} value={editByClass} onChange={(v) => { setEditByClass(v); setByClassTouched(true); }} />
                    </div>
                    )}

                    <div className="space-y-1 sm:col-span-2">
                      <label className="font-bold text-slate-700 block">Classes prises en charge * <span className="font-medium text-slate-500">(cochez)</span></label>
                      <TeachingChips options={classOptions(editClasses)} value={editClasses} onChange={(v) => { setEditClasses(v); setEditSubject((s) => autoSubjects(v, s)); setEditRoleTitle((t) => (!t || /^(enseignant|professeur)/i.test(t) ? teacherRoleTitle(v, editGender === 'F') : t)); }} columns />
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label className="font-bold text-slate-700 block">Diplôme & Expérience</label>
                    <input autoComplete="off" data-lpignore="true" data-form-type="other"
                      type="text"
                      value={editDiploma}
                      onChange={(e) => setEditDiploma(e.target.value)}
                      placeholder="Ex : Master / CAPES (10 ans exp.)"
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium text-slate-900 focus:border-emerald-600 bg-white"
                    />
                  </div>
                </div>
              )}

              {/* Postes hors enseignement : attributions libres (ex. « Cantine ») */}
              {editRole !== 'enseignant' && editingStaff.roleId !== 'fondateur' && editingStaff.roleId !== 'directeur' && (
                <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 space-y-2 animate-in fade-in">
                  <label className="font-bold text-slate-900 text-xs block">
                    Attributions du poste <span className="font-medium text-slate-500">(ex. Cantine, Surveillance, Accueil)</span>
                  </label>
                  <TeachingChips options={[]} value={editAttributions} onChange={setEditAttributions} allowCustom customPlaceholder="Ex : Cantine" />
                </div>
              )}

              <ProfileAccess
                roleId={editRole}
                classes={editRole === 'enseignant' ? editClasses : ''}
                pages={editPages}
                write={editWrite}
                applyAll={applyAllPoste}
                onPages={(p) => { setEditPages(p); setAccessTouched(true); }}
                onWrite={(v) => { setEditWrite(v); setAccessTouched(true); }}
                onApplyAll={setApplyAllPoste}
              />

              {/* Statut & Code */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Statut d&apos;Accès</label>
                  {editingStaff.roleId === 'fondateur' || editingStaff.roleId === 'directeur' ? (
                    <div className="w-full px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 font-bold text-xs flex items-center gap-1.5 shadow-2xs">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span>👑 Accès Permanent (Direction Suprême)</span>
                    </div>
                  ) : (
                    <select
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as any)}
                      className="w-full px-3 py-2 rounded-xl border border-slate-300 font-bold text-slate-800 focus:border-emerald-600 cursor-pointer"
                    >
                      <option value="Actif">Actif (Autorisé)</option>
                      <option value="En attente">En attente</option>
                      <option value="Verrouillé">Verrouillé (Accès Bloqué)</option>
                    </select>
                  )}
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-700 block text-[11px]">
                      {editRole === 'enseignant' ? 'Code personnel à 4 chiffres *' : <>Code d&apos;Authentification *</>}
                    </label>
                    {!isCodeHidden(editingStaff) && (
                      <button
                        type="button"
                        onClick={() => setEditAuthCodeValue(generateRandomCode(editRole))}
                        className="text-[10px] font-bold text-emerald-700 hover:underline cursor-pointer"
                      >
                        Régénérer
                      </button>
                    )}
                  </div>

                  {/* Un code masqué (« MASQUE-… ») n'est JAMAIS affiché : c'était un faux code. */}
                  {isCodeHidden(editingStaff) ? (
                    <div className="w-full px-3 py-2 rounded-xl border border-slate-300 bg-slate-100 font-bold text-xs text-slate-600 flex items-center gap-1.5">
                      <Lock className="w-3.5 h-3.5" /> Confidentiel
                    </div>
                  ) : (
                    <input autoComplete="off" data-lpignore="true" data-form-type="other"
                      type="text"
                      required
                      pattern={editRole === 'enseignant' ? '\\d{4}' : undefined}
                      title={editRole === 'enseignant' ? 'Exactement 4 chiffres' : undefined}
                      value={editAuthCodeValue}
                      onChange={(e) => setEditAuthCodeValue(e.target.value.toUpperCase())}
                      className="w-full px-3 py-2 rounded-xl border border-emerald-400 font-mono font-extrabold text-xs text-emerald-950 uppercase tracking-widest bg-emerald-50/50"
                    />
                  )}
                </div>
              </div>
              </fieldset>

              {editError && <p role="alert" className="p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 font-bold">{editError}</p>}

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditingStaff(null)}
                  className="px-4 py-2 rounded-xl font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer text-xs"
                >
                  {isFounderAccountLocked(editingStaff) ? 'Fermer' : 'Annuler'}
                </button>
                {!isFounderAccountLocked(editingStaff) && (
                  <button
                    type="submit"
                    className="px-5 py-2 rounded-xl font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-md shadow-emerald-600/30 transition-all cursor-pointer text-xs"
                  >
                    Enregistrer les Modifications
                  </button>
                )}
              </div>

            </form>

          </div>
        </div>
      )}

      {/* ================= MODALE : CONFIRMATION DE RÉVOCATION D'UN COMPTE ================= */}
      {staffToDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-sm w-full p-6 space-y-4 animate-in zoom-in-95">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center border border-rose-200">
              <Trash2 className="w-6 h-6" />
            </div>

            <div className="space-y-1.5">
              <h3 className="text-base font-extrabold text-slate-900 font-heading">
                Révoquer ce compte ?
              </h3>
              <p className="text-xs text-slate-500 leading-relaxed">
                Confirmez-vous la révocation définitive du compte de{' '}
                <strong className="text-slate-800">{staffToDelete.fullName}</strong> ? Son code d&apos;accès (
                <span className="font-mono font-bold">{staffToDelete.authCode}</span>) sera immédiatement désactivé.
              </p>
            </div>

            {needsNameConfirmation(staffToDelete) && (
              <div className="space-y-1.5 rounded-2xl border border-rose-200 bg-rose-50 p-3">
                <p className="text-xs font-semibold text-rose-800">
                  Compte de Direction : pour confirmer, retapez le nom <strong>{staffToDelete.fullName}</strong>.
                </p>
                <input autoComplete="off" data-lpignore="true" data-form-type="other"
                  type="text"
                  value={deleteConfirmName}
                  onChange={(e) => {
                    setDeleteConfirmName(e.target.value);
                    setDeleteError(null);
                  }}
                  placeholder="Nom complet"
                  className="w-full min-h-[44px] rounded-xl border border-rose-200 bg-white px-3 text-sm outline-none focus:border-rose-400"
                />
              </div>
            )}

            {deleteError && (
              <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                {deleteError}
              </p>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setStaffToDelete(null)}
                className="min-h-[44px] px-4 py-2 rounded-xl font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer text-xs"
              >
                Annuler
              </button>
              <button
                type="button"
                onClick={confirmDeleteStaff}
                disabled={isDeletingStaff || (needsNameConfirmation(staffToDelete) && !deleteConfirmName.trim())}
                className="min-h-[44px] px-4 py-2 rounded-xl font-bold text-white bg-rose-600 hover:bg-rose-700 shadow-md shadow-rose-600/30 transition-all cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed text-xs"
              >
                {isDeletingStaff ? 'Suppression…' : 'Révoquer définitivement'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TOAST DE NOTIFICATION */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 bg-emerald-600 text-white px-5 py-3.5 rounded-2xl shadow-2xl flex items-center gap-3 animate-in fade-in slide-in-from-bottom-4">
          <CheckCircle2 className="w-5 h-5 text-white shrink-0" />
          <span className="text-xs font-bold">{toastMessage}</span>
        </div>
      )}

    </div>
  );
}

