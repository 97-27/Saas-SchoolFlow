/**
 * PUBLICATION DES BULLETINS ET JOURNAL DE VALIDATION.
 *  - Validation : seuls le Fondateur, le DGA et le Directeur valident les bulletins d'une classe.
 *  - Publication : après validation, la Direction publie : les parents voient alors le bulletin de leurs enfants.
 *  - Journal : chaque validation / publication est notée ; les enseignants en sont informés (cloche).
 * Enregistré en base (familles « schoolflow_bulletin_pub_v1 » et « schoolflow_bulletin_events_v1 »).
 */
const mapSlug = (slug: string) => (slug === 'college-excellence' ? 'epc-manoi' : slug);
export const bulletinPubKey = (slug: string) => `schoolflow_bulletin_pub_v1_${mapSlug(slug)}`;
export const bulletinEventsKey = (slug: string) => `schoolflow_bulletin_events_v1_${mapSlug(slug)}`;

type PubStore = Record<string, { at: string; by: string }>;
export type BulletinEvent = { id: string; at: string; by: string; roleLabel: string; cls: string; term: string; kind: 'validated' | 'published' | 'unpublished' };

const read = <T,>(key: string, fallback: T): T => {
  if (typeof window === 'undefined') return fallback;
  try {
    const p = JSON.parse(localStorage.getItem(key) || 'null');
    return p ?? fallback;
  } catch {
    return fallback;
  }
};

export function isBulletinPublished(slug: string, cls: string, term: string): boolean {
  return !!read<PubStore>(bulletinPubKey(slug), {})[`${term}|${cls}`];
}

export function readBulletinEvents(slug: string): BulletinEvent[] {
  const l = read<BulletinEvent[]>(bulletinEventsKey(slug), []);
  return Array.isArray(l) ? l : [];
}

export function addBulletinEvent(slug: string, e: Omit<BulletinEvent, 'id' | 'at'>): void {
  try {
    const list = [{ ...e, id: `be-${Date.now()}-${Math.floor(Math.random() * 1000)}`, at: new Date().toISOString() }, ...readBulletinEvents(slug)].slice(0, 60);
    localStorage.setItem(bulletinEventsKey(slug), JSON.stringify(list));
  } catch {}
}

export function setBulletinPublished(slug: string, cls: string, term: string, on: boolean, by: { name: string; roleLabel: string }): void {
  try {
    const store = read<PubStore>(bulletinPubKey(slug), {});
    const k = `${term}|${cls}`;
    if (on) store[k] = { at: new Date().toISOString(), by: by.name };
    else delete store[k];
    localStorage.setItem(bulletinPubKey(slug), JSON.stringify(store));
  } catch {}
  addBulletinEvent(slug, { by: by.name, roleLabel: by.roleLabel, cls, term, kind: on ? 'published' : 'unpublished' });
}

/** Qui est connecté (nom + intitulé du poste), pour signer la validation. */
export function currentActor(): { name: string; roleId: string; roleLabel: string } {
  try {
    const s = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || 'null');
    const roleId = String(s?.roleId || '');
    const roleLabel = roleId === 'fondateur' ? 'Le Fondateur' : roleId === 'fondateur_adjoint' ? 'Le DGA' : roleId === 'directeur' ? 'Le Directeur' : 'La Direction';
    return { name: String(s?.pureName || s?.fullName || s?.name || roleLabel), roleId, roleLabel };
  } catch {
    return { name: 'La Direction', roleId: '', roleLabel: 'La Direction' };
  }
}
