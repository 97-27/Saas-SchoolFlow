/**
 * Messages d'accueil selon l'HEURE (celle de l'appareil, la même que celle affichée par le logiciel)
 * et le POSTE de la personne connectée.
 */
export type DayPeriod = 'matin' | 'apresmidi' | 'soir' | 'nuit';

export function dayPeriod(d: Date = new Date()): DayPeriod {
  const h = d.getHours();
  if (h >= 5 && h < 12) return 'matin';
  if (h >= 12 && h < 18) return 'apresmidi';
  if (h >= 18 && h < 22) return 'soir';
  return 'nuit';
}

const HELLO: Record<DayPeriod, string> = {
  matin: 'Bonjour',
  apresmidi: 'Bon après-midi',
  soir: 'Bonsoir',
  nuit: 'Bonsoir',
};

type Group = 'direction' | 'enseignant' | 'secretariat' | 'finance' | 'surveillance' | 'parent' | 'autre';

export function roleGroup(roleId: string = ''): Group {
  const r = String(roleId).toLowerCase();
  if (['fondateur', 'fondateur_adjoint', 'dga', 'directeur', 'directeur_adjoint'].some((x) => r.startsWith(x))) return 'direction';
  if (r.includes('enseignant') || r.includes('professeur')) return 'enseignant';
  if (r.includes('secretaire') || r.includes('secretariat') || r.includes('accueil')) return 'secretariat';
  if (r.includes('comptable') || r.includes('caissier') || r.includes('econome') || r.includes('finance')) return 'finance';
  if (r.includes('surveill') || r.includes('educateur') || r.includes('censeur')) return 'surveillance';
  if (r.includes('parent')) return 'parent';
  return 'autre';
}

const BY_PERIOD: Record<DayPeriod, string[]> = {
  matin: ['Passez une excellente journée !', 'Que cette journée soit belle et productive !', 'Une belle journée commence, bon courage !'],
  apresmidi: ['Bon après-midi et bon courage !', 'Que la suite de la journée soit excellente !', 'Continuez sur cette belle lancée !'],
  soir: ['Merci pour votre travail aujourd’hui.', 'Bonne fin de journée et bonne soirée !', 'Vous avez bien travaillé, bonne soirée !'],
  nuit: ['Merci pour votre dévouement, bonne soirée !', 'Pensez à vous reposer, à demain !', 'Bonne soirée et à bientôt !'],
};

const BY_ROLE: Record<Group, string> = {
  direction: 'Votre établissement est entre de bonnes mains.',
  enseignant: 'Vos élèves comptent sur vous.',
  secretariat: 'Les familles apprécient votre accueil.',
  finance: 'Chaque versement est suivi avec soin.',
  surveillance: 'Merci de veiller sur nos élèves.',
  parent: 'Suivez la scolarité de votre enfant en toute simplicité.',
  autre: 'Nous sommes heureux de vous revoir.',
};

/** Phrases d'accueil (au moins 3) : la première sert au message de connexion, toutes tournent sur le bandeau. */
export function welcomeLines(roleId: string, name: string, d: Date = new Date()): { hello: string; lines: string[] } {
  const p = dayPeriod(d);
  const short = String(name || '').replace(/^(Mr|Mme|Mlle|M\.|Dr)\.?\s+/i, '').trim();
  const g = roleGroup(roleId);
  return {
    hello: `${HELLO[p]}${short ? ` ${short}` : ''} !`,
    lines: [BY_PERIOD[p][d.getDate() % BY_PERIOD[p].length], BY_ROLE[g], ...BY_PERIOD[p].filter((_, i) => i !== d.getDate() % BY_PERIOD[p].length)],
  };
}
