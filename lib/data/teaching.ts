/**
 * Matières et classes des enseignants : liste UNIQUE partagée par Administration & Codes (fiche
 * de l'enseignant), la page de connexion (cases cochées) et le serveur (/api/auth/login), qui
 * vérifie que ce que l'enseignant coche correspond à sa fiche. Aucun import serveur ici.
 */
export const TEACHER_SUBJECTS = [
  'Français',
  'Arabe',
  'Anglais',
  'Mathématiques',
  'Physique-Chimie',
  'SVT',
  'Histoire-Géographie',
  'Éducation civique et morale',
  'Éducation islamique',
  'Coran',
  'Espagnol',
  'Allemand',
  'Informatique',
  'EPS',
  'Arts plastiques',
  'Musique',
  'Toutes les matières (Primaire / Maternelle)',
];

/** Liste d'origine (avant personnalisation par l'école) : sert à repartir de zéro. */
export const DEFAULT_TEACHER_SUBJECTS: readonly string[] = [...TEACHER_SUBJECTS];

/** L'école décide de SES matières : remplace la liste (modifier, supprimer, ajouter). */
export function setTeacherSubjects(list: string[]): void {
  TEACHER_SUBJECTS.splice(0, TEACHER_SUBJECTS.length, ...list);
}

export const TEACHER_CLASSES = [
  'Maternelle (P.S.)',
  'Maternelle (M.S.)',
  'Maternelle (G.S.)',
  'CP1',
  'CP2',
  'CE1',
  'CE2',
  'CM1',
  'CM2',
  '6ème',
  '5ème',
  '4ème',
  '3ème',
  '2nde',
  '1ère',
  'Terminale',
];

/**
 * Choix GROUPÉS réservés à l'enseignement (fiche du personnel) : un enseignant de maternelle coche une seule
 * case au lieu de Petite, Moyenne et Grande section. Ils ne sont JAMAIS des classes d'élèves.
 */
export const TEACHING_GROUP_LABELS: Record<'maternelle' | 'primaire' | 'secondaire', string> = {
  maternelle: 'Maternelle — toutes les sections',
  primaire: 'Primaire — toutes les classes',
  secondaire: 'Secondaire — toutes les classes',
};
export const groupCycleOf = (label: string): 'maternelle' | 'primaire' | 'secondaire' | null =>
  (Object.entries(TEACHING_GROUP_LABELS).find(([, v]) => v.toLowerCase() === String(label || '').trim().toLowerCase())?.[0] as any) || null;

/** Remplace (sur place) la liste des classes proposées aux enseignants selon les cycles activés. */
export function setTeacherClasses(classes: string[]): void {
  TEACHER_CLASSES.splice(0, TEACHER_CLASSES.length, ...classes);
}

const norm = (s: string) =>
  String(s || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** « Français, SVT » → ['Français', 'SVT'] */
export function splitTeachingList(raw: string | undefined | null): string[] {
  return String(raw || '')
    .split(/[,;\n]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** La fiche dit « toutes » (matières ou classes) : tout est accepté. */
export function teachingAllowsAll(raw: string | undefined | null): boolean {
  const n = norm(raw || '');
  return !n || n.startsWith('toutes les') || n === 'toutes' || n === 'tout';
}

/**
 * Chaque élément coché doit figurer sur la fiche (comparaison sans accents ni majuscules).
 * Renvoie la liste des éléments refusés (vide = tout est conforme).
 */
export function teachingMismatches(recordRaw: string | undefined | null, chosen: string[]): string[] {
  if (teachingAllowsAll(recordRaw)) return [];
  const allowed = new Set(splitTeachingList(recordRaw).map(norm));
  return chosen.filter((c) => c.trim() && !allowed.has(norm(c)));
}

