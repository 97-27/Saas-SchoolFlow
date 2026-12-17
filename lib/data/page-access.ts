import { PAGE_ACCESS_KEY, type PageOverrides } from '@/lib/auth/roles';
import { DATA_UPDATED_EVENT, getLiveStaffUsers } from '@/lib/data/live-store';

/** Clé locale (synchronisée en base par cloud-kv) des pages accordées / retirées par poste. */
export const pageAccessKey = (slug: string) => `${PAGE_ACCESS_KEY}_${slug === 'college-excellence' ? 'epc-manoi' : slug}`;

export function readPageOverrides(slug: string): PageOverrides {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(pageAccessKey(slug));
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

export function savePageOverrides(slug: string, overrides: PageOverrides): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(pageAccessKey(slug), JSON.stringify(overrides));
    window.dispatchEvent(new Event(DATA_UPDATED_EVENT));
  } catch {}
}

let staffIdMemo: { code: string; id: string } | null = null;
/** Identifiant de la fiche de la personne connectée (pour ses droits personnels). */
export function currentStaffId(slug: string): string {
  if (typeof window === 'undefined') return '';
  try {
    const session = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || 'null');
    if (session?.staffId) return String(session.staffId);
    const code = String(session?.authCode || '').toUpperCase();
    if (!code) return '';
    if (staffIdMemo?.code === code) return staffIdMemo.id;
    const id = getLiveStaffUsers(slug).find((u) => String(u.authCode || '').toUpperCase() === code)?.id || '';
    if (id) staffIdMemo = { code, id };
    return id;
  } catch {
    return '';
  }
}
