import { NextRequest, NextResponse } from 'next/server';
import { jsonError, requireSession } from '@/lib/server/auth';
import { kvSchoolId } from '@/lib/supabase/kv';
import { canAccessPage } from '@/lib/auth/roles';
import { sendPushToRoles } from '@/lib/server/push';

export const dynamic = 'force-dynamic';

/**
 * Alerte aux parents quand la Direction publie une annonce dans l'application.
 * POST { subject, phones?: string[] } — `phones` : numéros des parents concernés (absent = tous).
 */
export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if ('error' in auth) return auth.error;
  const { session, slug } = auth;
  if (!canAccessPage(session.roleId, 'communication')) return jsonError('Non autorisé.', 403);
  let body: any;
  try {
    body = await request.json();
  } catch {
    return jsonError('Requête invalide.', 400);
  }
  const subject = String(body?.subject || '').slice(0, 100);
  if (!subject) return jsonError('Objet manquant.', 400);
  const schoolId = await kvSchoolId(slug);
  if (!schoolId) return jsonError('Établissement introuvable.', 404);
  const phones = Array.isArray(body?.phones)
    ? body.phones.map((p: any) => String(p).replace(/\D/g, '')).filter(Boolean).slice(0, 5000)
    : [];
  const sent = await sendPushToRoles(
    schoolId,
    ['parent'],
    { title: '📢 Message de l’école', body: subject, url: `/${slug}/admin/messagerie-parent`, tag: `annonce-${Date.now()}` },
    phones.length ? { onlyPhones: phones } : {}
  );
  return NextResponse.json({ success: true, sent });
}
