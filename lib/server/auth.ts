import { NextRequest, NextResponse } from 'next/server';
import { SESSION_COOKIE, SessionPayload, verifySessionToken } from './session';
import { getYearEpoch } from './year-epoch';
import { getBlockState } from './access-control';
import { staffIsActive } from '@/lib/supabase/services';
import {
  FOUNDER_ROLES,
  ALL_STAFF_ROLES,
  isStaffRole,
  STUDENT_WRITE_ROLES,
  READ_ONLY_ROLES,
  DELETE_ROLES,
  SERVICES_WRITE_ROLES,
} from '@/lib/auth/roles';

/**
 * Règles d'accès communes aux routes API. Toute route qui lit ou écrit des données d'école
 * DOIT passer par requireSession() : la session signée est la seule source fiable du rôle et
 * de l'établissement de l'appelant (jamais le slug ou le rôle envoyés par le navigateur).
 */

/** Administration & Codes, Paramètres de l'école : Fondateur et Fondateur adjoint SEULEMENT.
 *  Les listes de droits sont dans lib/auth/roles.ts (source unique, aussi lue par le menu). */
export const ADMIN_ROLES = FOUNDER_ROLES;
export const STAFF_ROLES = ALL_STAFF_ROLES;
export { STUDENT_WRITE_ROLES, READ_ONLY_ROLES, DELETE_ROLES, SERVICES_WRITE_ROLES };

export function canonicalSlug(slug: string | null | undefined): string {
  if (!slug) return '';
  return slug === 'college-excellence' ? 'epc-manoi' : slug;
}

export function isAdmin(session: SessionPayload): boolean {
  return ADMIN_ROLES.includes(session.roleId);
}

export function isStaff(session: SessionPayload): boolean {
  return isStaffRole(session.roleId);
}

export function hasRole(session: SessionPayload, roles: string[]): boolean {
  return roles.includes(session.roleId);
}

export function jsonError(message: string, status: number) {
  return NextResponse.json({ success: false, error: message }, { status });
}

export async function getSession(request: NextRequest): Promise<SessionPayload | null> {
  return verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);
}

// Statut du compte du personnel, gardé 45 secondes : une lecture par personne et par minute au plus.
const staffStatusCache = new Map<string, { ok: boolean; until: number }>();
async function staffStillActive(slug: string, staffId: string): Promise<boolean> {
  const key = `${slug}:${staffId}`;
  const hit = staffStatusCache.get(key);
  const now = Date.now();
  if (hit && hit.until > now) return hit.ok;
  const active = await staffIsActive(slug, staffId);
  if (active === null) return true; // base injoignable : on ne bloque pas
  staffStatusCache.set(key, { ok: active, until: now + 45_000 });
  if (staffStatusCache.size > 2000) staffStatusCache.clear();
  return active;
}

/**
 * Vérifie la session et, si un slug est fourni, qu'il correspond bien à l'établissement de la
 * session (un utilisateur d'une école ne peut jamais lire ou écrire les données d'une autre).
 */
export async function requireSession(
  request: NextRequest,
  requestedSlug?: string | null
): Promise<{ session: SessionPayload; slug: string } | { error: NextResponse }> {
  const session = await getSession(request);
  if (!session) return { error: jsonError('Session absente ou expirée. Veuillez vous reconnecter.', 401) };

  const sessionSlug = canonicalSlug(session.slug);
  if (requestedSlug && canonicalSlug(requestedSlug) !== sessionSlug) {
    return { error: jsonError('Accès refusé : cet établissement ne correspond pas à votre session.', 403) };
  }

  const block = await getBlockState(sessionSlug);
  if (block.blocked) {
    return { error: NextResponse.json({ success: false, blocked: true, error: block.message }, { status: 403 }) };
  }

  // Échéance : la valeur lue en base fait foi (une carte dorée, un renouvellement ou une
  // expiration prennent effet sans reconnexion) ; à défaut, celle gardée dans le cookie.
  const endIso = block.endDate || session.subscriptionEndDate;
  if (sessionSlug !== 'epc-manoi' && endIso) {
    const end = new Date(endIso).getTime();
    if (!isNaN(end) && Date.now() > end) {
      return { error: jsonError('Abonnement expiré. Veuillez renouveler votre abonnement.', 402) };
    }
  }

  // Compte verrouillé ou supprimé par la Direction : la session ouverte avant est refusée (au plus
  // une minute plus tard), sans attendre l'expiration du cookie.
  if (session.staffId && !(await staffStillActive(sessionSlug, session.staffId))) {
    return { error: jsonError('Votre compte a été verrouillé ou supprimé par la Direction.', 403) };
  }

  // Passage à l'année suivante : toute session ouverte avant est refusée (l'appareil se
  // reconnecte et efface sa copie de l'année passée). Base injoignable (null) : pas de blocage.
  const epoch = await getYearEpoch(sessionSlug);
  if (epoch !== null && (session.yearEpoch || 0) !== epoch) {
    return {
      error: NextResponse.json(
        { success: false, yearChanged: true, error: 'Nouvelle année scolaire : veuillez vous reconnecter.' },
        { status: 401 }
      ),
    };
  }

  return { session, slug: sessionSlug };
}

/**
 * Limiteur de tentatives simple en mémoire (par instance serveur). Il ne remplace pas un vrai
 * limiteur partagé, mais freine fortement les essais de codes en rafale.
 */
const attempts = new Map<string, { count: number; resetAt: number }>();

export function isRateLimited(key: string, maxAttempts = 10, windowMs = 10 * 60 * 1000): boolean {
  const now = Date.now();
  const entry = attempts.get(key);
  if (!entry || now > entry.resetAt) {
    attempts.set(key, { count: 1, resetAt: now + windowMs });
    return false;
  }
  entry.count += 1;
  return entry.count > maxAttempts;
}

/**
 * Connexion : seuls les ÉCHECS comptent, et par personne (adresse + école + poste + nom).
 * Avant, chaque tentative — même réussie — comptait pour toute l'adresse Internet ; or chez les
 * opérateurs mobiles beaucoup de téléphones partagent la même adresse : quelques connexions du
 * personnel suffisaient à bloquer tout le monde 10 minutes (« Trop de tentatives »).
 */
const loginFailures = new Map<string, { count: number; resetAt: number }>();
const LOGIN_MAX_FAILURES = 8;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;

export function isLoginBlocked(key: string): boolean {
  const entry = loginFailures.get(key);
  if (!entry) return false;
  if (Date.now() > entry.resetAt) {
    loginFailures.delete(key);
    return false;
  }
  return entry.count >= LOGIN_MAX_FAILURES;
}

export function recordLoginFailure(key: string): void {
  const now = Date.now();
  const entry = loginFailures.get(key);
  if (!entry || now > entry.resetAt) loginFailures.set(key, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  else entry.count += 1;
}

export function clearLoginFailures(key: string): void {
  loginFailures.delete(key);
}

export function clientIp(request: NextRequest): string {
  return (
    request.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
    request.headers.get('x-real-ip') ||
    'unknown'
  );
}
