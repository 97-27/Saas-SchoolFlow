/**
 * MATIÈRES ET BARÈME — personnalisables par la Direction (Fondateur, DGA, Directeur).
 *  - Primaire : barème (sur 10 ou sur 20) et liste des matières (Français, Mathématiques, Éveil au
 *    milieu, EPS… + celles que l'école crée), avec coefficient.
 *  - Secondaire : matières et coefficients de chaque groupe de classes (6ème-5ème, 4ème-3ème, lycée) ;
 *    sans réglage, les listes par défaut de la page Notes restent en place.
 * Enregistré en base (famille « schoolflow_curriculum_v1 », cloud-kv) : identique sur tous les appareils.
 */
import { TEACHER_SUBJECTS, DEFAULT_TEACHER_SUBJECTS, setTeacherSubjects } from '@/lib/data/teaching';

/** max = barème propre à la matière (primaire / maternelle) ; absent = barème général de l'école. */
export type Subj = { name: string; coeff: number; max?: number; /** Primaire : la matière entre (true) ou non (false) dans la moyenne ; absent = règle par défaut. */ avg?: boolean };

/** Par défaut, arabe, anglais, EPS, religion et conduite ne comptent pas dans la moyenne du primaire : l'école les coche si elle le souhaite. */
export function countsInAverage(s: Subj): boolean {
  if (typeof s.avg === 'boolean') return s.avg;
  const n = String(s.name || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
  return !/^(arabe|anglais|espagnol|allemand|langue|eps\b|education physique|coran|islam|religion|conduite)/.test(n);
}
export type SecondaryGroup = 'g65' | 'g43' | 'lycee';
export type Curriculum = {
  primaryScale: 10 | 20;
  primarySubjects: Subj[];
  /** Matières propres à une classe du primaire (CP1, CE2…) ; sans entrée, la liste commune ci-dessus s'applique. */
  primaryByClass?: Record<string, Subj[]>;
  /** Classes de maternelle / primaire retirées de la saisie des notes (décochées par la Direction). */
  notesHidden?: string[];
  secondary: Partial<Record<SecondaryGroup, Subj[]>>;
  /** Matières créées dans Administration & Codes (choisissables pour les enseignants). */
  teacherSubjects: string[];
  /** Liste complète des matières proposées aux enseignants : null = liste d'origine. L'école la modifie librement. */
  teacherCatalog: string[] | null;
};

export const DEFAULT_PRIMARY_SUBJECTS: Subj[] = [
  { name: 'Français', coeff: 1 },
  { name: 'Mathématiques', coeff: 1 },
  { name: 'Éveil au milieu', coeff: 1 },
  { name: 'EPS', coeff: 1 },
];

export const DEFAULT_CURRICULUM: Curriculum = {
  primaryScale: 20,
  primarySubjects: DEFAULT_PRIMARY_SUBJECTS,
  secondary: {},
  teacherSubjects: [],
  teacherCatalog: null,
};

export const curriculumKey = (slug: string) => `schoolflow_curriculum_v1_${slug === 'college-excellence' ? 'epc-manoi' : slug}`;

/** Slug de l'école d'après l'adresse (/<ecole>/admin/…), pour les fonctions sans paramètre d'école. */
export function slugFromPath(): string {
  if (typeof window === 'undefined') return '';
  return window.location.pathname.split('/').filter(Boolean)[0] || '';
}

const cleanSubjects = (list: any): Subj[] => {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: Subj[] = [];
  for (const it of list) {
    const name = String(it?.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    const coeff = Math.min(10, Math.max(0.5, Number(it?.coeff) || 1));
    const k = name.toLowerCase();
    if (!name || seen.has(k)) continue;
    seen.add(k);
    const max = Math.min(1000, Math.round(Number(it?.max) || 0));
    const item: Subj = max >= 1 ? { name, coeff, max } : { name, coeff };
    if (typeof it?.avg === 'boolean') item.avg = it.avg;
    out.push(item);
  }
  return out;
};

export function getCurriculum(slug: string): Curriculum {
  if (typeof window === 'undefined' || !slug) return DEFAULT_CURRICULUM;
  try {
    const raw = localStorage.getItem(curriculumKey(slug));
    if (!raw) return DEFAULT_CURRICULUM;
    const p = JSON.parse(raw);
    const prim = cleanSubjects(p?.primarySubjects);
    const sec: Curriculum['secondary'] = {};
    (['g65', 'g43', 'lycee'] as SecondaryGroup[]).forEach((g) => {
      const l = cleanSubjects(p?.secondary?.[g]);
      if (l.length) sec[g] = l;
    });
    const byClass: Record<string, Subj[]> = {};
    if (p?.primaryByClass && typeof p.primaryByClass === 'object') {
      for (const [cls, list] of Object.entries(p.primaryByClass)) {
        const l = cleanSubjects(list);
        if (l.length) byClass[cls] = l;
      }
    }
    return {
      primaryScale: Number(p?.primaryScale) === 10 ? 10 : 20,
      primarySubjects: prim.length ? prim : DEFAULT_PRIMARY_SUBJECTS,
      primaryByClass: byClass,
      notesHidden: Array.isArray(p?.notesHidden) ? p.notesHidden.map((x: any) => String(x).trim()).filter(Boolean).slice(0, 40) : [],
      secondary: sec,
      teacherCatalog: Array.isArray(p?.teacherCatalog) ? p.teacherCatalog.map((x: any) => String(x).trim()).filter(Boolean).slice(0, 80) : null,
      teacherSubjects: Array.isArray(p?.teacherSubjects) ? p.teacherSubjects.map((x: any) => String(x).trim()).filter(Boolean).slice(0, 80) : [],
    };
  } catch {
    return DEFAULT_CURRICULUM;
  }
}

/** Matières du bulletin d'une classe du primaire : liste propre à la classe, sinon liste commune. */
export function primarySubjectsFor(c: Curriculum, cls: string): Subj[] {
  const list = c.primaryByClass?.[cls]?.length ? (c.primaryByClass[cls] as Subj[]) : c.primarySubjects;
  // Le primaire n'a pas de coefficients : chaque matière compte de la même façon.
  return list.map((s) => ({ ...s, coeff: 1 }));
}

export function saveCurriculum(slug: string, c: Curriculum): void {
  if (typeof window === 'undefined' || !slug) return;
  try {
    localStorage.setItem(curriculumKey(slug), JSON.stringify(c));
  } catch {}
  applyCurriculumToTeaching(c);
}

/** Les matières créées par l'école deviennent choisissables pour les enseignants (fiche et connexion). */
export function applyCurriculumToTeaching(c: Curriculum): void {
  // Liste propre à l'école : elle remplace entièrement celle d'origine.
  if (c.teacherCatalog) {
    setTeacherSubjects(c.teacherCatalog);
    return;
  }
  setTeacherSubjects([...DEFAULT_TEACHER_SUBJECTS]);
  const names = [...c.primarySubjects, ...Object.values(c.primaryByClass || {}).flat(), ...Object.values(c.secondary).flat()].map((s) => s.name).concat(c.teacherSubjects || []);
  const have = new Set(TEACHER_SUBJECTS.map((s) => s.toLowerCase()));
  const lastIdx = TEACHER_SUBJECTS.findIndex((s) => /^toutes les mati/i.test(s));
  for (const n of names) {
    if (have.has(n.toLowerCase())) continue;
    have.add(n.toLowerCase());
    if (lastIdx >= 0) TEACHER_SUBJECTS.splice(TEACHER_SUBJECTS.findIndex((s) => /^toutes les mati/i.test(s)), 0, n);
    else TEACHER_SUBJECTS.push(n);
  }
}

/** Groupe de classes du secondaire (mêmes règles que getSubjectsForClass). */
export function secondaryGroupOf(grade: string): SecondaryGroup {
  const g = String(grade || '').toLowerCase();
  if (g.includes('6') || g.includes('5')) return 'g65';
  if (g.includes('4') || g.includes('3')) return 'g43';
  return 'lycee';
}

/** Matières personnalisées d'une classe du secondaire, ou null (liste par défaut). */
export function secondaryOverrideFor(grade: string): Subj[] | null {
  const slug = slugFromPath();
  if (!slug) return null;
  const c = getCurriculum(slug);
  return c.secondary[secondaryGroupOf(grade)] || null;
}

// ─── Primaire : calculs du bulletin ───────────────────────────────────────

export const num = (v: any): number | null => {
  if (v === '' || v === null || v === undefined) return null;
  const n = parseFloat(String(v).replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

/** Total des points obtenus et total possible, sur les matières déjà notées. */
export function primaryTotals(marks: Record<string, any> | undefined, subjects: Subj[], scale: number) {
  // Le total possible porte sur TOUTES les matières comptées (même sans note) : la moyenne s'affiche dès la
  // première note saisie et monte à mesure que les autres notes arrivent.
  let points = 0;
  let max = 0;
  let noted = 0;
  for (const s of subjects) {
    if (!countsInAverage(s)) continue;
    max += (s.max || scale) * s.coeff;
    const n = num(marks?.[s.name]);
    if (n === null) continue;
    points += n * s.coeff;
    noted++;
  }
  return { points, max, noted };
}

/** Moyenne ramenée au barème général : (points obtenus / total possible) × barème. null si aucune note. */
export function primaryAverage(marks: Record<string, any> | undefined, subjects: Subj[], scale: number): number | null {
  const t = primaryTotals(marks, subjects, scale);
  return t.max > 0 && t.noted > 0 ? (t.points / t.max) * scale : null;
}

/** Appréciation selon la part de la moyenne dans le barème. */
export function appreciationFor(avg: number | null, scale: number): string {
  if (avg === null) return '';
  const r = avg / scale;
  if (r >= 0.9) return 'Excellent';
  if (r >= 0.8) return 'Très bien';
  if (r >= 0.7) return 'Bien';
  if (r >= 0.6) return 'Assez bien';
  if (r >= 0.5) return 'Passable';
  if (r >= 0.4) return 'Insuffisant';
  return 'Très insuffisant';
}

/** Distinctions : Félicitations (≥ 75 %), Tableau d'honneur (≥ 70 %), Encouragements (≥ 60 %). */
export function distinctionFor(avg: number | null, scale: number): '' | 'Félicitations' | 'Tableau d’honneur' | 'Encouragements' {
  if (avg === null) return '';
  const r = avg / scale;
  if (r >= 0.75) return 'Félicitations';
  if (r >= 0.7) return 'Tableau d’honneur';
  if (r >= 0.6) return 'Encouragements';
  return '';
}

export const rankLabel = (rank: number, exaequo: boolean, male: boolean) =>
  rank === 1 ? (male ? '1er' : '1ère') + (exaequo ? ' ex' : '') : `${rank}e${exaequo ? ' ex' : ''}`;
