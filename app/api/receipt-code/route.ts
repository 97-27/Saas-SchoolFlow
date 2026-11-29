import { NextRequest, NextResponse } from 'next/server';
import { jsonError, requireSession, isStaff, isRateLimited } from '@/lib/server/auth';
import { kvGet, kvListPrefix, kvPut, kvSchoolId } from '@/lib/supabase/kv';
import {
  RECEIPT_CODE_ROLES,
  RECEIPT_REGISTRY_PREFIX,
  ReceiptCodeRecord,
  makeReceiptCode,
  maskReceiptCode,
  normalizeReceiptCode,
  receiptRegistryKey,
} from '@/lib/server/receipt-code';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * POST { items: [{ number, part, amount, date, name, kind }] }
 *   → un code par reçu / versement. Le code est enregistré (une seule fois) pour pouvoir être
 *     vérifié plus tard. Le personnel reçoit la version masquée ; la Direction aussi reçoit le code
 *     entier (pour l'écran, jamais pour l'impression).
 * PUT { code } (Direction) → vérifie un code : authentique (avec les détails à comparer) ou faux.
 * GET (Direction) → derniers codes émis, pour les retrouver et les lire en entier.
 */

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
  const items: any[] = Array.isArray(body?.items) ? body.items.slice(0, 12) : [];
  if (items.length === 0) return jsonError('Aucun reçu.', 400);
  const schoolId = await kvSchoolId(slug);
  if (!schoolId) return jsonError('Service momentanément indisponible. Réessayez.', 503);
  const full = RECEIPT_CODE_ROLES.includes(session.roleId);
  const actor = `${session.roleId}|${session.staffId || ''}`;

  const out: { code?: string; masked: string }[] = [];
  for (const it of items) {
    const number = String(it?.number || '').slice(0, 60);
    const part = String(it?.part || '1').slice(0, 20);
    const amount = Math.round(Number(it?.amount) || 0);
    const date = String(it?.date || '').slice(0, 20);
    if (!number) {
      out.push({ masked: '' });
      continue;
    }
    const code = makeReceiptCode(slug, number, part, amount, date);
    const key = receiptRegistryKey(code);
    const existing = await kvGet(schoolId, key);
    if (existing === undefined) return jsonError('Service momentanément indisponible. Réessayez.', 503);
    if (!existing) {
      const rec: ReceiptCodeRecord = {
        code,
        number,
        part,
        amount,
        date,
        name: String(it?.name || '').slice(0, 120),
        kind: String(it?.kind || '').slice(0, 40),
        at: new Date().toISOString(),
        by: actor,
      };
      const saved = await kvPut(schoolId, key, JSON.stringify(rec), actor);
      if (!saved) return jsonError('Enregistrement du code impossible. Réessayez.', 503);
    }
    out.push({ masked: maskReceiptCode(code), ...(full ? { code } : {}) });
  }
  return NextResponse.json({ success: true, items: out }, { headers: NO_STORE });
}

export async function PUT(request: NextRequest) {
  const auth = await requireSession(request);
  if ('error' in auth) return auth.error;
  const { session, slug } = auth;
  if (!RECEIPT_CODE_ROLES.includes(session.roleId)) return jsonError('Vérification réservée à la Direction.', 403);
  if (isRateLimited(`receipt-verify:${slug}:${session.staffId || session.roleId}`, 40)) {
    return jsonError('Trop d’essais. Patientez quelques minutes.', 429);
  }
  let body: any;
  try {
    body = await request.json();
  } catch {
    return jsonError('Requête invalide.', 400);
  }
  const norm = normalizeReceiptCode(body?.code);
  if (norm.length !== 12) return jsonError('Un code contient 12 caractères (ex. K7QM-92XD-4HPT).', 400);
  const schoolId = await kvSchoolId(slug);
  if (!schoolId) return jsonError('Service momentanément indisponible. Réessayez.', 503);
  const row = await kvGet(schoolId, receiptRegistryKey(norm));
  if (row === undefined) return jsonError('Service momentanément indisponible. Réessayez.', 503);
  if (!row) return NextResponse.json({ success: true, authentic: false }, { headers: NO_STORE });
  try {
    const rec = JSON.parse(row.value) as ReceiptCodeRecord;
    return NextResponse.json(
      { success: true, authentic: true, record: { ...rec, by: undefined } },
      { headers: NO_STORE }
    );
  } catch {
    return NextResponse.json({ success: true, authentic: false }, { headers: NO_STORE });
  }
}

export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if ('error' in auth) return auth.error;
  const { session, slug } = auth;
  if (!RECEIPT_CODE_ROLES.includes(session.roleId)) return jsonError('Réservé à la Direction.', 403);
  const schoolId = await kvSchoolId(slug);
  if (!schoolId) return jsonError('Service momentanément indisponible. Réessayez.', 503);
  const rows = await kvListPrefix(schoolId, RECEIPT_REGISTRY_PREFIX);
  if (!rows) return jsonError('Service momentanément indisponible. Réessayez.', 503);
  const list: ReceiptCodeRecord[] = [];
  for (const r of rows) {
    try {
      list.push(JSON.parse(r.value));
    } catch {}
  }
  list.sort((a, b) => (a.at < b.at ? 1 : -1));
  return NextResponse.json(
    { success: true, items: list.slice(0, 300).map((r) => ({ ...r, by: undefined })) },
    { headers: NO_STORE }
  );
}
