/**
 * Contacts de la Direction (Paramètres) : nom et numéro WhatsApp du Fondateur, du DGA et du
 * Directeur. Quand un membre du personnel demande un code d'absence, WhatsApp s'ouvre sur le
 * numéro de la personne choisie. Enregistré en base via cloud-kv (famille « schoolflow_direction_contacts_v1 »).
 */
export const DIRECTION_CONTACT_ROLES = [
  { id: 'fondateur', label: 'Fondateur' },
  { id: 'fondateur_adjoint', label: 'DGA (Fondateur adjoint)' },
  { id: 'directeur', label: 'Directeur des Études' },
] as const;

export type DirectionContacts = Record<string, { name?: string; phone?: string }>;

export const directionContactsKey = (slug: string) =>
  `schoolflow_direction_contacts_v1_${slug === 'college-excellence' ? 'epc-manoi' : slug}`;

export function getDirectionContacts(slug: string): DirectionContacts {
  if (typeof window === 'undefined') return {};
  try {
    return JSON.parse(localStorage.getItem(directionContactsKey(slug)) || '{}') || {};
  } catch {
    return {};
  }
}

export function setDirectionContact(slug: string, roleId: string, patch: { name?: string; phone?: string }): void {
  if (typeof window === 'undefined') return;
  const cur = getDirectionContacts(slug);
  cur[roleId] = { ...(cur[roleId] || {}), ...patch };
  try {
    localStorage.setItem(directionContactsKey(slug), JSON.stringify(cur));
  } catch {}
}
