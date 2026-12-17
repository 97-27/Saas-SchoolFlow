import { NextRequest, NextResponse } from 'next/server';
import { canonicalSlug, clientIp, isRateLimited, jsonError } from '@/lib/server/auth';
import { isStaffRole } from '@/lib/auth/roles';
import { kvGet, kvSchoolId } from '@/lib/supabase/kv';
import { getPageOverrides } from '@/lib/server/page-access';
import { getSchoolLoginInfo as getSchoolFromSupabase, getStaffAuthRecords as getStaffUsersFromSupabase, getActiveStudentClasses } from '@/lib/supabase/services';

/**
 * ANNUAIRE DE LA PAGE DE CONNEXION (sans session)
 * Un téléphone qui ouvre le lien de l'école pour la première fois n'a encore rien en mémoire :
 * il ne reconnaissait ni l'école (fiche de démonstration affichée) ni les membres déjà créés
 * (« Aucun compte créé pour ce poste »). Cet annuaire renvoie UNIQUEMENT le nom de l'école et
 * le nom + poste de chaque membre. Jamais de code d'accès, de téléphone ni d'email : la
 * connexion reste décidée par /api/auth/login avec le code personnel.
 */
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const slug = canonicalSlug(String(request.nextUrl.searchParams.get('slug') || '').trim().toLowerCase());
  if (!slug || slug.length > 80) return jsonError('Établissement manquant.', 400);
  if (isRateLimited(`directory:${clientIp(request)}`, 60)) return jsonError('Trop de requêtes.', 429);

  const school = await getSchoolFromSupabase(slug);
  if (!school) return jsonError('Établissement introuvable.', 404);

  const staff = (await getStaffUsersFromSupabase(slug))
    // Toute vraie fiche de la base est affichée (même si son code est encore un ancien code de
    // démonstration : c'est ce qui masquait le nom du Directeur).
    .filter((s: any) => s && isStaffRole(s.roleId) && s.fullName)
    .map((s: any) => ({ id: String(s.id), fullName: String(s.fullName), roleId: String(s.roleId) }));

  // Matières et classes ajoutées par la Direction : proposées dans l'espace de connexion de l'enseignant.
  const teaching: { subjects: string[]; classes: string[]; catalog?: string[] } = { subjects: [], classes: [] };
  try {
    const schoolId = await kvSchoolId(slug);
    if (schoolId) {
      const keySlug = slug === 'college-excellence' ? 'epc-manoi' : slug;
      const cur = await kvGet(schoolId, `schoolflow_curriculum_v1_${keySlug}`);
      if (cur?.value) {
        const p = JSON.parse(cur.value);
        const names = [...(p?.primarySubjects || []), ...(Object.values(p?.primaryByClass || {}).flat() as any[]), ...Object.values(p?.secondary || {}).flat(), ...(p?.teacherSubjects || []).map((n: any) => ({ name: n }))].map((x: any) => String(x?.name || '').trim());
        teaching.subjects = Array.from(new Set(names.filter(Boolean))).slice(0, 80);
        if (Array.isArray(p?.teacherCatalog)) teaching.catalog = p.teacherCatalog.map((x: any) => String(x).trim()).filter(Boolean).slice(0, 80);
      }
      const ex = await kvGet(schoolId, `schoolflow_extra_classes_v1_${keySlug}`);
      if (ex?.value) {
        const p = JSON.parse(ex.value);
        if (Array.isArray(p)) teaching.classes = p.filter((x: any) => !x?.hidden).map((x: any) => String(x?.name || '').trim()).filter(Boolean).slice(0, 80);
      }
      // Classes réservées à l'enseignement (créées depuis une fiche du personnel).
      const tc = await kvGet(schoolId, `schoolflow_teaching_classes_v1_${keySlug}`);
      if (tc?.value) {
        const p = JSON.parse(tc.value);
        if (Array.isArray(p)) teaching.classes = Array.from(new Set([...teaching.classes, ...p.map((x: any) => String(x?.name || '').trim()).filter(Boolean)])).slice(0, 80);
      }
    }
  } catch {}

  let studentClasses: string[] = [];
  try {
    studentClasses = await getActiveStudentClasses(slug);
  } catch {}

  // Postes créés par la Direction (« Accès par poste ») : leur nom exact est proposé à la connexion.
  const postes: { id: string; label: string; pages: number }[] = [];
  try {
    const overrides = await getPageOverrides(slug);
    for (const [id, o] of Object.entries(overrides || {})) {
      if (id.startsWith('poste_') && (o as any)?.custom) postes.push({ id, label: String((o as any).label || id.slice(6)).slice(0, 60), pages: ((o as any).add || []).length });
    }
  } catch {}

  return NextResponse.json(
    {
      success: true,
      postes,
      teaching: { ...teaching, studentClasses },
      school: {
        id: school.id,
        slug: school.slug,
        name: school.name,
        shortName: school.shortName,
        logoUrl: school.logoUrl && /^https?:\/\//.test(school.logoUrl) ? school.logoUrl : '',
        status: (school as any).status,
      },
      staff,
    },
    { headers: { 'Cache-Control': 'no-store, max-age=0' } }
  );
}

