/**
 * BOÎTE DE RÉCEPTION DE L'APPAREIL : les alertes reçues en direct (versement encaissé ailleurs,
 * pointage du personnel…) ne s'affichent plus en fenêtre sur l'écran : elles arrivent dans la cloche
 * de notifications, où chacune se marque « lue » à l'ouverture.
 */
export type InboxItem = {
  id: string;
  kind: 'payment' | 'pointage' | 'info';
  title: string;
  body?: string;
  sub?: string;
  at: string; // ISO
};

export const INBOX_EVENT = 'sf-inbox-changed';
const key = (slug: string) => `sf_inbox_v1_${slug}`;

export function readInbox(slug: string): InboxItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const l = JSON.parse(localStorage.getItem(key(slug)) || '[]');
    return Array.isArray(l) ? l : [];
  } catch {
    return [];
  }
}

export function pushInbox(slug: string, item: Omit<InboxItem, 'id' | 'at'> & { id?: string }): void {
  if (typeof window === 'undefined') return;
  try {
    const entry: InboxItem = { ...item, id: item.id || `ib-${Date.now()}-${Math.floor(Math.random() * 10000)}`, at: new Date().toISOString() };
    const list = [entry, ...readInbox(slug).filter((x) => x.id !== entry.id)].slice(0, 80);
    localStorage.setItem(key(slug), JSON.stringify(list));
    window.dispatchEvent(new Event(INBOX_EVENT));
  } catch {}
}
