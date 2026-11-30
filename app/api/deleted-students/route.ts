import { NextRequest, NextResponse } from 'next/server';
import { jsonError, requireSession, isStaff } from '@/lib/server/auth';
import { kvGet, kvListPrefix, kvPut, kvSchoolId } from '@/lib/supabase/kv';
import { DELETE_ROLES, FOUNDER_ROLES } from '@/lib/auth/roles';
import {
  DELETED_STUDENTS_PREFIX,
  DELETION_REASONS,
  type DeletedService,
  type DeletedStudentRecord,
} from '@/lib/data/deleted-students';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * ÉLÈVES SUPPRIMÉS : mémoire des suppressions (motif + photographie de la fiche).
 *  - POST : enregistre les fiches qui viennent d'être supprimées (postes qui peuvent supprimer) ;
 *  - GET  : liste complète, pour la page « Élèves supprimés » (Direction, Comptable, Informaticien).
 * Chaque fiche est conservée sous la clé sf_private_delstu_<id> : jamais relue par les autres pages.
 */
const READ_ROLES = ['fondateur', 'fondateur_adjoint', 'directeur', 'comptable', 'informaticien'];

export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if ('error' in auth) return auth.error;
  const { session, slug } = auth;
  if (!isStaff(session) || !READ_ROLES.includes(session.roleId)) return jsonError('Page réservée à la Direction.', 403);
  const schoolId = await kvSchoolId(slug);
  if (!schoolId) return jsonError('Service momentanément indisponible. Réessayez.', 503);
  const rows = await kvListPrefix(schoolId, DELETED_STUDENTS_PREFIX);
  if (!rows) return jsonError('Service momentanément indisponible. Réessayez.', 503);
  const items: DeletedStudentRecord[] = [];
  for (const r of rows) {
    try {
      const v = JSON.parse(r.value) as DeletedStudentRecord;
      if (v && v.id && v.student) items.push(v);
    } catch {}
  }
  items.sort((a, b) => (a.deletedAt < b.deletedAt ? 1 : -1));
  return NextResponse.json({ success: true, items }, { headers: NO_STORE });
}

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const txt = (v: unknown, max: number) => String(v ?? '').slice(0, max);

function cleanService(s: any): DeletedService {
  return {
    subscribed: Boolean(s?.subscribed),
    monthlyRate: num(s?.monthlyRate),
    discount: num(s?.discount),
    paidMonths: (Array.isArray(s?.paidMonths) ? s.paidMonths : []).slice(0, 12).map((m: any) => txt(m, 20)),
    paidAmount: num(s?.paidAmount),
    dueAmount: num(s?.dueAmount),
    detail: txt(s?.detail, 120),
  };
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

  // Élèves restaurés (Fondateur et DGA) : la fiche est gardée, marquée « restauré ».
  if (body?.action === 'restored') {
    if (!FOUNDER_ROLES.includes(session.roleId)) return jsonError('Seuls le Fondateur et le DGA peuvent restaurer.', 403);
    const ids: string[] = (Array.isArray(body?.ids) ? body.ids : []).map((x: any) => String(x).replace(/[^a-zA-Z0-9_-]/g, '')).filter(Boolean).slice(0, 200);
    const sid = await kvSchoolId(slug);
    if (!sid) return jsonError('Service momentanément indisponible. Réessayez.', 503);
    let marked = 0;
    for (const id of ids) {
      const row = await kvGet(sid, DELETED_STUDENTS_PREFIX + id);
      if (!row) continue;
      try {
        const rec = JSON.parse(row.value) as DeletedStudentRecord;
        rec.restoredAt = new Date().toISOString();
        rec.restoredBy = txt(body?.by, 100) || session.roleId;
        if (await kvPut(sid, DELETED_STUDENTS_PREFIX + id, JSON.stringify(rec), `${session.roleId}|${session.staffId || ''}`)) marked += 1;
      } catch {}
    }
    return NextResponse.json({ success: true, marked }, { headers: NO_STORE });
  }

  if (!DELETE_ROLES.includes(session.roleId)) return jsonError('Votre poste ne peut pas supprimer d’élève.', 403);
  const records: any[] = Array.isArray(body?.records) ? body.records.slice(0, 200) : [];
  if (records.length === 0) return jsonError('Aucune fiche à enregistrer.', 400);
  const schoolId = await kvSchoolId(slug);
  if (!schoolId) return jsonError('Service momentanément indisponible. Réessayez.', 503);

  const actor = `${session.roleId}|${session.staffId || ''}`;
  const reasonIds: string[] = DELETION_REASONS.map((r) => r.id);
  let saved = 0;
  for (const raw of records) {
    const id = String(raw?.id || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80);
    if (!id || !raw?.student) continue;
    // Seules les valeurs attendues sont gardées (jamais le contenu brut envoyé par le navigateur).
    const s = raw.student || {};
    const f = raw.finance || {};
    const record: DeletedStudentRecord = {
      id,
      // Date de la suppression envoyée par l'appareil (fiche renvoyée après une coupure) si elle est plausible.
      deletedAt: (() => {
        const t = Date.parse(String(raw.deletedAt || ''));
        return Number.isFinite(t) && t <= Date.now() + 60000 && t > Date.now() - 90 * 86400000 ? new Date(t).toISOString() : new Date().toISOString();
      })(),
      deletedBy: txt(raw.deletedBy, 100),
      deletedRole: txt(session.roleId, 60),
      reasonId: reasonIds.includes(raw.reasonId) ? raw.reasonId : 'autre',
      note: txt(raw.note, 600).trim(),
      student: {
        studentNumber: txt(s.studentNumber, 40),
        matricule: txt(s.matricule, 40),
        fullName: txt(s.fullName, 160),
        grade: txt(s.grade, 80),
        gender: txt(s.gender, 10),
        dateOfBirth: txt(s.dateOfBirth, 20),
        placeOfBirth: txt(s.placeOfBirth, 80),
        guardianName: txt(s.guardianName, 120),
        guardianPhone: txt(s.guardianPhone, 40),
        whatsappPhone: txt(s.whatsappPhone, 40),
        address: txt(s.address, 200),
        avatar: /^https:\/\//i.test(String(s.avatar || '')) ? txt(s.avatar, 500) : '',
        status: txt(s.status, 30),
        enrollmentType: txt(s.enrollmentType, 20),
        enrollmentDate: txt(s.enrollmentDate, 20),
        isBoarding: Boolean(s.isBoarding),
        notes: txt(s.notes, 300),
      },
      finance: {
        registrationFee: num(f.registrationFee),
        tuitionAmount: num(f.tuitionAmount),
        discountAmount: num(f.discountAmount),
        netAmount: num(f.netAmount),
        paidAmount: num(f.paidAmount),
        balanceRemaining: num(f.balanceRemaining),
        tuitionStatus: txt(f.tuitionStatus, 20),
        versements: (Array.isArray(f.versements) ? f.versements : []).slice(0, 5).map((v: any) => ({
          n: num(v?.n),
          amount: num(v?.amount),
          date: txt(v?.date, 20),
        })),
      },
      extraFees: (Array.isArray(raw.extraFees) ? raw.extraFees : []).slice(0, 6).map((x: any) => ({
        label: txt(x?.label, 60),
        total: num(x?.total),
        paid: num(x?.paid),
        date: txt(x?.date, 20),
        ...(x?.legacy === 'paid' || x?.legacy === 'unpaid' ? { legacy: x.legacy } : {}),
      })),
      services: {
        internat: cleanService(raw.services?.internat),
        cantine: cleanService(raw.services?.cantine),
        transport: cleanService(raw.services?.transport),
      },
      receipts: (Array.isArray(raw.receipts) ? raw.receipts : []).slice(0, 60).map((r: any) => ({
        number: txt(r?.number, 40),
        feeType: txt(r?.feeType, 80),
        amount: num(r?.amount),
        paid: num(r?.paid),
        date: txt(r?.date, 20),
        status: txt(r?.status, 20),
      })),
    };
    const row = await kvPut(schoolId, DELETED_STUDENTS_PREFIX + id, JSON.stringify(record), actor);
    if (row) saved += 1;
  }
  if (saved === 0) return jsonError('Enregistrement impossible pour le moment. Réessayez.', 503);
  return NextResponse.json({ success: true, saved }, { headers: NO_STORE });
}
