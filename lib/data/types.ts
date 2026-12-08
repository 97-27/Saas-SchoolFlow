export type InvoiceStatus = 'paid' | 'sent' | 'draft' | 'overdue' | 'partial' | 'unpaid' | 'late' | 'pending';

export interface InstallmentRecord {
  amount: number; // Montant versé en FCFA
  paymentMethod?: string; // 'Espèces' | 'Virement bancaire' | 'Paiement en ligne (Wave)' | 'Orange Money' | 'MTN Money' | 'Moov Money'
  method?: string; // Alias de paymentMethod
  date?: string; // Date du versement JJ/MM/AAAA ou YYYY-MM-DD
  receiptNumber?: string;
  /**
   * Compléments encaissés plus tard sur ce même versement (ex. 10 000 F saisis le 1er, puis la case
   * passe à 20 000 F le 5 : le journal du 5 n'affiche que les 10 000 F réellement reçus ce jour-là).
   */
  topups?: { amount: number; date: string }[];
}

export interface StudentInstallments {
  versement1?: InstallmentRecord;
  versement2?: InstallmentRecord;
  versement3?: InstallmentRecord;
  versement4?: InstallmentRecord;
  versement5?: InstallmentRecord;
}

export interface Invoice {
  id: string;
  invoiceNumber: string;
  studentId: string;
  studentName: string;
  studentAvatar?: string;
  studentGrade: string;
  studentGender: 'male' | 'female';
  guardianName: string;
  guardianPhone: string;
  secondaryPhones?: string[];
  schoolSlug?: string;
  schoolId?: string;
  feeType: string;
  registrationFee?: number; // Droits d'inscription distincts en FCFA
  amount: number; // in FCFA (Frais d'inscription / initial)
  paidAmount: number;
  discountAmount?: number;
  netAmount?: number;
  balanceRemaining?: number;
  paymentMethod?: string;
  enrollmentType?: 'ancien' | 'nouveau';
  installments?: StudentInstallments;
  issueDate: string; // YYYY-MM-DD
  dueDate: string; // YYYY-MM-DD
  status: InvoiceStatus;
  notes?: string;
  updatedAt?: string;
}

export interface Student {
  id: string;
  studentNumber: string; // e.g. ID-001
  matricule: string; // Matricule officiel à 8 chiffres + 1 lettre majuscule (ex: 26014829K)
  lastName: string; // Nom de famille
  firstName: string; // Prénom
  fullName: string;
  avatar: string;
  grade: string;
  gender: 'male' | 'female';
  address: string; // Adresse de résidence de l'enfant
  guardianName: string;
  guardianPhone: string;
  whatsappPhone: string; // Contact WhatsApp du parent
  secondaryPhones?: string[]; // Autres numéros de contact enregistrés (jusqu'à 3)
  guardianEmail?: string; // Adresse e-mail (Gmail) du parent : obligatoire à l'inscription
  registrationFee?: number; // Droit d'inscription en FCFA
  tuitionAmount: number; // Somme initiale de la scolarité en FCFA
  discountAmount?: number; // Réduction accordée (ex: 5 000 FCFA, 10 000 FCFA)
  netAmount?: number; // Somme nette après réduction
  paidAmount: number;
  balanceRemaining?: number;
  paymentDate: string; // Date du versement / enregistrement
  enrollmentDate?: string;
  attendanceRate: number;
  dateOfBirth?: string;
  placeOfBirth?: string; // Lieu de naissance (carte scolaire), gardé dans le bloc [SF_META] de la fiche
  status: 'active' | 'on_leave' | 'transferred';
  tuitionStatus: 'paid' | 'partial' | 'unpaid';
  enrollmentType?: 'ancien' | 'nouveau';
  paymentMethod?: string;
  installments?: StudentInstallments;
  notes?: string;
  isBoarding?: boolean;
  isCanteen?: boolean;
  isTransport?: boolean;
  updatedAt?: string; // Horodatage ISO de dernière modification
}

export interface DashboardKPIs {
  totalStudents: number;
  totalStudentsTrend: number; // e.g. +8%
  totalStudentsGirls: number;
  totalStudentsBoys: number;

  returningStudents: number; // Anciens inscrits
  returningStudentsGirls: number;
  returningStudentsBoys: number;

  newStudents: number; // Nouveaux inscrits
  newStudentsGirls: number;
  newStudentsBoys: number;

  boardingStudents: number; // Internat
  boardingStudentsGirls: number;
  boardingStudentsBoys: number;

  collectionRate: number; // e.g. 87.4%
  collectionRateTrend: number;
  totalCollectedFCFA: number;
  totalOverdueFCFA: number;
  overdueInvoicesCount: number;
  avgAttendance: number; // e.g. 94.8%
  avgAttendanceTrend: number;
  activeStaffCount: number;
  monthlyRevenue: Array<{
    month: string;
    collected: number;
    target: number;
    percentage: number;
    color: string;
  }>;
  feeBreakdown: Array<{
    category: string;
    amount: number;
    percentage: number;
    color: string;
  }>;
}

export interface School {
  id: string;
  slug: string;
  name: string;
  shortName: string;
  motto?: string; // Devise officielle (ex: Discipline • Rigueur • Réussite)
  slogan?: string; // Slogan de l'établissement (ex: L'excellence au service de l'avenir)
  receiptHeaderFullName?: string;
  receiptHeaderMotto?: string;
  receiptHeaderSlogan?: string;
  receiptHeaderAddress?: string;
  receiptHeaderPhone?: string;
  menaCode?: string;
  logoUrl?: string;
  countryEmblemUrl?: string; // Emblème / Armoiries officielles du pays
  logoColor: string;
  ministryCode?: string;
  approvalNumber?: string;

  // Localisation & Contacts
  city: string;
  address?: string;
  country: string;
  district?: string;
  postalBox?: string;
  phone?: string; // Numéro principal de l'école
  phone2?: string; // 2e numéro (affiché sur reçus et cartes)
  phone3?: string; // 3e numéro (affiché sur reçus et cartes)
  whatsappPhone?: string;
  email?: string;
  website?: string;

  // Academic Calendar
  academicYear: string;
  currentTerm: string;
  termType?: 'trimestriel' | 'semestriel';
  openingDate?: string;
  closingDate?: string;
  /** Dates de fin des trimestres : le trimestre actif change tout seul quand une date est dépassée. */
  termEnds?: { t1?: string; t2?: string; t3?: string };

  // Cycles & Services
  hasMaternelle?: boolean;
  hasPrimaire?: boolean;
  hasCollege?: boolean; // (ancien) remplacé par hasSecondaire, gardé synchronisé
  hasLycee?: boolean; // (ancien) remplacé par hasSecondaire, gardé synchronisé
  hasSecondaire?: boolean; // Cycle secondaire : de la 6ème à la Terminale
  registrationFeeByCycle?: { maternelle?: number; primaire?: number; secondaire?: number }; // Frais d'inscription par cycle (FCFA)
  tuitionByClass?: Record<string, number>; // Scolarité annuelle par classe (FCFA)
  /** Échéancier par classe : montant de chaque versement (ex. [25000, 25000, 30000]). Le versement N+1 n'est ouvert que quand le N est soldé. */
  installmentPlanByClass?: Record<string, number[]>;
  sectionCounts?: Record<string, number>; // Nombre de classes par niveau du secondaire (6ème → 3ème), jusqu'à 10
  hasBoarding?: boolean;
  boardingCapacity?: number;
  hasCanteen?: boolean;
  hasTransport?: boolean;
  hasAfterSchoolCare?: boolean;

  // Tarifs & Frais Scolaires de l'Établissement (FCFA)
  defaultRegistrationFee?: number; // Frais d'inscription par défaut fixés par l'école
  defaultTuitionAmount?: number; // Scolarité annuelle de référence de l'école

  // Direction, Fondateur & Official Stamps
  founderName?: string; // Nom officiel du Fondateur (ex: Mr Lawani El Hadj)
  directorName?: string;
  studiesDirectorName?: string;
  stampUrl?: string;
  /** Cachets propres aux bulletins : un pour le Directeur, un pour le Fondateur (+ le cachet de l'école ci-dessus). */
  directorStampUrl?: string;
  founderStampUrl?: string;
  receiptFooterNote?: string;

  // Orientation de l'école & Formule de Salutation WhatsApp
  schoolType?: 'islamique' | 'catholique' | 'non_confessionnelle' | 'laique';
  customGreeting?: string;

  // Subscription & Account Status
  status?: 'active' | 'pending' | 'suspended';
  subscriptionPlan?: string;
  subscriptionPrice?: number;
  subscriptionStartDate?: string;
  subscriptionEndDate?: string;
  subscriptionActive?: boolean;
  createdAt?: string;
}

export interface CanteenSubscription {
  id: string;
  studentId: string;
  studentNumber: string;
  studentName: string;
  grade: string;
  gender: 'male' | 'female';
  plan: 'Trimestriel (Midi)' | 'Annuel Complet' | 'Tickets Journaliers';
  dietaryRestrictions?: string;
  amountFCFA: number;
  paidFCFA: number;
  status: 'paid' | 'partial' | 'unpaid';
  parentWhatsapp: string;
}

export interface TransportSubscription {
  id: string;
  studentId: string;
  studentNumber: string;
  studentName: string;
  grade: string;
  gender: 'male' | 'female';
  lineName: string;
  pickupStop: string;
  busNumber: string;
  amountFCFA: number;
  paidFCFA: number;
  status: 'paid' | 'partial' | 'unpaid';
  parentWhatsapp: string;
}

export interface BoardingStudent {
  id: string;
  studentId: string;
  studentNumber: string;
  studentName: string;
  grade: string;
  gender: 'male' | 'female';
  pavilion: string;
  roomNumber: string;
  bedNumber: string;
  medicalNotes?: string;
  emergencyContact: string;
  emergencyPhone: string;
  amountFCFA: number;
  paidFCFA: number;
  status: 'paid' | 'partial' | 'unpaid';
}

export interface SpecialDiscount {
  id: string;
  studentId: string;
  studentNumber: string;
  studentName: string;
  grade: string;
  gender: 'male' | 'female';
  discountCategory:
    | 'Fratrie (-10%)'
    | 'Bourse au Mérite (Excellence)'
    | 'Cas Social & Solidarité'
    | 'Enfant de Personnel / Enseignant'
    | 'Situation de Handicap';
  originalAmountFCFA: number;
  discountAmountFCFA: number;
  netAmountFCFA: number;
  status: 'validated' | 'pending' | 'rejected';
  beneficiaryReason: string;
  grantedBy: string;
  grantedDate: string;
  certificateRef: string;
}
