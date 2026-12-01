import { NextRequest } from 'next/server';
import { createSessionToken, verifySessionToken } from './session';
import { readPlatformOwnerSecret } from '@/lib/supabase/services';

/**
 * Espace plateforme (propriétaire de SchoolFlow). Accès protégé par un code secret défini dans la
 * variable d'environnement PLATFORM_ADMIN_CODE (jamais écrit dans le code). La session est un
 * cookie httpOnly signé, distinct du cookie des écoles.
 */
export const PLATFORM_COOKIE = 'sf_platform_session';
export const PLATFORM_ROLE = 'platform_owner';
const PLATFORM_MAX_AGE = 60 * 60 * 12; // 12 heures

export function platformCodeConfigured(): boolean {
  return (process.env.PLATFORM_ADMIN_CODE || '').trim().length >= 8;
}

/** Comparaison en temps constant du code saisi avec le code configuré. */
export function checkPlatformCode(input: string): boolean {
  const expected = (process.env.PLATFORM_ADMIN_CODE || '').trim();
  if (expected.length < 8) return false;
  const a = new TextEncoder().encode(String(input || '').trim());
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a[i] || 0) ^ (b[i] || 0);
  return diff === 0;
}

export async function createPlatformToken(): Promise<string> {
  return createSessionToken({ slug: '__platform__', roleId: PLATFORM_ROLE, code: 'platform' });
}

export async function isPlatformRequest(request: NextRequest): Promise<boolean> {
  const s = await verifySessionToken(request.cookies.get(PLATFORM_COOKIE)?.value);
  if (!s || s.roleId !== PLATFORM_ROLE || s.slug !== '__platform__') return false;
  return Math.floor(Date.now() / 1000) - s.iat < PLATFORM_MAX_AGE;
}

export function platformCookieOptions(maxAge: number = PLATFORM_MAX_AGE) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict' as const,
    path: '/',
    maxAge,
  };
}

// ─── Code modifiable depuis le tableau de bord (haché, stocké en base) ───
const toHex = (buf: ArrayBuffer) => Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
export async function hashPlatformCode(code: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${salt}:${String(code || '').trim()}`);
  return toHex(await crypto.subtle.digest('SHA-256', data));
}
export function newSalt(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
}

/** Vrai si un code d'accès existe (défini ici dans le tableau de bord, ou par la variable d'hébergement). */
export async function platformCodeAvailable(): Promise<boolean> {
  return platformCodeConfigured() || !!(await readPlatformOwnerSecret());
}

/**
 * Vérifie le code saisi : si le propriétaire a défini un nouveau code (tableau de bord), seul ce code
 * est accepté ; sinon le code de la variable PLATFORM_ADMIN_CODE.
 */
export async function verifyPlatformCode(input: string): Promise<boolean> {
  const secret = await readPlatformOwnerSecret();
  if (secret) {
    const h = await hashPlatformCode(input, secret.salt);
    let diff = h.length ^ secret.hash.length;
    for (let i = 0; i < Math.max(h.length, secret.hash.length); i++) diff |= (h.charCodeAt(i) || 0) ^ (secret.hash.charCodeAt(i) || 0);
    return diff === 0;
  }
  return checkPlatformCode(input);
}