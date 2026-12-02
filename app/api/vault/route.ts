import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase/admin';
import { jsonError, requireSession } from '@/lib/server/auth';
import { kvGet, kvPut, kvSchoolId } from '@/lib/supabase/kv';
import { getStaffAuthRecords } from '@/lib/supabase/services';
import { ROLE_LABELS } from '@/lib/auth/roles';

export const dynamic = 'force-dynamic';
const NO_STORE = { 'Cache-Control': 'no-store' };

/**
 * COFFRE-FORT DE L'ÉTABLISSEMENT — documents importants (agréments, titres fonciers, contrats, PV, pièces
 * du personnel…). Sécurité :
 *  - bucket Supabase PRIVÉ : aucun lien public ; un document ne s'ouvre que par un lien signé de 60 secondes
 *    délivré à une personne autorisée ;
 *  - envoi DIRECT du navigateur vers le stockage par lien signé à usage unique (pas de limite de taille de
 *    la fonction serveur) ; le serveur vérifie ensuite que le fichier existe vraiment avant de l'inscrire ;
 *  - accès : Fondateur, DGA et Directeur (lire, ajouter) ; suppression : Fondateur et DGA seulement ;
 *  - types de fichiers et tailles contrôlés ; chemin imprévisible (UUID) sans reprendre le nom envoyé.
 */
const BUCKET = 'sf-vault';
const INDEX_KEY = 'sf_private_vault_v1';
const MAX_BYTES = 15 * 1024 * 1024;
const MAX_FILES = 300;
const MAX_TOTAL = 500 * 1024 * 1024;
const READ_ROLES = ['fondateur', 'fondateur_adjoint', 'directeur'];
const DELETE_ROLES = ['fondateur', 'fondateur_adjoint'];
const TYPES: Record<string, string[]> = {
  pdf: ['application/pdf'],
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  png: ['image/png'],
  webp: ['image/webp'],
  doc: ['application/msword'],
  docx: ['application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  xls: ['application/vnd.ms-excel'],
  xlsx: ['application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
  ppt: ['application/vnd.ms-powerpoint'],
  pptx: ['application/vnd.openxmlformats-officedocument.presentationml.presentation'],
  txt: ['text/plain'],
  csv: ['text/csv', 'application/vnd.ms-excel', 'text/plain'],
};
const CATEGORIES = ['Administratif & agréments', 'Juridique & contrats', 'Finances', 'Personnel', 'Élèves & scolarité', 'Autre'];

type VaultItem = { id: string; path: string; name: string; size: number; type: string; category: string; note: string; by: string; at: string };

let bucketReady = false;
async function ensureBucket(): Promise<boolean> {
  if (bucketReady) return true;
  const { data } = await supabaseAdmin.storage.getBucket(BUCKET);
  if (!data) {
    const { error } = await supabaseAdmin.storage.createBucket(BUCKET, { public: false, fileSizeLimit: MAX_BYTES });
    if (error && !/exist/i.test(error.message)) return false;
  } else if (data.public) {
    await supabaseAdmin.storage.updateBucket(BUCKET, { public: false, fileSizeLimit: MAX_BYTES });
  }
  bucketReady = true;
  return true;
}

async function readIndex(schoolId: string): Promise<VaultItem[] | null> {
  const row = await kvGet(schoolId, INDEX_KEY);
  if (row === undefined) return null; // lecture impossible : on n'écrit rien
  if (!row) return [];
  try {
    const l = JSON.parse(row.value);
    return Array.isArray(l) ? l : [];
  } catch {
    return [];
  }
}

async function memberName(slug: string, staffId: string | undefined, roleId: string): Promise<string> {
  try {
    const staff = await getStaffAuthRecords(slug);
    const me = staff.find((m: any) => m.id === staffId);
    if (me?.fullName) return String(me.fullName);
  } catch {}
  return ROLE_LABELS[roleId] || roleId;
}

const cleanName = (v: unknown) =>
  String(v || '')
    .split(/[\\/]/)
    .pop()!
    .replace(/[\u0000-\u001f<>:"|?*]/g, '')
    .trim()
    .slice(0, 120);
const extOf = (n: string) => (n.includes('.') ? n.split('.').pop()!.toLowerCase() : '');

export async function GET(request: NextRequest) {
  const auth = await requireSession(request);
  if ('error' in auth) return auth.error;
  if (!READ_ROLES.includes(auth.session.roleId)) return jsonError('Accès réservé à la Direction.', 403);
  const schoolId = await kvSchoolId(auth.slug);
  if (!schoolId) return jsonError('Établissement introuvable.', 404);
  const items = await readIndex(schoolId);
  if (items === null) return jsonError('Lecture impossible pour le moment. Réessayez.', 503);
  const total = items.reduce((s, i) => s + (i.size || 0), 0);
  return NextResponse.json(
    {
      success: true,
      items: items.sort((a, b) => (a.at < b.at ? 1 : -1)),
      total,
      limits: { maxBytes: MAX_BYTES, maxFiles: MAX_FILES, maxTotal: MAX_TOTAL },
      categories: CATEGORIES,
      types: Object.keys(TYPES),
      canDelete: DELETE_ROLES.includes(auth.session.roleId),
    },
    { headers: NO_STORE }
  );
}

export async function POST(request: NextRequest) {
  const auth = await requireSession(request);
  if ('error' in auth) return auth.error;
  const { session, slug } = auth;
  if (!READ_ROLES.includes(session.roleId)) return jsonError('Accès réservé à la Direction.', 403);
  let body: any;
  try {
    body = await request.json();
  } catch {
    return jsonError('Requête invalide.', 400);
  }
  const schoolId = await kvSchoolId(slug);
  if (!schoolId) return jsonError('Établissement introuvable.', 404);
  const actor = String(session.staffId || session.code || session.roleId);
  const action = String(body?.action || '');

  // 1. Autorisation d'envoi : contrôles, puis lien signé à usage unique.
  if (action === 'init') {
    const name = cleanName(body?.name);
    const ext = extOf(name);
    const size = Number(body?.size) || 0;
    const mime = String(body?.type || '').toLowerCase();
    if (!name || !TYPES[ext]) return jsonError('Format non autorisé. Acceptés : PDF, images (JPG, PNG, WEBP), Word, Excel, PowerPoint, TXT, CSV.', 415);
    if (mime && !TYPES[ext].includes(mime) && mime !== 'application/octet-stream') return jsonError('Le contenu du fichier ne correspond pas à son extension.', 415);
    if (size <= 0) return jsonError('Fichier vide.', 400);
    if (size > MAX_BYTES) return jsonError(`Fichier trop lourd (${Math.round(MAX_BYTES / 1048576)} Mo maximum).`, 413);
    const items = await readIndex(schoolId);
    if (items === null) return jsonError('Lecture impossible pour le moment. Réessayez.', 503);
    if (items.length >= MAX_FILES) return jsonError(`Le coffre contient déjà ${MAX_FILES} documents (maximum).`, 409);
    if (items.reduce((s, i) => s + (i.size || 0), 0) + size > MAX_TOTAL) return jsonError('Espace du coffre insuffisant (500 Mo maximum).', 409);
    if (!(await ensureBucket())) return jsonError('Stockage indisponible pour le moment. Réessayez dans quelques minutes.', 503);
    const id = crypto.randomUUID();
    const path = `${schoolId}/${id}.${ext}`;
    const { data, error } = await supabaseAdmin.storage.from(BUCKET).createSignedUploadUrl(path);
    if (error || !data) return jsonError('Envoi impossible pour le moment. Réessayez.', 502);
    return NextResponse.json({ success: true, id, path, token: data.token }, { headers: NO_STORE });
  }

  // 2. Validation : le fichier existe vraiment dans le stockage → il est inscrit au coffre.
  if (action === 'commit') {
    const id = String(body?.id || '');
    const path = String(body?.path || '');
    const name = cleanName(body?.name);
    const ext = extOf(name);
    if (!/^[0-9a-f-]{36}$/.test(id) || path !== `${schoolId}/${id}.${ext}` || !TYPES[ext]) return jsonError('Requête invalide.', 400);
    const { data: found, error: listErr } = await supabaseAdmin.storage.from(BUCKET).list(schoolId, { limit: 5, search: `${id}.${ext}` });
    const file = (found || []).find((f) => f.name === `${id}.${ext}`);
    if (listErr || !file) return jsonError('Le fichier n’a pas été reçu : réessayez l’envoi.', 409);
    const realSize = Number((file.metadata as any)?.size) || Number(body?.size) || 0;
    if (realSize > MAX_BYTES) {
      await supabaseAdmin.storage.from(BUCKET).remove([path]);
      return jsonError('Fichier trop lourd.', 413);
    }
    const items = await readIndex(schoolId);
    if (items === null) return jsonError('Lecture impossible pour le moment. Réessayez.', 503);
    if (items.some((i) => i.id === id)) return NextResponse.json({ success: true }, { headers: NO_STORE });
    const category = CATEGORIES.includes(String(body?.category)) ? String(body.category) : 'Autre';
    const item: VaultItem = {
      id,
      path,
      name,
      size: realSize,
      type: TYPES[ext][0],
      category,
      note: String(body?.note || '').trim().slice(0, 300),
      by: (await memberName(slug, session.staffId, session.roleId)).slice(0, 80),
      at: new Date().toISOString(),
    };
    const saved = await kvPut(schoolId, INDEX_KEY, JSON.stringify([item, ...items]), actor);
    if (!saved) {
      await supabaseAdmin.storage.from(BUCKET).remove([path]);
      return jsonError('Enregistrement impossible pour le moment. Réessayez.', 503);
    }
    return NextResponse.json({ success: true, item }, { headers: NO_STORE });
  }

  // 3. Ouverture / téléchargement : lien signé valable 60 secondes.
  if (action === 'open') {
    const items = await readIndex(schoolId);
    if (items === null) return jsonError('Lecture impossible pour le moment. Réessayez.', 503);
    const item = items.find((i) => i.id === String(body?.id || ''));
    if (!item) return jsonError('Document introuvable.', 404);
    const { data, error } = await supabaseAdmin.storage.from(BUCKET).createSignedUrl(item.path, 60, body?.download ? { download: item.name } : undefined);
    if (error || !data?.signedUrl) return jsonError('Ouverture impossible pour le moment.', 502);
    return NextResponse.json({ success: true, url: data.signedUrl, name: item.name }, { headers: NO_STORE });
  }

  // 4. Suppression : Fondateur et DGA.
  if (action === 'delete') {
    if (!DELETE_ROLES.includes(session.roleId)) return jsonError('Seuls le Fondateur et le DGA suppriment un document.', 403);
    const items = await readIndex(schoolId);
    if (items === null) return jsonError('Lecture impossible pour le moment. Réessayez.', 503);
    const item = items.find((i) => i.id === String(body?.id || ''));
    if (!item) return NextResponse.json({ success: true }, { headers: NO_STORE });
    const saved = await kvPut(schoolId, INDEX_KEY, JSON.stringify(items.filter((i) => i.id !== item.id)), actor);
    if (!saved) return jsonError('Suppression impossible pour le moment. Réessayez.', 503);
    await supabaseAdmin.storage.from(BUCKET).remove([item.path]);
    return NextResponse.json({ success: true }, { headers: NO_STORE });
  }

  return jsonError('Action inconnue.', 400);
}
