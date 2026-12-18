'use client';
import { currentAcademicYear, activeTermFromDates } from '@/lib/data/school-calendar';

import { Student, Invoice, School } from '@/lib/data/types';
import { mockSchools, mockStudents, mockInvoices, schoolForSlug } from '@/lib/data/mock-data';

// Liste des identifiants protégés (vide pour autoriser la suppression effective de tout élève par l'administrateur)
export const PROTECTED_STUDENT_NUMBERS = new Set<string>();
import {
  saveSchoolToSupabase,
  saveStudentToSupabase,
  saveStudentPhotoToSupabase,
  uploadAvatarToSupabase,
  saveInvoiceToSupabase,
  saveStaffUserToSupabase,
  deleteStaffUserFromSupabase,
  deleteServiceInvoicesFromSupabase,
  applyServiceChanges,
  getDataVersion,
  type ServiceChange,
} from '@/lib/supabase/remote';
import { supabase, isSupabaseConfigured } from '@/lib/supabase/client';
import { splitFullNameNomFirst, formatFullNameNomFirst, cleanDisplayAddress } from '@/lib/utils/formatters';
import { checkPhoneMatchesStudent, areNamesMatching } from '@/lib/utils/auth-matching';
import { isLegacyDemoStudent } from '@/lib/data/legacy-ids';
import { normalizePhone, isStudentTombstoneId, normalizePersonName, studentDisplayName } from '@/lib/data/student-match';
import { reportClientError } from '@/lib/client/error-report';
import { syncClassCatalog } from '@/lib/data/school-structure';
import {
  askDeletionReason,
  buildDeletedRecord,
  saveDeletedRecords,
  flushDeletedRecords,
  type DeletionReason,
} from '@/lib/data/deleted-students';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const normalizeWords = (name: string): string =>
  (name || '').toLowerCase().trim().replace(/[^a-z0-9]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');

const STUDENTS_STORAGE_KEY = 'schoolflow_registered_students_v1';
const INVOICES_STORAGE_KEY = 'schoolflow_registered_invoices_v1';
const SCHOOL_SETTINGS_PREFIX = 'schoolflow_school_settings_v1_';
const DELETED_STUDENTS_STORAGE_KEY = 'schoolflow_deleted_student_ids_v1';
const DELETED_SCHOOLS_KEY = 'schoolflow_deleted_schools_v1';
const SCHOOL_STATUS_PREFIX = 'schoolflow_school_status_v1_';
const STAFF_USERS_STORAGE_KEY = 'schoolflow_staff_users_v2';
const VALIDATED_BULLETINS_KEY = 'schoolflow_validated_class_bulletins_v1';
export const DOCS_STATUS_KEY = 'schoolflow_documents_status_v5';
export const DATA_UPDATED_EVENT = 'schoolflow_data_updated';
if (typeof window !== 'undefined') {
  try {
    localStorage.removeItem('schoolflow_registered_students_v1_college-excellence');
    localStorage.removeItem('schoolflow_registered_invoices_v1_college-excellence');
    localStorage.removeItem('schoolflow_school_settings_v1_college-excellence');
    localStorage.removeItem('schoolflow_staff_users_v2_college-excellence');
  } catch (e) {}
}

export const REALTIME_SYNC_CHANNEL_NAME = 'schoolflow_realtime_sync_v2';

// ════════════════════════════════════════════════════════════════
// MOTEUR DE SYNCHRONISATION EN TEMPS RÉEL PARALLÈLE (MULTI-INTERFACES & MULTI-APPAREILS)
// ════════════════════════════════════════════════════════════════

export const CLIENT_INSTANCE_ID =
  typeof window !== 'undefined'
    ? (window as any).__SF_CLIENT_ID ||
      ((window as any).__SF_CLIENT_ID =
        'sf_cli_' + Math.random().toString(36).slice(2, 9) + '_' + Date.now())
    : 'sf_server';

let syncBroadcastChannel: BroadcastChannel | null = null;
if (typeof window !== 'undefined' && typeof BroadcastChannel !== 'undefined') {
  try {
    syncBroadcastChannel = new BroadcastChannel(REALTIME_SYNC_CHANNEL_NAME);
    syncBroadcastChannel.onmessage = (event) => {
      // Propagation locale immédiate dans cet onglet sans boucle infinie
      if (event.data?.senderId !== CLIENT_INSTANCE_ID) {
        window.dispatchEvent(
          new CustomEvent(DATA_UPDATED_EVENT, {
            detail: { ...(event.data || {}), isCrossTabSync: true },
          })
        );
      }
    };
  } catch (e) {
    console.warn('BroadcastChannel sync init warning:', e);
  }

  // Écoute des événements de stockage natifs pour synchronisation cross-tabs
  window.addEventListener('storage', (event) => {
    if (event.key && event.key.startsWith('schoolflow_')) {
      window.dispatchEvent(
        new CustomEvent(DATA_UPDATED_EVENT, {
          detail: { key: event.key, isStorageEvent: true },
        })
      );
    }
  });
}

/**
 * Applique un message reçu d'un AUTRE appareil via le canal Supabase Realtime.
 * Ce canal est joignable par quiconque connaît la clé publique : son contenu n'est donc jamais
 * considéré comme fiable. Il ne sert plus que de signal « des données ont changé », suivi d'une
 * relecture authentifiée via /api/sync (qui, elle, vérifie la session et le rôle). Seule
 * exception : l'ouverture/fermeture du portail des notes, qui n'est pas encore stockée côté
 * serveur et ne contient aucune donnée personnelle.
 */
function handleRemoteIncomingPayload(payload: any, cleanSlug: string): void {
  if (!payload || typeof window === 'undefined') return;

  if (payload.action === 'grades_portal_updated' && payload.portalStatus && typeof payload.portalStatus === 'object') {
    try {
      const portalJson = JSON.stringify(payload.portalStatus);
      localStorage.setItem(`${GRADES_PORTAL_KEY}_${cleanSlug}`, portalJson);
      localStorage.setItem(GRADES_PORTAL_KEY, portalJson);
      window.dispatchEvent(
        new CustomEvent(DATA_UPDATED_EVENT, {
          detail: { action: 'grades_portal_updated', portalStatus: payload.portalStatus, isRemoteSync: true },
        })
      );
    } catch (e) {}
    return;
  }

  // Le Fondateur vient d'ouvrir / fermer les chiffres au Comptable : simple signal, l'état réel
  // est relu au serveur (lib/client/figures-privacy.ts).
  if (payload.action === 'figures_policy_changed') {
    window.dispatchEvent(new Event('schoolflow-figures-policy-changed'));
    return;
  }

  // Laisser à l'auteur le temps de terminer son enregistrement avant de relire le serveur.
  setTimeout(() => syncSchoolDataWithServer(cleanSlug, true), 1500);
}

let activeSupabaseChannel: any = null;

/**
 * Canal temps réel multi-appareils (Supabase Realtime). L'ancien canal secondaire ntfy.sh a été
 * supprimé : c'était un service public où le contenu complet de chaque modification (élèves,
 * paiements, liste du personnel AVEC les codes d'accès) était lisible — et falsifiable — par
 * quiconque devinait le nom du sujet (schoolflow_sync_<slug>_v4).
 */
export function startUniversalRealtimeSync(slug: string = 'epc-manoi'): void {
  if (typeof window === 'undefined') return;
  const cleanSlug = (!slug || slug === 'college-excellence') ? 'epc-manoi' : slug;

  if (isSupabaseConfigured && !activeSupabaseChannel) {
    try {
      const channelSlug = cleanSlug.replace(/[^a-zA-Z0-9_-]/g, '_');
      activeSupabaseChannel = supabase
        .channel(`sf_realtime_${channelSlug}`)
        .on('broadcast', { event: 'live_update' }, ({ payload }) => {
          if (!payload || payload.senderId === CLIENT_INSTANCE_ID) return;
          handleRemoteIncomingPayload(payload, cleanSlug);
        })
        .subscribe();
    } catch (err) {
      console.warn('Supabase realtime channel notice:', err);
    }
  }
}

/**
 * Diffuse instantanément un événement de mise à jour à l'interface active et à TOUTES les autres fenêtres ouvertes en direct.
 */
export function broadcastLiveUpdate(detail: Record<string, any> = {}): void {
  if (typeof window === 'undefined') return;

  const enrichedDetail = {
    ...detail,
    senderId: CLIENT_INSTANCE_ID,
    timestamp: Date.now(),
  };

  // 1. Dispatch local immédiat
  window.dispatchEvent(
    new CustomEvent(DATA_UPDATED_EVENT, {
      detail: enrichedDetail,
    })
  );

  // 2. Diffusion instantanée cross-onglets et cross-fenêtres du même navigateur
  if (syncBroadcastChannel) {
    try {
      syncBroadcastChannel.postMessage(enrichedDetail);
    } catch (e) {
      console.warn('Erreur broadcast message:', e);
    }
  }

  // 3. Signal aux autres appareils : l'action seule, sans aucune donnée. "server_hydrated" n'est
  // pas relayé (c'est déjà le résultat d'une relecture serveur ; le relayer ferait rebondir les
  // relectures d'un appareil à l'autre).
  if (!detail.isRemoteSync && activeSupabaseChannel && detail.action !== 'server_hydrated') {
    try {
      activeSupabaseChannel.send({
        type: 'broadcast',
        event: 'live_update',
        payload: {
          action: detail.action || 'data_changed',
          senderId: CLIENT_INSTANCE_ID,
          timestamp: enrichedDetail.timestamp,
          ...(detail.action === 'grades_portal_updated' && detail.portalStatus ? { portalStatus: detail.portalStatus } : {}),
        },
      });
    } catch (e) {}
  }
}

/**
 * Récupère les IDs supprimés par l'administrateur
 */
export function getDeletedStudentIds(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    const raw = localStorage.getItem(DELETED_STUDENTS_STORAGE_KEY);
    const parsed: string[] = raw ? JSON.parse(raw) : [];
    // Les anciennes listes contiennent aussi des numéros de dossier (« ID-059 ») : ils sont
    // ignorés, car ils cachaient l'élève qui porte aujourd'hui ce numéro.
    return new Set(parsed.filter(isStudentTombstoneId));
  } catch (error) {
    return new Set();
  }
}

/**
 * Photographie de la liste des élèves telle que la BASE la contient, prise à chaque lecture
 * complète de la base. Toutes les pages s'alignent sur elle : un élève absent de la base n'est
 * affiché nulle part, sauf une inscription toute récente pas encore confirmée.
 */
const DB_SNAPSHOT_PREFIX = 'schoolflow_db_students_snapshot_v1_';
/** Numéros de reçus déjà vus dans la base (pour ne jamais recréer un reçu supprimé). */
const DB_INVOICE_NUMBERS_PREFIX = 'schoolflow_db_invoice_numbers_v1_';
// Une inscription faite hors connexion est envoyée dès le retour du réseau ; au-delà de 24 h sans
// jamais avoir été enregistrée, une copie provisoire est un reste (même règle côté serveur).
const STALE_PROVISIONAL_MS = 24 * 60 * 60 * 1000;

interface DbSnapshot {
  at: number;
  ids: Set<string>;
  numbers: Set<string>;
  /** « nom normalisé | classe » des élèves de la base. */
  people: Set<string>;
  /** Numéro actuel de chaque élève dans la base (après renumérotation). */
  numberById: Map<string, string>;
}

const personKey = (s: Pick<Student, 'fullName' | 'lastName' | 'firstName' | 'grade'>): string => {
  const name = normalizePersonName(studentDisplayName(s));
  return name ? `${name}|${(s.grade || '').trim().toLowerCase()}` : '';
};

/** Enregistre la photographie ; renvoie true si la liste des élèves de la base a changé. */
export function rememberDatabaseStudents(slug: string, dbStudents: Student[]): boolean {
  if (typeof window === 'undefined' || !Array.isArray(dbStudents) || dbStudents.length === 0) return false;
  try {
    const ids = dbStudents.map((s) => s && s.id).filter(Boolean).sort();
    const previous = readDatabaseSnapshot(slug);
    const changed = !previous || previous.ids.size !== ids.length || ids.some((id) => !previous.ids.has(id));
    localStorage.setItem(
      `${DB_SNAPSHOT_PREFIX}${slug}`,
      JSON.stringify({
        at: Date.now(),
        ids,
        numbers: dbStudents.map((s) => s && s.studentNumber).filter(Boolean),
        people: dbStudents.map((s) => (s ? personKey(s) : '')).filter(Boolean),
        numberById: Object.fromEntries(
          dbStudents.filter((s) => s && s.id && s.studentNumber).map((s) => [s.id, s.studentNumber])
        ),
      })
    );
    return changed;
  } catch (e) {
    return false;
  }
}

function readDatabaseSnapshot(slug: string): DbSnapshot | null {
  try {
    const raw = localStorage.getItem(`${DB_SNAPSHOT_PREFIX}${slug}`);
    if (!raw) return null;
    const p = JSON.parse(raw);
    if (!p || !Array.isArray(p.ids) || p.ids.length === 0) return null;
    return {
      at: Number(p.at) || 0,
      ids: new Set(p.ids),
      numbers: new Set(p.numbers || []),
      people: new Set(p.people || []),
      numberById: new Map(Object.entries(p.numberById && typeof p.numberById === 'object' ? p.numberById : {}) as [string, string][]),
    };
  } catch (e) {
    return null;
  }
}

/**
 * Un élève s'affiche s'il est dans la base, ou s'il s'agit d'une inscription pas encore
 * enregistrée (identifiant provisoire, numéro inconnu de la base, moins de 3 jours), ou d'une fiche
 * arrivée en base depuis la dernière lecture. Tout le reste (copies d'élèves supprimés, fiches
 * reconstituées depuis de vieilles factures) est écarté : c'était l'écart 216 (Vue d'ensemble) /
 * 211 (base et tableau de bord).
 */
function isInDatabaseOrPending(s: Student, snap: DbSnapshot): boolean {
  if (s.id && snap.ids.has(s.id)) return true;
  const t = s.updatedAt ? new Date(s.updatedAt).getTime() : 0;
  if (!t) return false;
  const provisional = !(s.id && UUID_PATTERN.test(s.id));
  if (provisional) {
    if (s.studentNumber && snap.numbers.has(s.studentNumber)) return false; // copie d'un élève déjà en base
    // Copie provisoire du même enfant (même nom ET même classe) déjà enregistré en base sous son
    // identifiant définitif : c'est un doublon local (ex : fiche créée depuis l'Internat). Une vraie
    // nouvelle inscription homonyme réapparaît dès que la base lui a donné son identifiant.
    const pk = personKey(s);
    if (pk && snap.people.has(pk)) return false;
    return t >= Date.now() - STALE_PROVISIONAL_MS;
  }
  // Identifiant définitif absent de la photographie : seulement s'il est apparu APRÈS elle.
  return t > snap.at;
}

/** Reçu d'internat, de cantine ou de transport (par opposition au reçu de scolarité). */
export function isServiceInvoice(inv: Invoice): boolean {
  const fee = (inv?.feeType || '').toLowerCase();
  const num = (inv?.invoiceNumber || '').toUpperCase();
  const id = (inv?.id || '').toUpperCase();
  return (
    fee.includes('internat') ||
    fee.includes('cantine') ||
    fee.includes('transport') ||
    /^(QUI-INT-|QUI-CAN-|QUI-TRA-|QUI-TRP-|CAN-|TRP-)/.test(num) ||
    /^INV-(BOARDING|CANTEEN|TRANSPORT)-/.test(id)
  );
}

let lastSaveAlertAt = 0;
/** Prévient l'utilisateur qu'un enregistrement n'a pas été confirmé par la base (1 fois / 10 s). */
export function notifySaveFailure(what: string, reason = ''): void {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  if (now - lastSaveAlertAt < 10000) return;
  lastSaveAlertAt = now;
  window.alert(
    `Attention : ${what} n'a pas pu être enregistrée sur le serveur (${reason || 'connexion ou droits insuffisants'}). ` +
      'La modification risque de ne pas être visible sur les autres postes : vérifiez la connexion puis recommencez.'
  );
}

/* --------------------------------------------------------------------------
   PANIER D'ATTENTE DES FICHES ÉLÈVES (versements, scolarité, identité)
   --------------------------------------------------------------------------
   Toute modification d'un élève déjà en base est d'abord placée ici, puis envoyée. Elle n'en sort
   que lorsque la base l'a CONFIRMÉE. Tant qu'elle y est, cet appareil l'affiche ; sinon c'est
   TOUJOURS la version de la base qui s'affiche, sur tous les appareils (avant, une copie locale
   « plus récente » restait affichée sur un téléphone alors que la base ne l'avait jamais reçue,
   et les autres écrans ne la voyaient jamais). Une saisie faite sans réseau est renvoyée
   automatiquement à chaque synchronisation. */

const PENDING_STUDENT_PREFIX = 'schoolflow_pending_student_saves_v1_';
/** Début de la panne d'enregistrement du 04/11 (soir) : les saisies faites depuis sont récupérées. */
const SAVE_OUTAGE_START = Date.parse('2026-11-04T20:00:00Z');
const MAX_PENDING_TRIES = 40;

interface PendingStudentSave {
  student: Student;
  invoice?: Invoice | null;
  identityOnly: boolean;
  /** Versements (montants v1..v5) affichés quand la fiche a été ouverte : contrôlés par la base. */
  expected: number[] | null;
  at: number;
  tries: number;
}

export type StudentSaveResult = 'ok' | 'conflict' | 'pending';

const versementAmounts = (inst: any): number[] =>
  [1, 2, 3, 4, 5].map((i) => Number(inst?.[`versement${i}`]?.amount) || 0);
const sumOf = (a: number[]) => a.reduce((s, v) => s + v, 0);

function readPendingSaves(slug: string): Record<string, PendingStudentSave> {
  try {
    const raw = localStorage.getItem(`${PENDING_STUDENT_PREFIX}${slug}`);
    const obj = raw ? JSON.parse(raw) : {};
    return obj && typeof obj === 'object' ? obj : {};
  } catch (e) {
    return {};
  }
}

function writePendingSaves(slug: string, map: Record<string, PendingStudentSave>): void {
  try {
    const key = `${PENDING_STUDENT_PREFIX}${slug}`;
    if (Object.keys(map).length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(map));
  } catch (e) {}
}

function setPendingSave(slug: string, id: string, entry: PendingStudentSave | null): void {
  const map = readPendingSaves(slug);
  if (entry) map[id] = entry;
  else delete map[id];
  writePendingSaves(slug, map);
}

/** Reçu de scolarité d'un élève dans la copie de cet appareil (jamais un reçu de service). */
function findLocalTuitionInvoice(slug: string, studentId: string): Invoice | null {
  try {
    const list: Invoice[] = JSON.parse(localStorage.getItem(`${INVOICES_STORAGE_KEY}_${slug}`) || '[]');
    return list.find((inv) => inv && inv.studentId === studentId && !isServiceInvoice(inv)) || null;
  } catch (e) {
    return null;
  }
}

/** Cet appareil a-t-il une modification de cet élève pas encore confirmée par la base ? */
export function hasPendingStudentSave(slug: string, id: string): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(readPendingSaves(slug)[id]);
}

/** Nombre de fiches de cet appareil pas encore confirmées par la base. */
export function countPendingStudentSaves(slug: string): number {
  if (typeof window === 'undefined') return 0;
  return Object.keys(readPendingSaves(slug)).length;
}

let lastConflictAlertAt = 0;
function notifyVersementConflict(name: string): void {
  if (typeof window === 'undefined') return;
  const now = Date.now();
  if (now - lastConflictAlertAt < 5000) return;
  lastConflictAlertAt = now;
  window.alert(
    `Attention : la fiche de ${name} n'a PAS été enregistrée, car ses versements en base sont différents de ceux ` +
      `affichés sur cet écran (versement saisi sur un autre appareil). L'écran va se mettre à jour : rouvrez la fiche ` +
      `pour voir les vrais versements, puis refaites la saisie si nécessaire.`
  );
}

/** Envoie une fiche du panier. Ne la retire du panier que si la base a répondu (oui ou conflit). */
async function sendPendingStudentSave(slug: string, id: string, entry: PendingStudentSave): Promise<StudentSaveResult> {
  let res: boolean | 'conflict' = false;
  try {
    res = await saveStudentToSupabase(entry.student, slug, entry.identityOnly, entry.identityOnly ? null : entry.expected);
  } catch (e) {
    res = false;
  }
  // La fiche a pu être modifiée de nouveau pendant l'envoi : ne retirer que CETTE version.
  const stillSame = () => readPendingSaves(slug)[id]?.at === entry.at;
  if (res === 'conflict') {
    if (stillSame()) setPendingSave(slug, id, null);
    notifyVersementConflict(entry.student.fullName || 'cet élève');
    syncSchoolDataWithServer(slug, true);
    return 'conflict';
  }
  if (res === true) {
    if (entry.invoice) {
      try {
        await saveInvoiceToSupabase(entry.invoice, slug);
      } catch (e) {}
    }
    if (stillSame()) setPendingSave(slug, id, null);
    return 'ok';
  }
  if (stillSame()) {
    const tries = (entry.tries || 0) + 1;
    if (tries >= MAX_PENDING_TRIES) {
      setPendingSave(slug, id, null);
      notifySaveFailure(`la fiche de ${entry.student.fullName}`);
    } else {
      setPendingSave(slug, id, { ...entry, tries });
    }
  }
  return 'pending';
}

/** Place la modification d'un élève dans le panier et l'envoie aussitôt. */
function queueStudentSave(
  slug: string,
  student: Student,
  invoice: Invoice | null | undefined,
  identityOnly: boolean,
  expected: number[] | null
): Promise<StudentSaveResult> {
  const prev = readPendingSaves(slug)[student.id];
  const entry: PendingStudentSave = {
    student,
    invoice: invoice || null,
    // Une modification d'identité qui suit une saisie de versements encore en attente garde le
    // contrôle complet de cette saisie (sinon les versements en attente seraient perdus).
    identityOnly: identityOnly && (!prev || prev.identityOnly),
    // Fiche déjà en attente : la base n'a pas encore reçu la saisie précédente, la référence à
    // contrôler reste donc celle de la base au moment de cette première saisie.
    expected: prev && !prev.identityOnly ? prev.expected : expected,
    at: Date.now(),
    tries: 0,
  };
  if (identityOnly && prev && !prev.identityOnly) {
    entry.student = { ...student, installments: student.installments || prev.student.installments };
  }
  setPendingSave(slug, student.id, entry);
  return sendPendingStudentSave(slug, student.id, entry);
}

let retryingPending = false;
/** Renvoie les fiches en attente (appelé à chaque synchronisation). */
export async function retryPendingStudentSaves(slug: string): Promise<void> {
  if (typeof window === 'undefined' || retryingPending) return;
  const map = readPendingSaves(slug);
  const ids = Object.keys(map);
  if (ids.length === 0) return;
  retryingPending = true;
  let sentAny = false;
  try {
    for (const id of ids) {
      const entry = readPendingSaves(slug)[id];
      if (!entry) continue;
      const r = await sendPendingStudentSave(slug, id, entry);
      if (r === 'ok') sentAny = true;
      if (r === 'pending') break; // toujours pas de réseau : on réessaiera plus tard
    }
  } finally {
    retryingPending = false;
  }
  if (sentAny) broadcastLiveUpdate({ action: 'server_hydrated', slug });
}

/* --------------------------------------------------------------------------
   Services (internat / cantine / transport) : enregistrement LIGNE PAR LIGNE
   --------------------------------------------------------------------------
   Les pages construisent toujours la liste complète des abonnements et des mois payés. Au lieu
   de l'envoyer telle quelle (elle écrasait le travail des autres postes), on la compare à l'état
   de référence — la dernière version reçue de la base ou enregistrée ici — et on n'envoie que
   la différence : « abonner tel élève », « cocher / décocher tel mois », « retirer tel élève ». */

type ServiceName = 'internat' | 'cantine' | 'transport';
const SERVICE_MONTH_NAMES = ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février', 'Mars', 'Avril', 'Mai'];
const SERVICE_DATA_KEYS: Record<ServiceName, { subs: string; pay: string }> = {
  internat: { subs: 'boardingSubscriptions', pay: 'boardingPayments' },
  cantine: { subs: 'canteenSubscriptions', pay: 'canteenPayments' },
  transport: { subs: 'transportSubscriptions', pay: 'transportPayments' },
};
const SERVICE_BASELINE_PREFIX = 'schoolflow_service_baseline_v1_';
// Envois Internat / Cantine / Transport en cours : tant qu'il y en a, la synchronisation
// n'écrase pas les écrans avec une réponse de la base qui n'en tient pas compte.
let serviceWritesInFlight = 0;
let lastServiceWriteAt = 0;

function readServiceBaseline(slug: string): Record<string, any> | null {
  try {
    const raw = localStorage.getItem(`${SERVICE_BASELINE_PREFIX}${slug}`);
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

/** Retient l'état de référence des services (appelé à chaque lecture de la base et après chaque enregistrement). */
export function rememberServiceBaseline(slug: string, data: Record<string, any>): void {
  if (typeof window === 'undefined' || !data) return;
  try {
    const current = readServiceBaseline(slug) || {};
    const next = { ...current };
    for (const k of Object.values(SERVICE_DATA_KEYS).flatMap((v) => [v.subs, v.pay])) {
      if (data[k] !== undefined && data[k] !== null) next[k] = data[k];
    }
    localStorage.setItem(`${SERVICE_BASELINE_PREFIX}${slug}`, JSON.stringify(next));
  } catch (e) {}
}

/** Abonnements sous forme « clé élève -> détails » (l'internat est un tableau, les autres un dictionnaire). */
function serviceSubsToMap(service: ServiceName, subs: any): Record<string, any> {
  if (service === 'internat') {
    const map: Record<string, any> = {};
    (Array.isArray(subs) ? subs : []).forEach((s: any) => {
      if (s && s.studentId) map[s.studentId] = s;
    });
    return map;
  }
  return subs && typeof subs === 'object' && !Array.isArray(subs) ? subs : {};
}

function subscriptionChange(service: ServiceName, key: string, v: any): ServiceChange {
  if (service === 'internat') {
    const details: Record<string, unknown> = {};
    for (const f of ['pavilion', 'roomNumber', 'paymentDate', 'parentContact']) if (v?.[f]) details[f] = v[f];
    return { service, studentKey: key, action: 'subscribe', monthlyRate: Number(v?.monthlyRate) || 0, discount: 0, details };
  }
  const { rate, discount, studentName, ...details } = v || {};
  void studentName;
  return { service, studentKey: key, action: 'subscribe', monthlyRate: Number(rate) || 0, discount: Number(discount) || 0, details };
}

/** Détail des règlements : élève -> mois -> { date saisie, montant, moyen de paiement, reçu }. */
export type ServicePaymentMeta = Record<string, Record<string, { date: string; amount: number; method: string; receipt?: string }>>;

function computeServiceChanges(service: ServiceName, prevSubs: any, nextSubs: any, prevPay: any, nextPay: any, meta?: ServicePaymentMeta): ServiceChange[] {
  const changes: ServiceChange[] = [];
  const before = serviceSubsToMap(service, prevSubs);
  const after = serviceSubsToMap(service, nextSubs);
  for (const key of Object.keys(after)) {
    if (!before[key] || JSON.stringify(before[key]) !== JSON.stringify(after[key])) {
      changes.push(subscriptionChange(service, key, after[key]));
    }
  }
  const pb = prevPay && typeof prevPay === 'object' ? prevPay : {};
  const pa = nextPay && typeof nextPay === 'object' ? nextPay : {};
  for (const key of Array.from(new Set([...Object.keys(pb), ...Object.keys(pa)]))) {
    for (const month of SERVICE_MONTH_NAMES) {
      const was = Boolean(pb[key]?.[month]);
      const now = Boolean(pa[key]?.[month]);
      // Un mois déjà réglé dont la date (ou le montant, le mode) est modifié : on renvoie quand même
      // la ligne, sinon la correction de date ne partait jamais vers la base.
      const dateEdited = now && was && Boolean(meta?.[key]?.[month]);
      if (was !== now || dateEdited) {
        const change: ServiceChange = { service, studentKey: key, action: 'setMonth', month, paid: now };
        const d = meta?.[key]?.[month];
        if (now && d) {
          change.paymentDate = d.date;
          change.amount = d.amount;
          change.paymentMethod = d.method;
          change.receiptNumber = d.receipt;
        }
        changes.push(change);
      }
    }
  }
  for (const key of Object.keys(before)) {
    if (!after[key]) changes.push({ service, studentKey: key, action: 'unsubscribe' });
  }
  return changes;
}

/**
 * Enregistre en base uniquement ce qui a changé pour un service, puis met à jour l'état de
 * référence. Avant la migration 004, le serveur répond « legacy » et l'ancien envoi s'applique.
 */
function saveServiceDiff(slug: string, service: ServiceName, nextSubs: any, nextPay: any, label: string, meta?: ServicePaymentMeta): void {
  const keys = SERVICE_DATA_KEYS[service];
  let prevSubs: any;
  let prevPay: any;
  const baseline = readServiceBaseline(slug);
  if (baseline && baseline[keys.subs] !== undefined && baseline[keys.pay] !== undefined) {
    prevSubs = baseline[keys.subs];
    prevPay = baseline[keys.pay];
  } else {
    // Pas encore d'état de référence (toute première utilisation) : on part du serveur.
    prevSubs = service === 'internat' ? [] : {};
    prevPay = {};
  }
  const changes = computeServiceChanges(service, prevSubs, nextSubs, prevPay, nextPay, meta);

  // GARDE-FOU : un clic ne retire jamais qu'un élève. Si la liste de l'écran fait disparaître
  // plusieurs élèves d'un coup, elle est incomplète ou périmée : on n'envoie RIEN, on garde
  // l'état de référence et on recharge la vraie liste depuis la base.
  const removedStudents = new Set(
    changes.filter((c) => c.action === 'unsubscribe' || (c.action === 'setMonth' && !c.paid)).map((c) => c.studentKey)
  );
  if (removedStudents.size > 2) {
    console.error(`${label} bloquée : ${removedStudents.size} élèves auraient été retirés en un seul clic`);
    try {
      window.alert(
        `Par sécurité, ${label} n'a pas été enregistrée : l'écran allait retirer ${removedStudents.size} élèves en une seule fois.\n\nLa liste va être rechargée depuis la base. Recommencez ensuite votre opération.`
      );
    } catch (e) {}
    syncSchoolDataWithServer(slug, true);
    return;
  }

  rememberServiceBaseline(slug, { [keys.subs]: nextSubs, [keys.pay]: nextPay });
  if (changes.length === 0) return;
  serviceWritesInFlight++;
  lastServiceWriteAt = Date.now();
  applyServiceChanges(changes, slug)
    .then((res) => {
      if (res.legacy) return;
      if (res.refused) {
        syncSchoolDataWithServer(slug, true);
        notifySaveFailure(label);
        return;
      }
      if (!res.ok) notifySaveFailure(label);
      if (res.skipped.length > 0) console.warn(`${label} : élève(s) introuvable(s) dans la base`, res.skipped);
    })
    .catch(() => notifySaveFailure(label))
    .finally(() => {
      serviceWritesInFlight = Math.max(0, serviceWritesInFlight - 1);
      lastServiceWriteAt = Date.now();
      // Relecture de la base une fois l'envoi terminé : l'écran montre ce qui est vraiment enregistré.
      if (serviceWritesInFlight === 0) setTimeout(() => syncSchoolDataWithServer(slug, true), 1500);
    });
}

const SERVICE_LOCAL_PATTERNS: Record<'internat' | 'cantine' | 'transport', { word: string; prefixes: string[] }> = {
  internat: { word: 'internat', prefixes: ['QUI-INT-', 'INV-BOARDING-'] },
  cantine: { word: 'cantine', prefixes: ['QUI-CAN-', 'CAN-', 'INV-CANTEEN-'] },
  transport: { word: 'transport', prefixes: ['QUI-TRA-', 'QUI-TRP-', 'TRP-', 'INV-TRANSPORT-'] },
};

/**
 * Supprime les reçus d'un service (internat / cantine / transport) d'un élève : dans ce navigateur
 * puis en base, et attend la confirmation. Le reçu de SCOLARITÉ de l'élève n'est jamais touché
 * (avant, l'écran effaçait localement tous les reçus de l'élève, et le vrai reçu de service
 * restait en base). Renvoie false si la base n'a pas confirmé.
 */
export async function deleteServiceReceipts(
  student: { id: string; studentNumber?: string },
  kind: 'internat' | 'cantine' | 'transport',
  schoolSlug: string
): Promise<boolean> {
  if (typeof window === 'undefined' || !student?.id) return false;
  const { word, prefixes } = SERVICE_LOCAL_PATTERNS[kind];
  const isServiceReceipt = (inv: Invoice) =>
    inv &&
    (inv.studentId === student.id || (!!student.studentNumber && inv.studentId === student.studentNumber)) &&
    ((inv.feeType || '').toLowerCase().includes(word) ||
      prefixes.some((p) => (inv.invoiceNumber || '').toUpperCase().startsWith(p) || (inv.id || '').toUpperCase().startsWith(p)));

  const keys = [`${INVOICES_STORAGE_KEY}_${schoolSlug}`];
  if (schoolSlug === 'epc-manoi') keys.push(INVOICES_STORAGE_KEY);
  for (const key of keys) {
    try {
      const list: Invoice[] = JSON.parse(localStorage.getItem(key) || '[]');
      localStorage.setItem(key, JSON.stringify(list.filter((inv) => !isServiceReceipt(inv))));
    } catch (e) {}
  }
  window.dispatchEvent(new CustomEvent(DATA_UPDATED_EVENT, { detail: { action: `${kind}_receipts_deleted` } }));

  // Élève sans fiche en base (identifiant provisoire) : rien à supprimer côté serveur.
  if (!UUID_PATTERN.test(student.id)) return true;
  const removed = await deleteServiceInvoicesFromSupabase(student.id, kind, schoolSlug);
  if (removed < 0) {
    window.alert(
      "La suppression du reçu n'a pas pu être confirmée par le serveur (connexion ou droits insuffisants). " +
        'Il réapparaîtra à la prochaine actualisation : vérifiez la connexion puis recommencez.'
    );
    return false;
  }
  return true;
}

/** Fiches (et reçus) de cet appareil visées par une suppression, pour le motif et l'historique. */
function localDeletionTargets(idsToDelete: string[], slug: string): { targets: Student[]; invoices: Invoice[] } {
  const ids = new Set((idsToDelete || []).filter(Boolean));
  const read = <T,>(key: string): T[] => {
    try {
      const v = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(v) ? v : [];
    } catch (e) {
      return [];
    }
  };
  const byId = new Map<string, Student>();
  [...read<Student>(`${STUDENTS_STORAGE_KEY}_${slug}`), ...read<Student>(STUDENTS_STORAGE_KEY)].forEach((s) => {
    if (s && s.id && ids.has(s.id) && !byId.has(s.id)) byId.set(s.id, s);
  });
  const invoices = [...read<Invoice>(`${INVOICES_STORAGE_KEY}_${slug}`), ...read<Invoice>(INVOICES_STORAGE_KEY)];
  return { targets: Array.from(byId.values()), invoices };
}

/**
 * Demande à l'utilisateur POURQUOI il supprime (parents, transfert, impayés…). À appeler avant de
 * toucher à quoi que ce soit : null = annulé, rien ne doit être supprimé.
 */
export async function requestDeletionReason(idsToDelete: string[], schoolSlug?: string): Promise<DeletionReason | null> {
  if (typeof window === 'undefined') return null;
  const { targets } = localDeletionTargets(idsToDelete, schoolSlug || 'epc-manoi');
  const names = targets.map((s) => s.fullName || `${s.lastName || ''} ${s.firstName || ''}`.trim()).filter(Boolean);
  return askDeletionReason(names.length ? names : ['cet élève']);
}

/**
 * Supprime un ou plusieurs élèves de manière centralisée et définitive de toutes les pages.
 * Le motif (donné par l'appelant, sinon demandé ici) et la fiche de l'élève sont gardés dans la
 * page « Élèves supprimés » avant toute suppression.
 */
export async function deleteLiveStudents(
  idsToDelete: string[],
  schoolSlug?: string,
  opts: { reason?: DeletionReason | null } = {}
): Promise<boolean> {
  if (typeof window === 'undefined' || !idsToDelete || idsToDelete.length === 0) return false;
  const slug = schoolSlug || 'epc-manoi';
  const { targets, invoices } = localDeletionTargets(idsToDelete, slug);
  if (targets.length > 0) {
    const reason = opts.reason ?? (await requestDeletionReason(idsToDelete, slug));
    if (!reason) return false; // annulé : rien n'est supprimé
    let by = { name: '', role: '' };
    try {
      const s = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || '{}');
      by = { name: s.fullName || s.name || '', role: s.roleId || '' };
    } catch (e) {}
    void flushDeletedRecords();
    await saveDeletedRecords(
      slug,
      targets.map((s) => buildDeletedRecord(s, invoices, reason, by, slug))
    );
  }
  return deleteLiveStudentsNow(idsToDelete, schoolSlug);
}

function deleteLiveStudentsNow(idsToDelete: string[], schoolSlug?: string): Promise<boolean> {
  if (typeof window === 'undefined' || !idsToDelete || idsToDelete.length === 0) return Promise.resolve(false);

  const safeIdsToDelete = idsToDelete.filter(Boolean);
  if (safeIdsToDelete.length === 0) return Promise.resolve(false);
  let serverDeletion: Promise<boolean> = Promise.resolve(true);

  try {
    const cleanSlug = schoolSlug || 'epc-manoi';
    const isPilot = cleanSlug === 'epc-manoi';

    // 0. Récupérer tous les élèves existants pour extraire l'intégralité de leurs identifiants (id, studentNumber, matricule)
    const schoolKey = `${STUDENTS_STORAGE_KEY}_${cleanSlug}`;
    const rawSchool = localStorage.getItem(schoolKey);
    const rawGlobal = localStorage.getItem(STUDENTS_STORAGE_KEY);
    const existingList: Student[] = [
      ...(rawSchool ? JSON.parse(rawSchool) : []),
      ...(rawGlobal ? JSON.parse(rawGlobal) : []),
    ];

    // Les appelants passent [id, numéro de dossier, matricule]. Seuls les IDENTIFIANTS UNIQUES des
    // fiches visées sont retenus pour la suppression : un numéro (« ID-059 ») peut désigner un
    // autre enfant que celui qu'on voulait supprimer (ancienne copie, numéro réattribué).
    const inputIdSet = new Set(safeIdsToDelete);
    const targetIds = new Set<string>(safeIdsToDelete.filter(isStudentTombstoneId));
    for (const s of existingList) {
      if (s && s.id && inputIdSet.has(s.id)) targetIds.add(s.id);
    }

    // Identifiants à nettoyer dans les données locales (prestations, fiches santé…) : l'identifiant
    // unique plus le numéro et le matricule de CES fiches-là uniquement.
    const deleteArray = Array.from(targetIds);
    const localKeys = new Set<string>(deleteArray);
    for (const s of existingList) {
      if (s && targetIds.has(s.id)) {
        if (s.studentNumber) localKeys.add(s.studentNumber);
        if (s.matricule) localKeys.add(s.matricule);
      }
    }

    const rawDeleted = localStorage.getItem(DELETED_STUDENTS_STORAGE_KEY);
    const prevDeleted: string[] = rawDeleted ? JSON.parse(rawDeleted) : [];
    const updatedDeleted = Array.from(new Set([...prevDeleted, ...deleteArray])).filter(isStudentTombstoneId);
    localStorage.setItem(DELETED_STUDENTS_STORAGE_KEY, JSON.stringify(updatedDeleted));

    const deleteSet = new Set(updatedDeleted);
    const removedLocally = (s: Student) => targetIds.has(s.id);

    // 1. Filtrer et nettoyer le stockage local des élèves sur TOUTES les clés
    const filterStudents = (arr: Student[]) => arr.filter((s) => s && !deleteSet.has(s.id) && !removedLocally(s));

    const prevStudents: Student[] = rawGlobal ? JSON.parse(rawGlobal) : [];
    const remainingGlobal = filterStudents(prevStudents);
    localStorage.setItem(STUDENTS_STORAGE_KEY, JSON.stringify(remainingGlobal));

    const prevSchool: Student[] = rawSchool ? JSON.parse(rawSchool) : [];
    const remainingSchool = filterStudents(prevSchool);
    localStorage.setItem(schoolKey, JSON.stringify(remainingSchool));

    if (isPilot) {
      localStorage.setItem(`${STUDENTS_STORAGE_KEY}_epc-manoi`, JSON.stringify(remainingSchool));
    }

    // 2. Filtrer et nettoyer le stockage local des factures / scolarités sur TOUTES les clés
    const filterInvoices = (arr: Invoice[]) => arr.filter((inv) => inv && !(inv.studentId && targetIds.has(inv.studentId)));

    const invGlobalRaw = localStorage.getItem(INVOICES_STORAGE_KEY);
    const prevInvoices: Invoice[] = invGlobalRaw ? JSON.parse(invGlobalRaw) : [];
    const remainingInvoicesGlobal = filterInvoices(prevInvoices);
    localStorage.setItem(INVOICES_STORAGE_KEY, JSON.stringify(remainingInvoicesGlobal));

    const invSchoolKey = `${INVOICES_STORAGE_KEY}_${cleanSlug}`;
    const invSchoolRaw = localStorage.getItem(invSchoolKey);
    const prevInvSchool: Invoice[] = invSchoolRaw ? JSON.parse(invSchoolRaw) : [];
    const remainingInvSchool = filterInvoices(prevInvSchool);
    localStorage.setItem(invSchoolKey, JSON.stringify(remainingInvSchool));

    if (isPilot) {
      localStorage.setItem(`${INVOICES_STORAGE_KEY}_epc-manoi`, JSON.stringify(remainingInvSchool));
    }

    // 3-4. Suppression en base, ATTENDUE et CONFIRMÉE par le serveur (une seule requête, qui
    // n'envoie que les identifiants à supprimer — plus toute la liste des élèves à chaque fois).
    // En cas d'échec, l'utilisateur est prévenu : la fiche reviendra à la prochaine
    // synchronisation au lieu de disparaître en apparence seulement.
    const dbIds = deleteArray.filter((id) => UUID_PATTERN.test(id));
    if (dbIds.length > 0 && typeof fetch !== 'undefined') {
      serverDeletion = fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug: cleanSlug, deletedStudentIds: dbIds }),
      })
        .then(async (res) => {
          const body = await res.json().catch(() => null);
          return Boolean(res.ok && body && body.success && (!body.deletionFailed || body.deletionFailed.length === 0));
        })
        .catch(() => false)
        .then((ok) => {
          if (!ok) {
            window.alert(
              "La suppression n'a pas pu être confirmée par le serveur (connexion ou droits insuffisants). " +
                "L'élève réapparaîtra à la prochaine actualisation : vérifiez la connexion puis recommencez."
            );
          }
          return ok;
        });
    }

    // 5. Nettoyer Internat, Cantine et Transport des élèves supprimés
    try {
      const BOARDING_KEY = isPilot ? 'schoolflow_boarding_subscriptions_v3' : `schoolflow_boarding_subscriptions_v3_${cleanSlug}`;
      const rawBoarding = localStorage.getItem(BOARDING_KEY);
      if (rawBoarding) {
        const list: any[] = JSON.parse(rawBoarding);
        const filtered = list.filter((b) => !localKeys.has(b.studentId) && (!b.matricule || !localKeys.has(b.matricule)));
        localStorage.setItem(BOARDING_KEY, JSON.stringify(filtered));
      }

      const CANTEEN_KEY = isPilot ? 'schoolflow_canteen_subscriptions_v3' : `schoolflow_canteen_subscriptions_v3_${cleanSlug}`;
      const rawCanteen = localStorage.getItem(CANTEEN_KEY);
      if (rawCanteen) {
        const map: Record<string, any> = JSON.parse(rawCanteen);
        localKeys.forEach((id) => delete map[id]);
        localStorage.setItem(CANTEEN_KEY, JSON.stringify(map));
      }

      const TRANSPORT_KEY = isPilot ? 'schoolflow_transport_subscriptions_v2' : `schoolflow_transport_subscriptions_v2_${cleanSlug}`;
      const rawTransport = localStorage.getItem(TRANSPORT_KEY);
      if (rawTransport) {
        const map: Record<string, any> = JSON.parse(rawTransport);
        localKeys.forEach((id) => delete map[id]);
        localStorage.setItem(TRANSPORT_KEY, JSON.stringify(map));
      }

      // Nettoyer aussi les cartes de MOIS PAYÉS (distinctes des souscriptions ci-dessus) : sans
      // cela, un élève supprimé depuis la fiche élève (au lieu du bouton dédié de chaque module)
      // laissait ses mois cochés comme payés sous son ancien identifiant. Comme les identifiants
      // séquentiels sont réattribués au prochain élève inscrit, un nouvel élève héritant du même
      // identifiant recyclé se serait vu afficher à tort des mois déjà "payés" par l'élève supprimé.
      const BOARDING_PAY_KEY = isPilot ? 'schoolflow_boarding_monthly_payments_v3' : `schoolflow_boarding_monthly_payments_v3_${cleanSlug}`;
      const rawBoardingPay = localStorage.getItem(BOARDING_PAY_KEY);
      if (rawBoardingPay) {
        const map: Record<string, any> = JSON.parse(rawBoardingPay);
        localKeys.forEach((id) => delete map[id]);
        localStorage.setItem(BOARDING_PAY_KEY, JSON.stringify(map));
      }

      const CANTEEN_PAY_KEY = isPilot ? 'schoolflow_canteen_monthly_payments_v3' : `schoolflow_canteen_monthly_payments_v3_${cleanSlug}`;
      const rawCanteenPay = localStorage.getItem(CANTEEN_PAY_KEY);
      if (rawCanteenPay) {
        const map: Record<string, any> = JSON.parse(rawCanteenPay);
        localKeys.forEach((id) => delete map[id]);
        localStorage.setItem(CANTEEN_PAY_KEY, JSON.stringify(map));
      }

      const TRANSPORT_PAY_KEY = isPilot ? 'schoolflow_transport_monthly_payments_v2' : `schoolflow_transport_monthly_payments_v2_${cleanSlug}`;
      const rawTransportPay = localStorage.getItem(TRANSPORT_PAY_KEY);
      if (rawTransportPay) {
        const map: Record<string, any> = JSON.parse(rawTransportPay);
        localKeys.forEach((id) => delete map[id]);
        localStorage.setItem(TRANSPORT_PAY_KEY, JSON.stringify(map));
      }

      // Nettoyer la fiche médicale de l'élève supprimé — même risque de collision d'identifiant
      // recyclé que ci-dessus (un nouvel élève hériterait sinon des allergies/contacts d'urgence
      // d'un élève différent et déjà supprimé).
      const HEALTH_KEY = isPilot ? 'schoolflow_health_records_v1' : `schoolflow_health_records_v1_${cleanSlug}`;
      const rawHealth = localStorage.getItem(HEALTH_KEY);
      if (rawHealth) {
        const map: Record<string, any> = JSON.parse(rawHealth);
        localKeys.forEach((id) => delete map[id]);
        localStorage.setItem(HEALTH_KEY, JSON.stringify(map));
      }
    } catch (e) {
      console.warn('Erreur nettoyage souscriptions prestations:', e);
    }

    // 6. Déclencher la diffusion temps réel parallèle
    broadcastLiveUpdate({
      action: 'students_deleted',
      deletedIds: deleteArray,
      schoolSlug: cleanSlug,
    });
  } catch (error) {
    console.error('Erreur suppression live-store students:', error);
    return Promise.resolve(false);
  }
  return serverDeletion;
}

let isSyncingServer = false;
let lastSyncTimestamp = 0;
let crossDeviceSyncStarted = false;
let activeSyncInterval: any = null;
let activeVersionInterval: any = null;

/**
 * MISE À JOUR AUTOMATIQUE DES ÉCRANS OUVERTS
 * Un onglet ouvert avant une mise à jour garde l'ancien code en mémoire, avec ses anciens bugs
 * (c'est ainsi qu'un écran resté ouvert a tenté de retirer tous les pensionnaires après le
 * correctif). On retient la version en ligne au chargement ; dès qu'elle change, l'écran se
 * recharge tout seul — ou, si quelqu'un est en train de saisir, un bandeau le demande.
 */
let loadedAppVersion: string | null = null;
let appUpdateBannerShown = false;

function isUserTyping(): boolean {
  const el = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

/**
 * Bandeau « Nouvelle version » : TOUJOURS affiché en bas de l'écran (avant, l'écran se
 * rechargeait tout seul sans prévenir quand personne ne tapait — l'école ne savait pas qu'une
 * mise à jour avait eu lieu). Il reste affiché jusqu'au rechargement ; la personne termine sa
 * saisie puis clique. Couleurs de l'application : fond noir, bouton vert, pastille jaune.
 */
const ACK_BUILD_KEY = 'sf_ack_build_v1';
const ackBuild = (v?: string) => {
  try {
    if (v) localStorage.setItem(ACK_BUILD_KEY, v);
  } catch (e) {}
};

/**
 * mode « stale »     : ce navigateur tourne sur une ANCIENNE version → il faut cliquer pour mettre à jour (rechargement
 *                      seulement après le clic, jamais tout seul) ;
 * mode « installed » : cet appareil vient de recevoir une NOUVELLE version (rafraîchie par ailleurs) → le message
 *                      s'affiche quand même, une fois, et la personne confirme qu'elle l'a vu.
 */
function showAppUpdateBanner(mode: 'stale' | 'installed' = 'stale', ackVersion?: string): void {
  if (appUpdateBannerShown || typeof document === 'undefined') return;
  appUpdateBannerShown = true;

  // Fenêtre BLOQUANTE au milieu de l'écran (ordinateur comme téléphone) : voile plein écran,
  // aucune croix, aucun clic ni touche ne passe tant que l'application n'est pas mise à jour.
  const veil = document.createElement('div');
  veil.id = 'sf-update-veil';
  veil.setAttribute('role', 'alertdialog');
  veil.setAttribute('aria-modal', 'true');
  veil.setAttribute('aria-label', 'Mise à jour obligatoire');
  veil.style.cssText =
    'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:16px;' +
    'background:rgba(15,23,42,.82);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);font-family:inherit;overflow:auto';

  const card = document.createElement('div');
  card.style.cssText =
    'width:100%;max-width:340px;background:#fff;border-radius:20px;overflow:hidden;text-align:center;' +
    'box-shadow:0 24px 60px rgba(0,0,0,.55);border:2px solid #dc2626';

  const head = document.createElement('div');
  head.style.cssText = 'background:linear-gradient(135deg,#b91c1c,#dc2626);color:#fff;padding:14px 16px 12px';
  const icon = document.createElement('div');
  icon.textContent = '↻';
  icon.style.cssText =
    'width:40px;height:40px;margin:0 auto 6px;border-radius:14px;background:rgba(255,255,255,.18);display:flex;' +
    'align-items:center;justify-content:center;font:800 22px/1 inherit';
  const title = document.createElement('div');
  title.textContent = 'Mise à jour obligatoire';
  title.style.cssText = 'font-weight:900;font-size:16px;line-height:1.2;letter-spacing:-.01em';
  head.append(icon, title);

  const body = document.createElement('div');
  body.style.cssText = 'padding:14px 16px 16px;display:flex;flex-direction:column;gap:12px';
  const msg = document.createElement('div');
  msg.textContent =
    'Une nouvelle version de SchoolFlow est disponible. Mettez à jour pour continuer. Vos données ne sont pas perdues.';
  msg.style.cssText = 'font-weight:600;font-size:12.5px;line-height:1.45;color:#334155';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.textContent = 'Mettre à jour l’application';
  btn.style.cssText =
    'width:100%;background:#dc2626;color:#fff;border:0;border-radius:12px;padding:11px 14px;' +
    'font:800 13.5px/1.2 inherit;cursor:pointer;box-shadow:0 6px 16px rgba(220,38,38,.35)';
  btn.onmouseenter = () => (btn.style.background = '#b91c1c');
  btn.onmouseleave = () => (btn.style.background = '#dc2626');
  let lockKey: ((ev: KeyboardEvent) => void) | null = null;
  let lockFocus: ((ev: FocusEvent) => void) | null = null;
  let guard: MutationObserver | null = null;
  btn.onclick = () => {
    if (mode === 'installed') {
      // Version déjà active sur cet appareil : on enregistre qu'elle a été vue et on libère l'écran.
      ackBuild(ackVersion);
      if (lockKey) document.removeEventListener('keydown', lockKey, true);
      if (lockFocus) document.removeEventListener('focusin', lockFocus);
      guard?.disconnect();
      veil.remove();
      appUpdateBannerShown = false;
      return;
    }
    ackBuild(ackVersion);
    if (btn.disabled) return;
    btn.disabled = true;
    btn.style.cursor = 'progress';
    btn.style.background = '#b91c1c';
    btn.textContent = 'Mise à jour en cours…';
    if (!document.getElementById('sf-spin-style')) {
      const st = document.createElement('style');
      st.id = 'sf-spin-style';
      st.textContent = '@keyframes sf-spin{to{transform:rotate(360deg)}}';
      document.head.appendChild(st);
    }
    icon.style.animation = 'sf-spin .8s linear infinite';
    // Mise à jour fiable : le service worker relit sa version, les caches de l'application sont
    // vidés, puis la page se recharge (au plus tard après 3 s, même si le nettoyage traîne).
    let reloaded = false;
    const reloadNow = () => {
      if (reloaded) return;
      reloaded = true;
      window.location.reload();
    };
    window.setTimeout(reloadNow, 3000);
    (async () => {
      try {
        const regs = (await navigator.serviceWorker?.getRegistrations?.()) || [];
        await Promise.all(regs.map((r) => r.update().catch(() => {})));
        if (typeof caches !== 'undefined') {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
      } catch (e) {}
      window.setTimeout(reloadNow, 600);
    })();
  };
  body.append(msg, btn);
  card.append(head, body);
  veil.append(card);
  document.body.appendChild(veil);
  btn.focus();

  // Verrouillage : le focus reste sur le bouton, Échap / Tab / clavier sont neutralisés hors bouton.
  lockKey = (ev: KeyboardEvent) => {
    if (ev.target === btn && (ev.key === 'Enter' || ev.key === ' ')) return;
    ev.preventDefault();
    ev.stopPropagation();
    btn.focus();
  };
  lockFocus = (ev: FocusEvent) => {
    if (!veil.contains(ev.target as Node)) btn.focus();
  };
  document.addEventListener('keydown', lockKey, true);
  document.addEventListener('focusin', lockFocus);
  // La fenêtre ne peut pas être retirée (outils du navigateur) : elle est remise aussitôt.
  guard = new MutationObserver(() => {
    if (!document.body.contains(veil)) document.body.appendChild(veil);
  });
  guard.observe(document.body, { childList: true });

  if (mode === 'installed') {
    head.style.background = 'linear-gradient(135deg,#047857,#059669)';
    card.style.border = '2px solid #059669';
    icon.textContent = '✓';
    title.textContent = 'Application mise à jour';
    msg.textContent = 'SchoolFlow vient d’être mis à jour : les nouveautés sont déjà actives sur votre appareil. Appuyez sur Continuer pour reprendre votre travail.';
    btn.textContent = 'Continuer';
    btn.style.background = '#059669';
    btn.style.boxShadow = '0 6px 16px rgba(5,150,105,.35)';
    btn.onmouseenter = () => (btn.style.background = '#047857');
    btn.onmouseleave = () => (btn.style.background = '#059669');
  }
}
function checkAppVersion(): void {
  if (typeof window === 'undefined' || typeof fetch === 'undefined') return;
  fetch(`/api/version?t=${Date.now()}`, { cache: 'no-store' })
    .then((r) => (r.ok ? r.json() : null))
    .then((json) => {
      const v = json && typeof json.version === 'string' ? json.version : null;
      if (!v) return;
      // Version figée dans le code chargé par l'écran : si elle diffère de la version en ligne
      // (même après déconnexion / reconnexion), la mise à jour est exigée.
      const bundled = process.env.NEXT_PUBLIC_BUILD_ID;
      if (bundled && bundled !== 'local') {
        if (v !== bundled) {
          // Ce navigateur tourne sur une ancienne version : message bloquant, rechargement seulement au clic.
          showAppUpdateBanner('stale', v);
          return;
        }
        // Version à jour : si cet appareil n'a pas encore « vu » cette mise à jour, le message s'affiche une fois.
        let ack: string | null = null;
        try {
          ack = localStorage.getItem(ACK_BUILD_KEY);
        } catch (e) {}
        if (!ack) ackBuild(bundled); // première utilisation de cet appareil : rien à annoncer
        else if (ack !== bundled) showAppUpdateBanner('installed', bundled);
        return;
      }
      if (loadedAppVersion === null) {
        loadedAppVersion = v;
        return;
      }
      if (v === loadedAppVersion) return;
      showAppUpdateBanner('stale', v);
    })
    .catch(() => {});
}

let versionWatchStarted = false;
/**
 * Surveille les nouvelles versions MÊME sans être connecté (page de connexion comprise) : le message
 * de mise à jour s'affiche partout, et reste affiché jusqu'au rechargement.
 */
export function startVersionWatch(): void {
  if (typeof window === 'undefined' || versionWatchStarted) return;
  versionWatchStarted = true;
  // Aperçu de la fenêtre de mise à jour : ajouter ?apercu-maj=1 à l'adresse de n'importe quelle page.
  try {
    const q = new URLSearchParams(window.location.search).get('apercu-maj');
    if (q === '1') showAppUpdateBanner('stale');
    if (q === '2') showAppUpdateBanner('installed');
  } catch (e) {}
  checkAppVersion();
  window.setInterval(() => {
    if (document.visibilityState === 'visible') checkAppVersion();
  }, 60000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkAppVersion();
  });
  window.addEventListener('focus', () => checkAppVersion());
}

/**
 * Démarre la synchronisation temps réel multi-appareils (PC, téléphone, tablettes des collaborateurs)
 */
export function startCrossDeviceSync(slug: string = 'epc-manoi'): void {
  if (typeof window === 'undefined') return;

  // Lancer immédiatement la synchronisation SSE universelle multi-appareils
  startUniversalRealtimeSync(slug);

  // Lancer la synchronisation API serveur
  syncSchoolDataWithServer(slug);

  if (crossDeviceSyncStarted) return;
  crossDeviceSyncStarted = true;

  // 1. Synchronisation instantanée dès que l'écran devient actif (déverrouillage téléphone, switch d'application, focus onglet)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      checkAppVersion();
      syncSchoolDataWithServer(slug);
    }
  });

  window.addEventListener('focus', () => {
    syncSchoolDataWithServer(slug);
  });

  // 2. Mise à jour quasi instantanée de tous les écrans : toutes les 15 s, lecture du seul
  //    compteur de version de l'école (une ligne, migration 004). S'il a changé — un autre poste a
  //    enregistré quelque chose — l'écran relit les données. Filet de sécurité si le signal temps
  //    réel s'est perdu (avant, le rattrapage n'avait lieu qu'au bout de 5 minutes).
  if (activeVersionInterval) clearInterval(activeVersionInterval);
  let lastKnownVersion: number | null = null;
  let tick = 0;
  checkAppVersion();
  activeVersionInterval = setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    if (++tick % 12 === 0) checkAppVersion();
    getDataVersion(slug)
      .then((version) => {
        if (version === null) {
          // Compteur indisponible : on relit tout de même les données toutes les ~20 s.
          if (tick % 4 === 0) syncSchoolDataWithServer(slug, true);
          return;
        }
        if (lastKnownVersion !== null && version !== lastKnownVersion) {
          syncSchoolDataWithServer(slug, true);
        }
        lastKnownVersion = version;
      })
      .catch(() => {});
  }, 5000); // toutes les 5 s : une inscription faite sur un appareil apparaît vite sur tous les autres

  // 3. Rafraîchissement complet d'arrière-plan (toutes les 5 minutes)
  if (activeSyncInterval) clearInterval(activeSyncInterval);
  activeSyncInterval = setInterval(() => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      syncSchoolDataWithServer(slug);
    }
  }, 300000); // 5 minutes au lieu de 60s pour réduire les requêtes Postgres
}

/**
 * Synchronise les données réelles enregistrées depuis l'API serveur pour assurer la persistance
 * lorsque le lien du site est partagé avec d'autres utilisateurs ou ouvert sur d'autres appareils.
 */
// Première synchronisation terminée (réussie ou non) : voir DataReadyGate (dashboard-shell.tsx).
let firstSyncDone = false;
const firstSyncWaiters: (() => void)[] = [];
function markFirstSyncDone() {
  if (firstSyncDone) return;
  firstSyncDone = true;
  firstSyncWaiters.splice(0).forEach((r) => r());
}
export function whenFirstSyncDone(): Promise<void> {
  if (firstSyncDone) return Promise.resolve();
  return new Promise((r) => firstSyncWaiters.push(r));
}

export function syncSchoolDataWithServer(slug: string, force: boolean = false): void {
  if (typeof window === 'undefined' || typeof fetch === 'undefined' || isSyncingServer) return;
  const now = Date.now();
  // Anti-rafale : 15s minimum entre deux appels (3s quand un autre appareil signale un changement)
  if (now - lastSyncTimestamp < (force ? 3000 : 15000)) return;
  isSyncingServer = true;
  lastSyncTimestamp = now;

  // Délai maximum : une requête qui ne répond jamais ne doit pas bloquer toute la synchronisation de l'appareil.
  const syncAbort = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const syncTimer = syncAbort ? setTimeout(() => syncAbort.abort(), 25000) : null;
  fetch(`/api/sync?slug=${encodeURIComponent(slug)}&t=${Date.now()}`, syncAbort ? { signal: syncAbort.signal } : undefined)
    .then((res) => {
      if (syncTimer) clearTimeout(syncTimer);
      return res.json();
    })
    .then((result) => {
      isSyncingServer = false;
      // Une erreur au milieu (mémoire du téléphone pleine…) ne doit plus bloquer la mise à jour de
      // l'écran sans bruit : elle est signalée, et les saisies en attente sont renvoyées quand même.
      try {
        applyServerData(slug, result, now);
      } catch (e) {
        reportClientError(e, 'Synchronisation');
      }
      markFirstSyncDone();
      retryPendingStudentSaves(slug).catch(() => {});
      scheduleDegradedRetry(slug, result);
    })
    .catch(() => {
      if (syncTimer) clearTimeout(syncTimer);
      isSyncingServer = false;
      markFirstSyncDone();
      scheduleDegradedRetry(slug, null);
    });
}

/**
 * Réponse « de secours » (la base n'a pas répondu à temps, la liste d'élèves vient du cache d'un serveur) ou
 * panne réseau : l'appareil n'attend plus 5 minutes, il réessaie tout de suite (jusqu'à 5 fois, de plus en plus
 * espacées). C'est ce qui laissait un téléphone avec seulement 2 élèves au lieu de toute la liste.
 */
let degradedRetries = 0;
function scheduleDegradedRetry(slug: string, result: any) {
  const ok = result && result.success && result.data && result.data.studentsFromDatabase === true;
  if (ok) {
    degradedRetries = 0;
    return;
  }
  if (degradedRetries >= 5 || typeof window === 'undefined') return;
  degradedRetries++;
  window.setTimeout(() => {
    lastSyncTimestamp = 0;
    syncSchoolDataWithServer(slug, true);
  }, 4000 * degradedRetries);
}

function applyServerData(slug: string, result: any, startedAt: number = Infinity): void {
      if (result && result.success && result.data) {
        const data = result.data;
        let hasChanges = false;
        const isPilot = slug === 'epc-manoi';

        // 1. Liste des identifiants supprimés = fusion locale + serveur, identifiants uniques
        // seulement. Elle n'est plus REMPLACÉE par celle du serveur : celle-ci vit dans la mémoire
        // d'une instance Vercel, effacée à chaque redémarrage, et son remplacement faisait revenir
        // des élèves tout juste supprimés (il fallait recommencer 2 ou 3 fois). Les anciens numéros
        // de dossier (« ID-059 ») sont purgés : ils cachaient l'élève qui porte aujourd'hui ce numéro.
        {
          const rawDeleted = localStorage.getItem(DELETED_STUDENTS_STORAGE_KEY);
          const prevDeleted: string[] = rawDeleted ? JSON.parse(rawDeleted) : [];
          const serverIds: string[] = Array.isArray(data.deletedStudentIds) ? data.deletedStudentIds : [];
          // Élèves restaurés depuis la Corbeille : ils quittent la liste noire de cet appareil.
          const restored = new Set<string>(Array.isArray(data.restoredStudentIds) ? data.restoredStudentIds : []);
          const merged = Array.from(
            new Set<string>([...prevDeleted, ...serverIds].filter((id) => isStudentTombstoneId(id) && !restored.has(id)))
          );
          if (merged.length !== prevDeleted.length || merged.some((id) => !prevDeleted.includes(id))) {
            localStorage.setItem(DELETED_STUDENTS_STORAGE_KEY, JSON.stringify(merged));
            hasChanges = true;
          }
        }

        const delSet = getDeletedStudentIds();

        // 2. Synchroniser les paramètres de l'école (Préservation absolue des éléments graphiques : logo, emblème, cachet)
        if (data.schoolSettings) {
          const localSettingsKey = `${SCHOOL_SETTINGS_PREFIX}${slug}`;
          const current = localStorage.getItem(localSettingsKey);
          let currentObj: School | null = null;
          try {
            if (current) currentObj = JSON.parse(current);
          } catch (e) {}

          const incoming = data.schoolSettings;
          const mergedSchool: School = {
            ...(currentObj || {}),
            ...incoming,
            logoUrl: incoming.logoUrl || currentObj?.logoUrl || '',
            countryEmblemUrl: incoming.countryEmblemUrl || currentObj?.countryEmblemUrl || '',
            stampUrl: incoming.stampUrl || currentObj?.stampUrl || '',
            founderName: incoming.founderName || currentObj?.founderName || (isPilot ? 'LAWANI MOUSSA' : ''),
            directorName: incoming.directorName || currentObj?.directorName || (isPilot ? 'LAWANI MOUHAMED' : ''),
          };

          const newStr = JSON.stringify(mergedSchool);
          if (!current || current !== newStr) {
            localStorage.setItem(localSettingsKey, newStr);
            if (isPilot) {
              localStorage.setItem(`${SCHOOL_SETTINGS_PREFIX}epc-manoi`, newStr);
              localStorage.setItem('schoolflow_active_school_settings_v1', newStr);
            }
            hasChanges = true;
          }
        }

        // 3. Synchroniser les élèves (Protection absolue et fusion intelligente)
        if (data.students !== undefined && Array.isArray(data.students)) {
          const incomingStudents = data.students.filter(
            (s: any) =>
              !delSet.has(s.id) &&
              (!s.studentNumber || !delSet.has(s.studentNumber)) &&
              (!s.matricule || !delSet.has(s.matricule))
          );
          const schoolKey = `${STUDENTS_STORAGE_KEY}_${slug}`;
          const currentLocal = localStorage.getItem(schoolKey);
          let prevStudents: Student[] = [];
          try {
            if (currentLocal) prevStudents = JSON.parse(currentLocal);
          } catch (e) {}

          // Map intelligente par identifiant
          const studentMap = new Map<string, Student>();

          // A. Charger les élèves serveur — clé de correspondance = l'identifiant réel stable
          // (UUID Supabase) en priorité, et non le numéro affiché ID-XXX. Une correction
          // administrative directe du numéro d'un élève (ex: comblement d'un trou de
          // numérotation) change studentNumber mais jamais l'id réel : indexer par
          // studentNumber faisait passer cette correction pour "un élève local pas encore
          // synchronisé" sur tout navigateur ayant encore l'ancien numéro en cache, qui la
          // renvoyait alors vers le serveur et l'écrasait aussitôt.
          incomingStudents.forEach((st: Student) => {
            const key = st.id || st.studentNumber;
            studentMap.set(key, st);
          });

          // Fiches enregistrées (identifiant définitif) encore présentes dans ce navigateur mais
          // disparues de la base : elles ont été supprimées, ici ou depuis un autre appareil. On les
          // ajoute à la liste des supprimés pour qu'aucune page (Vue d'ensemble, caisse, factures
          // reconstituées…) ne les réaffiche — c'était l'écart 216 / 211 avec le tableau de bord.
          const vanishedIds = new Set<string>();
          const previousSnapshot = readDatabaseSnapshot(slug);
          const currentDbNumbers = new Set<string>(data.students.map((s: any) => s && s.studentNumber).filter(Boolean));
          if (data.studentsFromDatabase === true) {
            if (rememberDatabaseStudents(slug, data.students)) hasChanges = true;
            const serverIds = new Set<string>(data.students.map((s: any) => s && s.id).filter(Boolean));
            const localKeysToCheck = isPilot ? [STUDENTS_STORAGE_KEY, schoolKey] : [schoolKey];
            const localLists = localKeysToCheck.map((k) => {
                try {
                  return JSON.parse(localStorage.getItem(k) || '[]') as Student[];
                } catch (e) {
                  return [] as Student[];
                }
              });
            for (const list of localLists) {
              for (const s of list) {
                if (s && s.id && UUID_PATTERN.test(s.id) && !serverIds.has(s.id)) vanishedIds.add(s.id);
              }
            }
          }

          // B. Fusionner avec le stockage local (Sauvegarde des nouveaux inscrits et des modifications de date récentes)
          const pendingSaves = readPendingSaves(slug);
          const recoveredSaves: PendingStudentSave[] = [];
          let hasLocalNewStudents = false;
          const newLocalStudents: Student[] = [];
          prevStudents.forEach((localStu: Student) => {
            if (
              isLegacyDemoStudent(localStu) ||
              delSet.has(localStu.id) ||
              (localStu.studentNumber && delSet.has(localStu.studentNumber)) ||
              (localStu.matricule && delSet.has(localStu.matricule))
            ) {
              return;
            }
            const key = localStu.id || localStu.studentNumber;
            // Copie locale provisoire (identifiant « stu-… ») d'un élève que le serveur connaît déjà
            // sous son identifiant définitif (même nom et même classe) : la version du serveur fait
            // foi. La conserver la faisait renvoyer à chaque synchronisation, et elle écrasait alors la
            // fiche de l'élève portant le même numéro.
            const isProvisional = !(localStu.id && UUID_PATTERN.test(localStu.id));
            if (
              isProvisional &&
              incomingStudents.some(
                (srv: Student) => {
                  if (normalizeWords(srv.fullName || '') !== normalizeWords(localStu.fullName || '')) return false;
                  if ((srv.grade || '') !== (localStu.grade || '')) return false;
                  // Homonyme de la même classe mais autre parent : c'est un autre enfant, à garder.
                  const a = normalizePhone(srv.guardianPhone || srv.whatsappPhone);
                  const b = normalizePhone(localStu.guardianPhone || localStu.whatsappPhone);
                  return !a || !b || a === b;
                }
              )
            ) {
              return;
            }
            if (!studentMap.has(key)) {
              // Fiche à identifiant définitif absente de la liste de la base : elle a été supprimée
              // (depuis cet appareil ou un autre). On ne la garde pas, sinon elle « revient ».
              if (!isProvisional && data.studentsFromDatabase === true) {
                vanishedIds.add(localStu.id);
                return;
              }
              // Copie provisoire ANCIENNE (pas une inscription des 10 dernières minutes) que la base
              // ne connaît pas : c'est le reste d'un élève supprimé. La renvoyer au serveur le
              // recréait (constaté : GBALÉ Imiran ID-192 recréé le 01/11 après sa suppression).
              // Une inscription faite hors connexion (jamais vue par la base) est, elle, conservée et
              // renvoyée : seule une copie dont la base a connu le numéro puis l'a perdu
              // (suppression), ou un reste de plus de 24 h jamais enregistré, est écartée.
              if (isProvisional && data.studentsFromDatabase === true) {
                const num = localStu.studentNumber;
                const deletedSinceLastRead =
                  Boolean(num) && Boolean(previousSnapshot?.numbers.has(num)) && !currentDbNumbers.has(num);
                const t = localStu.updatedAt ? new Date(localStu.updatedAt).getTime() : 0;
                if (deletedSinceLastRead || (t && t < Date.now() - STALE_PROVISIONAL_MS)) return;
              }
              // Conserver impérativement l'élève créé ou modifié localement
              studentMap.set(key, localStu);
              hasLocalNewStudents = true;
              newLocalStudents.push(localStu);
            } else {
              // Élève déjà connu de la base (même id réel).
              const incomingStu = studentMap.get(key)!;
              const localTime = localStu.updatedAt ? new Date(localStu.updatedAt).getTime() : 0;
              const incomingTime = incomingStu.updatedAt ? new Date(incomingStu.updatedAt).getTime() : 0;
              // 1. Modification de cet appareil pas encore confirmée par la base : elle reste
              //    affichée ici (et sera renvoyée juste après).
              const pendingEntry = localStu.id ? pendingSaves[localStu.id] : undefined;
              if (pendingEntry) {
                studentMap.set(key, { ...incomingStu, ...pendingEntry.student });
                return;
              }
              // 2. Réponse de secours (la base n'a pas répondu à temps) : ancienne règle prudente.
              if (data.studentsFromDatabase !== true) {
                if (localTime > incomingTime) studentMap.set(key, { ...incomingStu, ...localStu });
                return;
              }
              // 3. Sinon la BASE fait foi, sur tous les appareils. Avant, une copie locale « plus
              //    récente » restait affichée pour toujours sur un téléphone, même quand la base ne
              //    l'avait jamais reçue : chaque appareil montrait des versements différents.
              //    Exception : les saisies faites pendant la panne d'enregistrement du 04-05/11
              //    sont récupérées et renvoyées — seulement si elles n'enlèvent aucun versement.
              if (!isProvisional && localTime > incomingTime && localTime >= SAVE_OUTAGE_START) {
                const la = versementAmounts(localStu.installments);
                const sa = versementAmounts(incomingStu.installments);
                const sameVersements = la.every((v, i) => v === sa[i]);
                const num = (v: any) => Number(v) || 0;
                const amountsDiffer =
                  num(localStu.tuitionAmount) !== num(incomingStu.tuitionAmount) ||
                  num(localStu.discountAmount) !== num(incomingStu.discountAmount) ||
                  num(localStu.registrationFee) !== num(incomingStu.registrationFee);
                const txt = (v: any) => String(v || '').trim();
                const identityDiffers =
                  txt(localStu.fullName) !== txt(incomingStu.fullName) ||
                  txt(localStu.grade) !== txt(incomingStu.grade) ||
                  txt(localStu.guardianName) !== txt(incomingStu.guardianName) ||
                  txt(localStu.guardianPhone) !== txt(incomingStu.guardianPhone) ||
                  txt(localStu.whatsappPhone) !== txt(incomingStu.whatsappPhone);
                if ((!sameVersements || amountsDiffer || identityDiffers) && sumOf(la) >= sumOf(sa)) {
                  const identityOnly = sameVersements && !amountsDiffer;
                  recoveredSaves.push({
                    student: localStu,
                    invoice: identityOnly ? null : findLocalTuitionInvoice(slug, localStu.id),
                    identityOnly,
                    expected: sa,
                    at: Date.now(),
                    tries: 0,
                  });
                  studentMap.set(key, { ...incomingStu, ...localStu });
                }
              }
            }
          });

          // Photos enregistrées sur cet appareil et pas encore revues dans la réponse de la base :
          // elles restent affichées (une réponse partie avant l'enregistrement ne doit pas les
          // faire disparaître), puis la file est vidée dès que la base les renvoie.
          {
            const pendingPhotos = readPendingPhotos(slug);
            let photosChanged = false;
            Object.keys(pendingPhotos).forEach((id) => {
              const entry = pendingPhotos[id];
              const st = studentMap.get(id);
              if (!st || Date.now() - entry.at > PHOTO_PENDING_MAX_AGE_MS || st.avatar === entry.url) {
                delete pendingPhotos[id];
                photosChanged = true;
                return;
              }
              studentMap.set(id, { ...st, avatar: entry.url });
            });
            if (photosChanged) writePendingPhotos(slug, pendingPhotos);
            if (Object.values(pendingPhotos).some((e) => !e.sent)) {
              setTimeout(() => void flushPendingPhotos(slug), 500);
            }
          }

          if (recoveredSaves.length > 0) {
            const map = readPendingSaves(slug);
            recoveredSaves.forEach((entry) => {
              if (!map[entry.student.id]) map[entry.student.id] = entry;
            });
            writePendingSaves(slug, map);
          }

          if (vanishedIds.size > 0) {
            try {
              const prevDel: string[] = JSON.parse(localStorage.getItem(DELETED_STUDENTS_STORAGE_KEY) || '[]');
              const mergedDel = Array.from(new Set([...prevDel, ...Array.from(vanishedIds)])).filter(isStudentTombstoneId);
              localStorage.setItem(DELETED_STUDENTS_STORAGE_KEY, JSON.stringify(mergedDel));
            } catch (e) {}
            vanishedIds.forEach((id) => delSet.add(id));
            hasChanges = true;
          }

          // Pour EPC Manoi : s'assurer que les 15 élèves officiels sont TOUJOURS présents — mais
          // seulement si aucun élève réel (identifié par id ou par son numéro déjà attribué,
          // même après un changement de numéro administratif) n'occupe déjà ce numéro, sinon le
          // placeholder mock recréerait un doublon fantôme du numéro qu'un vrai élève a repris.
          if (isPilot) {
            const usedNumbers = new Set<string>();
            studentMap.forEach((s) => {
              if (s.studentNumber) usedNumbers.add(s.studentNumber);
            });
            for (const offStu of mockStudents) {
              const key = offStu.id || offStu.studentNumber;
              if (!studentMap.has(key) && !(offStu.studentNumber && usedNumbers.has(offStu.studentNumber))) {
                studentMap.set(key, offStu);
              }
            }
          }

          const mergedStudents = Array.from(studentMap.values()).sort((a, b) => {
            const numA = parseInt((a.studentNumber || a.id).replace(/\D/g, ''), 10) || 0;
            const numB = parseInt((b.studentNumber || b.id).replace(/\D/g, ''), 10) || 0;
            return numA - numB;
          });

          // Envoyer au serveur UNIQUEMENT les élèves inscrits ici et pas encore enregistrés — jamais
          // toute la liste (une copie ancienne écrasait les modifications faites ailleurs).
          if (hasLocalNewStudents && newLocalStudents.length > 0) {
            fetch('/api/sync', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ slug, students: newLocalStudents }),
            }).catch(() => {});
          }

          const newStr = JSON.stringify(mergedStudents);
          if (currentLocal !== newStr) {
            localStorage.setItem(schoolKey, newStr);
            localStorage.setItem(STUDENTS_STORAGE_KEY, newStr);
            if (isPilot) {
              localStorage.setItem(`${STUDENTS_STORAGE_KEY}_epc-manoi`, newStr);
            }
            hasChanges = true;
          }
        }

        // 4. Synchroniser les factures / encaissements (Fusion intelligente)
        if (data.invoices !== undefined && Array.isArray(data.invoices)) {
          const incomingInvoices = data.invoices.filter(
            (inv: any) =>
              !delSet.has(inv.id) &&
              (!inv.studentId || !delSet.has(inv.studentId)) &&
              (!inv.invoiceNumber || !delSet.has(inv.invoiceNumber))
          );
          const invSchoolKey = `${INVOICES_STORAGE_KEY}_${slug}`;
          const currentLocal = localStorage.getItem(invSchoolKey);
          let prevInvoices: Invoice[] = [];
          try {
            if (currentLocal) prevInvoices = JSON.parse(currentLocal);
          } catch (e) {}

          // Clé de correspondance = id réel en priorité (même raison que pour les élèves : un
          // invoiceNumber peut être corrigé administrativement sans que l'id réel ne change).
          const invoiceMap = new Map<string, Invoice>();
          incomingInvoices.forEach((inv: Invoice) => {
            const key = inv.id || inv.invoiceNumber;
            invoiceMap.set(key, inv);
          });

          let hasLocalNewInvoices = false;
          const newLocalInvoices: Invoice[] = [];
          const fromDb = data.studentsFromDatabase === true;

          // Reçus que la base a déjà connus (par numéro). Une copie locale dont le numéro a été vu
          // en base mais n'y est plus = reçu SUPPRIMÉ : jamais renvoyé (c'est ainsi que le reçu
          // d'internat QUI-INT-003 de COULIBALY Doh Tariq Imram revenait après sa suppression).
          const seenKey = `${DB_INVOICE_NUMBERS_PREFIX}${slug}`;
          let seenNumbers = new Set<string>();
          try {
            seenNumbers = new Set<string>(JSON.parse(localStorage.getItem(seenKey) || '[]'));
          } catch (e) {}
          const incomingNumbers = new Set<string>(incomingInvoices.map((inv: Invoice) => inv && inv.invoiceNumber).filter(Boolean));
          if (fromDb) {
            incomingNumbers.forEach((n) => seenNumbers.add(n));
            try {
              localStorage.setItem(seenKey, JSON.stringify(Array.from(seenNumbers)));
            } catch (e) {}
          }

          prevInvoices.forEach((localInv: Invoice) => {
            if (
              delSet.has(localInv.id) ||
              (localInv.studentId && delSet.has(localInv.studentId)) ||
              (localInv.invoiceNumber && delSet.has(localInv.invoiceNumber))
            ) {
              return;
            }
            const key = localInv.id || localInv.invoiceNumber;
            if (!invoiceMap.has(key)) {
              // Facture à identifiant définitif absente de la base : supprimée ailleurs, on ne la
              // garde pas (sinon elle « revient »).
              if (fromDb && localInv.id && UUID_PATTERN.test(localInv.id)) return;
              // Même reçu que la base connaît déjà sous un autre identifiant : c'est une copie.
              if (localInv.invoiceNumber && incomingNumbers.has(localInv.invoiceNumber)) return;
              // Numéro déjà vu en base mais disparu depuis : reçu supprimé, on l'oublie.
              if (fromDb && localInv.invoiceNumber && seenNumbers.has(localInv.invoiceNumber)) return;
              // Conserver impérativement la facture créée localement
              invoiceMap.set(key, localInv);
              hasLocalNewInvoices = true;
              newLocalInvoices.push(localInv);
            } else {
              // Facture déjà connue du serveur (même id réel) : le serveur reste la référence —
              // une correction administrative (ex: renumérotation) ne doit pas être écrasée par
              // une ancienne version encore en cache sur un autre appareil.
              const incomingInv = invoiceMap.get(key)!;
              invoiceMap.set(key, incomingInv);
            }
          });

          // Pour EPC Manoi : s'assurer que les 15 factures officielles sont TOUJOURS présentes
          if (isPilot) {
            const usedInvoiceNumbers = new Set<string>();
            invoiceMap.forEach((inv) => {
              if (inv.invoiceNumber) usedInvoiceNumbers.add(inv.invoiceNumber);
            });
            for (const offInv of mockInvoices) {
              const key = offInv.id || offInv.invoiceNumber;
              if (!invoiceMap.has(key) && !(offInv.invoiceNumber && usedInvoiceNumbers.has(offInv.invoiceNumber))) {
                invoiceMap.set(key, offInv);
              }
            }
          }

          const mergedInvoices = Array.from(invoiceMap.values()).sort((a, b) => {
            const numA = parseInt((a.invoiceNumber || a.id).replace(/\D/g, ''), 10) || 0;
            const numB = parseInt((b.invoiceNumber || b.id).replace(/\D/g, ''), 10) || 0;
            return numA - numB;
          });

          // Uniquement les factures créées ici et pas encore enregistrées — jamais toute la liste —
          // et seulement si leur élève existe en base ou vient d'être inscrit : la vieille facture
          // d'un élève supprimé pouvait sinon être rattachée par le serveur à un autre enfant.
          let invoicesToPush = newLocalInvoices;
          const snapNow = readDatabaseSnapshot(slug);
          if (snapNow) {
            let localStus: Student[] = [];
            try {
              localStus = JSON.parse(localStorage.getItem(`${STUDENTS_STORAGE_KEY}_${slug}`) || '[]');
            } catch (e) {}
            const liveIds = new Set<string>(snapNow.ids);
            localStus.forEach((s) => {
              if (s && s.id && isInDatabaseOrPending(s, snapNow)) liveIds.add(s.id);
            });
            invoicesToPush = newLocalInvoices.filter((inv) => inv.studentId && liveIds.has(inv.studentId));
          }
          if (hasLocalNewInvoices && invoicesToPush.length > 0) {
            fetch('/api/sync', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ slug, invoices: invoicesToPush }),
            }).catch(() => {});
          }

          const newStr = JSON.stringify(mergedInvoices);
          if (currentLocal !== newStr) {
            localStorage.setItem(invSchoolKey, newStr);
            localStorage.setItem(INVOICES_STORAGE_KEY, newStr);
            if (isPilot) {
              localStorage.setItem(`${INVOICES_STORAGE_KEY}_epc-manoi`, newStr);
            }
            hasChanges = true;
          }
        }

        // 5. Synchroniser le personnel — remplacement strict depuis le serveur (source de
        // vérité Supabase), et non fusion par union. Un membre supprimé sur un autre appareil
        // (deleteLiveStaffUser -> deleteStaffUserFromSupabase) disparaissait bien de Supabase,
        // mais l'ancienne fusion se contentait d'AJOUTER/METTRE À JOUR sans jamais retirer les
        // entrées absentes de la réponse serveur : un appareil ayant encore cette personne en
        // cache local (ex: un téléphone resté sur une ancienne session) continuait à l'afficher
        // indéfiniment, même bien après sa suppression confirmée ailleurs.
        if (data.staffUsers && Array.isArray(data.staffUsers)) {
          const staffSchoolKey = `${STAFF_USERS_STORAGE_KEY}_${slug}`;
          const currentLocalRaw = localStorage.getItem(staffSchoolKey) || localStorage.getItem(STAFF_USERS_STORAGE_KEY);
          let currentLocalList: any[] = [];
          try {
            if (currentLocalRaw) currentLocalList = JSON.parse(currentLocalRaw);
          } catch (e) {}

          const oldByCode = new Map<string, any>();
          currentLocalList.forEach((s: any) => {
            if (s && s.authCode) oldByCode.set(s.authCode.toUpperCase(), s);
          });
          const mergedStaff = data.staffUsers
            .filter((u: any) => u && u.authCode && !isSystemStaffRow(u) && !LEGACY_MOCK_STAFF_IDS.has(u.id) && !LEGACY_MOCK_STAFF_IDS.has(u.authCode))
            .map((u: any) => {
              const prev = oldByCode.get(u.authCode.toUpperCase());
              const withPending = applyPendingStaff(u);
              return prev?.lastLogin ? { ...withPending, lastLogin: prev.lastLogin } : withPending;
            });
          const newStr = JSON.stringify(mergedStaff);
          if (currentLocalRaw !== newStr) {
            localStorage.setItem(staffSchoolKey, newStr);
            localStorage.setItem(STAFF_USERS_STORAGE_KEY, newStr);
            if (isPilot) {
              localStorage.setItem(`${STAFF_USERS_STORAGE_KEY}_epc-manoi`, newStr);
            }
            hasChanges = true;
          }
        }

        // Une saisie Internat / Cantine / Transport est en cours d'enregistrement (ou vient de
        // l'être pendant que cette réponse voyageait) : la réponse de la base est alors PÉRIMÉE.
        // L'appliquer remettait à zéro, sous les yeux de l'utilisateur, les mois qu'il venait de
        // cocher. On saute donc ces sections ; une nouvelle synchronisation suit la fin de l'envoi.
        const serviceBusy = serviceWritesInFlight > 0 || lastServiceWriteAt >= startedAt;
        if (!serviceBusy) {
        // 6. Synchroniser Transport
        if (data.transportSubscriptions) {
          localStorage.setItem(isPilot ? 'schoolflow_transport_subscriptions_v2' : `schoolflow_transport_subscriptions_v2_${slug}`, JSON.stringify(data.transportSubscriptions));
          hasChanges = true;
        }
        if (data.transportPayments) {
          localStorage.setItem(isPilot ? 'schoolflow_transport_monthly_payments_v2' : `schoolflow_transport_monthly_payments_v2_${slug}`, JSON.stringify(data.transportPayments));
          hasChanges = true;
        }

        // 7. Synchroniser Cantine
        if (data.canteenSubscriptions) {
          localStorage.setItem(isPilot ? 'schoolflow_canteen_subscriptions_v3' : `schoolflow_canteen_subscriptions_v3_${slug}`, JSON.stringify(data.canteenSubscriptions));
          hasChanges = true;
        }
        if (data.canteenPayments) {
          localStorage.setItem(isPilot ? 'schoolflow_canteen_monthly_payments_v3' : `schoolflow_canteen_monthly_payments_v3_${slug}`, JSON.stringify(data.canteenPayments));
          hasChanges = true;
        }
        if (data.canteenWeeklyMenu) {
          localStorage.setItem(isPilot ? 'schoolflow_canteen_weekly_menu_v2' : `schoolflow_canteen_weekly_menu_v2_${slug}`, JSON.stringify(data.canteenWeeklyMenu));
          hasChanges = true;
        }

        // 8. Synchroniser Internat
        if (data.boardingSubscriptions) {
          localStorage.setItem(isPilot ? 'schoolflow_boarding_subscriptions_v3' : `schoolflow_boarding_subscriptions_v3_${slug}`, JSON.stringify(data.boardingSubscriptions));
          hasChanges = true;
        }
        if (data.boardingPayments) {
          localStorage.setItem(isPilot ? 'schoolflow_boarding_monthly_payments_v3' : `schoolflow_boarding_monthly_payments_v3_${slug}`, JSON.stringify(data.boardingPayments));
          hasChanges = true;
        }
        // Journal mois par mois de la base (date / montant / moyen de chaque mois réglé) : lu par les pages Internat, Cantine et Transport.
        if (Array.isArray(data.serviceMonthPaymentLog)) {
          try {
            localStorage.setItem(`schoolflow_service_month_log_v1_${slug}`, JSON.stringify(data.serviceMonthPaymentLog));
          } catch (e) {}
          hasChanges = true;
        }
        if (data.boardingCapacity !== undefined) {
          localStorage.setItem(`schoolflow_boarding_capacity_${slug}`, data.boardingCapacity.toString());
          hasChanges = true;
        }
        // Ce que la base vient de renvoyer devient l'état de référence des services.
        rememberServiceBaseline(slug, data);
        }

        if (hasChanges) {
          broadcastLiveUpdate({ action: 'server_hydrated', slug });
        }
      }
}

/**
 * Valeurs de départ de l'école `slug` : celles fournies par la page SEULEMENT si elles sont bien
 * celles de cette école (les pages passent l'établissement pilote par défaut), sinon les données
 * de démonstration de cette école, sinon une identité neutre.
 */
function schoolBase(slug: string, defaultSchool?: School): School {
  const norm = slug === 'college-excellence' ? 'epc-manoi' : slug;
  const sameSchool = (s?: School) => !!s && (s.slug === slug || s.slug === norm);
  if (sameSchool(defaultSchool)) return defaultSchool as School;
  return schoolForSlug(slug);
}

/**
 * Récupère la configuration personnalisée de l'école (nom, slogan, devise, logos, ville, fondateur, etc.)
 */
export function getLiveSchool(slug: string, defaultSchool?: School): School {
  const s = getLiveSchoolRaw(slug, defaultSchool);
  // Les listes de classes de tout le logiciel suivent les cycles activés dans Paramètres.
  try {
    syncClassCatalog(s);
  } catch {}
  // Trimestre actif : calculé d'après les dates de fin saisies dans Paramètres.
  const auto = activeTermFromDates(s.termEnds);
  if (auto && auto !== s.currentTerm) return { ...s, currentTerm: auto };
  return s;
}

function getLiveSchoolRaw(slug: string, defaultSchool?: School): School {
  const base = schoolBase(slug, defaultSchool);
  const isPilot = slug === 'epc-manoi' || slug === 'college-excellence';
  if (typeof window === 'undefined') return base;

  // Lancer la réconciliation serveur et la boucle temps réel multi-appareils
  try {
    startCrossDeviceSync(slug);
  } catch (e) {}

  try {
    // 1. Chercher d'abord avec le slug spécifique
    let raw = localStorage.getItem(`${SCHOOL_SETTINGS_PREFIX}${slug}`);

    // 2. Chercher dans les écoles souscrites enregistrées
    if (!raw) {
      const registered = getRegisteredSchools();
      const found = registered.find((s) => s.slug === slug || s.id === slug);
      if (found) {
        return found;
      }
    }

    // 3. Si c'est l'école officielle par défaut (epc-manoi)
    if (!raw && isPilot) {
      raw =
        localStorage.getItem(`${SCHOOL_SETTINGS_PREFIX}epc-manoi`) ||
        localStorage.getItem('schoolflow_active_school_settings_v1');
    }

    if (raw) {
      const local = JSON.parse(raw);
      return {
        ...base,
        ...local,
        logoUrl: local.logoUrl || base.logoUrl || '',
        countryEmblemUrl: local.countryEmblemUrl || base.countryEmblemUrl || '',
        stampUrl: local.stampUrl || base.stampUrl || '',
        name: local.name || base.name || slug.toUpperCase().replace(/-/g, ' '),
        shortName: local.shortName || base.shortName || slug.slice(0, 10).toUpperCase(),
        founderName: isPilot
          ? 'LAWANI MOUSSA'
          : local.founderName || base.founderName || 'DIRECTION GÉNÉRALE',
        directorName: local.directorName || base.directorName || 'DIRECTION GÉNÉRALE',
        studiesDirectorName: local.studiesDirectorName || base.studiesDirectorName || 'Direction des Études',
        slug: slug,
      };
    }

    return base;
  } catch (error) {
    console.error('Erreur lecture localStorage school settings:', error);
    return base;
  }
}

// ═══════════════════════════════════════════════════════════════
// GESTION DU PORTAIL DE SAISIE DES NOTES (OUVERTURE / FERMETURE ADMIN)
// ═══════════════════════════════════════════════════════════════

export const GRADES_PORTAL_KEY = 'schoolflow_grades_portal_status_v1';

export interface GradesPortalStatus {
  isOpen: boolean;
  closedMessage: string;
  updatedBy: string;
  updatedAt: string;
  /**
   * Moyennes (visibles par les enseignants) : 'open' (par défaut), 'closed', ou 'scheduled'
   * (ouverture automatique entre deux dates/heures). Seule la Direction règle ceci.
   */
  averagesMode?: 'open' | 'closed' | 'scheduled';
  averagesStart?: string; // 'YYYY-MM-DDTHH:mm' (heure locale)
  averagesEnd?: string;
  /** Saisie des notes : ouverte / fermée à la main, ou PROGRAMMÉE entre deux dates et heures (heure du serveur). */
  entryMode?: 'open' | 'closed' | 'scheduled';
  entryStart?: string;
  entryEnd?: string;
  /** Maternelle / primaire : saisie des notes ouverte (défaut), fermée ou programmée, réglée à part du secondaire. */
  primaryEntryMode?: 'open' | 'closed' | 'scheduled';
  primaryEntryStart?: string;
  primaryEntryEnd?: string;
  /** Validation des bulletins par les enseignants : fermée par défaut, pilotée par la Direction. */
  validationMode?: 'open' | 'closed' | 'scheduled';
  validationStart?: string;
  validationEnd?: string;
  /** Primaire / maternelle : la Direction autorise les enseignants à consulter les bulletins. */
  primaryBulletinsForTeachers?: boolean;
  /**
   * Messages de la Direction affichés aux enseignants à CHAQUE connexion tant qu'ils sont cochés :
   * saisie des notes, clôture des notes, et un message libre.
   */
  teacherMsgs?: Record<string, { on: boolean; text: string; label?: string }>;
}

/** « entry » et « close » sont les deux messages prévus ; tout autre identifiant est un message ajouté par la Direction. */
export type TeacherMsgId = string;
export const TEACHER_MSG_DEFAULTS: Record<string, { label: string; text: string }> = {
  entry: { label: 'Saisie des notes', text: 'Merci de saisir vos notes dans la page Notes, classe par classe.' },
  close: { label: 'Clôture des notes', text: 'Merci de vérifier puis de clôturer vos notes dès que la saisie est terminée.' },
};

/** Fenêtre ouverte / fermée / programmée entre deux dates-heures (heure locale de l'appareil). */
export function isWindowOpen(
  mode: 'open' | 'closed' | 'scheduled' | undefined,
  startRaw: string | undefined,
  endRaw: string | undefined,
  fallback: 'open' | 'closed',
  now: number = Date.now()
): boolean {
  const m = mode || fallback;
  if (m === 'open') return true;
  if (m === 'closed') return false;
  const start = startRaw ? new Date(startRaw).getTime() : NaN;
  const end = endRaw ? new Date(endRaw).getTime() : NaN;
  if (Number.isNaN(start) && Number.isNaN(end)) return false;
  if (!Number.isNaN(start) && now < start) return false;
  if (!Number.isNaN(end) && now > end) return false;
  return true;
}

/** La saisie des notes est-elle ouverte à l'instant donné ? (manuelle, ou programmée par dates) */
export function isEntryOpen(status: GradesPortalStatus, now: number = Date.now()): boolean {
  if (status.entryMode === 'scheduled') return isWindowOpen('scheduled', status.entryStart, status.entryEnd, 'open', now);
  return status.isOpen;
}

/** Saisie des notes du primaire / de la maternelle : ouverte sauf si la Direction la ferme ou la programme. */
export function isPrimaryEntryOpen(status: GradesPortalStatus, now: number = Date.now()): boolean {
  return isWindowOpen(status.primaryEntryMode, status.primaryEntryStart, status.primaryEntryEnd, 'open', now);
}

/** Les moyennes sont-elles ouvertes aux enseignants à l'instant donné ? */
export function isAveragesOpen(status: GradesPortalStatus, now: number = Date.now()): boolean {
  return isWindowOpen(status.averagesMode, status.averagesStart, status.averagesEnd, 'closed', now);
}

/** La validation des bulletins est-elle ouverte aux enseignants ? (fermée par défaut) */
export function isBulletinValidationOpen(status: GradesPortalStatus, now: number = Date.now()): boolean {
  return isWindowOpen(status.validationMode, status.validationStart, status.validationEnd, 'closed', now);
}

export function getGradesPortalStatus(schoolSlug: string): GradesPortalStatus {
  const defaultStatus: GradesPortalStatus = {
    isOpen: true,
    closedMessage: 'Les portails de saisie des notes sont actuellement fermés par la Direction. Veuillez contacter l’administrateur pour ouvrir l’accès.',
    updatedBy: 'Direction des Études',
    updatedAt: '01/09/2026',
  };

  if (typeof window === 'undefined') return defaultStatus;
  const isPilot = !schoolSlug || schoolSlug === 'epc-manoi';
  try {
    if (isPilot) {
      const globalRaw = localStorage.getItem(GRADES_PORTAL_KEY);
      if (globalRaw) return JSON.parse(globalRaw);
    } else {
      const raw = localStorage.getItem(`${GRADES_PORTAL_KEY}_${schoolSlug}`);
      if (raw) return JSON.parse(raw);
    }
  } catch (e) {}

  return defaultStatus;
}

export function saveGradesPortalStatus(schoolSlug: string, status: GradesPortalStatus): void {
  if (typeof window === 'undefined') return;
  const isPilot = !schoolSlug || schoolSlug === 'epc-manoi';
  try {
    const json = JSON.stringify(status);
    if (isPilot) {
      localStorage.setItem(GRADES_PORTAL_KEY, json);
    } else {
      localStorage.setItem(`${GRADES_PORTAL_KEY}_${schoolSlug}`, json);
    }

    broadcastLiveUpdate({
      action: 'grades_portal_updated',
      portalStatus: status,
      schoolSlug,
    });
  } catch (e) {
    console.error('Erreur sauvegarde portal status:', e);
  }
}

/**
 * Enregistre les paramètres modifiés d'une école dans le stockage persistant
 * et émet un événement pour que le reçu et toutes les pages se mettent à jour immédiatement.
 */
export function saveLiveSchool(school: School, targetSlug?: string): void {
  if (typeof window === 'undefined') return;

  try {
    syncClassCatalog(school);
    const json = JSON.stringify(school);
    const activeSlug = targetSlug || school.slug;
    // Sauvegarder sur le slug spécifique
    localStorage.setItem(`${SCHOOL_SETTINGS_PREFIX}${activeSlug}`, json);
    if (activeSlug !== school.slug) {
      localStorage.setItem(`${SCHOOL_SETTINGS_PREFIX}${school.slug}`, json);
    }

    if (school.slug === 'epc-manoi' || activeSlug === 'epc-manoi') {
      localStorage.setItem(`${SCHOOL_SETTINGS_PREFIX}epc-manoi`, json);
      localStorage.setItem('schoolflow_active_school_settings_v1', json);
    }

    // Synchronisation en arrière-plan avec Supabase Cloud & API Serveur SchoolFlow
    saveSchoolToSupabase(activeSlug !== school.slug ? { ...school, slug: activeSlug } : school)
      .then((ok) => {
        if (ok !== true) notifySaveFailure('la configuration de l’école');
      })
      .catch(() => notifySaveFailure('la configuration de l’école'));
    if (typeof fetch !== 'undefined') {
      fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          slug: school.slug,
          schoolSettings: school,
        }),
      }).catch(() => {});
    }

    // Déclenchement de la diffusion temps réel parallèle
    broadcastLiveUpdate({
      action: 'school_settings_updated',
      school,
      schoolSlug: school.slug,
    });
  } catch (error) {
    console.error('Erreur sauvegarde live school:', error);
  }
}

// Helper de validation d'un élève
const isValidStudent = (stu: any): boolean => {
  return Boolean(stu && (stu.id || stu.studentNumber));
};

// Helper de normalisation et sécurisation d'un élève pour éviter tout plantage d'affichage
const normalizeStudent = (stu: any): Student => {
  const numVal = parseInt((stu?.studentNumber || stu?.id || '1').replace(/\D/g, '') || '1', 10);
  const idStr = stu?.id || `stu-${numVal.toString().padStart(3, '0')}`;
  const numStr = stu?.studentNumber || `ID-${numVal.toString().padStart(3, '0')}`;

  let rawLastName = (stu?.lastName || '').trim().toUpperCase();
  let rawFirstName = (stu?.firstName || '').trim();
  const rawFullName = (stu?.fullName || stu?.studentName || '').trim();

  // Si le nom ou prénom est manquant mais que le nom complet existe, le décomposer avec priorité NOM de famille en premier
  if ((!rawLastName || !rawFirstName) && rawFullName) {
    const parsed = splitFullNameNomFirst(rawFullName);
    if (!rawLastName) rawLastName = parsed.lastName;
    if (!rawFirstName) rawFirstName = parsed.firstName;
  }

  const finalLastName = rawLastName || 'ÉLÈVE';
  const finalFirstName = rawFirstName || '';
  const finalFullName = `${finalLastName} ${finalFirstName}`.trim() || 'Élève';

  return {
    ...stu,
    id: idStr,
    studentNumber: numStr,
    matricule: stu?.matricule || '',
    lastName: finalLastName,
    firstName: finalFirstName,
    fullName: finalFullName,
    grade: stu?.grade || '6ème',
    gender: stu?.gender === 'male' ? 'male' : 'female',
    avatar: stu?.avatar || '',
    dateOfBirth: stu?.dateOfBirth || '2015-05-12',
    guardianName: stu?.guardianName || 'Parent',
    guardianPhone: stu?.guardianPhone || stu?.whatsappPhone || '+225 01 02 03 04 05',
    whatsappPhone: stu?.whatsappPhone || stu?.guardianPhone || '+225 01 02 03 04 05',
    address: cleanDisplayAddress(stu?.address) || 'Abidjan',
    enrollmentDate: stu?.enrollmentDate || stu?.paymentDate || '2026-09-07',
    paymentDate: stu?.paymentDate || stu?.enrollmentDate || '2026-09-07',
    attendanceRate: typeof stu?.attendanceRate === 'number' ? stu.attendanceRate : 95,
    status: stu?.status || 'active',
    enrollmentType: stu?.enrollmentType || 'nouveau',
    isBoarding: Boolean(stu?.isBoarding || (stu?.notes && stu.notes.toLowerCase().includes('internat (oui)')) || (stu?.address && stu.address.toLowerCase().includes('internat (oui)'))),
  };
};

/**
 * Récupère les élèves enregistrés en local + fusionne avec les élèves existants.
 * Exclut automatiquement tous les élèves supprimés par l'administrateur.
 */
export function getLiveStudents(initialStudents: Student[] = [], schoolSlug?: string): Student[] {
  if (typeof window === 'undefined') return [];

  try {
    const slug = schoolSlug || 'epc-manoi';
    const deletedIds = getDeletedStudentIds();

    // 1. Charger depuis la clé spécifique à l'école
    const schoolKey = `${STUDENTS_STORAGE_KEY}_${slug}`;
    const rawSchool = localStorage.getItem(schoolKey);
    const schoolStudents: Student[] = rawSchool ? JSON.parse(rawSchool) : [];

    // 2. Charger depuis la clé globale UNIQUEMENT pour l'établissement pilote (EPC MANOI)
    let globalStudents: Student[] = [];
    let fallbackStudents: Student[] = [];
    if (slug === 'epc-manoi') {
      const rawGlobal = localStorage.getItem(STUDENTS_STORAGE_KEY);
      globalStudents = rawGlobal ? JSON.parse(rawGlobal) : [];

      const rawManoi = localStorage.getItem(`${STUDENTS_STORAGE_KEY}_epc-manoi`);
      const manoiStudents: Student[] = rawManoi ? JSON.parse(rawManoi) : [];
      fallbackStudents = manoiStudents;
    }

    // Les fiches déjà enregistrées en base (identifiant UUID définitif) passent toujours avant les
    // copies locales provisoires (« stu-185 ») : sinon une copie locale ancienne pouvait masquer la
    // vraie fiche portant le même numéro.
    const isPersisted = (s: Student) => Boolean(s && s.id && UUID_PATTERN.test(s.id));
    const rawCandidates = [
      ...schoolStudents,
      ...fallbackStudents,
      ...globalStudents,
      ...(initialStudents || []),
    ];
    const allCandidates = [...rawCandidates.filter(isPersisted), ...rawCandidates.filter((s) => !isPersisted(s))];

    const seenIds = new Set<string>();
    const seenNumbers = new Set<string>();
    const seenNames = new Set<string>();
    const seenMatricules = new Set<string>();
    const uniqueStudents: Student[] = [];
    // Photographie de la base, appliquée AVANT l'anti-doublon (voir plus bas).
    const dbSnapshot = readDatabaseSnapshot(slug);

    // Priorité absolue aux élèves enregistrés
    for (const candidate of allCandidates) {
      let stu = candidate;
      if (!isValidStudent(stu)) continue;
      // Écart 199 / 198 : une vieille copie d'un élève SUPPRIMÉ portait un numéro (« ID-185 »)
      // que la renumérotation avait donné à un autre enfant. Elle passait l'anti-doublon la
      // première et faisait écarter le vrai élève, puis était elle-même retirée : un élève de moins
      // à l'écran. Désormais, une fiche de la base absente de la base est écartée tout de suite,
      // et chaque fiche reprend le numéro que la base lui donne aujourd'hui.
      if (dbSnapshot && isPersisted(stu)) {
        if (!isInDatabaseOrPending(stu, dbSnapshot)) continue;
        const currentNumber = dbSnapshot.numberById.get(stu.id);
        if (currentNumber && currentNumber !== stu.studentNumber) stu = { ...stu, studentNumber: currentNumber };
      }
      if (isLegacyDemoStudent(stu)) continue;
      if (
        deletedIds.has(stu.id) ||
        (stu.studentNumber && deletedIds.has(stu.studentNumber)) ||
        (stu.matricule && deletedIds.has(stu.matricule))
      )
        continue;

      if (
        (stu.studentNumber && /^ID-2026\d+$/i.test(stu.studentNumber)) ||
        (stu.id && /^ID-2026\d+$/i.test(stu.id)) ||
        stu.matricule === 'MAT-2026' ||
        stu.studentNumber === 'MAT-2026'
      )
        continue;

      const idKey = stu.id || stu.studentNumber;
      const numKey = stu.studentNumber || stu.id;
      const nameKey = (stu.fullName || `${stu.lastName || ''} ${stu.firstName || ''}`)
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]/g, ' ')
        .split(/\s+/)
        .filter(Boolean)
        .sort()
        .join(' ');
      const matKey = (stu.matricule || '').trim().toUpperCase();

      // Le nom ne sert à écarter qu'une copie locale provisoire d'un élève déjà présent : deux fiches
      // enregistrées en base portant le même nom sont deux enfants différents (ex : deux « BAMBA Awa »
      // en CE2 et en 6ème), qui étaient jusqu'ici fusionnés et faisaient baisser l'effectif affiché.
      // Deux fiches de la base (identifiants définitifs différents) sont toujours deux enfants
      // différents : la base garantit déjà l'unicité des numéros. L'anti-doublon par numéro, nom ou
      // matricule ne sert qu'à écarter les copies locales provisoires.
      const persisted = isPersisted(stu);
      if (
        seenIds.has(idKey) ||
        (!persisted && seenNumbers.has(numKey)) ||
        (!persisted && nameKey && seenNames.has(nameKey)) ||
        (!persisted && matKey && matKey !== '' && seenMatricules.has(matKey))
      ) {
        continue;
      }

      seenIds.add(idKey);
      seenNumbers.add(numKey);
      if (nameKey) seenNames.add(nameKey);
      if (matKey) seenMatricules.add(matKey);
      uniqueStudents.push(normalizeStudent(stu));
    }

    // Réconciliation automatique : si des factures locales existent sans objet élève correspondant, les réintégrer immédiatement
    try {
      const rawInvoicesSchool = localStorage.getItem(`${INVOICES_STORAGE_KEY}_${slug}`);
      const isPilotSchool = slug === 'epc-manoi';
      const rawInvoicesGlobal = isPilotSchool ? localStorage.getItem(INVOICES_STORAGE_KEY) : null;
      const candidateInvoices: Invoice[] = [
        ...(rawInvoicesSchool ? JSON.parse(rawInvoicesSchool) : []),
        ...(rawInvoicesGlobal ? JSON.parse(rawInvoicesGlobal) : []),
      ];

      for (const inv of candidateInvoices) {
        if (!inv || !inv.invoiceNumber) continue;
        if (
          deletedIds.has(inv.id) ||
          deletedIds.has(inv.studentId) ||
          deletedIds.has(inv.invoiceNumber)
        )
          continue;

        // PROTECTION ABSOLUE : Les factures de prestations de services (Internat, Cantine, Transport)
        // ne doivent JAMAIS recréer ou dédoubler un élève dans la liste des inscriptions !
        const feeLower = (inv.feeType || '').toLowerCase();
        if (
          feeLower.includes('internat') ||
          feeLower.includes('cantine') ||
          feeLower.includes('transport') ||
          inv.invoiceNumber.startsWith('QUI-INT-') ||
          inv.invoiceNumber.startsWith('QUI-CAN-') ||
          inv.invoiceNumber.startsWith('QUI-TRA-')
        ) {
          continue;
        }

        // Vérification anti-doublon par nom (ordre des mots insensible) ou identifiant déjà existant
        const alreadyExists = uniqueStudents.some(
          (s) =>
            s.id === inv.studentId ||
            (inv.studentId && s.studentNumber === inv.studentId) ||
            s.studentNumber === inv.invoiceNumber ||
            (s.fullName && inv.studentName && normalizeWords(s.fullName) === normalizeWords(inv.studentName))
        );
        if (alreadyExists) continue;

        const idKey = inv.studentId || inv.id || inv.invoiceNumber;
        const numKey = inv.invoiceNumber || inv.studentId || inv.id;
        if (!seenIds.has(idKey) && !seenNumbers.has(numKey)) {
          // Extraire strictement la séquence terminale pour éviter ID-2026002
          const matchSeq = inv.invoiceNumber.match(/(\d+)$/);
          const numVal = matchSeq ? parseInt(matchSeq[1], 10) : 1;
          const targetStudentNumber = `ID-${numVal.toString().padStart(3, '0')}`;
          if (seenNumbers.has(targetStudentNumber)) continue;

          const parsed = splitFullNameNomFirst(inv.studentName || 'Élève');
          const lastName = parsed.lastName || 'ÉLÈVE';
          const firstName = parsed.firstName || '';
          const fullName = `${lastName} ${firstName}`.trim() || inv.studentName || 'Élève';

          const reconstructedStudent: Student = {
            id: inv.studentId || `stu-${numVal.toString().padStart(3, '0')}`,
            studentNumber: targetStudentNumber,
            matricule: (inv as any).matricule || '',
            firstName,
            lastName,
            fullName,
            grade: inv.studentGrade || '6ème',
            gender: inv.studentGender || 'female',
            avatar: inv.studentAvatar || '',
            dateOfBirth: '2015-05-12',
            guardianName: inv.guardianName || 'Parent',
            guardianPhone: inv.guardianPhone || '+225 01 02 03 04 05',
            whatsappPhone: inv.guardianPhone || '+225 01 02 03 04 05',
            address: 'Abidjan',
            enrollmentDate: inv.issueDate || '2026-08-27',
            attendanceRate: 95,
            status: 'active',
            enrollmentType: inv.enrollmentType || 'nouveau',
            tuitionAmount: inv.amount || 0,
            discountAmount: inv.discountAmount || 0,
            netAmount: inv.netAmount !== undefined ? inv.netAmount : (inv.amount || 0),
            paidAmount: inv.paidAmount || 0,
            balanceRemaining: inv.balanceRemaining !== undefined ? inv.balanceRemaining : Math.max(0, (inv.amount || 0) - (inv.paidAmount || 0)),
            tuitionStatus: (inv.balanceRemaining === 0 || inv.status === 'paid') ? 'paid' : (inv.paidAmount && inv.paidAmount > 0) ? 'partial' : 'unpaid',
            paymentDate: inv.issueDate || '2026-08-27',
            paymentMethod: inv.paymentMethod || 'Espèces en caisse',
            installments: inv.installments,
            isBoarding: false,
          };

          seenIds.add(idKey);
          seenNumbers.add(numKey);
          uniqueStudents.push(reconstructedStudent);
        }
      }
    } catch (e) {}

    // Initialisation EPC MANOI : n'ajouter les candidats initiaux que s'ils n'ont JAMAIS été supprimés
    if (slug === 'epc-manoi') {
      const candidates = [...initialStudents, ...mockStudents];
      for (const stu of candidates) {
        if (!isValidStudent(stu)) continue;
        const targetNum = stu.studentNumber;
        if (
          deletedIds.has(stu.id) ||
          (targetNum && deletedIds.has(targetNum)) ||
          (stu.matricule && deletedIds.has(stu.matricule))
        ) {
          continue;
        }
        const exists = uniqueStudents.some(
          (u) =>
            u.id === stu.id ||
            (targetNum && u.studentNumber === targetNum) ||
            (stu.matricule && u.matricule === stu.matricule) ||
            (u.fullName && stu.fullName && normalizeWords(u.fullName) === normalizeWords(stu.fullName))
        );
        if (!exists) {
          uniqueStudents.push(normalizeStudent(stu));
        }
      }
    }

    // Alignement sur la base (voir isInDatabaseOrPending)
    const snapshot = readDatabaseSnapshot(slug);
    const alignedStudents = snapshot ? uniqueStudents.filter((s) => isInDatabaseOrPending(s, snapshot)) : uniqueStudents;

    // Trier chronologiquement selon le numéro séquentiel
    const sortedChronologically = alignedStudents.sort((a, b) => {
      const numA = parseInt(a.studentNumber?.replace(/\D/g, '') || '0', 10);
      const numB = parseInt(b.studentNumber?.replace(/\D/g, '') || '0', 10);
      return numA - numB;
    });

    return sortedChronologically;
  } catch (error) {
    console.error('Erreur lecture localStorage students:', error);
    return [];
  }
}

/**
 * Récupère les factures / quittances enregistrées en local + fusionne avec les factures existantes.
 * Exclut automatiquement les factures des élèves supprimés.
 */
export function getLiveInvoices(initialInvoices: Invoice[] = [], schoolSlug?: string): Invoice[] {
  if (typeof window === 'undefined') return [];

  try {
    const slug = schoolSlug || 'epc-manoi';
    const deletedIds = getDeletedStudentIds();

    // Déclencher la synchronisation multi-terminaux (PC <-> Smartphone)
    startCrossDeviceSync(slug);

    // 1. Charger depuis la clé spécifique à l'école
    const schoolKey = `${INVOICES_STORAGE_KEY}_${slug}`;
    const rawSchool = localStorage.getItem(schoolKey);
    const schoolInvoices: Invoice[] = rawSchool ? JSON.parse(rawSchool) : [];

    // 2. Charger depuis la clé globale UNIQUEMENT pour l'établissement pilote (EPC MANOI)
    let globalInvoices: Invoice[] = [];
    if (slug === 'epc-manoi') {
      const rawGlobal = localStorage.getItem(INVOICES_STORAGE_KEY);
      globalInvoices = rawGlobal ? JSON.parse(rawGlobal) : [];
    }

    // 3. Clés démo
    let fallbackInvoices: Invoice[] = [];
    if (slug === 'epc-manoi') {
      const rawManoi = localStorage.getItem(`${INVOICES_STORAGE_KEY}_epc-manoi`);
      const manoiInvoices: Invoice[] = rawManoi ? JSON.parse(rawManoi) : [];
      fallbackInvoices = manoiInvoices;
    }

    // Marquage de la source : localStorage en priorité haute, mockInvoices en priorité basse
    const localCandidates = [
      ...schoolInvoices.map(inv => ({ ...inv, _source: 0 })),
      ...fallbackInvoices.map(inv => ({ ...inv, _source: 1 })),
      ...globalInvoices.map(inv => ({ ...inv, _source: 2 })),
    ];
    const mockCandidates = (initialInvoices || []).map(inv => ({ ...inv, _source: 3 }));
    const allCandidates = [...localCandidates, ...mockCandidates];

    // Récupérer les élèves en direct pour synchroniser les métadonnées
    const rawStudents = localStorage.getItem(`${STUDENTS_STORAGE_KEY}_${slug}`) || localStorage.getItem(STUDENTS_STORAGE_KEY);
    const localStudents: Student[] = rawStudents ? JSON.parse(rawStudents) : [];
    const studentMap = new Map<string, Student>();
    for (const stu of localStudents) {
      if (stu.id) studentMap.set(stu.id, stu);
      if (stu.studentNumber) studentMap.set(stu.studentNumber, stu);
    }

    const seenIds = new Set<string>();
    const seenNumbers = new Set<string>();
    const seenStudentIds = new Set<string>();
    const seenStudentNumbers = new Set<string>();
    const uniqueInvoices: Invoice[] = [];

    // Tri : localStorage d'abord (source 0/1/2), REC- en tête dans chaque groupe, mockInvoices en dernier (source 3)
    const sortedCandidates = [...allCandidates].sort((a: any, b: any) => {
      // 1. Priorité de source : localStorage (0/1/2) avant mocks (3)
      if ((a._source ?? 9) !== (b._source ?? 9)) return (a._source ?? 9) - (b._source ?? 9);
      // 2. Au sein du même groupe : REC- en tête
      const aIsRec = (a.invoiceNumber || '').startsWith('REC-') ? 0 : 1;
      const bIsRec = (b.invoiceNumber || '').startsWith('REC-') ? 0 : 1;
      return aIsRec - bIsRec;
    });

    for (const inv of sortedCandidates) {
      if (!inv || !inv.invoiceNumber) continue;
      if (deletedIds.has(inv.id) || deletedIds.has(inv.studentId) || deletedIds.has(inv.invoiceNumber)) continue;

      const numDigits = inv.invoiceNumber.replace(/\D/g, '');
      const recKey = numDigits ? `REC-2026-${parseInt(numDigits, 10).toString().padStart(3, '0')}` : '';
      const idKey = numDigits ? `ID-${parseInt(numDigits, 10).toString().padStart(3, '0')}` : '';

      const isServiceInvoice =
        (inv.feeType || '').toLowerCase().includes('internat') ||
        (inv.feeType || '').toLowerCase().includes('cantine') ||
        (inv.feeType || '').toLowerCase().includes('transport') ||
        (inv.invoiceNumber || '').startsWith('QUI-');

      // Sécurité anti-doublon absolue : ne jamais enregistrer deux fois le même reçu ou élève
      const alreadySeen = isServiceInvoice
        ? seenIds.has(inv.id) || seenNumbers.has(inv.invoiceNumber)
        : seenIds.has(inv.id) ||
          seenNumbers.has(inv.invoiceNumber) ||
          (recKey && seenNumbers.has(recKey)) ||
          (idKey && seenNumbers.has(idKey)) ||
          (inv.studentId && seenStudentIds.has(inv.studentId));

      if (!alreadySeen) {
        seenIds.add(inv.id);
        seenNumbers.add(inv.invoiceNumber);
        if (!isServiceInvoice) {
          if (recKey) seenNumbers.add(recKey);
          if (idKey) seenNumbers.add(idKey);
          if (inv.studentId) {
            seenStudentIds.add(inv.studentId);
            seenIds.add(inv.studentId);
          }
        }

        // Si l'élève a été modifié, mettre à jour les coordonnées dans la facture
        const matchingStu = studentMap.get(inv.studentId) || studentMap.get(inv.invoiceNumber);
        if (matchingStu && isServiceInvoice) {
          // Reçu d'internat / cantine / transport : on met à jour le nom et la classe SEULEMENT.
          // Avant, il recevait aussi les montants et les VERSEMENTS DE SCOLARITÉ de l'élève : le
          // journal des encaissements comptait alors ces versements une fois par reçu (doublés pour
          // un interne, triplés avec la cantine) et le reçu affichait les montants de scolarité.
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          const { _source: _s0, ...svcClean } = inv as any;
          uniqueInvoices.push({
            ...svcClean,
            studentName: matchingStu.fullName || `${matchingStu.firstName} ${matchingStu.lastName}`.trim(),
            studentGrade: matchingStu.grade || inv.studentGrade,
            studentGender: matchingStu.gender || inv.studentGender,
            guardianName: matchingStu.guardianName || inv.guardianName,
            guardianPhone: matchingStu.whatsappPhone || matchingStu.guardianPhone || inv.guardianPhone,
          });
        } else if (matchingStu) {
          if (matchingStu.id) {
            seenStudentIds.add(matchingStu.id);
            seenIds.add(matchingStu.id);
          }
          if (matchingStu.studentNumber) {
            seenStudentNumbers.add(matchingStu.studentNumber);
            seenNumbers.add(matchingStu.studentNumber);
          }

          // Les versements de la fiche sont la référence et ne sont JAMAIS masqués : avant, une
          // règle (« total payé ≤ droits d'inscription », ancien statut « non payé »…) pouvait
          // vider les versements d'un élève qui avait réellement payé, et les retirer du journal.
          const sanitizedInstallments = matchingStu.installments || inv.installments || {};

          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          const { _source: _s1, ...invClean } = inv as any;
          uniqueInvoices.push({
            ...invClean,
            studentName: matchingStu.fullName || `${matchingStu.firstName} ${matchingStu.lastName}`.trim(),
            studentGrade: matchingStu.grade || inv.studentGrade,
            studentGender: matchingStu.gender || inv.studentGender,
            guardianName: matchingStu.guardianName || inv.guardianName,
            guardianPhone: matchingStu.whatsappPhone || matchingStu.guardianPhone || inv.guardianPhone,
            enrollmentType: matchingStu.enrollmentType || inv.enrollmentType,
            amount: matchingStu.tuitionAmount || inv.amount,
            paidAmount: matchingStu.paidAmount !== undefined ? matchingStu.paidAmount : inv.paidAmount,
            discountAmount: matchingStu.discountAmount !== undefined ? matchingStu.discountAmount : inv.discountAmount,
            netAmount: matchingStu.netAmount !== undefined ? matchingStu.netAmount : inv.netAmount,
            balanceRemaining: matchingStu.balanceRemaining !== undefined ? matchingStu.balanceRemaining : inv.balanceRemaining,
            installments: sanitizedInstallments,
            paymentMethod: matchingStu.paymentMethod || inv.paymentMethod,
          });
        } else {
          // eslint-disable-next-line @typescript-eslint/no-unused-vars
          const { _source: _s2, ...invClean2 } = inv as any;
          uniqueInvoices.push(invClean2);
        }
      }
    }

    // Auto-réconciliation réciproque : UNIQUEMENT pour les élèves sans AUCUNE facture existante
    for (const stu of localStudents) {
      if (!stu || !stu.studentNumber) continue;
      if (deletedIds.has(stu.id) || deletedIds.has(stu.studentNumber)) continue;

      // NE PAS créer de fausse facture de scolarité pour un élève qui n'a été enregistré qu'à l'internat
      if (stu.isBoarding && (!stu.registrationFee || stu.registrationFee === 0) && (!stu.installments || !stu.installments.versement1?.amount)) {
        continue;
      }

      const numVal = parseInt(stu.studentNumber?.replace(/\D/g, '') || '1', 10);
      const recFormat = numVal ? `ID-${numVal.toString().padStart(3, '0')}` : (stu.studentNumber || 'ID-001');
      const idCode = stu.studentNumber || recFormat;

      // Si l'élève a DÉJÀ une facture enregistrée, NE JAMAIS CRÉER DE DOUBLON !
      if (
        seenStudentIds.has(stu.id) ||
        seenStudentNumbers.has(idCode) ||
        seenIds.has(stu.id) ||
        seenNumbers.has(idCode) ||
        seenNumbers.has(recFormat)
      ) {
        continue;
      }

      const reconstructedInvoice: Invoice = {
        id: `inv-${numVal.toString().padStart(3, '0')}`,
        invoiceNumber: recFormat,
        studentId: stu.id,
        studentName: stu.fullName || `${stu.firstName} ${stu.lastName}`.trim(),
        studentAvatar: stu.avatar,
        studentGrade: stu.grade,
        studentGender: stu.gender,
        guardianName: stu.guardianName,
        guardianPhone: stu.whatsappPhone || stu.guardianPhone,
        feeType: "Frais d'inscription & Scolarité",
        registrationFee: stu.registrationFee,
        amount: stu.tuitionAmount || 0,
        discountAmount: stu.discountAmount || 0,
        netAmount: stu.netAmount !== undefined ? stu.netAmount : (stu.tuitionAmount || 0),
        paidAmount: stu.paidAmount || 0,
        balanceRemaining: stu.balanceRemaining !== undefined ? stu.balanceRemaining : Math.max(0, (stu.tuitionAmount || 0) - (stu.paidAmount || 0)),
        paymentMethod: stu.paymentMethod || 'Espèces en caisse',
        enrollmentType: stu.enrollmentType || 'nouveau',
        installments: stu.installments || {},
        issueDate: stu.enrollmentDate || stu.paymentDate || '2026-08-27',
        dueDate: stu.enrollmentDate || stu.paymentDate || '2026-08-27',
        status: (stu.balanceRemaining === 0 || stu.tuitionStatus === 'paid') ? 'paid' : (stu.paidAmount && stu.paidAmount > 0) ? 'partial' : 'sent',
      };

      seenIds.add(stu.id);
      seenIds.add(reconstructedInvoice.id);
      seenNumbers.add(idCode);
      seenNumbers.add(recFormat);
      seenStudentIds.add(stu.id);
      seenStudentNumbers.add(idCode);
      uniqueInvoices.push(reconstructedInvoice);
    }

    // Auto-consolidation des souscriptions d'internat pour le journal des encaissements
    try {
      const isPilotForBoarding = slug === 'epc-manoi';
      const rawBoarding = localStorage.getItem(isPilotForBoarding ? 'schoolflow_boarding_subscriptions_v3' : `schoolflow_boarding_subscriptions_v3_${slug}`);
      const rawBoardingPay = localStorage.getItem(isPilotForBoarding ? 'schoolflow_boarding_monthly_payments_v3' : `schoolflow_boarding_monthly_payments_v3_${slug}`);
      if (rawBoarding) {
        const boardingSubs: any[] = JSON.parse(rawBoarding);
        const monthlyPayments: Record<string, Record<string, boolean>> = rawBoardingPay ? JSON.parse(rawBoardingPay) : {};

        for (const b of boardingSubs) {
          if (!b || !b.studentId) continue;
          if (deletedIds.has(b.studentId) || (b.matricule && deletedIds.has(b.matricule))) continue;

          const months = monthlyPayments[b.studentId] || (b.matricule ? monthlyPayments[b.matricule] : {}) || {};
          const paidMonths = Object.keys(months).filter((m) => months[m]);
          const paidCount = paidMonths.length;
          const rate = typeof b.monthlyRate === 'number' && b.monthlyRate > 0 ? b.monthlyRate : 25000;
          const totalPaid = paidCount * rate;
          const totalDue = rate * 9;
          const matchingStu = studentMap.get(b.studentId) || (b.matricule ? studentMap.get(b.matricule) : undefined);

          const d = new Date();
          const todayStr = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          const finalDate = b.paymentDate || matchingStu?.paymentDate || matchingStu?.enrollmentDate || '2026-09-07';
          const notesText = paidCount > 0
            ? `${paidCount} mois ${paidCount > 1 ? 'réglés' : 'réglé'} (${paidMonths.join(', ')})`
            : 'Internat & Pensionnat';

          // Vérifier si une facture existe déjà dans uniqueInvoices
          const existingInvIdx = uniqueInvoices.findIndex(
            (inv) =>
              (inv.studentId === b.studentId || (b.matricule && inv.invoiceNumber?.includes(b.matricule))) &&
              ((inv.feeType || '').toLowerCase().includes('internat') || (inv.id || '').includes('boarding'))
          );

          if (existingInvIdx >= 0) {
            // Mettre à jour la facture avec les données réelles consolidées
            if (totalPaid > 0) {
              uniqueInvoices[existingInvIdx] = {
                ...uniqueInvoices[existingInvIdx],
                studentName: b.studentName || matchingStu?.fullName || uniqueInvoices[existingInvIdx].studentName,
                amount: totalDue > 0 ? totalDue : totalPaid,
                netAmount: totalDue > 0 ? totalDue : totalPaid,
                paidAmount: totalPaid,
                balanceRemaining: Math.max(0, totalDue - totalPaid),
                issueDate: finalDate,
                dueDate: finalDate,
                status: totalDue > 0 && totalPaid >= totalDue ? 'paid' : 'partial',
                notes: notesText,
              };
            }
            continue;
          }

          const boardInvId = `inv-boarding-${b.studentId}`;
          const cleanNum = b.matricule ? b.matricule.replace(/\D/g, '').slice(-4) : (matchingStu?.studentNumber ? matchingStu.studentNumber.replace(/\D/g, '').slice(-4) : b.studentId.replace(/\D/g, '').slice(-4));
          const boardInvNum = `QUI-INT-${cleanNum || '001'}`;

          if (!seenIds.has(boardInvId) && !seenNumbers.has(boardInvNum)) {
            if (totalPaid <= 0) continue; // Pas de versement -> ne pas encombrer le journal de caisse

            seenIds.add(boardInvId);
            seenNumbers.add(boardInvNum);
            uniqueInvoices.push({
              id: boardInvId,
              invoiceNumber: boardInvNum,
              studentId: b.studentId,
              studentName: b.studentName || (matchingStu?.fullName || 'Pensionnaire'),
              studentAvatar: matchingStu?.avatar || '',
              studentGrade: b.className || matchingStu?.grade || '6ème',
              studentGender: b.gender === 'F' ? 'female' : (b.gender === 'M' ? 'male' : (matchingStu?.gender || 'male')),
              guardianName: matchingStu?.guardianName || 'Parent / Tuteur',
              guardianPhone: b.parentContact || matchingStu?.guardianPhone || '+225 00 00 00 00',
              feeType: 'Internat & Pensionnat',
              amount: totalDue > 0 ? totalDue : totalPaid,
              discountAmount: 0,
              netAmount: totalDue > 0 ? totalDue : totalPaid,
              paidAmount: totalPaid,
              balanceRemaining: Math.max(0, totalDue - totalPaid),
              paymentMethod: 'Espèces',
              enrollmentType: matchingStu?.enrollmentType || 'nouveau',
              issueDate: finalDate,
              dueDate: finalDate,
              status: totalDue > 0 && totalPaid >= totalDue ? 'paid' : totalPaid > 0 ? 'partial' : 'sent',
              notes: notesText,
              schoolSlug: slug,
              schoolId: slug,
            });
          }
        }
      }
    } catch (e) {}

    // GARANTIE ABSOLUE EPC MANOI : s'assurer que les 15 factures officielles sont TOUJOURS présentes dans la liste
    if (slug === 'epc-manoi') {
      const candidates = [...initialInvoices, ...mockInvoices];
      for (const inv of candidates) {
        if (!inv || !inv.invoiceNumber) continue;
        const exists = uniqueInvoices.some(
          (u) =>
            u.id === inv.id ||
            u.invoiceNumber === inv.invoiceNumber ||
            (inv.studentId && u.studentId === inv.studentId)
        );
        if (!exists) {
          uniqueInvoices.push(inv);
        }
      }
    }

    // Fallback aux factures initiales uniquement si le stockage n'a JAMAIS été initialisé
    const hasInitializedInvoices = rawSchool !== null || (slug === 'epc-manoi' && localStorage.getItem(INVOICES_STORAGE_KEY) !== null);
    if (!hasInitializedInvoices && uniqueInvoices.length === 0 && (slug === 'epc-manoi')) {
      const status = getSchoolSubscription('epc-manoi');
      if (!status.isDataReset) {
        for (const inv of initialInvoices) {
          if (!inv || !inv.invoiceNumber) continue;
          if (deletedIds.has(inv.id) || deletedIds.has(inv.studentId) || deletedIds.has(inv.invoiceNumber)) continue;
          if (!seenIds.has(inv.id) && !seenNumbers.has(inv.invoiceNumber)) {
            seenIds.add(inv.id);
            seenNumbers.add(inv.invoiceNumber);
            uniqueInvoices.push(inv);
          }
        }
      }
    }

    return uniqueInvoices;
  } catch (error) {
    console.error('Erreur lecture localStorage invoices:', error);
    return [];
  }
}

/**
 * Enregistre un nouvel élève et son encaissement associé dans le stockage persistant,
 * et propage un événement custom pour mettre à jour instantanément les autres composants.
 */
export function saveRegisteredStudent(
  student: Student,
  invoice: Invoice,
  schoolSlug: string = 'epc-manoi',
  opts: { expectedVersements?: number[] | null } = {}
): Promise<StudentSaveResult> {
  if (typeof window === 'undefined') return Promise.resolve('pending');

  let result: Promise<StudentSaveResult> = Promise.resolve('pending');
  try {
    const slug = schoolSlug || 'epc-manoi';

    // 0. Débloquer l'ID s'il était précédemment dans la liste des supprimés
    try {
      const rawDeleted = localStorage.getItem(DELETED_STUDENTS_STORAGE_KEY);
      if (rawDeleted) {
        const deletedArr: string[] = JSON.parse(rawDeleted);
        const cleaned = deletedArr.filter(
          (id) =>
            id !== student.id &&
            id !== student.studentNumber &&
            id !== invoice.id &&
            id !== invoice.invoiceNumber &&
            id !== `stu-${student.studentNumber.replace(/\D/g, '').padStart(3, '0')}`
        );
        localStorage.setItem(DELETED_STUDENTS_STORAGE_KEY, JSON.stringify(cleaned));
      }
    } catch (e) {}

    // École pilote uniquement : la clé globale non suffixée contient les vraies données de
    // production d'epc-manoi. Toute autre école qui inscrit un élève NE DOIT JAMAIS y toucher -
    // c'était le cas ici pour CHAQUE inscription d'élève, quelle que soit l'école, injectant ses
    // élèves dans le registre réel du pilote (et pouvant même en remplacer un si l'id/numéro
    // généré coïncidait).
    const isPilotSave = slug === 'epc-manoi';

    // 1. Sauvegarder dans la clé globale (pilote uniquement)
    const rawStudents = isPilotSave ? localStorage.getItem(STUDENTS_STORAGE_KEY) : null;
    const prevStudents: Student[] = rawStudents ? JSON.parse(rawStudents) : [];
    const studentWithSlug = {
      ...student,
      address: cleanDisplayAddress(student.address),
      schoolSlug: slug,
      schoolId: slug,
      enrollmentType: student.enrollmentType || 'nouveau',
      updatedAt: student.updatedAt || new Date().toISOString(),
    };
    if (isPilotSave) {
      const filteredStudents = prevStudents.filter(
        (s) => s.id !== student.id && s.studentNumber !== student.studentNumber
      );
      const updatedStudents = [studentWithSlug, ...filteredStudents];
      localStorage.setItem(STUDENTS_STORAGE_KEY, JSON.stringify(updatedStudents));
    }

    // 2. Sauvegarder dans la clé spécifique à l'école
    const schoolKey = `${STUDENTS_STORAGE_KEY}_${slug}`;
    const rawSchool = localStorage.getItem(schoolKey);
    const prevSchool: Student[] = rawSchool ? JSON.parse(rawSchool) : [];
    const filteredSchool = prevSchool.filter(
      (s) => s.id !== student.id && s.studentNumber !== student.studentNumber
    );
    localStorage.setItem(schoolKey, JSON.stringify([studentWithSlug, ...filteredSchool]));

    if (slug === 'epc-manoi') {
      localStorage.setItem(`${STUDENTS_STORAGE_KEY}_epc-manoi`, JSON.stringify([studentWithSlug, ...filteredSchool]));
    }

    // 3. Sauvegarder la facture dans la clé globale (pilote uniquement)
    const rawInvoices = isPilotSave ? localStorage.getItem(INVOICES_STORAGE_KEY) : null;
    const prevInvoices: Invoice[] = rawInvoices ? JSON.parse(rawInvoices) : [];
    const invoiceWithSlug = { ...invoice, schoolSlug: slug, schoolId: slug };
    if (isPilotSave) {
      // Dedoublonnage par eleve + type de frais (pas seulement par id/numero de recu) : le
      // numero de recu peut changer de format au fil du temps, ce qui laisserait sinon une
      // ancienne facture orpheline en plus de la nouvelle et fausserait le Solde Net de Caisse.
      const filteredInvoices = prevInvoices.filter(
        (inv) =>
          inv.id !== invoice.id &&
          inv.invoiceNumber !== invoice.invoiceNumber &&
          !(inv.studentId === invoice.studentId && inv.feeType === invoice.feeType)
      );
      const updatedInvoices = [invoiceWithSlug, ...filteredInvoices];
      localStorage.setItem(INVOICES_STORAGE_KEY, JSON.stringify(updatedInvoices));
    }

    // 4. Sauvegarder la facture dans la clé spécifique à l'école
    const invSchoolKey = `${INVOICES_STORAGE_KEY}_${slug}`;
    const rawInvSchool = localStorage.getItem(invSchoolKey);
    const prevInvSchool: Invoice[] = rawInvSchool ? JSON.parse(rawInvSchool) : [];
    const filteredInvSchool = prevInvSchool.filter(
      (inv) =>
        inv.id !== invoice.id &&
        inv.invoiceNumber !== invoice.invoiceNumber &&
        !(inv.studentId === invoice.studentId && inv.feeType === invoice.feeType)
    );
    localStorage.setItem(invSchoolKey, JSON.stringify([invoiceWithSlug, ...filteredInvSchool]));

    if (slug === 'epc-manoi') {
      localStorage.setItem(`${INVOICES_STORAGE_KEY}_epc-manoi`, JSON.stringify([invoiceWithSlug, ...filteredInvSchool]));
    }

    // 5. Synchronisation Supabase Cloud & API Serveur SchoolFlow en arrière-plan (étudiant d'abord puis facture)
    //    Seuls CET élève et CETTE facture partent : l'ancien envoi de toute la liste réécrivait
    //    les 211 fiches à chaque inscription (et pouvait écraser une modification faite ailleurs).
    //    Élève déjà en base : passage par le panier d'attente, avec contrôle des versements par la
    //    base (jamais d'écrasement d'un versement saisi ailleurs), et renvoi automatique sans réseau.
    if (UUID_PATTERN.test(student.id)) {
      result = queueStudentSave(slug, studentWithSlug, invoiceWithSlug, false, opts.expectedVersements ?? null);
    } else {
      // Nouvel élève : s'il n'est pas confirmé ici, la synchronisation le renverra (copie provisoire).
      result = saveStudentToSupabase(studentWithSlug, slug)
        .then((okStudent) => (okStudent === true ? saveInvoiceToSupabase(invoiceWithSlug, slug) : false))
        .then((ok): StudentSaveResult => (ok === true ? 'ok' : 'pending'))
        .catch((): StudentSaveResult => 'pending');
    }

    // 6. Diffusion temps réel parallèle immédiate à toutes les interfaces
    broadcastLiveUpdate({
      action: 'student_registered',
      student: studentWithSlug,
      invoice: invoiceWithSlug,
      schoolSlug: slug,
      // Nouvelle inscription seulement (id provisoire) : une simple modification de fiche ne notifie personne.
      isNew: !UUID_PATTERN.test(student.id),
    });
  } catch (error) {
    console.error('Erreur sauvegarde live-store:', error);
  }
  return result;
}

/**
 * Sauvegarde ou met à jour une facture de prestation (Transport, Cantine, Internat, etc.)
 * dans le stockage persistant, Supabase Cloud et l'API serveur,
 * et diffuse immédiatement l'événement pour affichage dans le journal du Tableau de Bord.
 */
export function saveLivePaymentInvoice(invoice: Invoice, schoolSlug: string = 'epc-manoi'): void {
  if (typeof window === 'undefined') return;

  try {
    const slug = schoolSlug || 'epc-manoi';
    const isPilotSave = slug === 'epc-manoi';
    const invoiceWithSlug: Invoice = { ...invoice, schoolSlug: slug, schoolId: slug };

    // 1. Sauvegarder dans la clé globale (pilote uniquement)
    if (isPilotSave) {
      const rawInvoices = localStorage.getItem(INVOICES_STORAGE_KEY);
      const prevInvoices: Invoice[] = rawInvoices ? JSON.parse(rawInvoices) : [];
      const filteredInvoices = prevInvoices.filter(
        (inv) => inv.id !== invoice.id && inv.invoiceNumber !== invoice.invoiceNumber
      );
      const updatedInvoices = [invoiceWithSlug, ...filteredInvoices];
      localStorage.setItem(INVOICES_STORAGE_KEY, JSON.stringify(updatedInvoices));
    }

    // 2. Sauvegarder dans la clé spécifique à l'école
    const invSchoolKey = `${INVOICES_STORAGE_KEY}_${slug}`;
    const rawInvSchool = localStorage.getItem(invSchoolKey);
    const prevInvSchool: Invoice[] = rawInvSchool ? JSON.parse(rawInvSchool) : [];
    const filteredInvSchool = prevInvSchool.filter(
      (inv) => inv.id !== invoice.id && inv.invoiceNumber !== invoice.invoiceNumber
    );
    const updatedInvSchool = [invoiceWithSlug, ...filteredInvSchool];
    localStorage.setItem(invSchoolKey, JSON.stringify(updatedInvSchool));

    if (slug === 'epc-manoi') {
      localStorage.setItem(`${INVOICES_STORAGE_KEY}_epc-manoi`, JSON.stringify(updatedInvSchool));
    }

    // 3. Synchronisation Supabase Cloud & API Serveur en arrière-plan
    //    Seul ce reçu part (l'ancien envoi renvoyait toute la liste des élèves et des factures
    //    à chaque reçu : des centaines d'écritures inutiles, et un risque d'écraser d'autres postes).
    saveInvoiceToSupabase(invoiceWithSlug, slug)
      .then((ok) => {
        if (!ok) notifySaveFailure("l'enregistrement du reçu");
      })
      .catch(() => notifySaveFailure("l'enregistrement du reçu"));

    // 4. Diffusion temps réel parallèle
    broadcastLiveUpdate({
      action: 'invoice_saved',
      invoice: invoiceWithSlug,
      schoolSlug: slug,
    });
  } catch (error) {
    console.error('Erreur sauvegarde facture de prestation:', error);
  }
}

/**
 * Met à jour un élève existant et synchronise automatiquement sa facture / caisse
 * et notifie le tableau de bord et toutes les vues actives.
 */
/**
 * Modifie un élève. Par défaut, c'est une modification d'IDENTITÉ (nom, classe, contact,
 * statut…) : les montants et versements en base ne sont pas touchés. Seul un écran qui modifie
 * réellement la scolarité (réductions) passe { amountsChanged: true }.
 */
export function updateRegisteredStudent(
  student: Student,
  schoolSlug: string = 'epc-manoi',
  opts: { amountsChanged?: boolean; onResult?: (r: 'ok' | 'pending' | 'conflict' | 'failed') => void } = {}
): void {
  if (typeof window === 'undefined') return;

  try {
    // École pilote : seule elle lit/écrit encore la clé globale non suffixée (données réelles
    // déjà stockées ainsi). Toute autre école ne doit JAMAIS y toucher : lire/écrire cette clé
    // pour une autre école mélangeait ses élèves modifiés (édition depuis Classes, Cantine,
    // Transport, Internat, Réductions...) avec le registre réel du pilote, avec un vrai risque
    // de remplacer un élève réel du pilote partageant le même id/numéro généré de façon similaire.
    const isPilotUpdate = !schoolSlug || schoolSlug === 'epc-manoi';

    // 1. Sauvegarder dans la clé globale (pilote uniquement) et la clé d'école
    const rawStudents = isPilotUpdate ? localStorage.getItem(STUDENTS_STORAGE_KEY) : null;
    const prevStudents: Student[] = rawStudents ? JSON.parse(rawStudents) : [];
    // Une fiche venue d'un écran qui ne connaît pas la date ou le lieu de naissance (ou qui ne porte
    // que la date par défaut) ne doit jamais les effacer : on garde ceux déjà enregistrés ici.
    const keepBirth: Partial<Student> = {};
    try {
      const rawKeep = localStorage.getItem(`${STUDENTS_STORAGE_KEY}_${schoolSlug || 'epc-manoi'}`);
      const known: Student | undefined = (rawKeep ? JSON.parse(rawKeep) : []).find(
        (s: Student) => s && (s.id === student.id || s.studentNumber === student.studentNumber)
      );
      if (known) {
        if (!student.placeOfBirth && known.placeOfBirth) keepBirth.placeOfBirth = known.placeOfBirth;
        const isDefault = (d?: string) => !d || d === '2015-05-12';
        if (isDefault(student.dateOfBirth) && !isDefault(known.dateOfBirth)) keepBirth.dateOfBirth = known.dateOfBirth;
        if (!student.avatar && known.avatar) keepBirth.avatar = known.avatar;
      }
    } catch (e) {}
    const studentWithSlug = {
      ...student,
      ...keepBirth,
      address: cleanDisplayAddress(student.address),
      schoolSlug: schoolSlug || 'epc-manoi',
      schoolId: schoolSlug || 'epc-manoi',
      updatedAt: student.updatedAt || new Date().toISOString(),
    };
    if (isPilotUpdate) {
      const updatedStudents = [
        studentWithSlug,
        ...prevStudents.filter((s) => s.id !== student.id && s.studentNumber !== student.studentNumber),
      ];
      localStorage.setItem(STUDENTS_STORAGE_KEY, JSON.stringify(updatedStudents));
    }

    const schoolKey = `${STUDENTS_STORAGE_KEY}_${schoolSlug || 'epc-manoi'}`;
    const rawSchool = localStorage.getItem(schoolKey);
    const prevSchool: Student[] = rawSchool ? JSON.parse(rawSchool) : [];
    const updatedSchool = [
      studentWithSlug,
      ...prevSchool.filter((s) => s.id !== student.id && s.studentNumber !== student.studentNumber),
    ];
    localStorage.setItem(schoolKey, JSON.stringify(updatedSchool));

    if (schoolSlug === 'epc-manoi') {
      localStorage.setItem(`${STUDENTS_STORAGE_KEY}_epc-manoi`, JSON.stringify(updatedSchool));
    }

    // 2. Mise à jour ou création de la facture correspondante
    const invSchoolKey = `${INVOICES_STORAGE_KEY}_${schoolSlug || 'epc-manoi'}`;
    const rawInvSchool = localStorage.getItem(invSchoolKey);
    const prevInvSchool: Invoice[] = rawInvSchool ? JSON.parse(rawInvSchool) : [];

    const rawInvoices = localStorage.getItem(INVOICES_STORAGE_KEY);
    const prevInvoices: Invoice[] = rawInvoices ? JSON.parse(rawInvoices) : [];

    // Le reçu de SCOLARITÉ de l'élève (jamais un reçu d'internat, de cantine ou de transport :
    // avant, la « première facture trouvée » pouvait être un reçu de service, qui était alors
    // réécrit avec les montants de scolarité).
    const isTuitionInvoiceOf = (inv: Invoice) =>
      inv &&
      (inv.studentId === student.id || inv.invoiceNumber === student.studentNumber) &&
      !isServiceInvoice(inv);
    const existingInv = prevInvSchool.find(isTuitionInvoiceOf) || prevInvoices.find(isTuitionInvoiceOf);

    // Montants : ceux de la fiche seulement si elle en porte de vrais (> 0). Une fiche lue en base
    // a souvent tuition_amount = 0 : recopier ce 0 dans la facture effaçait le montant dû
    // (37 factures à « montant dû 0 » constatées). Sinon, les montants de la facture sont gardés.
    const studentHasAmounts = Number(student.tuitionAmount) > 0;

    const finalDate = student.paymentDate || student.enrollmentDate || '2026-08-27';

    // Chaque versement GARDE sa propre date réelle. Avant, la date du 1er versement était réécrite
    // avec la date d'inscription à chaque mise à jour : elle ne correspondait plus au tableau de
    // bord. La date d'inscription ne sert qu'à un 1er versement qui n'a aucune date.
    const withOwnDate = (inst: any) =>
      inst
        ? {
            ...inst,
            versement1: inst.versement1
              ? { ...inst.versement1, date: inst.versement1.date || finalDate }
              : undefined,
          }
        : undefined;
    const updatedInstallments = student.installments
      ? withOwnDate(student.installments)
      : existingInv?.installments
        ? withOwnDate(existingInv.installments)
        : undefined;

    const amountFields = studentHasAmounts
      ? {
          amount: student.tuitionAmount,
          discountAmount: student.discountAmount || 0,
          netAmount: student.netAmount || student.tuitionAmount - (student.discountAmount || 0),
          paidAmount: student.paidAmount || 0,
          balanceRemaining:
            student.balanceRemaining !== undefined
              ? student.balanceRemaining
              : Math.max(0, (student.netAmount || student.tuitionAmount) - (student.paidAmount || 0)),
        }
      : {};

    const updatedInvoice: Invoice | null = existingInv ? {
      ...existingInv,
      schoolSlug: schoolSlug || 'epc-manoi',
      schoolId: schoolSlug || 'epc-manoi',
      studentName: student.fullName,
      studentGrade: student.grade,
      studentGender: student.gender,
      guardianName: student.guardianName,
      guardianPhone: student.whatsappPhone || student.guardianPhone,
      registrationFee: student.registrationFee !== undefined ? student.registrationFee : existingInv.registrationFee,
      ...amountFields,
      enrollmentType: student.enrollmentType || existingInv.enrollmentType,
      installments: updatedInstallments || existingInv.installments,
      paymentMethod: student.paymentMethod || existingInv.paymentMethod,
      issueDate: finalDate,
      dueDate: finalDate,
    } : !studentHasAmounts ? null : {
      id: `inv-${student.studentNumber.replace(/\D/g, '').padStart(3, '0')}`,
      invoiceNumber: student.studentNumber,
      studentId: student.id,
      schoolSlug: schoolSlug || 'epc-manoi',
      schoolId: schoolSlug || 'epc-manoi',
      studentName: student.fullName,
      studentAvatar: student.avatar,
      studentGrade: student.grade,
      studentGender: student.gender,
      guardianName: student.guardianName,
      guardianPhone: student.whatsappPhone || student.guardianPhone,
      feeType: "Frais d'inscription & Scolarité",
      registrationFee: student.registrationFee,
      amount: student.tuitionAmount,
      discountAmount: student.discountAmount || 0,
      netAmount: student.netAmount || (student.tuitionAmount - (student.discountAmount || 0)),
      paidAmount: student.paidAmount,
      balanceRemaining: student.balanceRemaining !== undefined ? student.balanceRemaining : Math.max(0, (student.netAmount || student.tuitionAmount) - student.paidAmount),
      paymentMethod: student.paymentMethod || 'Espèces en caisse',
      enrollmentType: student.enrollmentType || 'nouveau',
      // Aucun versement inventé : l'échéancier ne reprend que ce qui a réellement été payé (avant,
      // un versement fictif de 100 000 F était créé quand l'élève n'avait encore rien payé).
      installments:
        updatedInstallments ||
        (student.paidAmount > 0 ? { versement1: { amount: student.paidAmount, date: finalDate } } : undefined),
      issueDate: finalDate,
      dueDate: finalDate,
      status: student.tuitionStatus === 'paid' ? 'paid' : student.paidAmount > 0 ? 'partial' : 'sent',
    };

    if (updatedInvoice) {
      const replaceIn = (list: Invoice[]) => [
        updatedInvoice,
        ...list.filter((inv) => inv.id !== updatedInvoice.id && inv.invoiceNumber !== updatedInvoice.invoiceNumber),
      ];
      if (isPilotUpdate) localStorage.setItem(INVOICES_STORAGE_KEY, JSON.stringify(replaceIn(prevInvoices)));
      localStorage.setItem(invSchoolKey, JSON.stringify(replaceIn(prevInvSchool)));
      if (schoolSlug === 'epc-manoi') {
        localStorage.setItem(`${INVOICES_STORAGE_KEY}_epc-manoi`, JSON.stringify(replaceIn(prevInvSchool)));
      }
    }

    // 3. Prestations (Internat, Cantine, Transport) : la modification d'un élève n'ajoute ni ne
    //    retire JAMAIS personne d'un service, et ne touche pas aux tarifs ni aux réductions.
    //    Avant, une simple correction du nom depuis la Vue d'ensemble pouvait retirer l'élève de
    //    l'internat (case « interne » absente de sa fiche) ou remettre sa cantine / son transport
    //    au tarif par défaut sans réduction. Les inscriptions et retraits se font uniquement
    //    depuis les pages Internat, Cantine et Transport, qui les enregistrent elles-mêmes.
    //    Ici, on met seulement à jour le nom, la classe et le contact affichés à l'internat.
    try {
      const isPilot = !schoolSlug || schoolSlug === 'epc-manoi';
      const BOARDING_KEY = isPilot ? 'schoolflow_boarding_subscriptions_v3' : `schoolflow_boarding_subscriptions_v3_${schoolSlug}`;
      const rawBoarding = localStorage.getItem(BOARDING_KEY);
      const prevBoarding: any[] = rawBoarding ? JSON.parse(rawBoarding) : [];
      let boardingChanged = false;
      const nextBoarding = prevBoarding.map((b) => {
        if (!b || b.studentId !== student.id) return b;
        const refreshed = {
          ...b,
          studentName: student.fullName || b.studentName,
          className: student.grade || b.className,
          gender: student.gender === 'female' ? 'F' : student.gender === 'male' ? 'M' : b.gender,
          parentContact: student.whatsappPhone || student.guardianPhone || b.parentContact,
        };
        if (JSON.stringify(refreshed) !== JSON.stringify(b)) boardingChanged = true;
        return refreshed;
      });
      if (boardingChanged) localStorage.setItem(BOARDING_KEY, JSON.stringify(nextBoarding));
    } catch (err) {
      console.warn('Erreur update sync prestations annexes:', err);
    }

    // 4. Enregistrement en base de CET élève et de SA facture uniquement. Avant, toute la liste
    //    des élèves et des factures de ce navigateur était renvoyée à chaque modification : une
    //    copie ancienne écrasait alors en base les modifications faites depuis un autre poste.
    //    La facture en base ne contient QUE des montants (aucun nom, aucune classe) : elle n'est
    //    renvoyée que si cette modification porte de vrais montants de scolarité, ou si elle est
    //    nouvelle. Avant, corriger un nom renvoyait aussi les montants gardés sur cet appareil, et
    //    pouvait effacer un paiement enregistré entre-temps sur un autre poste.
    const amountsChanged = opts.amountsChanged === true;
    const sendInvoice = !!updatedInvoice && ((amountsChanged && studentHasAmounts) || !existingInv);
    if (UUID_PATTERN.test(student.id)) {
      // Panier d'attente : renvoyé automatiquement sans réseau. Une modification des montants
      // (réductions) est contrôlée par la base : refusée si un versement a été saisi entre-temps.
      queueStudentSave(
        schoolSlug,
        studentWithSlug,
        sendInvoice ? updatedInvoice : null,
        !amountsChanged,
        amountsChanged ? versementAmounts(student.installments) : null
      )
        .then((r) => opts.onResult?.(r))
        .catch(() => opts.onResult?.('failed'));
    } else {
      saveStudentToSupabase(studentWithSlug, schoolSlug, !amountsChanged)
        .then((okStudent) =>
          okStudent === true && sendInvoice && updatedInvoice ? saveInvoiceToSupabase(updatedInvoice, schoolSlug) : okStudent === true
        )
        .then((ok) => {
          if (!ok) notifySaveFailure(`la fiche de ${student.fullName}`);
          opts.onResult?.(ok ? 'ok' : 'failed');
        })
        .catch(() => {
          notifySaveFailure(`la fiche de ${student.fullName}`);
          opts.onResult?.('failed');
        });
    }

    // 5. Propagation globale de l'événement
    broadcastLiveUpdate({
      action: 'student_updated',
      student,
      invoice: updatedInvoice,
      schoolSlug,
    });
  } catch (error) {
    console.error('Erreur mise à jour live-store student:', error);
  }
}

/* ==========================================================================
   PHOTOS DES ÉLÈVES
   La photo est téléversée dans le stockage (adresse https légère) puis enregistrée seule sur la
   fiche, avec vérification. Tant que la base ne l'a pas renvoyée, elle reste dans une file locale :
   elle ne disparaît plus à la synchronisation et est renvoyée automatiquement si l'envoi a échoué.
   ========================================================================== */

type PendingPhoto = { url: string; sent: boolean; at: number };
const PHOTO_PENDING_PREFIX = 'schoolflow_photo_pending_v1_';
const PHOTO_PENDING_MAX_AGE_MS = 3 * 24 * 60 * 60 * 1000;

function readPendingPhotos(slug: string): Record<string, PendingPhoto> {
  try {
    const parsed = JSON.parse(localStorage.getItem(`${PHOTO_PENDING_PREFIX}${slug}`) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch (e) {
    return {};
  }
}

function writePendingPhotos(slug: string, map: Record<string, PendingPhoto>): void {
  try {
    if (Object.keys(map).length === 0) localStorage.removeItem(`${PHOTO_PENDING_PREFIX}${slug}`);
    else localStorage.setItem(`${PHOTO_PENDING_PREFIX}${slug}`, JSON.stringify(map));
  } catch (e) {}
}

/** Identifiants des élèves dont la photo n'est pas encore confirmée par la base. */
export function getUnsentPhotoIds(slug: string): string[] {
  if (typeof window === 'undefined') return [];
  const map = readPendingPhotos(slug);
  return Object.keys(map).filter((id) => !map[id].sent);
}

/** Remplace l'adresse de la photo d'un élève dans les listes locales (affichage immédiat). */
function patchLocalStudentPhoto(slug: string, studentId: string, avatar: string): void {
  try {
    const keys = [`${STUDENTS_STORAGE_KEY}_${slug}`];
    if (slug === 'epc-manoi') keys.push(STUDENTS_STORAGE_KEY);
    for (const key of keys) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const list: Student[] = JSON.parse(raw);
      let touched = false;
      const next = list.map((s) => {
        if (s && s.id === studentId && s.avatar !== avatar) {
          touched = true;
          return { ...s, avatar };
        }
        return s;
      });
      if (touched) localStorage.setItem(key, JSON.stringify(next));
    }
  } catch (e) {}
}

// Les envois de photos passent un par un (file d'attente) : plusieurs photos choisies à la suite
// ne se marchent plus dessus, et chacune attend son tour au lieu d'être ignorée.
let photoFlushChain: Promise<boolean> = Promise.resolve(true);

async function flushPendingPhotosNow(slug: string): Promise<boolean> {
  const tried = new Set<string>();
  for (;;) {
    const todo = Object.entries(readPendingPhotos(slug)).filter(([id, e]) => !e.sent && !tried.has(id));
    if (todo.length === 0) break;
    const [id, entry] = todo[0];
    tried.add(id);
    let url = entry.url;
    try {
      // 1. Photo encore sur l'appareil (image intégrée) : téléversée vers le stockage, 3 essais.
      if (url.startsWith('data:')) {
        const blob = await (await fetch(url)).blob();
        let uploaded: string | null = null;
        for (let attempt = 0; attempt < 3 && !uploaded; attempt++) {
          uploaded = await uploadAvatarToSupabase(blob, `${id}.${blob.type.includes('webp') ? 'webp' : 'jpg'}`);
          if (!uploaded) await new Promise((r) => setTimeout(r, 600 * (attempt + 1)));
        }
        if (!uploaded) continue;
        url = uploaded;
        const fresh = readPendingPhotos(slug);
        if (fresh[id] && fresh[id].url === entry.url) {
          fresh[id] = { ...fresh[id], url };
          writePendingPhotos(slug, fresh);
        }
        patchLocalStudentPhoto(slug, id, url);
        window.dispatchEvent(new Event(DATA_UPDATED_EVENT));
      }
      // 2. Adresse enregistrée sur la fiche, en base, avec vérification.
      const ok = await saveStudentPhotoToSupabase(id, url, slug);
      if (ok) {
        const fresh = readPendingPhotos(slug);
        if (fresh[id] && fresh[id].url === url) {
          fresh[id] = { ...fresh[id], sent: true };
          writePendingPhotos(slug, fresh);
        }
      }
    } catch (e) {}
  }
  return Object.values(readPendingPhotos(slug)).every((e) => e.sent);
}

/** Envoie (ou renvoie) les photos pas encore enregistrées en base. true = plus rien en attente. */
export function flushPendingPhotos(slug: string): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  photoFlushChain = photoFlushChain.catch(() => true).then(() => flushPendingPhotosNow(slug));
  return photoFlushChain;
}

/**
 * Enregistre la photo (adresse https déjà téléversée) d'un élève : affichée tout de suite sur cet
 * appareil, puis écrite seule en base. Renvoie true seulement si la base l'a bien enregistrée.
 */
export async function saveStudentPhoto(student: Student, avatarUrl: string, schoolSlug: string = 'epc-manoi'): Promise<boolean> {
  if (typeof window === 'undefined') return false;
  const slug = schoolSlug || 'epc-manoi';
  const now = new Date().toISOString();

  // Fiche provisoire (pas encore enregistrée en base) : chemin habituel de la fiche élève.
  if (!UUID_PATTERN.test(student.id)) {
    updateRegisteredStudent({ ...student, avatar: avatarUrl, updatedAt: now }, slug);
    return true;
  }

  // Affichage immédiat sur cet appareil (la photo est visible avant même la fin de l'envoi).
  patchLocalStudentPhoto(slug, student.id, avatarUrl);

  const pending = readPendingPhotos(slug);
  pending[student.id] = { url: avatarUrl, sent: false, at: Date.now() };
  writePendingPhotos(slug, pending);

  broadcastLiveUpdate({ action: 'student_updated', student: { ...student, avatar: avatarUrl }, invoice: null, schoolSlug: slug });

  // Un seul nouvel essai automatique si la première écriture échoue.
  let ok = await flushPendingPhotos(slug);
  if (!ok) {
    await new Promise((r) => setTimeout(r, 1200));
    ok = await flushPendingPhotos(slug);
  }
  return ok;
}

/* ==========================================================================
   GESTION DU PERSONNEL & DES CODES D'AUTHENTIFICATION (ESPACE DIRECTEUR ADMIN)
   ========================================================================== */

export interface StaffUser {
  /** Matières de chaque classe du secondaire, réglées par la Direction (fiche). */
  teachingByClass?: Record<string, string[]>;
  id: string;
  fullName: string;
  role: string;
  roleId: 'directeur' | 'assistant_direction' | 'fondateur' | 'fondateur_adjoint' | 'informaticien' | 'educateur' | 'comptable' | 'secretaire' | 'enseignant' | 'parent' | (string & {}); // + postes créés par la Direction (« poste_… »)
  matricule?: string;
  subjectOrGrade?: string;
  assignedClasses?: string;
  diplomaOrExperience?: string;
  address?: string;
  joinDate?: string;
  email: string;
  phone: string;
  authCode: string;
  status: 'Actif' | 'En attente' | 'Verrouillé';
  lastLogin?: string;
  avatarUrl?: string;
}

export const defaultStaffUsers: StaffUser[] = [
  {
    id: 'staff-founder',
    fullName: 'LAWANI MOUSSA',
    role: 'Fondateur (Contrôle Total)',
    roleId: 'fondateur',
    matricule: 'FND-001',
    subjectOrGrade: 'Présidence & Conseil d’Administration',
    assignedClasses: 'Toutes les classes',
    diplomaOrExperience: 'Fondateur & Promoteur d’Établissement',
    address: 'Abidjan',
    joinDate: 'Fondateur de l\'Établissement (Depuis 2026)',
    email: '',
    phone: '',
    authCode: 'FND-2026',
    status: 'Actif',
    lastLogin: 'En ligne',
  },
  {
    id: 'staff-001',
    fullName: 'LAWANI MOUHAMED',
    role: 'Directeur des Études (Contrôle)',
    roleId: 'directeur',
    matricule: 'DIR-001',
    subjectOrGrade: 'Direction des Études & Pédagogie',
    assignedClasses: 'Toutes les classes',
    diplomaOrExperience: 'Direction d’Établissement Scolaire (15 ans exp.)',
    address: 'Abidjan',
    joinDate: '01/09/2026',
    email: '',
    phone: '',
    authCode: 'DIR-2026',
    status: 'Actif',
    lastLogin: 'En ligne',
  },
];

const LEGACY_MOCK_STAFF_IDS = new Set([
  'staff-002', 'staff-003', 'staff-004', 'staff-005', 'staff-006',
  'staff-comptable', 'staff-secretaire', 'staff-assistant', 'staff-educateur', 'staff-enseignant',
  'CPT-2026', 'SEC-2026', 'ASS-2026', 'EDU-2026', 'ENS-2026', 'INF-2026', 'AST-2026',
]);

export function getInitialStaffForSchool(schoolSlug: string = 'epc-manoi'): StaffUser[] {
  if (schoolSlug === 'epc-manoi') {
    return defaultStaffUsers;
  }
  const school = getLiveSchool(schoolSlug);
  const cleanFounder = (school.founderName || 'Fondateur de l’Établissement').replace(/\s*\((Fondateur|Fondatrice)\)/gi, '').trim();
  const cleanDirector = (school.directorName || 'Directeur des Études').replace(/\s*\((Directeur des Études|Directeur Général|Directeur)\)/gi, '').trim();

  return [
    {
      id: 'staff-founder',
      fullName: cleanFounder,
      role: 'Fondateur (Contrôle Total)',
      roleId: 'fondateur',
      matricule: 'FND-001',
      subjectOrGrade: 'Présidence & Conseil d’Administration',
      assignedClasses: 'Toutes les classes',
      diplomaOrExperience: 'Fondateur & Promoteur d’Établissement',
      address: school.city || 'Côte d’Ivoire',
      joinDate: `Fondateur de l'Établissement (Depuis ${school.academicYear ? school.academicYear.slice(0, 4) : '2026'})`,
      email: '',
      phone: school.phone || '',
      authCode: 'FND-2026',
      status: 'Actif',
      lastLogin: 'En ligne',
    },
    {
      id: 'staff-001',
      fullName: cleanDirector,
      role: 'Directeur des Études (Contrôle)',
      roleId: 'directeur',
      matricule: 'DIR-001',
      subjectOrGrade: 'Direction des Études & Pédagogie',
      assignedClasses: 'Toutes les classes',
      diplomaOrExperience: 'Direction d’Établissement Scolaire',
      address: school.city || 'Côte d’Ivoire',
      joinDate: '01/09/2026',
      email: school.email || '',
      phone: school.phone || '',
      authCode: 'DIR-2026',
      status: 'Actif',
      lastLogin: 'En ligne',
    },
  ];
}

/** Lignes techniques de la table du personnel (codes plateforme, paiements…) : jamais des membres. */
const isSystemStaffRow = (u: any) => /^system_|^school_stamp$/.test(String(u?.roleId || '')) || /^SYS-/i.test(String(u?.authCode || ''));

export function getLiveStaffUsers(schoolSlug: string = 'epc-manoi'): StaffUser[] {
  const baseDefaults = getInitialStaffForSchool(schoolSlug);
  if (typeof window === 'undefined') return baseDefaults;
  try {
    const storageKey = `${STAFF_USERS_STORAGE_KEY}_${schoolSlug}`;
    let raw = localStorage.getItem(storageKey);
    if (!raw && (schoolSlug === 'epc-manoi')) {
      raw = localStorage.getItem(STAFF_USERS_STORAGE_KEY);
    }

    if (raw) {
      const list: StaffUser[] = JSON.parse(raw);
      const codeMap = new Map<string, StaffUser>();
      // 1. Initialiser avec les 2 comptes administrateurs direct (Fondateur + Directeur)
      for (const d of baseDefaults) {
        codeMap.set(d.authCode, d);
      }
      // 2. Fusionner avec la liste locale (en purgeant strictement tous les faux membres de démonstration)
      for (const u of list) {
        if (!u || !u.authCode) continue;
        if (isSystemStaffRow(u)) continue;
        if (LEGACY_MOCK_STAFF_IDS.has(u.id) || LEGACY_MOCK_STAFF_IDS.has(u.authCode)) continue; // Purger les mocks par défaut

        // Purger les adresses email génériques/fictives antérieures
        let sanitizedEmail = u.email;
        if (sanitizedEmail === 'direction@epc-manoi.ci' || sanitizedEmail === 'direction@etablissement.ci') {
          sanitizedEmail = '';
        }

        // Le vrai compte Fondateur / Directeur (code renouvelé, différent de FND-2026 / DIR-2026)
        // reprend la fiche par défaut de son rôle au lieu de s'y ajouter : c'était le doublon de
        // la page Administration (fiche de démonstration + vrai compte).
        const roleDefault =
          u.roleId === 'fondateur' || u.roleId === 'directeur' ? baseDefaults.find((d) => d.roleId === u.roleId) : undefined;
        if (codeMap.has(u.authCode) || roleDefault) {
          const def = codeMap.get(u.authCode) || roleDefault!;
          let finalName = (u.fullName || def.fullName).replace(/\s*\((Fondateur|Fondatrice|Directeur des Études|Directeur Général|Directeur)\)/gi, '').trim();
          if (def.roleId === 'fondateur') {
            if (schoolSlug === 'epc-manoi' || finalName.toUpperCase().includes('MOUHAMED')) {
              finalName = 'LAWANI MOUSSA';
            }
          }
          // Directeur : le nom enregistré en base (plus de nom imposé — un nouveau Directeur
          // s'affichait sous l'ancien nom).
          // Photo strictement personnelle, clée uniquement sur le code d'authentification
          // unique. Les anciennes clés par nom affiché ou par rôle pouvaient faire fuiter la
          // photo d'une personne vers une autre partageant le même nom ou le même rôle.
          // Photo de la base d'abord (une ancienne photo du navigateur s'affichait avant la vraie).
          const persistentAvatar =
            (u.avatarUrl && /^https?:\/\//.test(u.avatarUrl) ? u.avatarUrl : null) ||
            (u.authCode ? localStorage.getItem(`schoolflow_user_avatar_${u.authCode.toUpperCase()}`) : null) ||
            u.avatarUrl ||
            def.avatarUrl;

          codeMap.set(u.authCode, {
            ...def,
            ...u,
            fullName: finalName,
            avatarUrl: persistentAvatar,
            role: def.roleId === 'fondateur' ? 'Fondateur (Contrôle Total)' : def.roleId === 'directeur' ? 'Directeur des Études (Contrôle)' : (u.role || def.role),
            roleId: def.roleId || u.roleId,
            matricule: u.matricule || def.matricule,
            joinDate: def.roleId === 'fondateur' ? 'Fondateur de l\'Établissement (Depuis 2026)' : (u.joinDate || def.joinDate),
            email: sanitizedEmail !== undefined ? sanitizedEmail : def.email,
            phone: u.phone !== undefined ? u.phone : def.phone,
            address: u.address !== undefined ? u.address : def.address,
            status: u.status || def.status,
            authCode: u.authCode || def.authCode,
          });
        } else {
          // Nouvel utilisateur ajouté dynamiquement par l'admin dans la page Administration
          const sanitizedName = (u.fullName || '').replace(/\s*\((Fondateur|Fondatrice|Directeur des Études|Directeur Général|Directeur)\)/gi, '').trim();
          const userCode = (u.authCode || u.id || '').toUpperCase();
          const persistentUserAvatar =
            (u.avatarUrl && /^https?:\/\//.test(u.avatarUrl) ? u.avatarUrl : null) ||
            (userCode ? localStorage.getItem(`schoolflow_user_avatar_${userCode}`) : null) ||
            u.avatarUrl;

          codeMap.set(u.authCode || u.id, {
            ...u,
            fullName: sanitizedName || u.fullName,
            avatarUrl: persistentUserAvatar,
            email: sanitizedEmail !== undefined ? sanitizedEmail : u.email,
          });
        }
      }

      // Fiches de démonstration (anciens codes FND-2026 / DIR-2026, refusés à la connexion et
      // absentes de la base) : TOUJOURS retirées. Avant, la fiche « Directeur » de démonstration
      // réapparaissait dès qu'aucun vrai Directeur n'existait (ex. après sa suppression), et elle
      // ne pouvait pas être supprimée.
      for (const d of baseDefaults) {
        codeMap.delete(d.authCode);
      }
      // Fondateur puis Directeur en tête de liste, les autres membres ensuite.
      const rank = (s: StaffUser) => (s.roleId === 'fondateur' ? 0 : s.roleId === 'directeur' ? 1 : 2);
      const mergedList = Array.from(codeMap.values()).sort((a, b) => rank(a) - rank(b));
      localStorage.setItem(storageKey, JSON.stringify(mergedList));
      if (schoolSlug === 'epc-manoi') {
        localStorage.setItem(STAFF_USERS_STORAGE_KEY, JSON.stringify(mergedList));
      }
      return mergedList;
    }

    // Premier chargement : strictement Fondateur et Directeur (les autres profils doivent être créés en Administration)
    const initialStaff = baseDefaults.map((def) => {
      const pAvatar =
        (def.authCode ? localStorage.getItem(`schoolflow_user_avatar_${def.authCode.toUpperCase()}`) : null) ||
        (def.fullName ? localStorage.getItem(`schoolflow_user_avatar_${def.fullName}`) : null) ||
        (def.roleId ? localStorage.getItem(`schoolflow_user_avatar_${def.roleId}`) : null) ||
        def.avatarUrl;
      return { ...def, avatarUrl: pAvatar };
    });
    localStorage.setItem(storageKey, JSON.stringify(initialStaff));
    if (schoolSlug === 'epc-manoi') {
      localStorage.setItem(STAFF_USERS_STORAGE_KEY, JSON.stringify(initialStaff));
    }
    return initialStaff;
  } catch (e) {
    return baseDefaults;
  }
}

/**
 * Enregistre la liste du personnel sur cet appareil et envoie en base UNIQUEMENT les fiches
 * réellement modifiées (`changed`).
 *
 * Bug des « codes qui changent tout seuls » : avant, chaque enregistrement (connexion, photo,
 * statut…) renvoyait TOUTE la liste en base avec les codes que l'appareil avait en mémoire. Un
 * téléphone qui gardait un ancien code le remettait donc en base par-dessus le nouveau, et le
 * bon code était ensuite refusé à la connexion.
 */
/**
 * Fiches du personnel enregistrées à l'instant et pas encore confirmées par la base. Une
 * synchronisation qui arrive entre-temps (ou une lecture périmée) ne doit pas faire réapparaître
 * l'ancienne version : on garde la version enregistrée jusqu'à ce que la base la confirme.
 */
const pendingStaffSaves = new Map<string, { user: any; at: number }>();
const PENDING_STAFF_TTL_MS = 30000;
const STAFF_CONFIRM_KEYS = ['fullName', 'email', 'phone', 'roleId', 'matricule', 'subjectOrGrade', 'assignedClasses', 'status'];
const sameStaffFields = (a: any, b: any) =>
  STAFF_CONFIRM_KEYS.every((k) => String(a?.[k] ?? '').trim() === String(b?.[k] ?? '').trim()) &&
  JSON.stringify(a?.teachingByClass || {}) === JSON.stringify(b?.teachingByClass || {});

/** Remplace une fiche de la synchronisation par la version enregistrée tant que la base ne l'a pas confirmée. */
function applyPendingStaff(u: any): any {
  const pend = u?.id ? pendingStaffSaves.get(u.id) : undefined;
  if (!pend) return u;
  if (Date.now() - pend.at > PENDING_STAFF_TTL_MS) {
    pendingStaffSaves.delete(u.id);
    return u;
  }
  if (sameStaffFields(pend.user, u)) {
    pendingStaffSaves.delete(u.id);
    return u;
  }
  return { ...u, ...pend.user };
}

export function saveLiveStaffUsers(
  users: StaffUser[],
  schoolSlug: string = 'epc-manoi',
  changed: StaffUser[] = [],
  allowCodeChange: boolean = false
): void {
  if (typeof window === 'undefined') return;
  try {
    const storageKey = `${STAFF_USERS_STORAGE_KEY}_${schoolSlug}`;
    localStorage.setItem(storageKey, JSON.stringify(users));
    if (schoolSlug === 'epc-manoi') {
      localStorage.setItem(STAFF_USERS_STORAGE_KEY, JSON.stringify(users));
    }

    const slug = (!schoolSlug || schoolSlug === 'college-excellence') ? 'epc-manoi' : schoolSlug;
    for (const u of changed) {
      if (!u || !u.authCode || /^MASQUE-/i.test(u.authCode) || isSystemStaffRow(u)) continue;
      if (u.id) pendingStaffSaves.set(u.id, { user: u, at: Date.now() });
      saveStaffUserToSupabase(u, slug, allowCodeChange)
        .then((ok) => {
          if (ok !== true) {
            if (u.id) pendingStaffSaves.delete(u.id);
            notifySaveFailure(`le compte de ${u.fullName || 'ce membre'}`, ok);
          } else setTimeout(() => syncSchoolDataWithServer(slug, true), 500);
        })
        .catch(() => {
          if (u.id) pendingStaffSaves.delete(u.id);
          notifySaveFailure(`le compte de ${u.fullName || 'ce membre'}`);
        });
    }

    if (changed.length) {
      broadcastLiveUpdate({ action: 'staff_users_updated', schoolSlug: slug });
    }
  } catch (e) {}
}

export function updateStaffAuthCode(staffId: string, newAuthCode: string, schoolSlug: string = 'epc-manoi'): void {
  const users = getLiveStaffUsers(schoolSlug);
  const updated = users.map((u) => (u.id === staffId ? { ...u, authCode: newAuthCode.trim().toUpperCase() } : u));
  saveLiveStaffUsers(updated, schoolSlug, updated.filter((u) => u.id === staffId), true);
}

export function updateFullStaffUser(updatedUser: StaffUser, schoolSlug: string = 'epc-manoi', codeChanged: boolean = false): void {
  const users = getLiveStaffUsers(schoolSlug);
  const updated = users.map((u) => (u.id === updatedUser.id ? updatedUser : u));
  saveLiveStaffUsers(updated, schoolSlug, [updatedUser], codeChanged);
}

/**
 * Met à jour automatiquement l'email professionnel et le contact téléphonique
 * saisis obligatoirement par le collaborateur lors de sa connexion.
 */
export function updateStaffLoginContact(
  authCode: string,
  contactData: { fullName?: string; email: string; phone: string; avatarUrl?: string },
  schoolSlug: string = 'epc-manoi'
): void {
  if (typeof window === 'undefined') return;
  try {
    const list = getLiveStaffUsers(schoolSlug);
    const cleanCode = (authCode || '').trim().toUpperCase();
    let found = false;

    const updated = list.map((s) => {
      if (s.authCode.trim().toUpperCase() === cleanCode) {
        found = true;
        const cleanName = contactData.fullName
          ? contactData.fullName.replace(/\s*\((Fondateur|Fondatrice|Directeur des Études|Directeur Général|Directeur)\)/gi, '').trim()
          : s.fullName;
        return {
          ...s,
          fullName: cleanName || s.fullName,
          email: contactData.email ? contactData.email.trim() : s.email,
          phone: contactData.phone ? contactData.phone.trim() : s.phone,
          avatarUrl: contactData.avatarUrl || s.avatarUrl,
          lastLogin: new Date().toLocaleDateString('fr-FR') + ' à ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        };
      }
      return s;
    });

    if (found) {
      // Seule la fiche de la personne connectée part en base (ses coordonnées, jamais un code).
      saveLiveStaffUsers(
        updated,
        schoolSlug,
        updated.filter((s) => s.authCode.trim().toUpperCase() === cleanCode)
      );
    }
  } catch (e) {
    console.error('Erreur updateStaffLoginContact:', e);
  }
}

export { checkPhoneMatchesStudent, areNamesMatching };

/**
 * Supprime un membre du personnel : en base d'abord, et seulement si la base confirme, à l'écran.
 * Renvoie un message d'erreur, ou null si c'est fait. Les droits (le Directeur ne peut pas
 * supprimer le Fondateur, personne ne se supprime soi-même) sont vérifiés par le serveur.
 */
export async function deleteLiveStaffUser(staffId: string, schoolSlug: string = 'epc-manoi'): Promise<string | null> {
  const users = getLiveStaffUsers(schoolSlug);
  const userToDelete = users.find((u) => u.id === staffId);
  if (!userToDelete) return 'Membre introuvable.';
  let confirmed = false;
  try {
    const res = await fetch('/api/data', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ op: 'deleteStaffUser', args: [userToDelete.authCode, schoolSlug] }),
    });
    const json = await res.json().catch(() => null);
    if (!res.ok) return (json && json.error) || 'Suppression refusée par le serveur.';
    confirmed = Boolean(json && json.success && json.result);
  } catch (e) {
    return 'Connexion impossible avec le serveur. Réessayez.';
  }
  if (!confirmed) return "La base n'a pas confirmé la suppression. Réessayez.";
  try {
    const filtered = users.filter((u) => u.id !== staffId);
    const storageKey = `${STAFF_USERS_STORAGE_KEY}_${schoolSlug}`;
    localStorage.setItem(storageKey, JSON.stringify(filtered));
    if (schoolSlug === 'epc-manoi') localStorage.setItem(STAFF_USERS_STORAGE_KEY, JSON.stringify(filtered));
    broadcastLiveUpdate({ action: 'staff_users_updated', staffUsers: filtered, schoolSlug });
  } catch (e) {}
  return null;
}

export function addLiveStaffUser(user: StaffUser, schoolSlug: string = 'epc-manoi'): void {
  const users = getLiveStaffUsers(schoolSlug);
  const next = [user, ...users.filter((u) => u.id !== user.id)];
  saveLiveStaffUsers(next, schoolSlug, [user], true);
}

export function recordStaffLogin(
  roleId: string,
  fullName: string,
  authCode?: string,
  schoolSlug: string = 'epc-manoi'
): void {
  if (typeof window === 'undefined') return;
  try {
    const users = getLiveStaffUsers(schoolSlug);
    const now = new Date();
    const formattedDate = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()} à ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

    // Quand un code d'authentification est fourni (cas normal de connexion), c'est le SEUL
    // critère de correspondance valide : les heuristiques par nom/rôle ci-dessous ne sont
    // qu'un repli pour l'ancien cas sans code, sinon la connexion d'un enseignant renommait
    // et marquait "Actif" n'importe quel AUTRE enseignant du même poste dont le nom complet
    // contenait (même partiellement) celui de la personne connectée, ou tout titulaire du
    // même rôle Directeur/Fondateur — corruption silencieuse de l'identité d'un tiers.
    const updated = users.map((u) => {
      const matches = authCode
        ? u.authCode.toUpperCase() === authCode.trim().toUpperCase()
        : (u.roleId === roleId && u.fullName.toLowerCase().includes(fullName.trim().toLowerCase())) ||
          (u.roleId === roleId && (roleId === 'directeur' || roleId === 'fondateur'));
      if (matches) {
        return {
          ...u,
          fullName: fullName.trim() || u.fullName,
          lastLogin: formattedDate,
          status: 'Actif' as const,
        };
      }
      return u;
    });

    // Date de dernière connexion : affichage sur cet appareil seulement, rien n'est renvoyé en
    // base (c'est ce renvoi de toute la liste qui remettait d'anciens codes en place).
    saveLiveStaffUsers(updated, schoolSlug);
  } catch (e) {}
}

/**
 * Vérification des codes d'authentification pour la connexion.
 * Règles Fondamentales SchoolFlow :
 * 1. Fondateur & Directeur (Responsables de l'école ayant souscrit l'abonnement) :
 *    Accès strictement réservé au Fondateur ou Directeur officiel ayant souscrit l'abonnement. Tout autre nom est catégoriquement rejeté.
 * 2. Parents d'élèves :
 *    Accès validé dès que leur nom ou numéro de téléphone figure dans le registre officiel des élèves inscrits.
 * 3. Tous les autres rôles (Secrétaire, Comptable, Assistant(e), Enseignants) :
 *    Accès STRICTEMENT CONDITIONNÉ à la création préalable de leur fiche et de leur code d'authentification par la Direction dans la page Administration.
 */
export function verifyUserAuthCodeForLogin(
  roleId: string,
  authCodeOrPassword: string,
  fullName: string,
  schoolSlug: string = 'epc-manoi',
  parentPhone?: string
): { isValid: boolean; staffUser?: StaffUser; matchedStudents?: Student[]; reason?: string } {
  if (typeof window === 'undefined') return { isValid: true };

  const cleanInputCode = (authCodeOrPassword || '').trim().toUpperCase();
  const cleanName = (fullName || '').trim().toLowerCase();

  // 1. Profil Fondateur :
  // Doit obligatoirement correspondre au Fondateur ou Directeur officiel ET valider son code d'authentification officiel
  if (roleId === 'fondateur') {
    if (!cleanName || cleanName.length < 2) {
      return {
        isValid: false,
        reason: "Veuillez renseigner votre Nom et Prénoms officiels de Fondateur / Promotrice de l'établissement.",
      };
    }

    if (!cleanInputCode) {
      return {
        isValid: false,
        reason: "Veuillez renseigner votre Code d'Authentification officiel de Fondateur.",
      };
    }

    const currentSchool = getLiveSchool(schoolSlug, mockSchools[0]);
    const officialFounder = (currentSchool.founderName || 'LAWANI MOUSSA').replace(/\s*\((Fondateur|Fondatrice)\)/gi, '').trim();
    const officialDirector = (currentSchool.directorName || 'LAWANI MOUHAMED').replace(/\s*\((Directeur des Études|Directeur Général|Directeur)\)/gi, '').trim();

    const matchesFounder = areNamesMatching(fullName, officialFounder);
    const matchesDirector = areNamesMatching(fullName, officialDirector);

    if (!matchesFounder && !matchesDirector) {
      return {
        isValid: false,
        reason: `❌ Accès refusé : Le nom « ${fullName.trim()} » ne correspond pas au Fondateur officiel ayant souscrit l'abonnement de cet établissement (${officialFounder}). Seul le titulaire officiel de la souscription peut accéder à ce profil.`,
      };
    }

    const liveStaff = getLiveStaffUsers(schoolSlug);
    const staffFounder = liveStaff.find((s) => s.roleId === 'fondateur');
    // Le code de secours générique "FND-2026" n'est utilisé que comme valeur PAR DÉFAUT quand
    // aucune fiche Fondateur n'existe encore (école tout juste créée avant la génération de son
    // code unique) — il ne doit jamais rester valide EN PLUS du vrai code une fois celui-ci
    // configuré, sinon ce code générique reste un accès permanent à toutes les écoles.
    const validFounderCode = (staffFounder?.authCode || 'FND-2026').toUpperCase();

    if (cleanInputCode !== validFounderCode) {
      return {
        isValid: false,
        reason: `❌ Accès refusé : Le Code d'Authentification saisi est incorrect pour le profil Fondateur.`,
      };
    }

    return { isValid: true, staffUser: staffFounder };
  }

  // 2. Profil Directeur :
  // Doit obligatoirement correspondre au Directeur officiel ou au Fondateur ET valider son code d'authentification officiel
  if (roleId === 'directeur') {
    if (!cleanName || cleanName.length < 2) {
      return {
        isValid: false,
        reason: "Veuillez renseigner votre Nom et Prénoms officiels de Directeur / Directrice de l'établissement.",
      };
    }

    if (!cleanInputCode) {
      return {
        isValid: false,
        reason: "Veuillez renseigner votre Code d'Authentification officiel de Directeur.",
      };
    }

    const currentSchool = getLiveSchool(schoolSlug, mockSchools[0]);
    const officialDirector = (currentSchool.directorName || currentSchool.studiesDirectorName || 'LAWANI MOUHAMED').replace(/\s*\((Directeur des Études|Directeur Général|Directeur)\)/gi, '').trim();
    const officialFounder = (currentSchool.founderName || 'LAWANI MOUSSA').replace(/\s*\((Fondateur|Fondatrice)\)/gi, '').trim();

    const matchesDirector = areNamesMatching(fullName, officialDirector);
    const matchesFounder = areNamesMatching(fullName, officialFounder);

    // Vérifier également si un compte directeur a été configuré dans l'équipe
    const liveStaff = getLiveStaffUsers(schoolSlug);
    const staffDirector = liveStaff.find((s) => s.roleId === 'directeur');
    const matchesStaffDir = staffDirector ? areNamesMatching(fullName, staffDirector.fullName) : false;

    if (!matchesDirector && !matchesFounder && !matchesStaffDir) {
      return {
        isValid: false,
        reason: `❌ Accès refusé : Le nom « ${fullName.trim()} » ne correspond pas au Directeur officiel de cet établissement (${officialDirector}). Seul le Directeur désigné ou le Fondateur (${officialFounder}) ayant souscrit l'abonnement peuvent se connecter avec les prérogatives de Direction.`,
      };
    }

    // Même principe que pour le Fondateur ci-dessus : "DIR-2026" n'est qu'une valeur par défaut
    // tant qu'aucune fiche Directeur n'existe, jamais un code de secours permanent.
    const validDirectorCode = (staffDirector?.authCode || 'DIR-2026').toUpperCase();
    if (cleanInputCode !== validDirectorCode) {
      return {
        isValid: false,
        reason: `❌ Accès refusé : Le Code d'Authentification saisi est incorrect pour le profil de Direction.`,
      };
    }

    return { isValid: true, staffUser: staffDirector };
  }

  // 2. Profil Parent d'Élève :
  // Vérification stricte : le nom du parent/tuteur DOIT obligatoirement figurer dans la base des élèves enregistrés
  if (roleId === 'parent') {
    const cleanPhone = (parentPhone || '').replace(/\D/g, '');

    if (!cleanName || cleanName.length < 2) {
      return {
        isValid: false,
        reason: "Veuillez renseigner votre Nom et Prénoms de parent / tuteur légal.",
      };
    }

    if (!cleanPhone || cleanPhone.length < 8) {
      return {
        isValid: false,
        reason: "Veuillez renseigner le numéro de téléphone WhatsApp ou tuteur renseigné lors de l'inscription de votre enfant.",
      };
    }

    const liveStudents = getLiveStudents([], schoolSlug);

    const normalize = (str: string) =>
      str
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();

    const HONORIFICS = new Set([
      'm',
      'mr',
      'mme',
      'mlle',
      'madame',
      'monsieur',
      'dr',
      'docteur',
      'pasteur',
      'imam',
      'maitre',
      'prof',
      'professeur',
      'famille',
      'pere',
      'mere',
      'tuteur',
      'tutrice',
      'de',
      'du',
      'la',
      'le',
      'des',
    ]);

    const normInputName = normalize(fullName);
    const inputTokens = normInputName
      .split(/[\s,.-]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2 && !HONORIFICS.has(t));

    // Étape 1 : Analyser si le nom du parent figure exactement et entièrement mot pour mot dans la liste des tuteurs enregistrés
    const nameMatchedStudents = liveStudents.filter((stu) => {
      const rawGName = (stu.guardianName || '').trim();
      if (!rawGName) return false;
      const normGName = normalize(rawGName);

      const gTokens = normGName
        .split(/[\s,.-]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2 && !HONORIFICS.has(t));

      if (gTokens.length === 0 || inputTokens.length === 0) return false;

      // Exigence stricte : le parent doit mettre entièrement et mot pour mot le nom enregistré.
      // S'il ne met que le prénom ou que le nom de famille, la connexion est strictement bloquée.
      if (inputTokens.length !== gTokens.length) {
        return false;
      }

      // Comparaison stricte mot pour mot (tous les mots doivent correspondre exactement)
      const sortedInput = [...inputTokens].sort().join(' ');
      const sortedG = [...gTokens].sort().join(' ');

      return sortedInput === sortedG;
    });

    if (nameMatchedStudents.length === 0) {
      return {
        isValid: false,
        reason: `❌ Accès strictement bloqué : Le nom « ${fullName.trim()} » ne correspond pas mot pour mot au nom complet du tuteur enregistré. Vous devez renseigner exactement et entièrement le nom et prénom(s) tels qu'enregistrés lors de l'inscription (la saisie partielle du prénom ou du nom seul n'est pas autorisée).`,
      };
    }

    // Étape 2 : Vérifier que le numéro de téléphone correspond aux coordonnées du tuteur de cet élève (reconnaissance des 1, 2 ou 3 numéros enregistrés)
    const phoneAndNameMatches = nameMatchedStudents.filter((stu) => {
      return checkPhoneMatchesStudent(parentPhone || '', stu);
    });

    if (phoneAndNameMatches.length === 0) {
      return {
        isValid: false,
        reason: `❌ Accès refusé : Le contact téléphonique saisi ne correspond à aucun des numéros officiellement enregistrés lors de l'inscription de votre enfant (vérifiez votre numéro et l'indicatif téléphonique du pays).`,
      };
    }

    return {
      isValid: true,
      matchedStudents: phoneAndNameMatches,
    };
  }

  // 3. Profils Membres du Personnel (Secrétaire, Comptable, Assistant(e), Éducateur, Enseignant) :
  const roleNameMap: Record<string, string> = {
    secretaire: 'Secrétaire de Direction',
    comptable: 'Comptable',
    assistant_direction: 'Assistant(e) de Direction',
    educateur: 'Éducateur',
    enseignant: 'Enseignant / Professeur',
  };

  if (!cleanInputCode) {
    return {
      isValid: false,
      reason: `Veuillez saisir votre code d'authentification officiel transmis par la Direction de l'école.`,
    };
  }

  const liveStaff = getLiveStaffUsers(schoolSlug);
  const staffForRole = liveStaff.filter((s) => s.roleId === roleId);

  // Si la Direction n'a pas encore créé de membre pour ce rôle : blocage strict
  if (staffForRole.length === 0) {
    const codeOwner = liveStaff.find((s) => s.authCode.trim().toUpperCase() === cleanInputCode);
    if (codeOwner) {
      return {
        isValid: false,
        reason: `❌ Poste incorrect : Ce code d'authentification appartient au profil « ${codeOwner.role} » (${codeOwner.fullName}). Veuillez sélectionner ce profil pour vous connecter.`,
      };
    }
    return {
      isValid: false,
      reason: `❌ Accès strictement refusé : Aucun compte n'a encore été créé pour le poste de « ${
        roleNameMap[roleId] || 'Personnel'
      } » par la Direction dans la page Administration. Tant que la Direction n'a pas ajouté votre fiche et votre code d'accès, la connexion reste bloquée.`,
    };
  }

  // Vérifier la correspondance exacte du code d'authentification dans la liste du personnel créé
  const matchedStaff = staffForRole.find(
    (s) => s.authCode.trim().toUpperCase() === cleanInputCode
  );

  if (!matchedStaff) {
    const codeOwner = liveStaff.find((s) => s.authCode.trim().toUpperCase() === cleanInputCode);
    if (codeOwner) {
      return {
        isValid: false,
        reason: `❌ Poste incorrect : Ce code d'accès appartient au profil « ${codeOwner.role} » (${codeOwner.fullName}). Veuillez sélectionner ce poste pour vous connecter.`,
      };
    }
    return {
      isValid: false,
      reason: `❌ Accès refusé : Ce code d'authentification est invalide ou n'a pas encore été configuré par la Direction pour le poste de « ${
        roleNameMap[roleId] || 'Personnel'
      } ». Veuillez contacter la Direction de l'école.`,
    };
  }

  // Si la Direction a verrouillé le compte : refus catégorique même avec le bon code
  if (matchedStaff.status === 'Verrouillé') {
    return {
      isValid: false,
      reason: `❌ Accès strictement bloqué : Le statut d'accès de ce compte (${matchedStaff.fullName}) a été verrouillé par la Direction de l'école. Même avec le bon code, l'accès est refusé tant que la Direction n'a pas déverrouillé votre statut dans la page Administration.`,
    };
  }

  if (matchedStaff.status === 'En attente') {
    return {
      isValid: false,
      reason: `❌ Accès en attente : Ce compte (${matchedStaff.fullName}) est actuellement en attente d'activation par la Direction de l'école.`,
    };
  }

  return {
    isValid: true,
    staffUser: matchedStaff,
  };
}

// ════════════════════════════════════════════════════════════════
// GESTION DES ABONNEMENTS, ÉTABLISSEMENTS ENREGISTRÉS & ACCÈS
// ════════════════════════════════════════════════════════════════

const REGISTERED_SCHOOLS_KEY = 'schoolflow_registered_schools_v2';

export interface SchoolSubscriptionStatus {
  isDeleted: boolean;
  deletedAt?: string;
  plan: 'mensuel' | 'annuel' | 'triennal';
  planName: string;
  priceFCFA: number;
  startDate: string;
  endDate: string;
  isDataReset: boolean;
  lastResetAt?: string;
  subscriberEmail?: string;
  subscriberName?: string;
  subscriberPhone?: string;
}

/**
 * Récupère tous les établissements enregistrés ayant un abonnement souscrit
 */
export function getRegisteredSchools(): School[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(REGISTERED_SCHOOLS_KEY);
    if (raw) {
      return JSON.parse(raw);
    }
  } catch (e) {}
  return [];
}

/**
 * Enregistre un nouvel établissement avec son abonnement payé / activé
 */
export function registerSchoolWithSubscription(school: School): void {
  if (typeof window === 'undefined') return;
  try {
    const startDateStr = new Date().toISOString().split('T')[0];
    const endDateStr =
      school.subscriptionPlan === 'mensuel'
        ? '2026-10-01'
        : school.subscriptionPlan === 'triennal'
        ? '2029-06-30'
        : '2027-06-30';

    const schoolWithDates: School = {
      ...school,
      status: 'active',
      subscriptionActive: true,
      subscriptionPlan: school.subscriptionPlan || 'annuel',
      subscriptionPrice: school.subscriptionPrice || 250000,
      subscriptionStartDate: school.subscriptionStartDate || startDateStr,
      subscriptionEndDate: school.subscriptionEndDate || endDateStr,
      openingDate: school.openingDate || '2026-09-07',
      closingDate: school.closingDate || '2027-06-30',
      academicYear: school.academicYear || currentAcademicYear(),
    };

    const current = getRegisteredSchools();
    const filtered = current.filter((s) => s.slug !== schoolWithDates.slug && s.id !== schoolWithDates.id);
    const updated = [schoolWithDates, ...filtered];
    localStorage.setItem(REGISTERED_SCHOOLS_KEY, JSON.stringify(updated));

    // Mettre à jour le statut d'abonnement actif
    const subStatus: SchoolSubscriptionStatus = {
      isDeleted: false,
      plan: (schoolWithDates.subscriptionPlan as any) || 'annuel',
      planName:
        schoolWithDates.subscriptionPlan === 'mensuel'
          ? 'Formule Mensuelle (30 000 FCFA / mois)'
          : schoolWithDates.subscriptionPlan === 'triennal'
          ? 'Formule 3 Ans Scolaires (750 000 FCFA)'
          : 'Formule Annuelle (250 000 FCFA)',
      priceFCFA: schoolWithDates.subscriptionPrice || 250000,
      startDate: new Date().toLocaleDateString('fr-FR'),
      endDate: schoolWithDates.subscriptionPlan === 'mensuel' ? '01/10/2026' : schoolWithDates.subscriptionPlan === 'triennal' ? '30/06/2029' : '30/06/2027',
      isDataReset: false,
      subscriberEmail: schoolWithDates.email,
      subscriberName: schoolWithDates.directorName || schoolWithDates.founderName,
      subscriberPhone: schoolWithDates.phone,
    };
    localStorage.setItem(`${SCHOOL_STATUS_PREFIX}${schoolWithDates.slug}`, JSON.stringify(subStatus));

    // Sauvegarder les paramètres
    saveLiveSchool(schoolWithDates);

    broadcastLiveUpdate({
      action: 'school_registered',
      school: schoolWithDates,
      schoolSlug: schoolWithDates.slug,
    });
  } catch (e) {
    console.error('Erreur enregistrement école avec abonnement:', e);
  }
}

/**
 * Vérifie si une tentative de connexion correspond à un compte / école ayant souscrit un abonnement valide
 */
export function verifySchoolSubscriptionForLogin(
  emailOrName: string,
  schoolSlug?: string
): { isValid: boolean; school?: School; reason?: string } {
  if (typeof window === 'undefined') return { isValid: true };

  const clean = (emailOrName || '').toLowerCase().trim();
  if (isSchoolDeleted(schoolSlug)) {
    return {
      isValid: false,
      reason: '❌ Ce compte établissement a été définitivement supprimé. Veuillez souscrire à un nouvel abonnement pour créer un nouvel espace.',
    };
  }

  // Établissement principal EPC MANOI (pilote) toujours autorisé et actif. Attention : cette
  // vérification était auparavant contournable par n'importe quel nom/email contenant un
  // sous-ensemble de patronymes très courants (Koffi, Diallo, Traoré, Koné, etc.) ou des mots
  // génériques ("admin", "directeur") - n'importe quelle nouvelle école non abonnée dont un
  // membre du personnel porte un de ces noms passait cette vérification. Seul le slug exact du
  // pilote donne un accès automatique désormais ; toute autre école doit être retrouvée par
  // abonnement réel ci-dessous.
  if (schoolSlug === 'epc-manoi') {
    return { isValid: true };
  }

  // Vérifier dans les écoles enregistrées avec abonnement
  const registered = getRegisteredSchools();
  const matchedSchool = registered.find((s) => {
    const sEmail = (s.email || '').toLowerCase();
    const sName = (s.name || '').toLowerCase();
    const sSlug = (s.slug || '').toLowerCase();
    const sShortName = (s.shortName || '').toLowerCase();
    const sFounder = (s.founderName || '').toLowerCase();
    const sDirector = (s.directorName || '').toLowerCase();

    return (
      (clean && (sEmail.includes(clean) || clean.includes(sEmail))) ||
      (clean && (sName.includes(clean) || clean.includes(sName))) ||
      (clean && sSlug === clean) ||
      (clean && sShortName && (sShortName === clean || clean.includes(sShortName) || sShortName.includes(clean))) ||
      (clean && (sFounder.includes(clean) || clean.includes(sFounder))) ||
      (clean && (sDirector.includes(clean) || clean.includes(sDirector))) ||
      (schoolSlug && sSlug === schoolSlug.toLowerCase()) ||
      (schoolSlug && sShortName && sShortName === schoolSlug.toLowerCase())
    );
  });

  if (matchedSchool) {
    const sub = getSchoolSubscription(matchedSchool.slug);
    if (sub.isDeleted) {
      return {
        isValid: false,
        reason: `L’établissement « ${matchedSchool.name} » est actuellement désactivé ou supprimé.`,
      };
    }
    return { isValid: true, school: matchedSchool };
  }

  // Si aucune école souscrite ne correspond
  return {
    isValid: false,
    reason:
      'Aucun abonnement actif ou compte établissement trouvé pour cette adresse email ou cet identifiant. Veuillez d’abord souscrire un abonnement.',
  };
}

export function getSchoolSubscription(slug: string): SchoolSubscriptionStatus {
  const defaultStatus: SchoolSubscriptionStatus = {
    isDeleted: false,
    plan: 'annuel',
    planName: 'Formule Annuelle (Année Scolaire 2026-2027)',
    priceFCFA: 250000,
    startDate: '01/09/2026',
    endDate: '30/06/2027',
    isDataReset: false,
  };

  if (typeof window === 'undefined') return defaultStatus;

  try {
    const rawDeleted = localStorage.getItem(DELETED_SCHOOLS_KEY);
    const deletedList: string[] = rawDeleted ? JSON.parse(rawDeleted) : [];
    if (deletedList.includes(slug) || deletedList.includes('epc-manoi') || deletedList.includes('all')) {
      return { ...defaultStatus, isDeleted: true, deletedAt: '2026-09-02' };
    }

    const raw = localStorage.getItem(`${SCHOOL_STATUS_PREFIX}${slug}`);
    if (raw) {
      return { ...defaultStatus, ...JSON.parse(raw) };
    }
    return defaultStatus;
  } catch (e) {
    return defaultStatus;
  }
}

export function isSchoolDeleted(slug?: string): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const rawDeleted = localStorage.getItem(DELETED_SCHOOLS_KEY);
    if (!rawDeleted) return false;
    const deletedList: string[] = JSON.parse(rawDeleted);
    // Ne vérifier QUE le slug demandé — un ancien bug ajoutait systématiquement 'epc-manoi' et
    // le sentinel 'all' à CETTE liste lors de la suppression de N'IMPORTE QUEL compte d'essai,
    // bloquant ensuite la connexion à toutes les écoles (y compris la production) sur ce même
    // appareil. deleteSchoolAccount() n'ajoute désormais plus que le slug réellement supprimé.
    return Boolean(slug && deletedList.includes(slug));
  } catch (e) {
    return false;
  }
}

export interface ResetScopeOptions {
  // --- 1. Modules Métier de l'Établissement ---
  students?: boolean;        // Registre des élèves & Dossiers d'inscriptions
  invoices?: boolean;        // Scolarité, Caisse, Recettes & Dépenses
  salaries?: boolean;        // Salaires & Bulletins de paie du personnel
  grades?: boolean;          // Notes, Évaluations & Bulletins
  attendance?: boolean;      // Présences & Discipline
  documents?: boolean;       // Documents scolaires & Certificats
  specialDiscounts?: boolean;// Réductions accordées
  messages?: boolean;        // Messages WhatsApp & Historique de diffusion
  staff?: boolean;           // Comptes personnel ajoutés (conserve Directeur & Fondateur)
  personnel?: boolean;       // Registre RH du Personnel (enseignants) — page Personnel, distinct des comptes de connexion ci-dessus

  // --- 2. Interfaces des Collaborateurs & Membres (Hors Direction) ---
  secretaireInterface?: boolean; // Interface Secrétaire : admissions, fiches élèves, dossiers scolaires
  comptableInterface?: boolean;  // Interface Comptable : caisse, encaissements scolarité, quittances, dépenses
  enseignantInterface?: boolean; // Interface Enseignant : notes par classe, évaluations, présences quotidiennes
  parentInterface?: boolean;     // Interface Espace Parents : consultation bulletins, reçus, alertes scolarité

  // --- Services Complémentaires ---
  boarding?: boolean;        // Internat & Hébergement
  canteen?: boolean;         // Cantine scolaire & Menus
  transport?: boolean;       // Transport & Lignes de bus
}

/**
 * Réinitialise à ZÉRO les données sélectionnées ou toutes les données de l'établissement
 * et diffuse instantanément la remise à zéro sur TOUTES les interfaces ouvertes.
 */
export function resetSchoolData(
  slug: string = 'epc-manoi',
  options?: ResetScopeOptions
): void {
  if (typeof window === 'undefined') return;
  try {
    const school = getLiveSchool(slug);
    const storageStaffKey = `${STAFF_USERS_STORAGE_KEY}_${slug}`;

    // Par défaut, si aucune option n'est fournie, réinitialiser tout
    const doAll = !options;
    const opt: ResetScopeOptions = options || {
      students: true,
      invoices: true,
      boarding: true,
      canteen: true,
      transport: true,
      grades: true,
      attendance: true,
      documents: true,
      salaries: true,
      specialDiscounts: true,
      messages: true,
      staff: true,
      personnel: true,
      secretaireInterface: true,
      comptableInterface: true,
      enseignantInterface: true,
      parentInterface: true,
    };

    // École pilote : les clés globales/non suffixées ci-dessous sont celles réellement lues
    // pour epc-manoi (convention isPilot). Les écrire à vide pour une AUTRE école effaçait
    // auparavant les vraies données de production du pilote à chaque réinitialisation d'un
    // simple compte d'essai — désormais réservé à la réinitialisation du pilote lui-même.
    const isResettingPilot = slug === 'epc-manoi';

    // 1. Vider le registre des élèves (Inscriptions & Dossiers) - Si Module students OU Interface Secrétaire
    if (doAll || opt.students || opt.secretaireInterface) {
      if (isResettingPilot) localStorage.setItem(STUDENTS_STORAGE_KEY, JSON.stringify([]));
      localStorage.setItem(`${STUDENTS_STORAGE_KEY}_${slug}`, JSON.stringify([]));
      localStorage.removeItem(DELETED_STUDENTS_STORAGE_KEY);
    }

    // 2. Factures, Scolarités, Caisse & Dépenses - Si Module invoices OU Interface Comptable
    if (doAll || opt.invoices || opt.comptableInterface) {
      if (isResettingPilot) localStorage.setItem(INVOICES_STORAGE_KEY, JSON.stringify([]));
      localStorage.setItem(`${INVOICES_STORAGE_KEY}_${slug}`, JSON.stringify([]));
      if (isResettingPilot) localStorage.setItem('schoolflow_school_expenses_v1', JSON.stringify([]));
      localStorage.setItem(`schoolflow_school_expenses_v1_${slug}`, JSON.stringify([]));
      localStorage.removeItem('schoolflow_expenses_v1');
    }

    // 3. Réductions spéciales
    if (doAll || opt.specialDiscounts || opt.comptableInterface) {
      if (isResettingPilot) localStorage.setItem('schoolflow_special_discounts_v1', JSON.stringify([]));
      localStorage.setItem(`schoolflow_special_discounts_v1_${slug}`, JSON.stringify([]));
    }

    // 4. Salaires du personnel
    if (doAll || opt.salaries || opt.comptableInterface) {
      if (isResettingPilot) localStorage.setItem('schoolflow_staff_salaries_v1', JSON.stringify([]));
      localStorage.setItem(`schoolflow_staff_salaries_v1_${slug}`, JSON.stringify([]));
    }

    // 4bis. Registre RH du Personnel (page Personnel — fiches enseignants, documents, statuts).
    // Distinct des comptes de connexion gérés par l'option "staff" ci-dessus : ce sont deux
    // registres totalement séparés dans le code (aucun des deux n'affecte l'autre), donc une
    // remise à zéro complète doit explicitement vider les deux pour ne laisser aucune fiche
    // fictive/de test derrière elle.
    if (doAll || opt.personnel) {
      localStorage.setItem(`schoolflow_teachers_data_v3_${slug}`, JSON.stringify([]));
      if (isResettingPilot) localStorage.setItem('schoolflow_teachers_data_v3', JSON.stringify([]));
    }

    // 5. Notes, Bulletins & Pédagogie - Si Module grades OU Interface Enseignant
    if (doAll || opt.grades || opt.enseignantInterface) {
      if (isResettingPilot) localStorage.setItem('schoolflow_diverse_notes_v1', JSON.stringify([]));
      localStorage.setItem(`schoolflow_diverse_notes_v1_${slug}`, JSON.stringify([]));
      localStorage.removeItem('schoolflow_notes_diverses_v1');
      if (isResettingPilot) localStorage.removeItem(VALIDATED_BULLETINS_KEY);
      localStorage.removeItem(`${VALIDATED_BULLETINS_KEY}_${slug}`);
      try {
        const keysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && (key.startsWith('schoolflow_grades_') || key.startsWith('schoolflow_doc_'))) {
            keysToRemove.push(key);
          }
        }
        keysToRemove.forEach((k) => localStorage.removeItem(k));
      } catch (e) {}
    }

    // 6. Présences & Assiduité - Si Module attendance OU Interface Enseignant
    if (doAll || opt.attendance || opt.enseignantInterface) {
      localStorage.removeItem('schoolflow_attendance_v1');
      // Vraie clé utilisée par attendance-view.tsx ('schoolflow_attendance_records_v1_<slug>')
      // + les verrous de séance par date/créneau/classe ('schoolflow_attendance_locked_<slug>_...') -
      // l'ancienne clé ci-dessus ('schoolflow_attendance_v1') n'est plus celle réellement lue,
      // donc une réinitialisation "Présences" ne remettait en réalité rien à zéro.
      localStorage.removeItem(`schoolflow_attendance_records_v1_${slug}`);
      try {
        const attendanceKeysToRemove: string[] = [];
        for (let i = 0; i < localStorage.length; i++) {
          const key = localStorage.key(i);
          if (key && key.startsWith(`schoolflow_attendance_locked_${slug}_`)) {
            attendanceKeysToRemove.push(key);
          }
        }
        attendanceKeysToRemove.forEach((k) => localStorage.removeItem(k));
      } catch (e) {}
    }

    // 7. Documents scolaires & Certificats - Si Module documents OU Interface Secrétaire
    if (doAll || opt.documents || opt.secretaireInterface) {
      if (isResettingPilot) localStorage.removeItem(DOCS_STATUS_KEY);
      localStorage.removeItem(`${DOCS_STATUS_KEY}_${slug}`);
      localStorage.removeItem('schoolflow_documents_status_v2');
      localStorage.removeItem('schoolflow_documents_status_v3');
      localStorage.removeItem('schoolflow_documents_status_v5');

      // Suivi médical (Santé) : rattaché au même bouton que les documents scolaires, dossier
      // administratif de l'élève au même titre.
      if (isResettingPilot) localStorage.removeItem(HEALTH_STATUS_KEY);
      localStorage.removeItem(`${HEALTH_STATUS_KEY}_${slug}`);
      if (isResettingPilot) localStorage.removeItem(HEALTH_INCIDENTS_KEY);
      localStorage.removeItem(`${HEALTH_INCIDENTS_KEY}_${slug}`);
    }

    // 8. Messagerie & Diffusion - Si Module messages OU Interface Parent
    if (doAll || opt.messages || opt.parentInterface) {
      if (isResettingPilot) localStorage.setItem('schoolflow_parent_messages_v1', JSON.stringify([]));
      localStorage.setItem(`schoolflow_parent_messages_v1_${slug}`, JSON.stringify([]));
      if (isResettingPilot) localStorage.setItem('schoolflow_broadcast_records_v1', JSON.stringify([]));
      localStorage.setItem(`schoolflow_broadcast_records_v1_${slug}`, JSON.stringify([]));
    }

    // 9. Cantine scolaire (clé historique non suffixée UNIQUEMENT pour le pilote lui-même —
    // l'écrire pour une autre école effaçait les vraies données Cantine de production epc-manoi)
    if (doAll || opt.canteen) {
      if (isResettingPilot) {
        localStorage.setItem('schoolflow_canteen_subscriptions_v3', JSON.stringify({}));
        localStorage.setItem('schoolflow_canteen_monthly_payments_v3', JSON.stringify({}));
      }
      localStorage.setItem(`schoolflow_canteen_subscriptions_v3_${slug}`, JSON.stringify({}));
      localStorage.setItem(`schoolflow_canteen_monthly_payments_v3_${slug}`, JSON.stringify({}));
      localStorage.removeItem('schoolflow_canteen_subscriptions_v2');
      localStorage.removeItem('schoolflow_canteen_monthly_payments_v2');
      localStorage.removeItem('schoolflow_canteen_meals_history_v2');
    }

    // 10. Transport scolaire
    if (doAll || opt.transport) {
      if (isResettingPilot) {
        localStorage.setItem('schoolflow_transport_subscriptions_v2', JSON.stringify({}));
        localStorage.setItem('schoolflow_transport_monthly_payments_v2', JSON.stringify({}));
      }
      localStorage.setItem(`schoolflow_transport_subscriptions_v2_${slug}`, JSON.stringify({}));
      localStorage.setItem(`schoolflow_transport_monthly_payments_v2_${slug}`, JSON.stringify({}));
    }

    // 11. Internat & Hébergement
    if (doAll || opt.boarding) {
      if (isResettingPilot) {
        localStorage.setItem('schoolflow_boarding_subscriptions_v3', JSON.stringify([]));
        localStorage.setItem('schoolflow_boarding_monthly_payments_v3', JSON.stringify({}));
      }
      localStorage.setItem(`schoolflow_boarding_subscriptions_v3_${slug}`, JSON.stringify([]));
      localStorage.setItem(`schoolflow_boarding_monthly_payments_v3_${slug}`, JSON.stringify({}));
      localStorage.removeItem(`schoolflow_boarding_capacity_${slug}`);
    }

    // 12. Comptes personnel collaborateurs :
    // SEULS LES COMPTES FONDATEUR & DIRECTEUR SONT CONSERVÉS EN TOUTES CIRCONSTANCES
    if (doAll || opt.staff || opt.secretaireInterface || opt.comptableInterface || opt.enseignantInterface) {
      const onlyAdminStaff: StaffUser[] = [
        {
          id: 'staff-founder',
          fullName: (school.founderName || 'LAWANI MOUSSA').replace(/\s*\((Fondateur|Fondatrice)\)/gi, '').trim(),
          role: 'Fondateur (Contrôle Total)',
          roleId: 'fondateur',
          matricule: 'EMP-FND-001',
          subjectOrGrade: 'Présidence & Conseil d’Administration',
          assignedClasses: 'Toutes les classes',
          diplomaOrExperience: 'Fondateur & Promoteur d’Établissement',
          address: school.city || 'Abidjan',
          joinDate: '01/09/2026',
          email: school.email || `direction@${slug}.ci`,
          phone: '',
          authCode: 'FND-2026',
          status: 'Actif',
          lastLogin: 'En ligne',
        },
        {
          id: 'staff-001',
          fullName: (school.directorName || 'LAWANI MOUHAMED').replace(/\s*\((Directeur des Études|Directeur Général|Directeur)\)/gi, '').trim(),
          role: 'Directeur des Études (Contrôle)',
          roleId: 'directeur',
          matricule: 'EMP-DIR-001',
          subjectOrGrade: 'Direction des Études & Pédagogie',
          assignedClasses: 'Toutes les classes',
          diplomaOrExperience: 'Direction d’Établissement Scolaire',
          address: school.city || 'Abidjan',
          joinDate: '01/09/2026',
          email: school.email || `direction@${slug}.ci`,
          phone: '',
          authCode: 'DIR-2026',
          status: 'Actif',
          lastLogin: 'En ligne',
        },
      ];
      localStorage.setItem(storageStaffKey, JSON.stringify(onlyAdminStaff));
      if (slug === 'epc-manoi') {
        localStorage.setItem(STAFF_USERS_STORAGE_KEY, JSON.stringify(onlyAdminStaff));
      }
    }

    // 13. Enregistrer le statut de remise à zéro
    const status = getSchoolSubscription(slug);
    status.isDataReset = true;
    status.lastResetAt = new Date().toISOString();
    localStorage.setItem(`${SCHOOL_STATUS_PREFIX}${slug}`, JSON.stringify(status));
    // Ne jamais écraser le statut d'abonnement du pilote quand une AUTRE école est réinitialisée.
    if (isResettingPilot) {
      localStorage.setItem(`${SCHOOL_STATUS_PREFIX}epc-manoi`, JSON.stringify(status));
    }

    // 14. Diffusion temps réel parallèle immédiate
    broadcastLiveUpdate({
      action: 'data_reset',
      slug,
      options: opt,
      timestamp: Date.now(),
    });
  } catch (e) {
    console.error('Erreur réinitialisation données école:', e);
  }
}

/**
 * Supprime définitivement le compte de l'école et toutes ses données associées.
 * La connexion sera désormais refusée avec affichage du message bloquant obligeant à reprendre un abonnement.
 */
export function deleteSchoolAccount(slug: string = 'epc-manoi'): void {
  if (typeof window === 'undefined') return;
  try {
    // 1. Ajouter UNIQUEMENT ce slug aux écoles supprimées — ne jamais y ajouter 'epc-manoi' ou
    // 'all' en plus : ce navigateur se retrouverait alors bloqué pour se connecter à N'IMPORTE
    // QUELLE école, y compris la production, après la suppression d'un simple compte d'essai.
    const rawDeleted = localStorage.getItem(DELETED_SCHOOLS_KEY);
    const prevDeleted: string[] = rawDeleted ? JSON.parse(rawDeleted) : [];
    const updatedDeleted = Array.from(new Set([...prevDeleted, slug]));
    localStorage.setItem(DELETED_SCHOOLS_KEY, JSON.stringify(updatedDeleted));

    // 2. Supprimer toutes les données associées à CE slug uniquement. Les clés globales/non
    // suffixées ci-dessous sont celles réellement utilisées par l'école pilote epc-manoi (voir
    // convention isPilot partout ailleurs dans ce fichier) : les effacer inconditionnellement,
    // quel que soit le slug reçu, effaçait les VRAIES données de production du pilote (élèves,
    // factures, personnel, paramètres) à chaque suppression d'un simple compte d'essai. Ne
    // toucher les clés globales que si c'est bien epc-manoi qui est supprimé.
    const isDeletingPilot = slug === 'epc-manoi';
    localStorage.removeItem(`${STUDENTS_STORAGE_KEY}_${slug}`);
    localStorage.removeItem(`${INVOICES_STORAGE_KEY}_${slug}`);
    localStorage.removeItem(DELETED_STUDENTS_STORAGE_KEY);
    localStorage.removeItem('schoolflow_notes_diverses_v1');
    localStorage.removeItem(`schoolflow_diverse_notes_v1_${slug}`);
    localStorage.removeItem(`schoolflow_special_discounts_v1_${slug}`);
    localStorage.removeItem(`schoolflow_staff_salaries_v1_${slug}`);
    localStorage.removeItem(`schoolflow_school_expenses_v1_${slug}`);
    localStorage.removeItem('schoolflow_expenses_v1');
    localStorage.removeItem('schoolflow_attendance_v1');
    localStorage.removeItem(`schoolflow_attendance_records_v1_${slug}`);
    localStorage.removeItem(`schoolflow_canteen_subscriptions_v3_${slug}`);
    localStorage.removeItem(`schoolflow_canteen_monthly_payments_v3_${slug}`);
    localStorage.removeItem(`schoolflow_transport_subscriptions_v2_${slug}`);
    localStorage.removeItem(`schoolflow_transport_monthly_payments_v2_${slug}`);
    localStorage.removeItem(`schoolflow_boarding_subscriptions_v3_${slug}`);
    localStorage.removeItem(`schoolflow_boarding_monthly_payments_v3_${slug}`);
    localStorage.removeItem(`schoolflow_boarding_capacity_${slug}`);
    localStorage.removeItem(`schoolflow_parent_messages_v1_${slug}`);
    localStorage.removeItem(`schoolflow_broadcast_records_v1_${slug}`);
    localStorage.removeItem('schoolflow_active_session_v2');
    localStorage.removeItem(`${VALIDATED_BULLETINS_KEY}_${slug}`);
    localStorage.removeItem(`${DOCS_STATUS_KEY}_${slug}`);
    localStorage.removeItem(`${HEALTH_STATUS_KEY}_${slug}`);
    localStorage.removeItem(`${HEALTH_INCIDENTS_KEY}_${slug}`);
    localStorage.removeItem(`${SCHOOL_SETTINGS_PREFIX}${slug}`);
    localStorage.removeItem(`schoolflow_teachers_data_v2_${slug}`);
    localStorage.removeItem(`${STAFF_USERS_STORAGE_KEY}_${slug}`);

    if (isDeletingPilot) {
      localStorage.removeItem(STUDENTS_STORAGE_KEY);
      localStorage.removeItem(INVOICES_STORAGE_KEY);
      localStorage.removeItem('schoolflow_diverse_notes_v1');
      localStorage.removeItem('schoolflow_special_discounts_v1');
      localStorage.removeItem('schoolflow_staff_salaries_v1');
      localStorage.removeItem('schoolflow_school_expenses_v1');
      localStorage.removeItem('schoolflow_canteen_subscriptions_v2');
      localStorage.removeItem('schoolflow_canteen_monthly_payments_v2');
      localStorage.removeItem('schoolflow_canteen_subscriptions_v3');
      localStorage.removeItem('schoolflow_canteen_monthly_payments_v3');
      localStorage.removeItem('schoolflow_transport_subscriptions_v2');
      localStorage.removeItem('schoolflow_transport_monthly_payments_v2');
      localStorage.removeItem('schoolflow_boarding_subscriptions_v3');
      localStorage.removeItem('schoolflow_boarding_monthly_payments_v3');
      localStorage.removeItem('schoolflow_parent_messages_v1');
      localStorage.removeItem('schoolflow_broadcast_records_v1');
      localStorage.removeItem(DOCS_STATUS_KEY);
      localStorage.removeItem('schoolflow_documents_status_v5');
      localStorage.removeItem(HEALTH_STATUS_KEY);
      localStorage.removeItem(HEALTH_INCIDENTS_KEY);
      localStorage.removeItem(VALIDATED_BULLETINS_KEY);
      localStorage.removeItem(`${SCHOOL_SETTINGS_PREFIX}epc-manoi`);
      localStorage.removeItem('schoolflow_teachers_data_v2');
      localStorage.removeItem('schoolflow_teachers_v1');
      localStorage.removeItem('schoolflow_teachers_v2');
      localStorage.removeItem(STAFF_USERS_STORAGE_KEY);
    }

    // 3. Marquer le statut comme supprimé
    const status = getSchoolSubscription(slug);
    status.isDeleted = true;
    status.deletedAt = new Date().toISOString();
    localStorage.setItem(`${SCHOOL_STATUS_PREFIX}${slug}`, JSON.stringify(status));
    if (isDeletingPilot) {
      localStorage.setItem(`${SCHOOL_STATUS_PREFIX}epc-manoi`, JSON.stringify(status));
    }

    // 4. Diffusion temps réel parallèle immédiate
    broadcastLiveUpdate({
      action: 'school_deleted',
      slug,
      isDeleted: true,
    });
  } catch (e) {
    console.error('Erreur suppression compte école:', e);
  }
}

/**
 * Restaure ou réactive un compte école (après réabonnement ou nouvelle souscription)
 */
export function restoreSchoolAccount(slug: string = 'epc-manoi'): void {
  if (typeof window === 'undefined') return;
  try {
    const rawDeleted = localStorage.getItem(DELETED_SCHOOLS_KEY);
    if (rawDeleted) {
      const prevDeleted: string[] = JSON.parse(rawDeleted);
      const filtered = prevDeleted.filter((s) => s !== slug && s !== 'epc-manoi' && s !== 'all');
      localStorage.setItem(DELETED_SCHOOLS_KEY, JSON.stringify(filtered));
    }
    const status = getSchoolSubscription(slug);
    status.isDeleted = false;
    delete status.deletedAt;
    localStorage.setItem(`${SCHOOL_STATUS_PREFIX}${slug}`, JSON.stringify(status));

    broadcastLiveUpdate({
      action: 'school_restored',
      slug,
    });
  } catch (e) {}
}

/**
 * Récupère les lauréats officiellement validés depuis les bulletins scolaires pour une classe et un trimestre
 */
// École pilote : clé historique non suffixée. Toute autre école : clé dédiée — cette clé n'avait
// auparavant AUCUN scoping par école : deux écoles ayant chacune une classe/trimestre du même
// nom (très courant, ex "6ème" / "1er Trimestre") partageaient litteralement le même Tableau
// d'Honneur (noms, moyennes, matricules des lauréats de l'AUTRE école).
const validatedBulletinsKey = (schoolSlug: string) =>
  (!schoolSlug || schoolSlug === 'epc-manoi') ? VALIDATED_BULLETINS_KEY : `${VALIDATED_BULLETINS_KEY}_${schoolSlug}`;

export function getValidatedClassRankings(grade: string, period: string, schoolSlug: string = 'epc-manoi'): any[] | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(validatedBulletinsKey(schoolSlug));
    if (!raw) return null;
    const all = JSON.parse(raw);
    const key = `${grade}_${period}`.toLowerCase().replace(/\s+/g, '_');
    return all[key] || null;
  } catch (e) {
    return null;
  }
}

/**
 * Enregistre la validation des bulletins scolaires d'une classe pour générer les Tableaux d'Honneur (avec gestion des Ex æquo)
 */
export function saveValidatedClassRankings(grade: string, period: string, rankings: any[], schoolSlug: string = 'epc-manoi'): void {
  if (typeof window === 'undefined') return;
  try {
    const storageKey = validatedBulletinsKey(schoolSlug);
    const raw = localStorage.getItem(storageKey);
    const all = raw ? JSON.parse(raw) : {};
    const key = `${grade}_${period}`.toLowerCase().replace(/\s+/g, '_');
    all[key] = rankings;
    localStorage.setItem(storageKey, JSON.stringify(all));

    broadcastLiveUpdate({
      action: 'bulletins_validated',
      grade,
      period,
      count: rankings.length,
      schoolSlug,
    });
  } catch (e) {}
}

/**
 * Réinitialise ou annule la validation des bulletins pour une classe (remet les tableaux d'honneur à vide)
 */
export function clearValidatedClassRankings(grade: string, period: string, schoolSlug: string = 'epc-manoi'): void {
  if (typeof window === 'undefined') return;
  try {
    const storageKey = validatedBulletinsKey(schoolSlug);
    const raw = localStorage.getItem(storageKey);
    if (!raw) return;
    const all = JSON.parse(raw);
    const key = `${grade}_${period}`.toLowerCase().replace(/\s+/g, '_');
    delete all[key];
    localStorage.setItem(storageKey, JSON.stringify(all));

    broadcastLiveUpdate({
      action: 'bulletins_cleared',
      grade,
      period,
      schoolSlug,
    });
  } catch (e) {}
}

// ═══════════════════════════════════════════════════════════════
// GESTION RÉACTIVE & CENTRALISÉE DES DOCUMENTS SCOLAIRES
// ═══════════════════════════════════════════════════════════════

export interface OtherDocItem {
  id: string;
  title: string;
  fileName: string;
  ref?: string;
  date: string;
}

export interface StudentDocumentRecord {
  studentId: string;
  hasBirthCertificate: boolean;
  hasReportCard: boolean;
  hasRegistrationForm: boolean;
  otherDocs: OtherDocItem[];
  lastUpdated: string;
}

/**
 * Récupère le statut documentaire d'un élève.
 * STRICTEMENT FALSE / EN ATTENTE par défaut tant qu'aucun document réel n'a été importé.
 */
export function getStudentDocumentRecord(studentId: string, schoolSlug: string = 'epc-manoi'): StudentDocumentRecord {
  if (typeof window === 'undefined') {
    return {
      studentId,
      hasBirthCertificate: false,
      hasReportCard: false,
      hasRegistrationForm: false,
      otherDocs: [],
      lastUpdated: '2026-08-28',
    };
  }
  try {
    const isPilot = !schoolSlug || schoolSlug === 'epc-manoi';
    const key = isPilot ? DOCS_STATUS_KEY : `${DOCS_STATUS_KEY}_${schoolSlug}`;
    const raw = localStorage.getItem(key);
    if (raw) {
      const all: Record<string, StudentDocumentRecord> = JSON.parse(raw);
      if (all[studentId]) return all[studentId];
    }
  } catch (e) {}

  return {
    studentId,
    hasBirthCertificate: false,
    hasReportCard: false,
    hasRegistrationForm: false,
    otherDocs: [],
    lastUpdated: '2026-08-28',
  };
}

/**
 * Enregistre ou met à jour le dossier documentaire d'un élève et notifie toutes les pages (Classes, Documents, Élèves).
 */
export function saveStudentDocumentRecord(studentId: string, record: StudentDocumentRecord, schoolSlug: string = 'epc-manoi'): void {
  if (typeof window === 'undefined') return;
  try {
    const isPilot = !schoolSlug || schoolSlug === 'epc-manoi';
    const key = isPilot ? DOCS_STATUS_KEY : `${DOCS_STATUS_KEY}_${schoolSlug}`;
    const raw = localStorage.getItem(key);
    const all: Record<string, StudentDocumentRecord> = raw ? JSON.parse(raw) : {};
    all[studentId] = record;
    localStorage.setItem(key, JSON.stringify(all));

    broadcastLiveUpdate({
      action: 'document_updated',
      studentId,
      record,
      schoolSlug,
    });
  } catch (e) {
    console.error('Erreur sauvegarde dossier documentaire:', e);
  }
}

/**
 * Récupère tous les dossiers documentaires enregistrés.
 */
export function getAllStudentDocumentRecords(schoolSlug: string = 'epc-manoi'): Record<string, StudentDocumentRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const isPilot = !schoolSlug || schoolSlug === 'epc-manoi';
    const key = isPilot ? DOCS_STATUS_KEY : `${DOCS_STATUS_KEY}_${schoolSlug}`;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}


// ═══════════════════════════════════════════════════════════════
// GESTION RÉACTIVE & CENTRALISÉE DU SUIVI MÉDICAL (SANTÉ)
// ═══════════════════════════════════════════════════════════════

export const HEALTH_STATUS_KEY = 'schoolflow_health_records_v1';
export const HEALTH_INCIDENTS_KEY = 'schoolflow_health_incidents_v1';

export interface VaccinationEntry {
  id: string;
  name: string;
  date: string;
}

export interface StudentHealthRecord {
  studentId: string;
  bloodType: string;
  allergies: string;
  chronicConditions: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  vaccinations: VaccinationEntry[];
  lastUpdated: string;
}

export interface HealthIncident {
  id: string;
  studentId: string;
  studentName: string;
  studentGrade: string;
  date: string;
  description: string;
  actionTaken: string;
  notifiedParent: boolean;
  recordedBy: string;
  createdAt: string;
}

const emptyHealthRecord = (studentId: string): StudentHealthRecord => ({
  studentId,
  bloodType: '',
  allergies: '',
  chronicConditions: '',
  emergencyContactName: '',
  emergencyContactPhone: '',
  vaccinations: [],
  lastUpdated: '',
});

/**
 * Récupère la fiche médicale d'un élève. STRICTEMENT vide par défaut tant qu'aucune
 * information réelle n'a été saisie — jamais de groupe sanguin ou d'allergie inventés.
 */
export function getStudentHealthRecord(studentId: string, schoolSlug: string = 'epc-manoi'): StudentHealthRecord {
  if (typeof window === 'undefined') return emptyHealthRecord(studentId);
  try {
    const isPilot = !schoolSlug || schoolSlug === 'epc-manoi';
    const key = isPilot ? HEALTH_STATUS_KEY : `${HEALTH_STATUS_KEY}_${schoolSlug}`;
    const raw = localStorage.getItem(key);
    if (raw) {
      const all: Record<string, StudentHealthRecord> = JSON.parse(raw);
      if (all[studentId]) return all[studentId];
    }
  } catch (e) {}
  return emptyHealthRecord(studentId);
}

/**
 * Enregistre la fiche médicale d'un élève. Relit toujours la version la plus fraîche depuis
 * localStorage juste avant de fusionner (même principe que Présences/Cantine/Transport/
 * Internat/Documents cette session) : sans cela, la fiche d'un élève enregistrée par un membre
 * du personnel pouvait écraser silencieusement celle d'un autre élève enregistrée entre-temps
 * par un collègue sur un autre appareil.
 */
export function saveStudentHealthRecord(studentId: string, record: StudentHealthRecord, schoolSlug: string = 'epc-manoi'): void {
  if (typeof window === 'undefined') return;
  try {
    const isPilot = !schoolSlug || schoolSlug === 'epc-manoi';
    const key = isPilot ? HEALTH_STATUS_KEY : `${HEALTH_STATUS_KEY}_${schoolSlug}`;
    const raw = localStorage.getItem(key);
    const all: Record<string, StudentHealthRecord> = raw ? JSON.parse(raw) : {};
    all[studentId] = record;
    localStorage.setItem(key, JSON.stringify(all));

    broadcastLiveUpdate({
      action: 'health_record_updated',
      studentId,
      record,
      schoolSlug,
    });
  } catch (e) {
    console.error('Erreur sauvegarde fiche médicale:', e);
  }
}

/**
 * Récupère toutes les fiches médicales enregistrées.
 */
export function getAllStudentHealthRecords(schoolSlug: string = 'epc-manoi'): Record<string, StudentHealthRecord> {
  if (typeof window === 'undefined') return {};
  try {
    const isPilot = !schoolSlug || schoolSlug === 'epc-manoi';
    const key = isPilot ? HEALTH_STATUS_KEY : `${HEALTH_STATUS_KEY}_${schoolSlug}`;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : {};
  } catch (e) {
    return {};
  }
}

/**
 * Récupère le journal des incidents d'infirmerie, du plus récent au plus ancien.
 */
export function getHealthIncidents(schoolSlug: string = 'epc-manoi'): HealthIncident[] {
  if (typeof window === 'undefined') return [];
  try {
    const isPilot = !schoolSlug || schoolSlug === 'epc-manoi';
    const key = isPilot ? HEALTH_INCIDENTS_KEY : `${HEALTH_INCIDENTS_KEY}_${schoolSlug}`;
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

/**
 * Ajoute un incident d'infirmerie au journal. Relit toujours la version la plus fraîche avant
 * d'ajouter (même principe de fusion sûre que le reste de cette section).
 */
export function addHealthIncident(incident: HealthIncident, schoolSlug: string = 'epc-manoi'): void {
  if (typeof window === 'undefined') return;
  try {
    const isPilot = !schoolSlug || schoolSlug === 'epc-manoi';
    const key = isPilot ? HEALTH_INCIDENTS_KEY : `${HEALTH_INCIDENTS_KEY}_${schoolSlug}`;
    const raw = localStorage.getItem(key);
    const list: HealthIncident[] = raw ? JSON.parse(raw) : [];
    const next = [incident, ...list];
    localStorage.setItem(key, JSON.stringify(next));

    broadcastLiveUpdate({
      action: 'health_incident_added',
      incident,
      schoolSlug,
    });
  } catch (e) {
    console.error('Erreur ajout incident d’infirmerie:', e);
  }
}

/**
 * Supprime un incident d'infirmerie (erreur de saisie). Relit toujours la version la plus
 * fraîche avant de filtrer.
 */
export function deleteHealthIncident(incidentId: string, schoolSlug: string = 'epc-manoi'): void {
  if (typeof window === 'undefined') return;
  try {
    const isPilot = !schoolSlug || schoolSlug === 'epc-manoi';
    const key = isPilot ? HEALTH_INCIDENTS_KEY : `${HEALTH_INCIDENTS_KEY}_${schoolSlug}`;
    const raw = localStorage.getItem(key);
    const list: HealthIncident[] = raw ? JSON.parse(raw) : [];
    const next = list.filter((i) => i.id !== incidentId);
    localStorage.setItem(key, JSON.stringify(next));

    broadcastLiveUpdate({
      action: 'health_incident_deleted',
      incidentId,
      schoolSlug,
    });
  } catch (e) {
    console.error('Erreur suppression incident d’infirmerie:', e);
  }
}

/**
 * Sauvegarde et diffuse en temps réel les souscriptions et paiements de transport
 */
export function saveLiveTransportData(
  customTransportMap: any,
  monthlyPayments: any,
  schoolSlug: string = 'epc-manoi',
  paymentMeta?: ServicePaymentMeta
): void {
  if (typeof window === 'undefined') return;
  const slug = (!schoolSlug || schoolSlug === 'college-excellence') ? 'epc-manoi' : schoolSlug;
  const isPilot = slug === 'epc-manoi';
  try {
    localStorage.setItem(isPilot ? 'schoolflow_transport_subscriptions_v2' : `schoolflow_transport_subscriptions_v2_${slug}`, JSON.stringify(customTransportMap));
    localStorage.setItem(isPilot ? 'schoolflow_transport_monthly_payments_v2' : `schoolflow_transport_monthly_payments_v2_${slug}`, JSON.stringify(monthlyPayments));
    saveServiceDiff(slug, 'transport', customTransportMap, monthlyPayments, 'la modification du transport', paymentMeta);

    // (Plus d'envoi de la liste complète : les tables enregistrent ligne par ligne via saveServiceDiff.)
    broadcastLiveUpdate({
      action: 'transport_updated',
      customTransportMap,
      monthlyPayments,
      schoolSlug: slug,
    });
  } catch (e) {
    console.error('Erreur saveLiveTransportData:', e);
  }
}

/**
 * Sauvegarde et diffuse en temps réel les souscriptions, paiements et menus de cantine
 */
export function saveLiveCanteenData(
  customCanteenMap: any,
  monthlyPayments: any,
  weeklyMenu?: any,
  schoolSlug: string = 'epc-manoi',
  paymentMeta?: ServicePaymentMeta
): void {
  if (typeof window === 'undefined') return;
  const slug = (!schoolSlug || schoolSlug === 'college-excellence') ? 'epc-manoi' : schoolSlug;
  const isPilot = slug === 'epc-manoi';
  try {
    localStorage.setItem(isPilot ? 'schoolflow_canteen_subscriptions_v3' : `schoolflow_canteen_subscriptions_v3_${slug}`, JSON.stringify(customCanteenMap));
    localStorage.setItem(isPilot ? 'schoolflow_canteen_monthly_payments_v3' : `schoolflow_canteen_monthly_payments_v3_${slug}`, JSON.stringify(monthlyPayments));
    saveServiceDiff(slug, 'cantine', customCanteenMap, monthlyPayments, 'la modification de la cantine', paymentMeta);
    if (weeklyMenu) {
      localStorage.setItem(isPilot ? 'schoolflow_canteen_weekly_menu_v2' : `schoolflow_canteen_weekly_menu_v2_${slug}`, JSON.stringify(weeklyMenu));
    }

    // Abonnements et mois : enregistrés ligne par ligne (saveServiceDiff). Seul le menu de la
    // semaine passe encore par l'ancien canal.
    if (weeklyMenu) {
      fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, canteenWeeklyMenu: weeklyMenu }),
      })
        .then((r) => (r.ok ? null : notifySaveFailure('le menu de la cantine')))
        .catch(() => notifySaveFailure('le menu de la cantine'));
    }

    broadcastLiveUpdate({
      action: 'canteen_updated',
      customCanteenMap,
      monthlyPayments,
      weeklyMenu,
      schoolSlug: slug,
    });
  } catch (e) {
    console.error('Erreur saveLiveCanteenData:', e);
  }
}

/** Place limite de l'internat : enregistrée en base, avec alerte si la base ne confirme pas. */
export function saveBoardingCapacity(capacity: number, schoolSlug: string = 'epc-manoi'): void {
  if (typeof window === 'undefined') return;
  const slug = (!schoolSlug || schoolSlug === 'college-excellence') ? 'epc-manoi' : schoolSlug;
  try {
    localStorage.setItem(`schoolflow_boarding_capacity_${slug}`, String(capacity));
    if (schoolSlug !== slug) localStorage.setItem(`schoolflow_boarding_capacity_${schoolSlug}`, String(capacity));
  } catch (e) {}
  fetch('/api/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ slug, boardingCapacity: capacity }),
  })
    .then((res) => {
      if (!res.ok) notifySaveFailure("la place limite de l'internat");
    })
    .catch(() => notifySaveFailure("la place limite de l'internat"));
  broadcastLiveUpdate({ action: 'boarding_updated', schoolSlug: slug });
}

/**
 * Sauvegarde et diffuse en temps réel les souscriptions et paiements d'internat
 */
export function saveLiveBoardingData(
  customSubscriptions: any,
  monthlyPayments: any,
  capacity?: number,
  schoolSlug: string = 'epc-manoi',
  paymentMeta?: ServicePaymentMeta
): void {
  if (typeof window === 'undefined') return;
  const slug = (!schoolSlug || schoolSlug === 'college-excellence') ? 'epc-manoi' : schoolSlug;
  const isPilot = slug === 'epc-manoi';
  const boardingSubKey = isPilot ? 'schoolflow_boarding_subscriptions_v3' : `schoolflow_boarding_subscriptions_v3_${slug}`;
  const boardingPayKey = isPilot ? 'schoolflow_boarding_monthly_payments_v3' : `schoolflow_boarding_monthly_payments_v3_${slug}`;
  try {
    localStorage.setItem(boardingSubKey, JSON.stringify(customSubscriptions));
    localStorage.setItem(boardingPayKey, JSON.stringify(monthlyPayments));
    saveServiceDiff(slug, 'internat', customSubscriptions, monthlyPayments, "la modification de l'internat", paymentMeta);
    if (capacity !== undefined) {
      localStorage.setItem(`schoolflow_boarding_capacity_${slug}`, capacity.toString());
    }

    // Abonnements et mois : enregistrés ligne par ligne (saveServiceDiff). Seule la capacité de
    // l'internat passe encore par l'ancien canal.
    if (capacity !== undefined) {
      fetch('/api/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ slug, boardingCapacity: capacity }),
      }).catch(() => {});
    }

    broadcastLiveUpdate({
      action: 'boarding_updated',
      customSubscriptions,
      monthlyPayments,
      boardingCapacity: capacity,
      schoolSlug: slug,
    });
  } catch (e) {
    console.error('Erreur saveLiveBoardingData:', e);
  }
}

