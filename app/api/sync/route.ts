import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import {
  getSchoolFromSupabase,
  getStudentsFromSupabase,
  getRestoredStudentIds,
  getInvoicesFromSupabase,
  getStaffUsersFromSupabase,
  saveSchoolToSupabase,
  deleteStudentFromSupabase,
  saveServicesDataToSupabase,
  getServicesDataFromSupabase,
  batchUpsertStudents,
  batchUpsertInvoices,
  saveDiverseNotesToSupabase,
  getDiverseNotesFromSupabase,
  saveParentMessagesToSupabase,
  getParentMessagesFromSupabase,
} from '@/lib/supabase/services';
import { mockStudents, mockInvoices } from '@/lib/data/mock-data';
import { isLegacyDemoStudent, isLegacyDemoInvoice } from '@/lib/data/legacy-ids';
import { isStudentTombstoneId, UUID_RE } from '@/lib/data/student-match';
import {
  requireSession,
  isAdmin,
  hasRole,
  jsonError,
  STUDENT_WRITE_ROLES,
  DELETE_ROLES,
  SERVICES_WRITE_ROLES,
} from '@/lib/server/auth';
import { SessionPayload } from '@/lib/server/session';
import { setRequestActor } from '@/lib/server/actor';
import { canAccessPage, roleCanWrite } from '@/lib/auth/roles';
import { getPageOverrides } from '@/lib/server/page-access';
import { sessionCanSeeMoney, stripStudentMoney } from '@/lib/server/money-access';
import { kvSchoolId } from '@/lib/supabase/kv';
import { getYearEpoch } from '@/lib/server/year-epoch';
import { sendPushToRoles } from '@/lib/server/push';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

// Stockage serveur persistant pour synchroniser les données entre appareils
const DATA_DIR = path.join(process.cwd(), 'data');
const STORE_FILE = path.join(DATA_DIR, 'schoolflow-store.json');

// Mémoire tampon serveur
let memoryStore: Record<string, any> = {};

function ensureDataFile() {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    if (fs.existsSync(STORE_FILE)) {
      const content = fs.readFileSync(STORE_FILE, 'utf-8');
      if (content) {
        memoryStore = JSON.parse(content);
      }
    } else {
      fs.writeFileSync(STORE_FILE, JSON.stringify(memoryStore, null, 2), 'utf-8');
    }
  } catch (e) {
    // Si l'environnement restreint l'écriture fs (lecture seule sur Vercel serverless), on conserve la mémoire tampon
  }
}

// Initialiser au premier chargement
ensureDataFile();

const NO_CACHE_HEADERS = {
  'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
  'Pragma': 'no-cache',
  'Expires': '0',
};

// Collections "services" rattachées à un élève (tableau d'objets portant studentId, ou objet
// indexé par l'identifiant de l'élève). canteenWeeklyMenu et boardingCapacity n'en font pas partie.
const STUDENT_SCOPED_SERVICE_KEYS = [
  'boardingSubscriptions',
  'boardingPayments',
  'canteenSubscriptions',
  'canteenPayments',
  'transportSubscriptions',
  'transportPayments',
  'installments',
  'serviceMonthPaymentLog',
];

const digitsOnly = (v: unknown) => String(v || '').replace(/\D/g, '');
const upperCode = (v: unknown) => String(v || '').trim().toUpperCase();

function filterByStudent(value: any, childIds: Set<string>): any {
  if (Array.isArray(value)) return value.filter((item) => item && childIds.has(item.studentId));
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).filter(([key]) => childIds.has(key)));
  }
  return value;
}

/** Un message appartient au parent si son numéro correspond à l'un des numéros de ses enfants. */
function parentOwnsMessage(message: any, parentPhones: string[]): boolean {
  const msgDigits = digitsOnly(message?.parentPhone);
  if (msgDigits.length < 8) return false;
  return parentPhones.some((p) => p.slice(-8) === msgDigits.slice(-8));
}

/**
 * Restreint les données renvoyées au strict nécessaire du rôle connecté :
 * - Notes diverses : chacun ne reçoit que SES notes (elles sont personnelles par conception).
 * - Personnel : seuls Fondateur/Directeur reçoivent les codes d'accès ; les autres reçoivent la
 *   liste avec les codes masqués (sauf le leur).
 * - Messages parents : réservés à la Direction ; un parent ne reçoit que les siens.
 * - Parents : uniquement leurs enfants (fiches, encaissements, prestations).
 */
function filterForSession(data: Record<string, any>, session: SessionPayload): Record<string, any> {
  const out: Record<string, any> = { ...data };
  const ownCode = upperCode(session.code);

  if (Array.isArray(out.students)) {
    out.students = out.students.filter((s: any) => !isLegacyDemoStudent(s));
  }

  if (Array.isArray(out.diverseNotes)) {
    out.diverseNotes = out.diverseNotes.filter((n: any) => upperCode(n?.authorCode) === ownCode);
  }

  // Parent : ses enfants. Élève : sa seule fiche (childIds = lui), aucun message des parents.
  if (session.roleId === 'parent' || session.roleId === 'eleve') {
    const childIds = new Set(session.childIds || []);
    const phones = session.parentPhones || [];
    out.students = (out.students || []).filter((s: any) => childIds.has(s.id));
    out.invoices = (out.invoices || []).filter((inv: any) => childIds.has(inv.studentId));
    out.staffUsers = [];
    out.parentMessages =
      session.roleId === 'parent' ? (out.parentMessages || []).filter((m: any) => parentOwnsMessage(m, phones)) : [];
    for (const key of STUDENT_SCOPED_SERVICE_KEYS) {
      if (out[key] !== undefined) out[key] = filterByStudent(out[key], childIds);
    }
    delete out.deletedStudentIds;
    return out;
  }

  // Codes d'accès : visibles seulement en « Administration & Codes » (Fondateur et Fondateur
  // adjoint). Le code du Fondateur n'est connu que du Fondateur lui-même. Chacun garde le sien.
  if (Array.isArray(out.staffUsers)) out.staffUsers = out.staffUsers.map((u: any) => {
    if (upperCode(u?.authCode) === ownCode) return u;
    const visible = session.roleId === 'fondateur' || (isAdmin(session) && u?.roleId !== 'fondateur');
    return visible ? u : { ...u, authCode: `MASQUE-${String(u?.id || '').slice(0, 8)}` };
  });
  // Messages des parents : postes qui ont la page « Communication Parents ».
  if (!canAccessPage(session.roleId, 'communication')) {
    out.parentMessages = [];
  }
  return out;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const auth = await requireSession(request, searchParams.get('slug'));
    if ('error' in auth) return auth.error;
    const { session, slug } = auth;

    ensureDataFile();
    // Copie de secours en mémoire de CE serveur : celle d'une année passée est jetée (sinon,
    // après « Passer à l'année suivante », elle réafficherait les anciens élèves et reçus).
    const yearEpoch = (await getYearEpoch(slug)) ?? 0;
    if (memoryStore[slug] && (memoryStore[slug].__yearEpoch ?? 0) !== yearEpoch) delete memoryStore[slug];
    let schoolData = memoryStore[slug] ? { ...memoryStore[slug] } : null;

    // Supabase est la source de vérité : on la relit à chaque requête, quel que soit
    // l'état du cache local. Ce cache est propre à chaque instance serverless (Vercel en
    // crée plusieurs en parallèle) — s'y fier seul pouvait figer une instance sur des
    // données partielles ou obsolètes indéfiniment. Le cache local ne sert plus que de
    // filet de secours si l'appel Supabase échoue ou dépasse le délai ci-dessous.
    {
      try {
        const timeoutPromise = new Promise((resolve) =>
          setTimeout(() => resolve([null, null, null, null, null, null, null]), 9000)
        );
        const [sbSchool, sbStudents, sbInvoices, sbStaff, sbServices, sbDiverseNotes, sbParentMessages] = (await Promise.race([
          Promise.all([
            getSchoolFromSupabase(slug),
            getStudentsFromSupabase(slug),
            getInvoicesFromSupabase(slug),
            getStaffUsersFromSupabase(slug),
            getServicesDataFromSupabase(slug),
            getDiverseNotesFromSupabase(slug),
            getParentMessagesFromSupabase(slug),
          ]),
          timeoutPromise,
        ])) as any;

        if (!schoolData) schoolData = {};
        if (sbServices) {
          if (sbServices.boardingSubscriptions) schoolData.boardingSubscriptions = sbServices.boardingSubscriptions;
          if (sbServices.boardingPayments) schoolData.boardingPayments = sbServices.boardingPayments;
          if (sbServices.canteenSubscriptions) schoolData.canteenSubscriptions = sbServices.canteenSubscriptions;
          if (sbServices.canteenPayments) schoolData.canteenPayments = sbServices.canteenPayments;
          if (sbServices.transportSubscriptions) schoolData.transportSubscriptions = sbServices.transportSubscriptions;
          if (sbServices.transportPayments) schoolData.transportPayments = sbServices.transportPayments;
          if (sbServices.installments) schoolData.installments = sbServices.installments;
          if (sbServices.serviceMonthPaymentLog) schoolData.serviceMonthPaymentLog = (sbServices.serviceMonthPaymentLog as any[]).map(({ phone, guardianName, ...rest }: any) => rest); // sans coordonnées du parent
          if (sbServices.canteenWeeklyMenu) schoolData.canteenWeeklyMenu = sbServices.canteenWeeklyMenu;
          if (sbServices.boardingCapacity !== undefined) schoolData.boardingCapacity = sbServices.boardingCapacity;
        }
        if (sbSchool) {
          schoolData.schoolSettings = {
            ...sbSchool,
            logoUrl: sbSchool.logoUrl || schoolData.schoolSettings?.logoUrl || '',
            countryEmblemUrl: sbSchool.countryEmblemUrl || schoolData.schoolSettings?.countryEmblemUrl || '',
            stampUrl: sbSchool.stampUrl || schoolData.schoolSettings?.stampUrl || '',
          };
        }
        if (sbStudents !== null && Array.isArray(sbStudents) && sbStudents.length > 0) {
          schoolData.students = sbStudents;
          // Signale au navigateur que la liste vient bien de la base (et non du cache de secours) :
          // il peut alors écarter les copies locales d'élèves supprimés entre-temps.
          schoolData.studentsFromDatabase = true;
        } else {
          // Lecture vide ou en échec : une seconde tentative (la première peut avoir buté sur un
          // incident passager) avant de renoncer à la liste de la base.
          let retry: any = null;
          if (sbStudents !== null) {
            try {
              retry = await Promise.race([getStudentsFromSupabase(slug), new Promise((r) => setTimeout(() => r(null), 4000))]);
            } catch {}
          }
          if (Array.isArray(retry) && retry.length > 0) {
            schoolData.students = retry;
            schoolData.studentsFromDatabase = true;
          } else {
            schoolData.studentsFromDatabase = false;
            // La liste gardée en mémoire par CE serveur peut être partielle (2 élèves vus lors d'un
            // enregistrement) : elle n'est jamais envoyée comme si c'était la liste de l'école.
            if (Array.isArray(schoolData.students) && schoolData.students.length > 0) delete schoolData.students;
          }
        }
        if (sbInvoices !== null && Array.isArray(sbInvoices) && sbInvoices.length > 0) {
          schoolData.invoices = sbInvoices;
        }
        if (sbDiverseNotes !== null && Array.isArray(sbDiverseNotes)) {
          schoolData.diverseNotes = sbDiverseNotes;
        }
        if (sbParentMessages !== null && Array.isArray(sbParentMessages)) {
          schoolData.parentMessages = sbParentMessages;
        }
        if (!Array.isArray(sbStaff) || sbStaff.length === 0) delete schoolData.staffUsers;
        if (Array.isArray(sbStaff) && sbStaff.length > 0) {
          // Remplacement strict par la liste Supabase (source de vérité), et non fusion : un
          // membre supprimé (deleteStaffUserFromSupabase) était bien retiré de Supabase mais
          // la précédente fusion par union ne faisait qu'AJOUTER/METTRE À JOUR à partir du
          // cache mémoire serveur (memoryStore, propre à chaque instance serverless) sans
          // jamais retirer les entrées absentes de la réponse Supabase fraîche. Un appareil
          // dont l'instance avait encore l'ancien membre en cache continuait donc à le voir
          // indéfiniment, même après sa suppression confirmée sur un autre appareil.
          const oldByCode = new Map<string, any>();
          (schoolData.staffUsers || []).forEach((u: any) => {
            if (u && u.authCode) oldByCode.set(u.authCode.toUpperCase(), u);
          });
          schoolData.staffUsers = sbStaff.map((u: any) => {
            const prev = u.authCode ? oldByCode.get(u.authCode.toUpperCase()) : undefined;
            return prev?.lastLogin ? { ...u, lastLogin: prev.lastLogin } : u;
          });
        }
        schoolData.__yearEpoch = yearEpoch;
        memoryStore[slug] = schoolData;
      } catch (sbErr) {
        console.warn('Erreur chargement Supabase dans /api/sync GET:', sbErr);
      }
    }

    if (!schoolData) schoolData = {};

    // Filtrer les élèves et factures contre les identifiants supprimés — identifiants uniques
    // seulement (jamais un numéro de dossier, qui peut appartenir aujourd'hui à un autre enfant).
    // Élèves restaurés depuis la Corbeille : ils sortent de toutes les listes noires (serveur et
    // navigateurs), sinon ils resteraient cachés partout alors qu'ils sont de retour en base.
    const restoredIds = await getRestoredStudentIds(slug);
    const restoredSet = new Set(restoredIds);
    schoolData.restoredStudentIds = restoredIds;
    const rawDeletedIds: string[] = (schoolData.deletedStudentIds || []).filter(
      (id: unknown) => isStudentTombstoneId(id) && !restoredSet.has(id as string)
    );
    schoolData.deletedStudentIds = rawDeletedIds;
    const delSet = new Set(rawDeletedIds);
    if (delSet.size > 0) {
      if (Array.isArray(schoolData.students)) {
        schoolData.students = schoolData.students.filter(
          (s: any) => !delSet.has(s.id) && !delSet.has(s.studentNumber) && !delSet.has(s.matricule)
        );
      }
      if (Array.isArray(schoolData.invoices)) {
        schoolData.invoices = schoolData.invoices.filter(
          (inv: any) => !delSet.has(inv.id) && !delSet.has(inv.studentId) && !delSet.has(inv.invoiceNumber)
        );
      }
    }

    // Initialisation EPC MANOI : si AUCUN élève n'existe en base de données, n'ajouter les élèves de démo que comme secours
    if (slug === 'epc-manoi' && (!schoolData.students || schoolData.students.length === 0)) {
      const studentMap = new Map<string, any>();
      (schoolData.students || []).forEach((s: any) => {
        const key = s.studentNumber || s.id;
        studentMap.set(key, s);
      });
      for (const offStu of mockStudents) {
        const key = offStu.studentNumber || offStu.id;
        if (!studentMap.has(key) && !delSet.has(offStu.id) && !delSet.has(offStu.studentNumber)) {
          studentMap.set(key, offStu);
        }
      }
      schoolData.students = Array.from(studentMap.values()).sort((a: any, b: any) => {
        const numA = parseInt((a.studentNumber || a.id).replace(/\D/g, ''), 10) || 0;
        const numB = parseInt((b.studentNumber || b.id).replace(/\D/g, ''), 10) || 0;
        return numA - numB;
      });

      const invoiceMap = new Map<string, any>();
      (schoolData.invoices || []).forEach((inv: any) => {
        const key = inv.invoiceNumber || inv.id;
        invoiceMap.set(key, inv);
      });
      for (const offInv of mockInvoices) {
        const key = offInv.invoiceNumber || offInv.id;
        if (!invoiceMap.has(key) && !delSet.has(offInv.id) && !delSet.has(offInv.studentId) && !delSet.has(offInv.invoiceNumber)) {
          invoiceMap.set(key, offInv);
        }
      }
      schoolData.invoices = Array.from(invoiceMap.values()).sort((a: any, b: any) => {
        const numA = parseInt((a.invoiceNumber || a.id).replace(/\D/g, ''), 10) || 0;
        const numB = parseInt((b.invoiceNumber || b.id).replace(/\D/g, ''), 10) || 0;
        return numA - numB;
      });
    }

    const visibleData = filterForSession(schoolData, session);
    // Montants payés par les familles : réservés aux postes qui ont une page financière. Un
    // enseignant ne reçoit ni les reçus ni les soldes des élèves.
    if (session.roleId !== 'parent' && session.roleId !== 'eleve' && !(await sessionCanSeeMoney(session, slug))) {
      if (visibleData.invoices !== undefined) visibleData.invoices = [];
      if (session.roleId === 'enseignant' && Array.isArray(visibleData.students)) {
        visibleData.students = visibleData.students.map((s: any) => stripStudentMoney(s));
      }
    }

    return NextResponse.json(
      {
        success: true,
        slug,
        data: Object.keys(visibleData).length > 0 ? visibleData : null,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}

/**
 * Notes diverses : chaque auteur ne peut remplacer que SES propres notes ; celles des autres
 * auteurs sont relues en base et conservées telles quelles. Renvoie null si la base n'a pas pu
 * être relue (on n'écrit alors rien, pour ne jamais effacer les notes des autres).
 */
async function mergeOwnDiverseNotes(slug: string, session: SessionPayload, incoming: any[]): Promise<any[] | null> {
  const current = await getDiverseNotesFromSupabase(slug);
  if (current === null) return null;
  const ownCode = upperCode(session.code);
  const others = current.filter((n: any) => upperCode(n?.authorCode) !== ownCode);
  const own = incoming
    .filter((n) => n && typeof n === 'object')
    .map((n) => ({ ...n, authorCode: n.authorCode || session.code }))
    .filter((n) => upperCode(n.authorCode) === ownCode);
  return [...others, ...own];
}

/**
 * Messages d'un parent : il peut uniquement AJOUTER de nouveaux messages à son nom (jamais
 * modifier ou supprimer ceux des autres familles, ni les réponses de la Direction).
 */
async function mergeParentNewMessages(slug: string, session: SessionPayload, incoming: any[]): Promise<any[] | null> {
  const current = await getParentMessagesFromSupabase(slug);
  if (current === null) return null;
  const phones = session.parentPhones || [];
  const knownIds = new Set(current.map((m: any) => m?.id));
  const clip = (v: unknown, max: number) => String(v || '').slice(0, max);

  const additions = incoming
    .filter((m) => m && typeof m === 'object' && m.id && !knownIds.has(m.id) && parentOwnsMessage(m, phones))
    .slice(0, 20)
    .map((m) => ({
      id: clip(m.id, 64),
      parentName: clip(m.parentName, 120),
      studentName: clip(m.studentName, 120),
      studentGrade: clip(m.studentGrade, 40),
      parentPhone: clip(m.parentPhone, 40),
      subject: clip(m.subject, 200),
      message: clip(m.message, 5000),
      category: ['absence', 'finance', 'document', 'info'].includes(m.category) ? m.category : 'info',
      timestamp: clip(m.timestamp, 40) || new Date().toISOString(),
      status: 'new',
      unread: true,
    }));

  if (additions.length === 0) return current;

  // La direction est prévenue sur son téléphone (même application fermée) dès qu'un parent écrit.
  try {
    const schoolId = await kvSchoolId(slug);
    if (schoolId) {
      const first = additions[0];
      const more = additions.length > 1 ? ` (+${additions.length - 1} autre${additions.length > 2 ? 's' : ''})` : '';
      const detail = first.subject || String(first.message || '').slice(0, 80);
      sendPushToRoles(
        schoolId,
        ['fondateur', 'fondateur_adjoint', 'directeur', 'secretaire', 'comptable', 'informaticien'],
        {
          title: '💬 Nouveau message d’un parent',
          body: `${first.parentName || 'Un parent'} — ${first.studentName || ''}${first.studentGrade ? ` (${first.studentGrade})` : ''} : ${detail}${more}`,
          url: `/${slug}/admin/communication`,
          tag: `parent-msg-${first.id}`,
        }
      ).catch(() => {});
    }
  } catch {}

  return [...additions, ...current];
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const auth = await requireSession(request, body?.slug || null);
    if ('error' in auth) return auth.error;
    const { session, slug } = auth;
    setRequestActor(session); // auteur des écritures (journal, migration 007)

    const admin = isAdmin(session);
    const canWriteInvoices = hasRole(session, STUDENT_WRITE_ROLES);
    // Fiches élèves : aussi le Secrétaire (réglable dans « Accès par poste » → « Peut modifier »).
    const canWriteStudents = canWriteInvoices || roleCanWrite(session.roleId, await getPageOverrides(slug), session.staffId);
    const canDelete = hasRole(session, DELETE_ROLES);
    const canWriteServices = hasRole(session, SERVICES_WRITE_ROLES);
    // Une demande de modification de la place limite faite par un poste sans ce droit était
    // ignorée EN SILENCE (réponse « succès », rien d'enregistré) : on la refuse franchement.
    if (!canWriteServices && body?.boardingCapacity !== undefined) {
      return NextResponse.json(
        { success: false, error: 'Votre poste ne peut pas modifier la place limite de l’internat.' },
        { status: 403, headers: NO_CACHE_HEADERS }
      );
    }

    // Chaque collection n'est prise en compte que si le rôle connecté a le droit de l'écrire ;
    // les autres sont ignorées (jamais transmises à la base).
    // Les anciens élèves/factures de démonstration encore présents dans certains navigateurs ne
    // doivent jamais revenir en base (ils y avaient créé 15 doublons) : voir lib/data/legacy-ids.ts.
    const students =
      canWriteStudents && Array.isArray(body.students)
        ? body.students.filter((s: any) => !isLegacyDemoStudent(s))
        : undefined;
    const invoices =
      canWriteInvoices && Array.isArray(body.invoices)
        ? body.invoices.filter((inv: any) => !isLegacyDemoInvoice(inv))
        : undefined;
    const deletedStudentIds = canDelete ? body.deletedStudentIds : undefined;
    const restoreStudentIds = canDelete ? body.restoreStudentIds : undefined;
    const schoolSettings = admin && body.schoolSettings ? { ...body.schoolSettings, slug } : undefined;
    // Liste complète du personnel envoyée par un navigateur : plus jamais prise en compte. Chaque
    // création / modification / suppression passe par /api/data, qui vérifie les droits membre
    // par membre (le Directeur ne peut pas toucher au compte du Fondateur).
    const staffUsers = undefined as any[] | undefined;
    const transportSubscriptions = canWriteServices ? body.transportSubscriptions : undefined;
    const transportPayments = canWriteServices ? body.transportPayments : undefined;
    const canteenSubscriptions = canWriteServices ? body.canteenSubscriptions : undefined;
    const canteenPayments = canWriteServices ? body.canteenPayments : undefined;
    const canteenWeeklyMenu = canWriteServices ? body.canteenWeeklyMenu : undefined;
    const boardingSubscriptions = canWriteServices ? body.boardingSubscriptions : undefined;
    const boardingPayments = canWriteServices ? body.boardingPayments : undefined;
    const boardingCapacity = canWriteServices ? body.boardingCapacity : undefined;
    const installments = canWriteServices ? body.installments : undefined;

    let diverseNotes: any[] | undefined;
    if (Array.isArray(body.diverseNotes)) {
      diverseNotes = (await mergeOwnDiverseNotes(slug, session, body.diverseNotes)) ?? undefined;
    }

    let parentMessages: any[] | undefined;
    if (Array.isArray(body.parentMessages)) {
      // Réponses aux parents : Fondateurs et Directeur (page Communication Parents).
      // + Secrétaire, Comptable, Informaticien (page « communication » de leur poste).
      if (admin || session.roleId === 'directeur' || canAccessPage(session.roleId, 'communication')) parentMessages = body.parentMessages;
      else if (session.roleId === 'parent') {
        parentMessages = (await mergeParentNewMessages(slug, session, body.parentMessages)) ?? undefined;
      }
      // Réponse de la Direction nouvelle : le parent est prévenu sur son téléphone (même application fermée).
      if (parentMessages && session.roleId !== 'parent') {
        try {
          const prev = (await getParentMessagesFromSupabase(slug)) || [];
          const prevMap = new Map<string, any>(prev.map((m: any) => [m?.id, m]));
          const replied = parentMessages
            .filter((m: any) => m?.directorReply && String(prevMap.get(m.id)?.directorReply || '') !== String(m.directorReply))
            .slice(0, 10);
          if (replied.length) {
            const schoolId = await kvSchoolId(slug);
            if (schoolId) {
              for (const m of replied) {
                const digits = String(m.parentPhone || '').replace(/\D/g, '');
                if (!digits) continue;
                sendPushToRoles(
                  schoolId,
                  ['parent'],
                  {
                    title: '✉️ Réponse de la Direction',
                    body: `${m.subject ? `« ${String(m.subject).slice(0, 60)} » : ` : ''}${String(m.directorReply).slice(0, 120)}`,
                    url: `/${slug}/admin/messagerie-parent`,
                    tag: `parent-reply-${m.id}`,
                  },
                  { onlyPhones: [digits] }
                ).catch(() => {});
              }
            }
          }
        } catch {}
      }
    }

    const acceptedSomething = [
      students, invoices, deletedStudentIds, restoreStudentIds, schoolSettings, staffUsers,
      transportSubscriptions, transportPayments, canteenSubscriptions, canteenPayments, canteenWeeklyMenu,
      boardingSubscriptions, boardingPayments, boardingCapacity, installments, diverseNotes, parentMessages,
    ].some((v) => v !== undefined);
    if (!acceptedSomething) {
      return jsonError('Aucune donnée autorisée pour votre profil dans cette requête.', 403);
    }

    ensureDataFile();
    // Copie en mémoire d'une année passée : jamais reprise comme base d'une écriture.
    const postEpoch = (await getYearEpoch(slug)) ?? 0;
    if (memoryStore[slug] && (memoryStore[slug].__yearEpoch ?? 0) !== postEpoch) delete memoryStore[slug];
    const currentSchool = memoryStore[slug] || { __yearEpoch: postEpoch };

    const autoBannedIds = ['MAT-2026', 'ID-2026002', '25bcb95a-62d2-47b1-bfa6-6820cb30dd6e'];
    let existingDeleted: string[] = Array.from(
      new Set([...(currentSchool.deletedStudentIds || []), ...autoBannedIds])
    ).filter(isStudentTombstoneId);

    // Soupape de secours explicite : un identifiant tombé une fois dans deletedStudentIds y
    // reste pour toujours (la liste ne fait qu'accumuler), y compris un simple numéro d'élève
    // séquentiel ("ID-016") qui n'est pourtant PAS un identifiant unique permanent — il est
    // réattribué au prochain élève inscrit une fois le précédent supprimé. Un ancien tombstone
    // de test ("stu-016"/"ID-016") est ainsi entré en collision avec un élève réel et légitime
    // inscrit plus tard sous ce même numéro, le faisant disparaître silencieusement de la
    // liste ET provoquant sa suppression réelle dans Supabase à chaque nouvelle synchronisation
    // (le bouton "Actualiser Cloud" renvoie la liste de suppressions locale au serveur).
    if (Array.isArray(restoreStudentIds) && restoreStudentIds.length > 0) {
      const restoreSet = new Set(restoreStudentIds.filter(Boolean));
      existingDeleted = existingDeleted.filter((id) => !restoreSet.has(id));
    }

    // Suppressions : uniquement par identifiant unique, et chaque suppression en base est
    // vérifiée. La liste des échecs est renvoyée au navigateur pour qu'il prévienne l'utilisateur.
    const deletionFailed: string[] = [];
    if (deletedStudentIds && Array.isArray(deletedStudentIds)) {
      const safeNewDeleted = deletedStudentIds.filter(isStudentTombstoneId);
      existingDeleted = Array.from(new Set([...existingDeleted, ...safeNewDeleted]));
      const dbIds = safeNewDeleted.filter((id) => UUID_RE.test(id));
      const results = await Promise.allSettled(dbIds.map((id) => deleteStudentFromSupabase(id, slug)));
      results.forEach((r, i) => {
        if (r.status === 'rejected' || r.value !== true) {
          deletionFailed.push(dbIds[i]);
          console.warn('Suppression Supabase non confirmée pour', dbIds[i], r.status === 'rejected' ? r.reason : '');
        }
      });
    }

    // Si des élèves sont envoyés pour enregistrement, s'assurer qu'aucun d'eux n'est bloqué par existingDeleted
    if (Array.isArray(students)) {
      const activeIds = new Set<string>();
      students.forEach((s: any) => {
        if (s.id) activeIds.add(s.id);
        if (s.studentNumber) activeIds.add(s.studentNumber);
        if (s.matricule) activeIds.add(s.matricule);
      });
      existingDeleted = existingDeleted.filter((id) => !activeIds.has(id));
    }

    const delSet = new Set(existingDeleted);
    let cleanStudents = Array.isArray(students)
      ? students.filter((s: any) => !delSet.has(s.id) && !delSet.has(s.studentNumber) && !delSet.has(s.matricule))
      : undefined;
    let cleanInvoices = Array.isArray(invoices)
      ? invoices.filter((inv: any) => !delSet.has(inv.id) && !delSet.has(inv.studentId) && !delSet.has(inv.invoiceNumber))
      : undefined;

    if (slug === 'epc-manoi') {
      if (cleanStudents !== undefined) {
        const studentMap = new Map<string, any>();
        cleanStudents.forEach((s: any) => studentMap.set(s.studentNumber || s.id, s));
        for (const offStu of mockStudents) {
          const key = offStu.studentNumber || offStu.id;
          if (!studentMap.has(key) && !delSet.has(offStu.id) && !delSet.has(offStu.studentNumber)) {
            studentMap.set(key, offStu);
          }
        }
        cleanStudents = Array.from(studentMap.values()).sort((a: any, b: any) => {
          const numA = parseInt((a.studentNumber || a.id).replace(/\D/g, ''), 10) || 0;
          const numB = parseInt((b.studentNumber || b.id).replace(/\D/g, ''), 10) || 0;
          return numA - numB;
        });
      }

      if (cleanInvoices !== undefined) {
        const invoiceMap = new Map<string, any>();
        cleanInvoices.forEach((inv: any) => invoiceMap.set(inv.invoiceNumber || inv.id, inv));
        for (const offInv of mockInvoices) {
          const key = offInv.invoiceNumber || offInv.id;
          if (!invoiceMap.has(key) && !delSet.has(offInv.id) && !delSet.has(offInv.studentId) && !delSet.has(offInv.invoiceNumber)) {
            invoiceMap.set(key, offInv);
          }
        }
        cleanInvoices = Array.from(invoiceMap.values()).sort((a: any, b: any) => {
          const numA = parseInt((a.invoiceNumber || a.id).replace(/\D/g, ''), 10) || 0;
          const numB = parseInt((b.invoiceNumber || b.id).replace(/\D/g, ''), 10) || 0;
          return numA - numB;
        });
      }
    }

    let mergedSettings = schoolSettings;
    if (schoolSettings) {
      const existingSettings = currentSchool.schoolSettings || {};
      mergedSettings = {
        ...existingSettings,
        ...schoolSettings,
        // Le slug est imposé par la session : un Directeur ne peut jamais écrire sur la fiche
        // d'un autre établissement.
        slug,
        logoUrl: schoolSettings.logoUrl || existingSettings.logoUrl || '',
        countryEmblemUrl: schoolSettings.countryEmblemUrl || existingSettings.countryEmblemUrl || '',
        stampUrl: schoolSettings.stampUrl || existingSettings.stampUrl || '',
      };
    }

    const updatedEntry = {
      ...currentSchool,
      slug,
      updatedAt: new Date().toISOString(),
      deletedStudentIds: existingDeleted,
      ...(cleanStudents !== undefined ? { students: cleanStudents } : {}),
      ...(cleanInvoices !== undefined ? { invoices: cleanInvoices } : {}),
      ...(mergedSettings !== undefined ? { schoolSettings: mergedSettings } : {}),
      ...(staffUsers !== undefined ? { staffUsers } : {}),
      ...(transportSubscriptions !== undefined ? { transportSubscriptions } : {}),
      ...(transportPayments !== undefined ? { transportPayments } : {}),
      ...(canteenSubscriptions !== undefined ? { canteenSubscriptions } : {}),
      ...(canteenPayments !== undefined ? { canteenPayments } : {}),
      ...(canteenWeeklyMenu !== undefined ? { canteenWeeklyMenu } : {}),
      ...(boardingSubscriptions !== undefined ? { boardingSubscriptions } : {}),
      ...(boardingPayments !== undefined ? { boardingPayments } : {}),
      ...(boardingCapacity !== undefined ? { boardingCapacity } : {}),
      ...(diverseNotes !== undefined ? { diverseNotes } : {}),
      ...(parentMessages !== undefined ? { parentMessages } : {}),
    };
    memoryStore[slug] = updatedEntry;

    // Sauvegarde Supabase Cloud — attendue avant de répondre pour garantir la persistance
    // réelle sur toutes les instances serverless (Vercel peut geler la fonction juste après
    // l'envoi de la réponse, ce qui tuait silencieusement les écritures en tâche de fond).
    try {
      const savePromises: Promise<any>[] = [];

      if (mergedSettings) {
        savePromises.push(saveSchoolToSupabase(schoolSettings as any));
      }
      // Élèves PUIS factures : la facture d'un nouvel élève ne peut être rattachée qu'une fois
      // l'élève enregistré.
      const hasStudents = Boolean(cleanStudents && Array.isArray(cleanStudents) && cleanStudents.length > 0);
      const hasInvoices = Boolean(cleanInvoices && Array.isArray(cleanInvoices) && cleanInvoices.length > 0);
      let peopleSaveIndex = -1;
      if (hasStudents || hasInvoices) {
        peopleSaveIndex = savePromises.length;
        savePromises.push(
          (hasStudents ? batchUpsertStudents(cleanStudents!, slug) : Promise.resolve(true)).then(async (studentsOk) => {
            const invoicesOk = hasInvoices ? await batchUpsertInvoices(cleanInvoices!, slug) : true;
            return studentsOk !== false && invoicesOk !== false;
          })
        );
      }
      // N'inclure une clé QUE si cette requête l'a réellement fournie — currentSchool vient d'un
      // cache mémoire par instance serverless (memoryStore), qui peut être vide sur une instance
      // qui vient de démarrer (cold start). S'en servir comme valeur de repli pour une clé
      // absente produisait une fausse valeur "confirmée" ([] ou {}) qui écrasait ensuite, côté
      // saveServicesDataToSupabase, la vraie donnée stockée dans Supabase. En omettant la clé,
      // c'est saveServicesDataToSupabase (qui lit l'état réel Supabase avant de fusionner) qui
      // décide correctement de préserver l'existant.
      const servicesPayload: Record<string, any> = {};
      if (boardingSubscriptions !== undefined) servicesPayload.boardingSubscriptions = boardingSubscriptions;
      if (boardingPayments !== undefined) servicesPayload.boardingPayments = boardingPayments;
      if (canteenSubscriptions !== undefined) servicesPayload.canteenSubscriptions = canteenSubscriptions;
      if (canteenPayments !== undefined) servicesPayload.canteenPayments = canteenPayments;
      if (transportSubscriptions !== undefined) servicesPayload.transportSubscriptions = transportSubscriptions;
      if (transportPayments !== undefined) servicesPayload.transportPayments = transportPayments;
      if (installments !== undefined) servicesPayload.installments = installments;
      if (canteenWeeklyMenu !== undefined) servicesPayload.canteenWeeklyMenu = canteenWeeklyMenu;
      if (boardingCapacity !== undefined) servicesPayload.boardingCapacity = boardingCapacity;
      let servicesSaveIndex = -1;
      if (Object.keys(servicesPayload).length > 0) {
        servicesSaveIndex = savePromises.length;
        savePromises.push(saveServicesDataToSupabase(slug, servicesPayload));
      }

      if (diverseNotes !== undefined) {
        savePromises.push(saveDiverseNotesToSupabase(slug, diverseNotes));
      }
      if (parentMessages !== undefined) {
        savePromises.push(saveParentMessagesToSupabase(slug, parentMessages));
      }

      const results = await Promise.allSettled(savePromises);
      results.forEach((r) => {
        if (r.status === 'rejected') {
          console.warn('Erreur sauvegarde Supabase dans /api/sync POST:', r.reason);
        }
      });
      // saveServicesDataToSupabase ne lève pas d'exception : elle répond false quand la base n'a
      // rien enregistré. Avant, ce cas passait pour un succès → la place limite de l'internat
      // « s'affichait » puis disparaissait à la relecture, sans la moindre alerte.
      // Élèves / reçus : une écriture refusée par la base ne doit plus être annoncée comme réussie
      // (le reçu restait alors « enregistré » à l'écran mais absent de la base).
      if (peopleSaveIndex >= 0) {
        const r = results[peopleSaveIndex];
        if (r.status === 'rejected' || r.value === false) {
          console.error('[SchoolFlow][sync] élèves/reçus NON enregistrés en base', slug);
          return NextResponse.json(
            { success: false, error: 'La base de données n’a pas confirmé l’enregistrement des reçus.' },
            { status: 502, headers: NO_CACHE_HEADERS }
          );
        }
      }
      if (servicesSaveIndex >= 0) {
        const r = results[servicesSaveIndex];
        if (r.status === 'rejected' || r.value === false) {
          console.error('[SchoolFlow][sync] services NON enregistrés en base', slug, Object.keys(servicesPayload));
          return NextResponse.json(
            { success: false, error: 'La base de données n’a pas confirmé l’enregistrement.' },
            { status: 502, headers: NO_CACHE_HEADERS }
          );
        }
      }
    } catch (sbSaveErr) {
      console.warn('Erreur sauvegarde Supabase dans /api/sync POST:', sbSaveErr);
    }

    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      fs.writeFileSync(STORE_FILE, JSON.stringify(memoryStore, null, 2), 'utf-8');
    } catch (fsErr) {
      // Fallback mémoire si fs est en lecture seule
    }

    return NextResponse.json(
      {
        success: deletionFailed.length === 0,
        slug,
        deletionFailed,
        message:
          deletionFailed.length === 0
            ? 'Données synchronisées avec succès'
            : `${deletionFailed.length} suppression(s) non confirmée(s) par la base.`,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (error: any) {
    return NextResponse.json({ success: false, error: error.message }, { status: 500 });
  }
}
