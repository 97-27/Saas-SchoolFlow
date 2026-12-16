import { NextRequest, NextResponse } from 'next/server';
import {
  getAllSchoolsFromSupabase,
  getSchoolFromSupabase,
  saveSchoolToSupabase,
  getSchoolSubscriptionInfo,
  getStudentsFromSupabase,
  saveStudentToSupabase,
  saveStudentPhotoToSupabase,
  deleteStudentFromSupabase,
  getInvoicesFromSupabase,
  saveInvoiceToSupabase,
  deleteInvoiceFromSupabase,
  deleteServiceInvoicesFromSupabase,
  applyServiceChangesToSupabase,
  getSchoolDataVersion,
  getJournalFromSupabase,
  restoreJournalInSupabase,
  purgeJournalInSupabase,
  saveStaffUserToSupabase,
  deleteStaffUserFromSupabase,
  updateStaffContactInSupabase,
  getServicesDataFromSupabase,
  saveServicesDataToSupabase,
  getStaffUsersFromSupabase,
} from '@/lib/supabase/services';
import {
  requireSession,
  isAdmin,
  isStaff,
  hasRole,
  jsonError,
  canonicalSlug,
  STAFF_ROLES,
  STUDENT_WRITE_ROLES,
  DELETE_ROLES,
  SERVICES_WRITE_ROLES,
} from '@/lib/server/auth';
import { isLegacyDemoStudent, isLegacyDemoInvoice } from '@/lib/data/legacy-ids';
import { setRequestActor, actorLabel } from '@/lib/server/actor';
import { isFounderRole, isStaffRole, roleCanWrite } from '@/lib/auth/roles';
import { getPageOverrides } from '@/lib/server/page-access';
import { kvPut, kvSchoolId } from '@/lib/supabase/kv';
import { TEACHER_TEACHING_PREFIX } from '@/lib/data/pointage';
import { notifyPaymentIfIncreased, paidAmountBefore } from '@/lib/server/push-events';

export const dynamic = 'force-dynamic';

/** Codes réservés aux lignes techniques de staff_users (cachet, données de services...). */
// Codes système, et anciens codes de démonstration identiques pour toutes les écoles.
const RESERVED_CODE = /^(SYS-|STAMP-|FND-2026$|DIR-2026$)/i;

/** Le Fondateur lui-même (son compte n'est modifiable que par lui). */
const isFounder = (session: { roleId: string }) => session.roleId === 'fondateur';
/** Corbeille & Journal : Fondateur et Fondateur adjoint. */
const canUseTrash = (session: { roleId: string }) => isFounderRole(session.roleId);

function ok(result: unknown) {
  return NextResponse.json({ success: true, result }, { headers: { 'Cache-Control': 'no-store' } });
}

/**
 * Point d'entrée unique des accès aux données depuis le navigateur (lib/supabase/remote.ts).
 * Chaque opération vérifie : session signée valide, établissement = celui de la session, rôle
 * autorisé pour l'opération. Toute opération inconnue est refusée.
 */
export async function POST(request: NextRequest) {
  let body: any;
  try {
    body = await request.json();
  } catch (e) {
    return jsonError('Requête invalide.', 400);
  }
  const op: string = body?.op;
  const args: any[] = Array.isArray(body?.args) ? body.args : [];

  // Seule opération publique : la liste réduite des établissements (nom, sigle, logo, ville),
  // nécessaire à la page de connexion. Aucune coordonnée privée n'est renvoyée.
  if (op === 'getAllSchools') {
    const schools = await getAllSchoolsFromSupabase();
    return ok(
      schools.map((s) => ({
        id: s.id,
        slug: s.slug,
        name: s.name,
        shortName: s.shortName,
        logoUrl: s.logoUrl,
        logoColor: s.logoColor,
        city: s.city,
        country: s.country,
        academicYear: s.academicYear,
        currentTerm: s.currentTerm,
        motto: s.motto,
        slogan: s.slogan,
        status: s.status,
        subscriptionPlan: s.subscriptionPlan,
        subscriptionActive: s.subscriptionActive,
        createdAt: s.createdAt,
      }))
    );
  }

  // Toutes les opérations suivantes portent sur UN établissement : son slug est en argument.
  // Position du slug dans les arguments. saveStudent et saveStaffUser portent des réglages APRÈS
  // le slug (identityOnly, versements attendus, changement de code) : prendre « le dernier
  // argument » renvoyait ce réglage au lieu du slug, et le serveur REFUSAIT alors tous les
  // enregistrements d'élèves et de personnel (versements perdus le 05/11).
  const slugArg: string | undefined =
    op === 'saveSchool'
      ? args[0]?.slug
      : op === 'saveServicesData' || op === 'getServicesData'
        ? args[0]
        : op === 'saveStudent' || op === 'saveStaffUser'
          ? args[1]
          : args[args.length - 1];
  const auth = await requireSession(request, typeof slugArg === 'string' ? slugArg : null);
  if ('error' in auth) return auth.error;
  const { session, slug } = auth;
  if (!slugArg || canonicalSlug(slugArg) !== slug) {
    return jsonError('Établissement manquant ou invalide.', 400);
  }
  // Auteur de toutes les écritures de cette requête (journal, migration 007).
  setRequestActor(session);

  const deny = () => jsonError('Action non autorisée pour votre profil.', 403);

  switch (op) {
    case 'getSubscriptionInfo':
      return ok(await getSchoolSubscriptionInfo(slug));

    case 'getSchool':
      if (!isStaff(session)) return deny();
      return ok(await getSchoolFromSupabase(slug));

    case 'saveSchool':
      if (!isAdmin(session)) return deny();
      return ok(await saveSchoolToSupabase({ ...args[0], slug }));

    case 'getStudents':
      if (!isStaff(session)) return deny();
      return ok(await getStudentsFromSupabase(slug));

    case 'getInvoices':
      if (!isStaff(session)) return deny();
      return ok(await getInvoicesFromSupabase(slug));

    case 'saveStudent':
      if (!roleCanWrite(session.roleId, await getPageOverrides(slug))) return deny();
      if (isLegacyDemoStudent(args[0])) return ok(false);
      return ok(
        await saveStudentToSupabase(args[0], slug, {
          identityOnly: args[2] === true,
          expectedVersements: Array.isArray(args[3]) ? args[3].slice(0, 5).map((v: any) => Number(v) || 0) : null,
        })
      );

    case 'saveStudentPhoto': {
      // args : [identifiant de l'élève, adresse https de la photo, slug]
      if (!roleCanWrite(session.roleId, await getPageOverrides(slug))) return deny();
      const photoUrl = String(args[1] || '');
      if (!/^https:\/\//i.test(photoUrl) || photoUrl.length > 2000) return ok(false);
      return ok(await saveStudentPhotoToSupabase(slug, String(args[0] || ''), photoUrl));
    }

    case 'saveInvoice': {
      // Les encaissements restent réservés à la Direction et au Comptable (pas au Secrétaire).
      if (!hasRole(session, STUDENT_WRITE_ROLES)) return deny();
      if (isLegacyDemoInvoice(args[0])) return ok(false);
      // Montant payé avant / après : un versement encaissé prévient la Direction et le Comptable
      // sur leur téléphone (notification en arrière-plan, sonnerie « argent »).
      const before = await paidAmountBefore(slug, args[0]);
      const result = await saveInvoiceToSupabase(args[0], slug);
      if (result) notifyPaymentIfIncreased(slug, args[0], before, session).catch(() => {});
      return ok(result);
    }

    case 'deleteStudent':
      if (!hasRole(session, DELETE_ROLES)) return deny();
      return ok(await deleteStudentFromSupabase(String(args[0] || ''), slug));

    case 'deleteInvoice':
      if (!hasRole(session, DELETE_ROLES)) return deny();
      return ok(await deleteInvoiceFromSupabase(String(args[0] || ''), slug));

    case 'applyServiceChanges':
      if (!hasRole(session, SERVICES_WRITE_ROLES)) return deny();
      return ok(await applyServiceChangesToSupabase(slug, Array.isArray(args[0]) ? args[0] : []));

    case 'getDataVersion':
      return ok(await getSchoolDataVersion(slug));

    // Corbeille & Journal : Fondateur et Fondateur adjoint.
    case 'getJournal': {
      if (!canUseTrash(session)) return deny();
      const kind = args[0] === 'changes' || args[0] === 'all' ? args[0] : 'trash';
      return ok(await getJournalFromSupabase(slug, kind, Number(args[1]) || 400));
    }

    case 'restoreJournal':
      if (!canUseTrash(session)) return deny();
      return ok(await restoreJournalInSupabase(slug, Number(args[0]), actorLabel(session)));

    case 'purgeJournal':
      if (!canUseTrash(session)) return deny();
      return ok(await purgeJournalInSupabase(slug, args[0] === 'all' ? 'all' : Number(args[0])));

    case 'deleteServiceInvoices':
      if (!hasRole(session, DELETE_ROLES) && !hasRole(session, SERVICES_WRITE_ROLES)) return deny();
      return ok(await deleteServiceInvoicesFromSupabase(String(args[0] || ''), args[1], slug));

    case 'getServicesData':
      if (!isStaff(session)) return deny();
      return ok(await getServicesDataFromSupabase(slug));

    case 'saveServicesData':
      if (!hasRole(session, SERVICES_WRITE_ROLES)) return deny();
      return ok(await saveServicesDataToSupabase(slug, args[1]));

    case 'saveStaffUser': {
      const staff = args[0] || {};
      const rawCode = String(staff.authCode || '').trim();
      if (!rawCode || RESERVED_CODE.test(rawCode)) return deny();

      // Créer / modifier les profils et les codes d'accès (« Administration & Codes ») : Fondateur
      // et Fondateur adjoint. Le compte du Fondateur (coordonnées, code) n'est modifiable que par
      // le Fondateur lui-même. Les autres membres ne modifient que leurs propres coordonnées.
      if (isAdmin(session)) {
        if (!isStaffRole(staff.roleId)) return jsonError('Rôle inconnu.', 400);
        if (/^MASQUE-/i.test(rawCode)) return deny();
        if (!isFounder(session)) {
          const current = (await getStaffUsersFromSupabase(slug)).find(
            (s: any) => String(s.authCode || '').toUpperCase() === rawCode.toUpperCase() || (staff.id && s.id === staff.id)
          );
          if (staff.roleId === 'fondateur' || current?.roleId === 'fondateur') {
            return jsonError('Le compte du Fondateur ne peut être modifié que par le Fondateur lui-même.', 403);
          }
        }
        const saved = await saveStaffUserToSupabase({ ...staff, authCode: rawCode }, slug, args[2] === true);
        // La matière / les classes cochées par l'enseignant à sa connexion sont gardées à part et
        // PRIMENT à la lecture : sans cette mise à jour, une modification faite ici revenait à
        // l'ancienne valeur quelques secondes plus tard.
        if (saved && staff.roleId === 'enseignant' && staff.id) {
          try {
            const kvSchool = await kvSchoolId(slug);
            if (kvSchool) {
              await kvPut(
                kvSchool,
                `${TEACHER_TEACHING_PREFIX}${staff.id}`,
                JSON.stringify({
                  subjects: String(staff.subjectOrGrade || '').slice(0, 400),
                  classes: String(staff.assignedClasses || '').slice(0, 400),
                  at: new Date().toISOString(),
                }),
                `enseignant|${staff.id}`
              );
            }
          } catch {}
        }
        if (!saved) {
          const others = (await getStaffUsersFromSupabase(slug)).filter((s: any) => s.id !== staff.id);
          const same = (a: unknown, b: unknown) => !!a && String(a).trim().toUpperCase() === String(b || '').trim().toUpperCase();
          const byCode: any = others.find((s: any) => same(s.authCode, rawCode));
          const byMat: any = others.find((s: any) => same(s.matricule, staff.matricule));
          return jsonError(
            byCode
              ? `Le code ${rawCode} est déjà utilisé par ${byCode.fullName}. Générez un autre code.`
              : byMat
                ? `Le matricule ${staff.matricule} est déjà attribué à ${byMat.fullName}.`
                : 'La base a refusé cette fiche.',
            409
          );
        }
        return ok(saved);
      }
      // Un membre non administrateur ne peut modifier que SES coordonnées, jamais son rôle,
      // son code ou son statut (sinon il pourrait se promouvoir Directeur).
      if (isStaff(session) && rawCode.toUpperCase() === session.code.toUpperCase()) {
        return ok(
          await updateStaffContactInSupabase(slug, rawCode, {
            fullName: staff.fullName,
            email: staff.email,
            phone: staff.phone,
            avatarUrl: staff.avatarUrl,
          })
        );
      }
      return deny();
    }

    case 'deleteStaffUser': {
      // Fondateur : peut supprimer tout membre. Fondateur adjoint : tout membre SAUF le
      // Fondateur. Personne ne peut supprimer son propre compte.
      if (!isAdmin(session)) return deny();
      const rawCode = String(args[0] || '').trim();
      if (!rawCode || RESERVED_CODE.test(rawCode) || /^MASQUE-/i.test(rawCode) || rawCode.toUpperCase() === session.code.toUpperCase()) return deny();
      const target = (await getStaffUsersFromSupabase(slug)).find(
        (s: any) => String(s.authCode || '').toUpperCase() === rawCode.toUpperCase()
      );
      if (!isFounder(session) && target?.roleId === 'fondateur') {
        return jsonError('Seul le Fondateur peut supprimer le compte du Fondateur.', 403);
      }
      // Un Fondateur adjoint (DGA) ne se supprime pas entre DGA : seul le Fondateur le peut.
      if (!isFounder(session) && target?.roleId === 'fondateur_adjoint') {
        return jsonError('Seul le Fondateur peut supprimer un Fondateur adjoint (DGA).', 403);
      }
      return ok(await deleteStaffUserFromSupabase(rawCode, slug));
    }

    default:
      return jsonError('Opération inconnue.', 400);
  }
}
