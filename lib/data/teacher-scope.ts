/**
 * PÉRIMÈTRE D'UN ENSEIGNANT : les classes et les matières que la Direction lui a attribuées dans
 * « Administration & Codes ». Un enseignant ne voit que cela (notes, bulletins, présences).
 * Équipe pédagogique par classe : professeur principal (qui note la Conduite) + matières sans professeur.
 */
import { getLiveStaffUsers, getLiveStudents } from '@/lib/data/live-store';
import { splitTeachingList, groupCycleOf, isSpecialistSubject } from '@/lib/data/teaching';
import { cycleOfGrade, getExtraClasses } from '@/lib/data/school-structure';

const norm = (s: string) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export type TeacherScope = {
  staffId: string;
  name: string;
  classes: string[]; // vide = toutes
  subjects: string[]; // vide = toutes
  /** La fiche comporte « Toutes les matières ». */
  all: boolean;
  /** Matières précisées classe par classe à la connexion. */
  byClass: Record<string, string[]>;
  /** Matières par classe réglées par la Direction dans la fiche : elles priment. */
  ficheByClass?: Record<string, string[]>;
};

export const teacherByClassKey = (authCode: string) => `schoolflow_teacher_byclass_v1_${String(authCode || '').toUpperCase()}`;

const isAll = (v: string) => /^toutes?\b/i.test(v.trim());

/** null si la personne connectée n'est pas un enseignant (aucune restriction). */
export function getTeacherScope(slug: string): TeacherScope | null {
  if (typeof window === 'undefined') return null;
  try {
    const session = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || 'null');
    if (session?.roleId !== 'enseignant') return null;
    const me = getLiveStaffUsers(slug).find(
      (u) =>
        u.roleId === 'enseignant' &&
        ((session.staffId && u.id === session.staffId) || (session.authCode && String(u.authCode).toUpperCase() === String(session.authCode).toUpperCase()))
    );
    // Fiche pas encore arrivée sur l'appareil : on s'en tient à ce qui a été coché à la connexion
    // (vérifié par le serveur). Jamais « tout » par défaut.
    // Il voit les classes cochées à la connexion, dans la limite de sa fiche.
    const fiche = splitTeachingList(me?.assignedClasses || '').filter((c) => !isAll(c));
    const picked = splitTeachingList(String(session.teachingClass || '')).filter((c) => !isAll(c));
    const inFiche = picked.filter((p) => !fiche.length || fiche.some((a) => assignmentCovers(a, p)));
    const ficheByClass = me?.teachingByClass && Object.keys(me.teachingByClass).length ? me.teachingByClass : undefined;
    const classes = ficheByClass && fiche.length ? fiche : inFiche.length ? inFiche : fiche;
    const subjectsRaw = me?.subjectOrGrade || String(session.teachingSubject || '');
    return {
      staffId: me?.id || String(session.staffId || ''),
      name: me?.fullName || String(session.fullName || ''),
      classes,
      subjects: splitTeachingList(subjectsRaw).filter((c) => !isAll(c)),
      all: splitTeachingList(subjectsRaw).some(isAll),
      ficheByClass,
      byClass: JSON.parse(localStorage.getItem(teacherByClassKey(session.authCode)) || '{}') || {},
    };
  } catch {
    return null;
  }
}

/** La classe cls fait-elle partie de l'attribution  ? (« Maternelle — toutes les sections » couvre toute la maternelle.) */
export function assignmentCovers(a: string, cls: string): boolean {
  const g = groupCycleOf(a);
  if (g) return cycleOfGrade(cls) === g;
  return cls === a || cls.startsWith(a + ' ') || cls.startsWith(a);
}
const cycleOfAssignment = (a: string) => groupCycleOf(a) || cycleOfGrade(a);

export function classAllowed(scope: TeacherScope | null, cls: string): boolean {
  if (!scope || scope.classes.length === 0) return true;
  return scope.classes.some((a) => assignmentCovers(a, cls));
}

/**
 * Discipline(s) désignée(s) par un libellé. Comparaison par discipline, jamais par morceau de mot :
 * « Physique » ne doit pas ouvrir « Éducation Physique et Sportive ».
 */
function disciplines(label: string): string[] {
  const n = norm(label);
  if (/\beps\b|education physique|sport/.test(n)) return ['eps'];
  const out: string[] = [];
  const add = (key: string, re: RegExp) => re.test(n) && out.push(key);
  add('pc', /physique|chimie/);
  add('svt', /\bsvt\b|sciences? de la vie/);
  add('hg', /histoire|geographie/);
  add('civ', /\bedhc\b|civique|droits de l homme/);
  add('arts', /\barts?\b|plastique|dessin/);
  add('musique', /musique|musicale/);
  add('langues', /langues vivantes|espagnol|allemand/);
  add('math', /^math/);
  add('francais', /^francais/);
  add('anglais', /^anglais/);
  add('arabe', /^arabe/);
  add('philo', /^philo/);
  add('info', /informatique|\btic\b/);
  add('coran', /coran/);
  add('islam', /islam/);
  return out;
}

/** « SVT » correspond à « Sciences de la Vie et de la Terre (SVT) », « Éducation civique » à « EDHC », etc. */
export function subjectMatches(assigned: string, subjectName: string): boolean {
  const a = norm(assigned);
  const b = norm(subjectName);
  if (!a || !b) return false;
  if (a === b) return true;
  const da = disciplines(assigned);
  const db = disciplines(subjectName);
  // Matières inconnues (créées par l'école) : nom identique uniquement.
  return da.some((d) => db.includes(d));
}

export const isConduite = (name: string) => norm(name).startsWith('conduite');

/** Langues étrangères : jamais comprises dans « Toutes les matières » du primaire / de la maternelle. */
export const isForeignLanguage = (name: string) => /^(arabe|anglais|espagnol|allemand|langue)/.test(norm(name));

/** Cet enseignant note-t-il cette matière dans cette classe ? (null = Direction : tout) */
export function subjectAllowedIn(scope: TeacherScope | null, cls: string, subjectName: string): boolean {
  if (!scope) return true;
  if (isConduite(subjectName)) return false; // la Conduite est réservée à la Direction
  const cycle = cycleOfGrade(cls);
  if (cycle === 'primaire' || cycle === 'maternelle') {
    // Matières cochées par la Direction dans la fiche pour cette classe : elles priment.
    const picked = scope.ficheByClass?.[cls] || Object.entries(scope.ficheByClass || {}).find(([a]) => assignmentCovers(a, cls))?.[1];
    if (picked?.length) return picked.some((s) => subjectMatches(s, subjectName)) || scope.subjects.some((s) => subjectMatches(s, subjectName));
    // Titulaire : toutes les matières de la classe. Spécialiste (langue, Coran, EPS…) : les siennes.
    if (scope.subjects.some((s) => subjectMatches(s, subjectName))) return true;
    const specialist = !scope.all && scope.subjects.length > 0 && scope.subjects.every(isSpecialistSubject);
    return !specialist && !isForeignLanguage(subjectName);
  }
  const direction = scope.ficheByClass?.[cls] || Object.entries(scope.ficheByClass || {}).find(([a]) => assignmentCovers(a, cls))?.[1];
  if (direction?.length) return direction.some((s) => subjectMatches(s, subjectName));
  // Secondaire : les matières choisies pour CETTE classe à la connexion, parmi celles de la fiche.
  const own = scope.byClass[cls] || Object.entries(scope.byClass).find(([a]) => assignmentCovers(a, cls))?.[1] || [];
  const chosen = own.filter((p) => !isAll(p) && (!scope.subjects.length || scope.subjects.some((f) => subjectMatches(f, p))));
  const list = chosen.length ? chosen : scope.subjects;
  return !list.length || list.some((s) => subjectMatches(s, subjectName));
}

export function subjectAllowed(scope: TeacherScope | null, subjectName: string): boolean {
  if (!scope || scope.subjects.length === 0) return true;
  return scope.subjects.some((s) => subjectMatches(s, subjectName));
}

/** Un enseignant qui n'a aucune classe de maternelle / primaire ne voit pas « Notes & Bulletins Primaire ». */
export function teachesPrimary(scope: TeacherScope | null): boolean {
  if (!scope || scope.classes.length === 0) return true;
  return scope.classes.some((c) => {
    const cy = cycleOfAssignment(c);
    return cy === 'primaire' || cy === 'maternelle';
  });
}

/** Un enseignant qui n'a AUCUNE classe du secondaire (collège / lycée) ne voit pas « Bulletins Secondaires ». */
export function teachesSecondary(scope: TeacherScope | null): boolean {
  if (!scope || scope.classes.length === 0) return true;
  return scope.classes.some((c) => {
    const cy = cycleOfAssignment(c);
    return cy !== 'primaire' && cy !== 'maternelle';
  });
}

/**
 * Pages de notes fermées à cet enseignant d'après ses classes : un enseignant du primaire n'a que
 * « Notes & Bulletins Primaire », un enseignant du secondaire n'a pas la page du primaire.
 */
export function teacherPageHidden(scope: TeacherScope | null, page: string): boolean {
  if (!scope) return false;
  if (page === 'primaire') return !teachesPrimary(scope);
  if (page === 'bulletins') return true; // jamais pour un enseignant : tous les bulletins y sont
  if (page === 'notes') return !teachesSecondary(scope);
  return false;
}

// ─── Équipe pédagogique : professeur principal par classe ───
const mapSlug = (slug: string) => (slug === 'college-excellence' ? 'epc-manoi' : slug);
export const classTeamKey = (slug: string) => `schoolflow_class_team_v1_${mapSlug(slug)}`;
export type ClassTeam = Record<string, { mainId: string; mainName: string }>;

export function readClassTeam(slug: string): ClassTeam {
  if (typeof window === 'undefined') return {};
  try {
    const p = JSON.parse(localStorage.getItem(classTeamKey(slug)) || '{}');
    return p && typeof p === 'object' ? p : {};
  } catch {
    return {};
  }
}

export function saveClassTeam(slug: string, team: ClassTeam): void {
  try {
    localStorage.setItem(classTeamKey(slug), JSON.stringify(team));
  } catch {}
}

/** Cet enseignant est-il le professeur principal de cette classe ? (c'est lui qui note la Conduite) */
export function isMainTeacherOf(scope: TeacherScope | null, slug: string, cls: string): boolean {
  if (!scope) return false;
  const t = readClassTeam(slug)[cls];
  return !!t && (t.mainId === scope.staffId || (!!t.mainName && t.mainName === scope.name));
}

/**
 * Membres du personnel (fiches) qui tiennent cette classe : les enseignants, et aussi tout autre poste
 * (Directeur, poste créé par l'école…) dont la fiche indique des classes enseignées. Une fiche
 * « Toutes les classes » (ou « Secondaire — toutes les classes ») compte pour chaque classe concernée.
 */
export function teachersOfClass(slug: string, cls: string) {
  return getLiveStaffUsers(slug).filter((u) => {
    if (u.status === 'Verrouillé') return false;
    if (u.roleId === 'parent' || u.roleId === 'eleve') return false;
    const list = splitTeachingList(u.assignedClasses || '');
    // Enseignant sans classe indiquée : toutes les classes ; autre poste sans classe : pas enseignant.
    if (list.length === 0) return u.roleId === 'enseignant';
    return list.some((a) => (isAll(a) && !groupCycleOf(a)) || assignmentCovers(a, cls));
  });
}

/**
 * Classes réellement « actives » : au moins un élève inscrit, OU une classe ajoutée par la Direction
 * (Classes & Niveaux). Les autres (ex. 2nde,
 * 1ère, Terminale quand l'école n'en a pas) sont masquées. Si aucune n'est active (école qui démarre),
 * la liste complète est conservée pour ne jamais laisser l'écran vide.
 */
export function onlyActiveClasses(slug: string, classes: string[]): string[] {
  if (typeof window === 'undefined') return classes;
  try {
    const students = getLiveStudents([], slug).filter((s) => s.status !== 'transferred');
    const created = new Set(getExtraClasses().map((c) => c.name.toLowerCase()));
    const active = classes.filter(
      (c) => created.has(c.toLowerCase()) || students.some((s) => String(s.grade || '').toLowerCase() === c.toLowerCase())
    );
    return active.length > 0 ? active : classes;
  } catch {
    return classes;
  }
}

/** Professeur(s) d'une matière dans une classe d'après les fiches (« A / B »), '' si aucun. */
export function teacherNamesFor(slug: string, cls: string, subjectName: string): string {
  if (isConduite(subjectName)) return readClassTeam(slug)[cls]?.mainName || '';
  const names = teachersOfClass(slug, cls)
    .filter((u) => (u.teachingByClass?.[cls]?.length ? u.teachingByClass[cls] : splitTeachingList(u.subjectOrGrade || '')).some((s) => !isAll(s) && subjectMatches(s, subjectName)))
    .map((u) => u.fullName);
  return names.join(' / ');
}

