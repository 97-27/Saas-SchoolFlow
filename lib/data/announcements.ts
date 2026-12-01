/**
 * ANNONCES DANS L'APPLICATION — message de la Direction publié dans l'espace des parents
 * (canal « Application » de Messagerie & Diffusions). Enregistré en base (famille
 * « schoolflow_announcements_v1 ») : lu par les parents sur leur appareil.
 * `grades` = classes concernées ; ['*'] = toute l'école.
 */
export type Announcement = {
  id: string;
  at: string; // ISO
  subject: string;
  body: string;
  label: string; // « Classe de CM2 », « Toute l'école »…
  grades: string[];
  author?: string;
};

export const announcementsKey = (slug: string) => `schoolflow_announcements_v1_${slug === 'college-excellence' ? 'epc-manoi' : slug}`;

export function readAnnouncements(slug: string): Announcement[] {
  if (typeof window === 'undefined') return [];
  try {
    const p = JSON.parse(localStorage.getItem(announcementsKey(slug)) || '[]');
    return Array.isArray(p) ? p.filter((a) => a && a.id && a.subject) : [];
  } catch {
    return [];
  }
}

export function addAnnouncement(slug: string, a: Announcement): void {
  const all = readAnnouncements(slug).filter((x) => x.id !== a.id);
  try {
    localStorage.setItem(announcementsKey(slug), JSON.stringify([a, ...all].slice(0, 200)));
  } catch {}
}

/** Supprime une annonce (la Direction contrôle ce que les parents voient). */
export function deleteAnnouncement(slug: string, id: string): void {
  try {
    localStorage.setItem(announcementsKey(slug), JSON.stringify(readAnnouncements(slug).filter((a) => a.id !== id)));
  } catch {}
}

/** Annonces qui concernent une famille (toute l'école, ou l'une des classes de ses enfants). */
export function announcementsForGrades(list: Announcement[], grades: string[]): Announcement[] {
  return list
    .filter((a) => a.grades.includes('*') || a.grades.some((g) => grades.includes(g)))
    .sort((x, y) => (x.at < y.at ? 1 : -1));
}
