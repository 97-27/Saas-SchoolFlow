import { NextRequest, NextResponse } from 'next/server';
import { randomInt } from 'crypto';
import { jsonError, requireSession, isStaff } from '@/lib/server/auth';
import { kvGet, kvListPrefix, kvPut, kvSchoolId } from '@/lib/supabase/kv';
import { sendPushToRoles } from '@/lib/server/push';
import { POINTAGE_MANAGER_ROLES } from '@/lib/auth/roles';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * DEMANDES DE RÉOUVERTURE D'UN APPEL (déjà validé et verrouillé)
 *  - l'enseignant écrit à la Direction (Fondateur, DGA ou Directeur) avec son nom et le motif ;
 *  - la Direction voit la demande dans l'application et remet un code (usage unique) ;
 *  - le code revient dans l'espace de l'enseignant : il le saisit, l'appel se rouvre ;
 *  - il referme l'appel en le validant de nouveau.
 */
const PREFIX = 'sf_private_unlockreq_';
type Req = {
  id: string;
  scope: string;
  label: string;
  staffId: string;
  name: string;
  reason: string;
  at: string;
  status: 'pending' | 'granted' | 'used' | 'locked';
  code?: string;
  grantedBy?: string;
  attempts?: number;
};

async function readAll(schoolId: string): Promise<Req[] | null> {
  const rows = await kvListPrefix(schoolId, PREFIX);
  if (!rows) return null;
  const out: Req[] = [];
  const limit = Date.now() - 3 * 86400000;
  for (const r of rows) {
    try {
      const v = JSON.parse(r.value) as Req;
      if (new Date(v.at).getTime() >= limit) out.push(v);
    } catch {}
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : -1));
}

export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if ('error' in auth) return auth.error;
  const { session, slug } = auth;
  if (!isStaff(session)) return jsonError('Réservé au personnel.', 403);
  const schoolId = await kvSchoolId(slug);
  if (!schoolId) return jsonError('Service momentanément indisponible. Réessayez.', 503);
  const all = await readAll(schoolId);
  if (!all) return jsonError('Service momentanément indisponible. Réessayez.', 503);
  const manager = POINTAGE_MANAGER_ROLES.includes(session.roleId);
  const items = manager
    ? all.filter((r) => r.status !== 'used')
    : all
        .filter((r) => r.staffId === (session.staffId || '__none__'))
        // La personne qui demande reçoit son code (remis par la Direction), pas celui des autres.
        .map((r) => ({ ...r, ...(r.status === 'granted' ? {} : { code: undefined }) }));
  return NextResponse.json({ success: true, manager, items }, { headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if ('error' in auth) return auth.error;
  const { session, slug } = auth;
  if (!isStaff(session)) return jsonError('Réservé au personnel.', 403);
  let body: any;
  try {
    body = await request.json();
  } catch {
    return jsonError('Requête invalide.', 400);
  }
  const schoolId = await kvSchoolId(slug);
  if (!schoolId) return jsonError('Service momentanément indisponible. Réessayez.', 503);
  const actor = `${session.roleId}|${session.staffId || ''}`;
  const action = String(body?.action || '');
  const manager = POINTAGE_MANAGER_ROLES.includes(session.roleId);

  if (action === 'request') {
    if (!session.staffId) return jsonError('Reconnectez-vous pour envoyer la demande.', 401);
    const scope = String(body?.scope || '').slice(0, 200);
    const reason = String(body?.reason || '').trim().slice(0, 300);
    const name = String(body?.name || '').trim().slice(0, 100);
    if (!scope) return jsonError('Appel non précisé.', 400);
    if (reason.length < 3 || name.length < 2) return jsonError('Indiquez votre nom et le motif.', 400);
    const all = await readAll(schoolId);
    if (!all) return jsonError('Service momentanément indisponible. Réessayez.', 503);
    const open = all.find((r) => r.staffId === session.staffId && r.scope === scope && (r.status === 'pending' || r.status === 'granted'));
    if (open) return NextResponse.json({ success: true, request: open }, { headers: NO_STORE });
    const req: Req = {
      id: `${Date.now().toString(36)}${randomInt(1000, 9999)}`,
      scope,
      label: String(body?.label || '').slice(0, 160),
      staffId: session.staffId,
      name,
      reason,
      at: new Date().toISOString(),
      status: 'pending',
    };
    const saved = await kvPut(schoolId, PREFIX + req.id, JSON.stringify(req), actor);
    if (!saved) return jsonError('Envoi impossible pour le moment. Réessayez.', 503);
    sendPushToRoles(
      schoolId,
      POINTAGE_MANAGER_ROLES,
      {
        title: '🔓 Demande de réouverture d’appel',
        body: `${name} demande à rouvrir l’appel : ${req.label}. Motif : ${reason}`,
        url: `/${slug}/admin/presences`,
        tag: `unlock-${req.id}`,
      },
      { exceptStaffId: session.staffId }
    ).catch(() => {});
    return NextResponse.json({ success: true, request: req }, { headers: NO_STORE });
  }

  const id = String(body?.id || '').replace(/[^a-z0-9]/gi, '');
  if (!id) return jsonError('Demande manquante.', 400);
  const row = await kvGet(schoolId, PREFIX + id);
  if (row === undefined) return jsonError('Service momentanément indisponible. Réessayez.', 503);
  if (!row) return jsonError('Demande introuvable.', 404);
  let req: Req;
  try {
    req = JSON.parse(row.value);
  } catch {
    return jsonError('Demande illisible.', 500);
  }

  if (action === 'grant') {
    if (!manager) return jsonError('Seuls le Fondateur, le DGA et le Directeur remettent un code.', 403);
    if (req.status === 'used') return jsonError('Cet appel a déjà été rouvert avec ce code.', 409);
    const keep = req.status === 'granted' && req.code && body?.renew !== true;
    const next: Req = {
      ...req,
      status: 'granted',
      code: keep ? req.code : String(randomInt(1000, 10000)),
      attempts: keep ? req.attempts || 0 : 0,
      grantedBy: keep ? req.grantedBy : String(body?.by || '').slice(0, 100) || session.roleId,
    };
    const saved = await kvPut(schoolId, PREFIX + id, JSON.stringify(next), actor);
    if (!saved) return jsonError('Enregistrement impossible pour le moment. Réessayez.', 503);
    return NextResponse.json({ success: true, request: next }, { headers: NO_STORE });
  }

  if (action === 'redeem') {
    if (req.staffId !== session.staffId) return jsonError('Cette demande n’est pas la vôtre.', 403);
    if (req.status !== 'granted' || !req.code) return jsonError('Le code n’a pas encore été remis par la Direction.', 403);
    const given = String(body?.code || '').replace(/\D/g, '');
    if (given !== req.code) {
      const attempts = (req.attempts || 0) + 1;
      const locked = attempts >= 5;
      await kvPut(schoolId, PREFIX + id, JSON.stringify({ ...req, attempts, status: locked ? 'locked' : req.status }), actor);
      return jsonError(locked ? 'Trop d’essais : refaites une demande.' : `Code incorrect (${5 - attempts} essai(s) restant(s)).`, 403);
    }
    const saved = await kvPut(schoolId, PREFIX + id, JSON.stringify({ ...req, status: 'used' }), actor);
    if (!saved) return jsonError('Enregistrement impossible pour le moment. Réessayez.', 503);
    return NextResponse.json({ success: true, scope: req.scope }, { headers: NO_STORE });
  }

  return jsonError('Action inconnue.', 400);
}
