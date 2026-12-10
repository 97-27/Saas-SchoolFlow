/**
 * Pointage du personnel : types et règles partagés entre la page (navigateur) et la route
 * /api/pointage (serveur). Aucun import serveur ici.
 */

/** Matières et classes cochées par l'enseignant à sa connexion (school_kv, lu par /api/sync). */
export const TEACHER_TEACHING_PREFIX = 'sf_private_teacher_teaching_';

export type PointageConfig = {
  /** Activé par la Direction (Fondateur, Fondateur adjoint, Directeur). */
  enabled: boolean;
  /** Plage d'arrivée « HH:MM » (heure de l'établissement). */
  arrivalStart: string;
  arrivalEnd: string;
  /** Plage de départ. */
  departureStart: string;
  departureEnd: string;
  /** Jours de pointage : 0 = dimanche … 6 = samedi. */
  workDays: number[];
  /** Position de l'école (enregistrée sur place par la Direction) ; null = pas de contrôle. */
  location: { lat: number; lng: number; setAt?: string } | null;
  /** Distance maximale autorisée autour de l'école, en mètres. */
  radiusMeters: number;
  /** Fuseau horaire de l'établissement. */
  timezone: string;
  /** Premier jour (AAAA-MM-JJ) où le pointage a été activé : rien n'est compté avant. */
  enabledSince?: string;
  /**
   * Pointage activé APRÈS la fin de la plage d'arrivée : l'arrivée ne compte qu'à partir de demain
   * (enabledSince), mais le DÉPART d'aujourd'hui doit pouvoir se pointer à l'heure prévue.
   */
  departureSince?: string;
  /**
   * Forçage manuel de la Direction, valable pour CE JOUR seulement (la date l'accompagne) :
   * « open » ouvre tout de suite (même avant l'heure, même plage dépassée), « closed » ferme tout
   * de suite. Sans forçage, les plages horaires ouvrent et ferment le pointage toutes seules.
   */
  arrivalOverride?: PhaseOverride | null;
  departureOverride?: PhaseOverride | null;
  /** Activation par pôle (absent = activé). Voir POLES. */
  groups?: Partial<Record<PoleId, boolean>>;
  /** Horaires et activation propres à chaque membre, par identifiant. */
  members?: Record<string, MemberSchedule>;
};

/** Pôles du personnel : chacun a son bouton d'activation du pointage. */
export type PoleId = 'direction' | 'enseignants' | 'divers';
export const POLES: { id: PoleId; label: string; hint: string }[] = [
  { id: 'direction', label: 'Pôle Direction', hint: 'Directeur, Secrétaire, Comptable, Assistant(e) de Direction, Informaticien' },
  { id: 'enseignants', label: 'Pôle Enseignants', hint: 'Enseignants et Éducateurs' },
  { id: 'divers', label: 'Corps divers', hint: 'Cantine, vigile, entretien… (postes créés par la Direction)' },
];
const DIRECTION_ROLES = ['directeur', 'secretaire', 'comptable', 'assistant_direction', 'informaticien', 'fondateur', 'fondateur_adjoint'];
const TEACHING_ROLES = ['enseignant', 'educateur'];
export function poleOf(roleId: string | undefined | null): PoleId {
  const r = String(roleId || '');
  if (DIRECTION_ROLES.includes(r)) return 'direction';
  if (TEACHING_ROLES.includes(r)) return 'enseignants';
  return 'divers';
}

/** Réglage propre à UN membre : ce qui n'est pas renseigné suit les horaires généraux. */
export type MemberSchedule = {
  /** false = ce membre ne pointe pas. */
  enabled?: boolean;
  arrivalStart?: string;
  arrivalEnd?: string;
  departureStart?: string;
  departureEnd?: string;
  workDays?: number[];
};

/**
 * Réglages du pointage APPLICABLES À UN MEMBRE : horaires et jours qui lui sont propres (sinon les
 * horaires généraux), activé seulement si le pointage général, son pôle ET lui-même le sont.
 * Les forçages du jour (ouvrir / fermer maintenant) restent ceux de la Direction pour tous.
 */
export function effectiveConfig(config: PointageConfig, staffId: string | undefined, roleId: string | undefined): PointageConfig {
  const m = staffId ? config.members?.[staffId] : undefined;
  const poleOn = config.groups?.[poleOf(roleId)] !== false;
  return {
    ...config,
    enabled: config.enabled && poleOn && m?.enabled !== false,
    arrivalStart: m?.arrivalStart || config.arrivalStart,
    arrivalEnd: m?.arrivalEnd || config.arrivalEnd,
    departureStart: m?.departureStart || config.departureStart,
    departureEnd: m?.departureEnd || config.departureEnd,
    workDays: Array.isArray(m?.workDays) && m!.workDays!.length > 0 ? m!.workDays! : config.workDays,
  };
}

export type PhaseOverride = { mode: 'open' | 'closed'; date: string };
export type PointagePhase = 'arrival' | 'departure';

export type PhaseState = {
  open: boolean;
  /** Pourquoi : forçage manuel, ou simple application des horaires. */
  forced: boolean;
  /** Avant l'ouverture, pendant, ou après la fermeture (selon les horaires). */
  position: 'before' | 'inside' | 'after';
};

/**
 * État d'une phase (arrivée / départ) à l'instant donné : ouverte ou fermée.
 * Même règle côté serveur (qui décide) et côté écran (qui affiche le bouton).
 */
/** Tolérance (minutes) appliquée par le SERVEUR : horloge du téléphone légèrement en avance, ou validation faite à la dernière minute (GPS lent). */
export const PUNCH_GRACE = { before: 2, after: 3 };
const shiftHHMM = (v: string, min: number) => {
  const [h, m] = v.split(':').map(Number);
  const t = Math.max(0, Math.min(1439, h * 60 + m + min));
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};

export function phaseState(config: PointageConfig, clock: { date: string; time: string }, phase: PointagePhase, grace?: { before?: number; after?: number }): PhaseState {
  const start = phase === 'arrival' ? config.arrivalStart : config.departureStart;
  const end = phase === 'arrival' ? config.arrivalEnd : config.departureEnd;
  const position: PhaseState['position'] = clock.time < start ? 'before' : clock.time > end ? 'after' : 'inside';
  const ov = phase === 'arrival' ? config.arrivalOverride : config.departureOverride;
  if (ov && ov.date === clock.date) return { open: ov.mode === 'open', forced: true, position };
  const workDay = config.workDays.includes(weekdayOf(clock.date));
  const sinceRef = phase === 'departure' && config.departureSince ? config.departureSince : config.enabledSince;
  const sinceOk = !sinceRef || clock.date >= sinceRef;
  const inside = grace ? clock.time >= shiftHHMM(start, -(grace.before || 0)) && clock.time <= shiftHHMM(end, grace.after || 0) : position === 'inside';
  return { open: config.enabled && workDay && sinceOk && inside, forced: false, position: inside && position !== 'inside' ? 'inside' : position };
}

export const DEFAULT_POINTAGE_CONFIG: PointageConfig = {
  enabled: false,
  arrivalStart: '07:00',
  arrivalEnd: '07:30',
  departureStart: '16:00',
  departureEnd: '17:30',
  workDays: [1, 2, 3, 4, 5],
  location: null,
  radiusMeters: 200,
  timezone: 'Africa/Abidjan',
};

export type PointageStamp = { at: string; time: string; lat?: number; lng?: number; accuracy?: number; distance?: number };

export type PointageRecord = {
  staffId: string;
  fullName?: string;
  roleId?: string;
  arrival?: PointageStamp;
  departure?: PointageStamp;
  /** authBy : nom de la personne de la Direction qui a authentifié l'absence en remettant le code. */
  absence?: { reason: string; at: string; by: 'self' | 'direction'; authBy?: string };
  /** Suivi de présence entre l'arrivée et le départ (position du téléphone vérifiée par le serveur). */
  track?: {
    lastAt: string;
    lastDistance: number;
    /** Nombre de contrôles consécutifs « loin de l'école » (2 = alerte envoyée). */
    farCount: number;
    awaySince?: string;
    alertedAt?: string;
    lastNearAt?: string;
  };
};

/**
 * Demande de code d'absence : avant de saisir un motif d'absence, la personne écrit à la Direction
 * (Fondateur, Fondateur adjoint ou Directeur) ; celle-ci lui remet un code à usage unique, valable
 * pour la journée. Le code n'est JAMAIS renvoyé à la personne qui le demande.
 */
export type AbsenceRequest = {
  staffId: string;
  fullName: string;
  roleId: string;
  /** Poste destinataire : fondateur | fondateur_adjoint | directeur. */
  to: string;
  note?: string;
  at: string;
  status: 'pending' | 'granted' | 'used' | 'locked';
  code?: string;
  grantedAt?: string;
  grantedBy?: string;
  attempts?: number;
};

export type PointageStatus = 'present' | 'parti' | 'absent_justifie' | 'absent' | 'en_attente' | 'non_travaille' | 'inactif';

export const STATUS_LABELS: Record<PointageStatus, string> = {
  present: 'Présent',
  parti: 'Présent • parti',
  absent_justifie: 'Absent (motif)',
  absent: 'Absent',
  en_attente: 'Pas encore pointé',
  non_travaille: 'Jour non travaillé',
  inactif: 'Pointage non activé',
};

export const WEEKDAY_LABELS = ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'];

export const isValidHHMM = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

/** Date « AAAA-MM-JJ », heure « HH:MM » et jour de la semaine dans le fuseau de l'école. */
export function schoolClock(timezone: string, at: Date = new Date()): { date: string; time: string; weekday: number } {
  let tz = timezone || 'Africa/Abidjan';
  try {
    new Intl.DateTimeFormat('fr-FR', { timeZone: tz });
  } catch {
    tz = 'Africa/Abidjan';
  }
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    weekday: 'short',
  }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
  const days: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  return {
    date: `${get('year')}-${get('month')}-${get('day')}`,
    time: `${get('hour')}:${get('minute')}`,
    weekday: days[get('weekday')] ?? at.getDay(),
  };
}

/** Distance entre deux points GPS, en mètres (formule de haversine). */
export function distanceMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

function weekdayOf(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * Statut d'une personne pour un jour donné. « Absent » seulement quand la plage d'arrivée est
 * PASSÉE sans pointage : tant qu'elle est ouverte (ou pas encore commencée), « Pas encore pointé ».
 * Les jours d'avant l'activation du pointage ne comptent jamais comme absence.
 */
export function dayStatus(
  rec: PointageRecord | null | undefined,
  config: PointageConfig,
  date: string,
  clock: { date: string; time: string }
): PointageStatus {
  if (rec?.arrival) return rec.departure ? 'parti' : 'present';
  if (rec?.absence) return 'absent_justifie';
  // Arrivée rouverte à la main aujourd'hui : personne n'est « absent » tant qu'elle est ouverte.
  if (date === clock.date && config.arrivalOverride?.date === clock.date && config.arrivalOverride.mode === 'open') return 'en_attente';
  // Pointage rouvert / fermé à la main aujourd'hui : il compte comme actif même si l'automatique n'est pas activé.
  const forcedToday = date === clock.date && [config.arrivalOverride, config.departureOverride].some((o) => o && o.date === clock.date);
  if (!config.enabled && !forcedToday) return 'inactif';
  if (!forcedToday && !config.workDays.includes(weekdayOf(date))) return 'non_travaille';
  if (config.enabledSince && date < config.enabledSince) return 'inactif';
  if (date < clock.date) return 'absent';
  if (date === clock.date && clock.time > config.arrivalEnd) return 'absent';
  return 'en_attente';
}

/** Ce qu'affiche la colonne « Départ » pour une personne arrivée. */
export function departureLabel(rec: PointageRecord | null | undefined, config: PointageConfig, date: string, clock: { date: string; time: string }): string {
  if (!rec?.arrival) return '—';
  if (rec.departure) return rec.departure.time;
  if (date === clock.date && phaseState(config, clock, 'departure').open) return 'Pas encore pointé';
  if (date < clock.date || (date === clock.date && clock.time > config.departureEnd)) return 'Non pointé';
  return 'Pas encore pointé';
}
