import { NextRequest, NextResponse } from 'next/server';
import { clientIp, isLoginBlocked, recordLoginFailure, clearLoginFailures, jsonError } from '@/lib/server/auth';
import { hashPlatformCode, isPlatformRequest, newSalt, verifyPlatformCode } from '@/lib/server/platform-auth';
import { writePlatformOwnerSecret } from '@/lib/supabase/services';

export const dynamic = 'force-dynamic';

/** Le propriétaire change son code d'accès depuis son tableau de bord : { current, next }. */
export async function POST(request: NextRequest) {
  if (!(await isPlatformRequest(request))) return jsonError('Accès refusé.', 401);
  const key = `platform-code:${clientIp(request)}`;
  if (isLoginBlocked(key)) return jsonError('Trop de tentatives. Réessayez dans quelques minutes.', 429);
  let body: any = null;
  try {
    body = await request.json();
  } catch {}
  const current = String(body?.current || '');
  const next = String(body?.next || '').trim();
  if (!(await verifyPlatformCode(current))) {
    recordLoginFailure(key);
    return jsonError('Le code actuel est incorrect.', 403);
  }
  clearLoginFailures(key);
  if (next.length < 8 || next.length > 64) return jsonError('Le nouveau code doit contenir 8 à 64 caractères.', 400);
  if (next === current.trim()) return jsonError('Le nouveau code doit être différent de l’actuel.', 400);
  const salt = newSalt();
  const ok = await writePlatformOwnerSecret({ salt, hash: await hashPlatformCode(next, salt), updatedAt: new Date().toISOString() });
  if (!ok) return jsonError('Enregistrement impossible pour le moment.', 500);
  return NextResponse.json({ success: true }, { headers: { 'Cache-Control': 'no-store' } });
}
