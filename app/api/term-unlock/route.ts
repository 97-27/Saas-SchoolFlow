import { NextRequest, NextResponse } from 'next/server';
import { randomInt } from 'crypto';
import { isRateLimited, jsonError, requireSession } from '@/lib/server/auth';
import { getStaffAuthRecords } from '@/lib/supabase/services';
import { kvGet, kvListPrefix, kvPut, kvSchoolId } from '@/lib/supabase/kv';
import { POINTAGE_MANAGER_ROLES, ROLE_LABELS } from '@/lib/auth/roles';
import { sendPushToRoles } from '@/lib/server/push';

export const dynamic = 'force-dynamic';

/**
 * RÉOUVERTURE D'UN TRIMESTRE TERMINÉ (notes) — autorisation de la Direction.
 * Une fois la date de fin d'un trimestre dépassée, l'enseignant ne modifie plus ses notes de ce
 * trimestre. Il écrit à la Direction (Fondateur, DGA ou Directeur) qui lui remet un code à usage
 * unique ; saisi, ce code rouvre le trimestre pour cet enseignant pendant 12 heures.
 * Stockage : clés privées de school_kv (jamais lisibles ni modifiables depuis un navigateur autrement
 * que par cette route) : sf_private_termunlock_<n°trimestre>_<id du membre>.
 */
const PREFIX = 'sf_private_termunlock_';
const key = (termNo: number, staffId: string) => `${PREFIX}${termNo}_${staffId}`;
const NO_STORE = { 'Cache-Control': 'no-store' };
const TEACHER_ROLES = ['enseignant', 'educateur'];
const UNLOCK_HOURS = 12;
const MAX_ATTEMPTS = 5;
const TERMS = ['Trimestre 1', 'Trimestre 2', 'Trimestre 3'];

type Rec = {
  staffId: string;
  fullName: string;
  roleId: string;
  term: string;
  to: string;
  note?: string;
  at: string;
  status: 'pending' | 'granted' | 'denied' | 'used';
  code?: string;
  grantedAt?: string;
  grantedBy?: string;
  attempts?: number;
  unlockedUntil?: string;
};

const termNoOf = (term: unknown): number => TERMS.indexOf(String(term || '')) + 1;

async function readRec(schoolId: string, termNo: number, staffId: string): Promise<Rec | null | undefined> {
  const row = await kvGet(schoolId, key(termNo, staffId));
  if (row === undefined) return undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}

const isUnlocked = (r: Rec | null | undefined) => !!r?.unlockedUntil && Date.parse(r.unlockedUntil) > Date.now();

/** Ce que voit l'enseignant : jamais le code. */
const publicRec = (r: Rec | null) =>
  r
    ? { term: r.term, to: r.to, at: r.at, status: r.status, attempts: r.attempts || 0, unlocked: isUnlocked(r), unlockedUntil: isUnlocked(r) ? r.unlockedUntil : undefined }
    : null;

export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if ('error' in auth) return auth.error;
  const { session, slug } = auth;
  const schoolId = await kvSchoolId(slug);
  if (!schoolId) return jsonError('Lecture impossible pour le moment. Réessayez.', 503);

  // Direction : toutes les demandes (avec le code à communiquer).
  if (POINTAGE_MANAGER_ROLES.includes(session.roleId)) {
    const rows = await kvListPrefix(schoolId, PREFIX);
    if (rows === null) return jsonError('Lecture impossible pour le moment. Réessayez.', 503);
    const requests: Rec[] = [];
    for (const r of rows) {
      try {
        const v: Rec = JSON.parse(r.value);
        if (v?.staffId && v.status !== 'denied') requests.push(v);
      } catch {}
    }
    requests.sort((a, b) => (a.at < b.at ? 1 : -1));
    return NextResponse.json({ success: true, role: 'manager', requests: requests.slice(0, 60) }, { headers: NO_STORE });
  }

  // Enseignant : ses propres demandes.
  if (!session.staffId) return NextResponse.json({ success: true, role: 'member', mine: {} }, { headers: NO_STORE });
  const mine: Record<string, ReturnType<typeof publicRec>> = {};
  for (let n = 1; n <= 3; n++) {
    const r = await readRec(schoolId, n, session.staffId);
    if (r === undefined) return jsonError('Lecture impossible pour le moment. Réessayez.', 503);
    mine[TERMS[n - 1]] = publicRec(r);
  }
  return NextResponse.json({ success: true, role: 'member', mine }, { headers: NO_STORE });
}

export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if ('error' in auth) return auth.error;
  const { session, slug } = auth;

  let body: any;
  try {
    body = await request.json();
  } catch {
    return jsonError('Requête invalide.', 400);
  }
  const action = String(body?.action || '');
  const actor = `${session.roleId}|${session.staffId || ''}`;
  const isManager = POINTAGE_MANAGER_ROLES.includes(session.roleId);
  const schoolId = await kvSchoolId(slug);
  if (!schoolId) return jsonError('Enregistrement impossible pour le moment. Réessayez.', 503);

  // ─── Direction : remettre un code, ou refuser ───
  if (action === 'grant' || action === 'deny') {
    if (!isManager) return jsonError('Seuls le Fondateur, le Fondateur adjoint et le Directeur répondent à cette demande.', 403);
    const termNo = termNoOf(body?.term);
    const staffId = String(body?.staffId || '');
    if (!termNo || !staffId) return jsonError('Demande incomplète.', 400);
    const rec = await readRec(schoolId, termNo, staffId);
    if (rec === undefined) return jsonError('Lecture impossible pour le moment. Réessayez.', 503);
    if (!rec) return jsonError('Demande introuvable.', 404);
    let next: Rec;
    if (action === 'deny') {
      next = { ...rec, status: 'denied', code: undefined, unlockedUntil: undefined };
    } else {
      const keep = rec.status === 'granted' && rec.code && body?.renew !== true;
      next = {
        ...rec,
        status: 'granted',
        code: keep ? rec.code : String(randomInt(100000, 1000000)),
        attempts: keep ? rec.attempts || 0 : 0,
        grantedAt: keep ? rec.grantedAt : new Date().toISOString(),
        grantedBy: keep ? rec.grantedBy : actor,
        unlockedUntil: undefined,
      };
    }
    const saved = await kvPut(schoolId, key(termNo, staffId), JSON.stringify(next), actor);
    if (!saved) return jsonError('Enregistrement impossible pour le moment. Réessayez.', 503);
    return NextResponse.json({ success: true, request: next }, { headers: NO_STORE });
  }

  // ─── Enseignant : demander, ou saisir le code reçu ───
  if (!TEACHER_ROLES.includes(session.roleId)) return jsonError('Réservé aux enseignants.', 403);
  if (!session.staffId) return jsonError('Reconnectez-vous (session ancienne).', 401);
  const termNo = termNoOf(body?.term);
  if (!termNo) return jsonError('Trimestre inconnu.', 400);

  const members = await getStaffAuthRecords(slug);
  const member = members.find((m) => m.id === session.staffId && m.status !== 'Verrouillé');
  if (!member) return jsonError("Votre fiche n'est pas active dans l'établissement.", 403);

  const existing = await readRec(schoolId, termNo, member.id);
  if (existing === undefined) return jsonError('Lecture impossible pour le moment. Réessayez.', 503);

  if (action === 'request') {
    const to = String(body?.to || '');
    if (!POINTAGE_MANAGER_ROLES.includes(to)) return jsonError('Choisissez à qui envoyer la demande (Fondateur, DGA ou Directeur).', 400);
    if (isUnlocked(existing)) return NextResponse.json({ success: true, request: publicRec(existing) }, { headers: NO_STORE });
    if (existing && existing.status === 'granted') return NextResponse.json({ success: true, request: publicRec(existing) }, { headers: NO_STORE });
    const rec: Rec = {
      staffId: member.id,
      fullName: member.fullName,
      roleId: member.roleId,
      term: TERMS[termNo - 1],
      to,
      note: String(body?.note || '').trim().slice(0, 200) || undefined,
      at: new Date().toISOString(),
      status: 'pending',
    };
    const saved = await kvPut(schoolId, key(termNo, member.id), JSON.stringify(rec), actor);
    if (!saved) return jsonError('Envoi impossible pour le moment. Réessayez.', 503);
    sendPushToRoles(
      schoolId,
      [to],
      {
        title: '🔓 Demande de réouverture de trimestre',
        body: `${member.fullName} (${ROLE_LABELS[member.roleId] || 'Enseignant'}) demande à modifier ses notes du ${rec.term}.${rec.note ? ` « ${rec.note} »` : ''}`,
        url: `/${slug}/admin/notes`,
        tag: `term-unlock-${member.id}-${termNo}`,
      },
      { exceptStaffId: member.id }
    ).catch(() => {});
    return NextResponse.json({ success: true, request: publicRec(rec) }, { headers: NO_STORE });
  }

  if (action === 'verify') {
    if (!existing || existing.status !== 'granted' || !existing.code) return jsonError("Aucun code remis par la Direction pour ce trimestre.", 409);
    if (isRateLimited(`term-unlock:${member.id}`, 12, 15 * 60 * 1000)) return jsonError('Trop de tentatives. Réessayez dans quelques minutes.', 429);
    if ((existing.attempts || 0) >= MAX_ATTEMPTS) return jsonError('Code bloqué après trop d’essais : demandez-en un nouveau à la Direction.', 423);
    const code = String(body?.code || '').trim();
    if (code !== existing.code) {
      const failed: Rec = { ...existing, attempts: (existing.attempts || 0) + 1 };
      await kvPut(schoolId, key(termNo, member.id), JSON.stringify(failed), actor);
      return jsonError(`Code incorrect (${Math.max(0, MAX_ATTEMPTS - (failed.attempts || 0))} essai(s) restant(s)).`, 403);
    }
    const used: Rec = {
      ...existing,
      status: 'used',
      code: undefined,
      unlockedUntil: new Date(Date.now() + UNLOCK_HOURS * 3600 * 1000).toISOString(),
    };
    const saved = await kvPut(schoolId, key(termNo, member.id), JSON.stringify(used), actor);
    if (!saved) return jsonError('Enregistrement impossible pour le moment. Réessayez.', 503);
    return NextResponse.json({ success: true, request: publicRec(used) }, { headers: NO_STORE });
  }

  return jsonError('Action inconnue.', 400);
}
