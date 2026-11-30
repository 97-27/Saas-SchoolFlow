/**
 * ÉLÈVES SUPPRIMÉS — mémoire de l'établissement.
 * À chaque suppression d'un élève, on garde : le MOTIF (choisi dans une liste ou écrit à la main),
 * qui l'a supprimé et quand, et une PHOTOGRAPHIE de sa fiche au moment de la suppression
 * (identité, parent, inscription, scolarité, versements, reçus, internat). La page « Élèves
 * supprimés » permet ainsi de retrouver où il en était, sans rien perdre de vue.
 * Aucun import serveur ni live-store ici : ce fichier tourne dans le navigateur et sur le serveur.
 */
import type { Student, Invoice } from '@/lib/data/types';

export const DELETED_STUDENTS_PREFIX = 'sf_private_delstu_';

export const DELETION_REASONS = [
  { id: 'parents', label: 'Décision des parents' },
  { id: 'transfert', label: 'Transfert vers un autre établissement' },
  { id: 'demenagement', label: 'Déménagement de la famille' },
  { id: 'impayes', label: 'Impayés de scolarité' },
  { id: 'discipline', label: 'Exclusion / discipline' },
  { id: 'abandon', label: 'Abandon / absences prolongées' },
  { id: 'doublon', label: 'Erreur d’inscription ou doublon' },
  { id: 'autre', label: 'Autre raison (à écrire)' },
] as const;

export type DeletionReasonId = (typeof DELETION_REASONS)[number]['id'];

export const reasonLabel = (id: string): string => DELETION_REASONS.find((r) => r.id === id)?.label || 'Autre raison';

export interface DeletionReason {
  reasonId: DeletionReasonId;
  note: string;
}

export interface DeletedReceipt {
  number: string;
  feeType: string;
  amount: number;
  paid: number;
  date: string;
  status?: string;
}

/** Frais annexes ou tenue : montant total, somme versée, date. paid < 0 = seulement « payé / non payé » connu. */
export interface DeletedExtraFee {
  label: string;
  total: number;
  paid: number;
  date: string;
  /** Anciennes fiches : seul l'état « Payé / Non payé » était noté. */
  legacy?: 'paid' | 'unpaid';
}

/** Situation d'un service (internat, cantine, transport) au moment de la suppression. */
export interface DeletedService {
  subscribed: boolean;
  monthlyRate: number;
  discount: number;
  paidMonths: string[];
  /** Montant déjà payé pour ce service (reçus, sinon mois cochés × tarif − remise). */
  paidAmount: number;
  /** Total dû sur l'année (9 mois × tarif − remise). */
  dueAmount: number;
  detail: string; // pavillon et chambre, régime alimentaire…
}

export interface DeletedServices {
  internat: DeletedService;
  cantine: DeletedService;
  transport: DeletedService;
}

export interface DeletedStudentRecord {
  id: string; // identifiant de l'élève supprimé
  deletedAt: string;
  deletedBy: string; // nom (ou poste) de la personne
  deletedRole: string;
  reasonId: string;
  note: string;
  student: {
    studentNumber: string;
    matricule: string;
    fullName: string;
    grade: string;
    gender: string;
    dateOfBirth: string;
    placeOfBirth: string;
    guardianName: string;
    guardianPhone: string;
    whatsappPhone: string;
    address: string;
    avatar: string;
    status: string;
    enrollmentType: string;
    enrollmentDate: string;
    isBoarding: boolean;
    notes: string;
  };
  finance: {
    registrationFee: number;
    tuitionAmount: number;
    discountAmount: number;
    netAmount: number;
    paidAmount: number;
    balanceRemaining: number;
    tuitionStatus: string;
    versements: { n: number; amount: number; date: string }[];
  };
  /** Frais annexes et tenue scolaire. */
  extraFees: DeletedExtraFee[];
  services: DeletedServices;
  receipts: DeletedReceipt[];
  /** Renseignés quand l'élève a été restauré. */
  restoredAt?: string;
  restoredBy?: string;
}

const num = (v: unknown) => Number(v) || 0;
const str = (v: unknown, max = 300) => String(v ?? '').slice(0, max);

const SERVICE_MONTHS = 9;

/** Frais annexes et tenue, relus dans les remarques de la fiche (détail, ou ancien « Payé / Non payé »). */
export function parseExtraFees(notes: string | undefined): DeletedExtraFee[] {
  const text = String(notes || '');
  const out: DeletedExtraFee[] = [];
  const detail = text.split('\n').map((l) => l.trim()).find((l) => l.startsWith('Détail autres frais :'));
  const grab = (tag: string) => {
    const m = detail?.match(new RegExp(`${tag}=(\\d+)\\|(\\d+)\\|([0-9-]*)`));
    return m ? { total: Number(m[1]), paid: Number(m[2]), date: m[3] } : null;
  };
  const legacy = text.match(/Frais Annexes \((Payé|Non payé)\).*?Tenue tout cousu \((Payé|Non payé)\)/i);
  const defs: Array<[string, string, number]> = [['FA', 'Frais annexes', 1], ['TC', 'Tenue scolaire (tout cousu)', 2]];
  for (const [tag, label, idx] of defs) {
    const d = grab(tag);
    if (d && (d.total > 0 || d.paid > 0)) out.push({ label, ...d });
    else if (legacy) {
      const paid = /^Payé$/i.test(legacy[idx]);
      out.push({ label, total: 0, paid: 0, date: '', legacy: paid ? 'paid' : 'unpaid' });
    }
  }
  return out;
}

const readJson = <T>(key: string, fallback: T): T => {
  try {
    const v = JSON.parse(localStorage.getItem(key) || 'null');
    return v ?? fallback;
  } catch {
    return fallback;
  }
};

/** Internat, cantine et transport de l'élève, lus sur cet appareil AVANT la suppression. */
export function readServicesSnapshot(student: Student, invoices: Invoice[], slug: string): DeletedServices {
  const pilot = !slug || slug === 'epc-manoi';
  const k = (base: string) => (pilot ? base : `${base}_${slug}`);
  const keys = new Set([student.id, student.studentNumber, student.matricule].filter(Boolean) as string[]);
  const pick = (map: Record<string, any> | null | undefined) => {
    for (const key of keys) if (map && map[key] !== undefined) return map[key];
    return undefined;
  };
  const monthsOf = (map: Record<string, any>) => {
    const m = pick(map) || {};
    return Object.keys(m).filter((x) => m[x]);
  };
  const invPaid = (kind: string) =>
    (invoices || [])
      .filter((i) => i && i.studentId === student.id && String(i.feeType || '').toLowerCase().includes(kind))
      .reduce((s, i) => s + num(i.paidAmount), 0);

  const empty = (): DeletedService => ({ subscribed: false, monthlyRate: 0, discount: 0, paidMonths: [], paidAmount: 0, dueAmount: 0, detail: '' });
  const build = (kind: string, rate: number, discount: number, months: string[], detail: string, subscribed: boolean): DeletedService => {
    const computed = Math.max(0, months.length * rate - discount);
    const fromInvoices = invPaid(kind);
    return {
      subscribed,
      monthlyRate: rate,
      discount,
      paidMonths: months,
      paidAmount: fromInvoices > 0 ? fromInvoices : computed,
      dueAmount: Math.max(0, rate * SERVICE_MONTHS - discount),
      detail,
    };
  };

  const out: DeletedServices = { internat: empty(), cantine: empty(), transport: empty() };
  try {
    const subs: any[] = readJson(k('schoolflow_boarding_subscriptions_v3'), []);
    const sub = (Array.isArray(subs) ? subs : []).find((b) => b && (keys.has(b.studentId) || (b.matricule && keys.has(b.matricule))));
    const months = monthsOf(readJson(k('schoolflow_boarding_monthly_payments_v3'), {}));
    if (sub || student.isBoarding || months.length > 0) {
      out.internat = build('internat', num(sub?.monthlyRate), 0, months, [sub?.pavilion, sub?.roomNumber].filter(Boolean).join(' · '), true);
    }
    const cMap: Record<string, any> = readJson(k('schoolflow_canteen_subscriptions_v3'), {});
    const cSub = pick(cMap);
    const cMonths = monthsOf(readJson(k('schoolflow_canteen_monthly_payments_v3'), {}));
    if (cSub || cMonths.length > 0 || student.isCanteen) {
      out.cantine = build('cantine', num(cSub?.rate) || 25000, num(cSub?.discount), cMonths, String(cSub?.diet || ''), true);
    }
    const tMap: Record<string, any> = readJson(k('schoolflow_transport_subscriptions_v2'), {});
    const tSub = pick(tMap);
    const tMonths = monthsOf(readJson(k('schoolflow_transport_monthly_payments_v2'), {}));
    if (tSub || tMonths.length > 0 || student.isTransport) {
      out.transport = build('transport', num(tSub?.rate) || 35000, num(tSub?.discount), tMonths, String(tSub?.zone || tSub?.route || ''), true);
    }
  } catch {}
  return out;
}

/** Photographie d'un élève (et de ses reçus) à garder avant sa suppression. */
export function buildDeletedRecord(
  student: Student,
  invoices: Invoice[],
  reason: DeletionReason,
  by: { name: string; role: string },
  slug: string = 'epc-manoi'
): DeletedStudentRecord {
  const inst: any = student.installments || {};
  const versements = [1, 2, 3, 4, 5]
    .map((n) => ({ n, amount: num(inst[`versement${n}`]?.amount), date: str(inst[`versement${n}`]?.date, 20) }))
    .filter((v) => v.amount > 0);
  const paidFromVersements = versements.reduce((s, v) => s + v.amount, 0);
  const net = num(student.netAmount) || Math.max(0, num(student.tuitionAmount) - num(student.discountAmount));
  const paid = num(student.paidAmount) || paidFromVersements;
  return {
    id: student.id,
    deletedAt: new Date().toISOString(),
    deletedBy: str(by.name, 100),
    deletedRole: str(by.role, 60),
    reasonId: reason.reasonId,
    note: str(reason.note, 600).trim(),
    student: {
      studentNumber: str(student.studentNumber, 40),
      matricule: str(student.matricule, 40),
      fullName: str(student.fullName, 160),
      grade: str(student.grade, 80),
      gender: str(student.gender, 10),
      dateOfBirth: str(student.dateOfBirth, 20),
      placeOfBirth: str(student.placeOfBirth, 80),
      guardianName: str(student.guardianName, 120),
      guardianPhone: str(student.guardianPhone, 40),
      whatsappPhone: str(student.whatsappPhone, 40),
      address: str(student.address, 200),
      avatar: /^https:\/\//i.test(String(student.avatar || '')) ? str(student.avatar, 500) : '',
      status: str(student.status, 30),
      enrollmentType: str(student.enrollmentType, 20),
      enrollmentDate: str(student.enrollmentDate || student.paymentDate, 20),
      isBoarding: Boolean(student.isBoarding),
      notes: str(student.notes, 300),
    },
    finance: {
      registrationFee: num(student.registrationFee),
      tuitionAmount: num(student.tuitionAmount),
      discountAmount: num(student.discountAmount),
      netAmount: net,
      paidAmount: paid,
      balanceRemaining: student.balanceRemaining !== undefined ? num(student.balanceRemaining) : Math.max(0, net - paid),
      tuitionStatus: str(student.tuitionStatus, 20),
      versements,
    },
    extraFees: parseExtraFees(student.notes),
    services: readServicesSnapshot(student, invoices, slug),
    receipts: (invoices || [])
      .filter((inv) => inv && inv.studentId === student.id)
      .slice(0, 60)
      .map((inv) => ({
        number: str(inv.invoiceNumber, 40),
        feeType: str(inv.feeType, 80),
        amount: num(inv.netAmount) || num(inv.amount),
        paid: num(inv.paidAmount),
        date: str(inv.issueDate, 20),
        status: str(inv.status, 20),
      })),
  };
}

/* ───────────── Demande du motif (fenêtre commune à toutes les pages) ───────────── */

export const ASK_DELETION_EVENT = 'schoolflow:ask-deletion-reason';

export interface AskDeletionDetail {
  names: string[];
  resolve: (r: DeletionReason | null) => void;
}

/**
 * Ouvre la fenêtre « Pourquoi supprimer ? » et attend la réponse. null = annulé.
 * Sans fenêtre montée (cas très improbable), la suppression est refusée plutôt que faite sans motif.
 */
export function askDeletionReason(names: string[]): Promise<DeletionReason | null> {
  if (typeof window === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    let answered = false;
    const done = (r: DeletionReason | null) => {
      if (answered) return;
      answered = true;
      resolve(r);
    };
    const detail: AskDeletionDetail = { names, resolve: done };
    const handled = window.dispatchEvent(new CustomEvent(ASK_DELETION_EVENT, { detail, cancelable: true }));
    // Aucun écouteur : l'événement n'est pas « annulé » par la fenêtre.
    if (handled) done(null);
  });
}

/* ───────────── Envoi au serveur, avec file d'attente en cas de coupure ───────────── */

const PENDING_KEY = 'schoolflow_pending_deleted_records_v1';

function readPending(): Array<{ slug: string; record: DeletedStudentRecord }> {
  try {
    const v = JSON.parse(localStorage.getItem(PENDING_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
function writePending(list: Array<{ slug: string; record: DeletedStudentRecord }>) {
  try {
    if (list.length === 0) localStorage.removeItem(PENDING_KEY);
    else localStorage.setItem(PENDING_KEY, JSON.stringify(list.slice(-200)));
  } catch {}
}

async function postRecords(slug: string, records: DeletedStudentRecord[]): Promise<boolean> {
  try {
    const res = await fetch('/api/deleted-students', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slug, records }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Enregistre les fiches supprimées ; celles qui n'ont pas pu partir sont renvoyées plus tard. */
export async function saveDeletedRecords(slug: string, records: DeletedStudentRecord[]): Promise<boolean> {
  if (typeof window === 'undefined' || records.length === 0) return true;
  const ok = await postRecords(slug, records);
  if (!ok) writePending([...readPending(), ...records.map((record) => ({ slug, record }))]);
  return ok;
}

/** Renvoie les enregistrements restés en attente (appelé avant chaque suppression et au démarrage). */
export async function flushDeletedRecords(): Promise<void> {
  if (typeof window === 'undefined') return;
  const pending = readPending();
  if (pending.length === 0) return;
  const bySlug = new Map<string, DeletedStudentRecord[]>();
  pending.forEach((p) => bySlug.set(p.slug, [...(bySlug.get(p.slug) || []), p.record]));
  const failed: Array<{ slug: string; record: DeletedStudentRecord }> = [];
  for (const [slug, recs] of bySlug) {
    const ok = await postRecords(slug, recs);
    if (!ok) recs.forEach((record) => failed.push({ slug, record }));
  }
  writePending(failed);
}
