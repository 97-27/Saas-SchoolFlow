import { currentAcademicYear } from '@/lib/data/school-calendar';
// Module SERVEUR uniquement : utilise la clé service_role (lib/supabase/admin.ts). Les composants
// navigateur doivent importer lib/supabase/remote.ts, qui passe par les routes API protégées.
import { cleanTeacherTitle } from '@/lib/data/teaching';
import { supabaseAdmin as supabase } from './admin';
import { isSupabaseConfigured } from './client';
import { School, Student, Invoice } from '@/lib/data/types';
import { LEGACY_DEMO_STUDENT_IDS } from '@/lib/data/legacy-ids';
import { cleanDisplayAddress } from '@/lib/utils/formatters';
import { normalizePhone } from '@/lib/data/student-match';

/**
 * ══════════════════════════════════════════════════════════════════
 * SERVICES SUPABASE : SYNCHRONISATION LIVE & BASE DE DONNÉES RÉELLE
 * ══════════════════════════════════════════════════════════════════
 */

const schoolIdCache = new Map<string, string>([
  ['epc-manoi', 'f72b9cc2-90c5-43a6-a584-d16c1c485a77'],
  ['college-excellence', 'f72b9cc2-90c5-43a6-a584-d16c1c485a77']
]); // slug → UUID

async function getSchoolId(slug: string): Promise<string | null> {
  // Ne jamais retomber silencieusement sur l'ecole pilote quand le slug est vide/undefined
  // (bug de course possible avant hydratation) : cela lisait/ecrivait dans les vraies donnees
  // de production d'EPC MANOI a la place de l'ecole appelante.
  if (!slug) return null;
  const cleanSlug = slug === 'college-excellence' ? 'epc-manoi' : slug;
  if (schoolIdCache.has(cleanSlug)) return schoolIdCache.get(cleanSlug)!;
  try {
    const { data } = await supabase
      .from('schools')
      .select('id')
      .eq('slug', cleanSlug)
      .maybeSingle();
    if (data?.id) {
      schoolIdCache.set(cleanSlug, data.id);
      return data.id;
    }
  } catch (e) {}
  return null;
}

// 1. GESTION DES ÉCOLES (SCHOOLS)
/** Adresse et diplôme d'un membre (aucune colonne dédiée : gardés dans « department »). */
const staffExtra = (raw: unknown): { address?: string; diploma?: string; byClass?: Record<string, string[]> } => {
  try {
    const p = JSON.parse(String(raw || '{}'));
    return p && typeof p === 'object' ? p : {};
  } catch {
    return {};
  }
};

/** Anciens intitulés longs remplacés par le nom court du poste (un titre libre est gardé). */
const shortRoleTitle = (roleId: string, title: string) =>
  roleId === 'comptable' && /^comptable\s*\//i.test(title || '') ? 'Comptable' : roleId === 'educateur' && /^[ée]ducateur\s*\//i.test(title || '') ? 'Éducateur' : title;

/** Champs qui ont leur colonne (ou qui ne doivent pas venir d'un appareil) : tout le RESTE des Paramètres
 *  est gardé avec la ligne du cachet, sinon il ne restait que sur l'appareil qui l'avait saisi. */
const SCHOOL_COLUMN_FIELDS = new Set([
  'id', 'slug', 'name', 'shortName', 'motto', 'slogan', 'logoColor', 'city', 'country', 'district', 'phone', 'whatsappPhone', 'email',
  'website', 'academicYear', 'currentTerm', 'founderName', 'directorName', 'logoUrl', 'countryEmblemUrl', 'stampUrl',
  'subscriptionPlan', 'subscriptionPrice', 'subscriptionActive', 'subscriptionEndDate', 'status', 'createdAt',
]);
const schoolSettingsOnly = (source: Record<string, any>) =>
  Object.fromEntries(Object.entries(source || {}).filter(([k, v]) => !SCHOOL_COLUMN_FIELDS.has(k) && v !== undefined));

export async function getSchoolFromSupabase(slug: string, opts: { stamp?: boolean } = {}): Promise<School | null> {
  if (!isSupabaseConfigured) return null;
  const withStamp = opts.stamp !== false;
  try {
    const cleanSlug = slug === 'college-excellence' ? 'epc-manoi' : slug;
    let { data, error } = await supabase
      .from('schools')
      .select('*')
      .eq('slug', cleanSlug)
      .maybeSingle();

    if (!data) return null;

    // Récupérer le cachet officiel ET les informations complémentaires (code du Ministère,
    // numéro d'agrément) : la table "schools" n'a pas de colonne dédiée pour ces champs, donc
    // ils étaient jusqu'ici purement locaux au navigateur — jamais synchronisés vers les autres
    // appareils ni relus après un rafraîchissement Supabase, ce qui les faisait réapparaître
    // comme "non configurés" alors qu'ils l'étaient bel et bien sur l'appareil d'origine.
    let stampUrl = '';
    let ministryCode = '';
    let approvalNumber = '';
    let schoolExtra: Record<string, any> = {};
    if (withStamp) try {
      const { data: stampRow } = await supabase
        .from('staff_users')
        .select('avatar_url, department')
        .eq('school_id', data.id)
        .eq('role_id', 'school_stamp')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      if (stampRow?.avatar_url) {
        stampUrl = stampRow.avatar_url;
      }
      if (stampRow?.department) {
        try {
          const extra = JSON.parse(stampRow.department);
          ministryCode = extra.ministryCode || '';
          approvalNumber = extra.approvalNumber || '';
          schoolExtra = extra || {};
        } catch (e) {}
      }
    } catch (e) {}

    return {
      ...(schoolSettingsOnly(schoolExtra) as Partial<School>),
      id: data.id,
      slug: data.slug,
      name: data.name,
      shortName: data.short_name || '',
      motto: data.motto || 'Discipline • Rigueur • Réussite',
      slogan: data.slogan || 'La Lumière du Savoir',
      logoUrl: data.logo_url || '',
      countryEmblemUrl: data.country_emblem_url || '',
      stampUrl: stampUrl,
      ministryCode: ministryCode,
      approvalNumber: approvalNumber,
      logoColor: data.logo_color || '#059669',
      city: data.city || 'Abidjan',
      country: data.country || 'Côte d’Ivoire',
      district: data.district || '',
      phone: data.phone || '',
      phone2: schoolExtra.phone2 || '',
      phone3: schoolExtra.phone3 || '',
      ...(typeof schoolExtra.hasMaternelle === 'boolean' ? { hasMaternelle: schoolExtra.hasMaternelle } : {}),
      ...(typeof schoolExtra.hasPrimaire === 'boolean' ? { hasPrimaire: schoolExtra.hasPrimaire } : {}),
      ...(typeof schoolExtra.hasCollege === 'boolean' ? { hasCollege: schoolExtra.hasCollege } : {}),
      ...(typeof schoolExtra.hasLycee === 'boolean' ? { hasLycee: schoolExtra.hasLycee } : {}),
      ...(typeof schoolExtra.hasSecondaire === 'boolean' ? { hasSecondaire: schoolExtra.hasSecondaire } : {}),
      whatsappPhone: data.whatsapp_phone || '',
      email: data.email || '',
      website: data.website || '',
      academicYear: data.academic_year || currentAcademicYear(),
      currentTerm: data.current_term || 'Trimestre 1',
      founderName: data.founder_name || '',
      directorName: data.director_name || '',
      subscriptionPlan: data.subscription_plan || 'annuel',
      subscriptionPrice: Number(data.subscription_price) || 250000,
      status: data.status || 'active',
      createdAt: data.created_at,
    };
  } catch (err) {
    console.error('Erreur getSchoolFromSupabase:', err);
    return null;
  }
}

export async function getAllSchoolsFromSupabase(): Promise<School[]> {
  if (!isSupabaseConfigured) return [];
  try {
    const { data, error } = await supabase
      .from('schools')
      .select('*')
      .order('created_at', { ascending: false });

    if (error || !data) return [];

    return data.map((d) => ({
      id: d.id,
      slug: d.slug,
      name: d.name,
      shortName: d.short_name || d.name.slice(0, 8).toUpperCase(),
      logoColor: d.logo_color || '#059669',
      academicYear: d.academic_year || currentAcademicYear(),
      currentTerm: d.current_term || 'Trimestre 1',
      termType: 'trimestriel',
      phone: d.phone || '',
      whatsappPhone: d.whatsapp_phone || d.phone || '',
      email: d.email || '',
      motto: d.motto || 'Discipline • Rigueur • Réussite',
      slogan: d.slogan || 'La Lumière du Savoir',
      city: d.city || 'Abidjan',
      country: d.country || 'Côte d’Ivoire',
      district: d.district || 'Abidjan',
      ministryCode: '',
      founderName: d.founder_name || 'Fondateur / Promoteur',
      directorName: d.director_name || 'Directeur Général',
      studiesDirectorName: d.director_name || 'Direction des Études',
      logoUrl: d.logo_url || '',
      stampUrl: '',
      countryEmblemUrl: d.country_emblem_url || '',
      status: (d.status as any) || 'active',
      subscriptionPlan: (d.subscription_plan as any) || 'annuel',
      subscriptionPrice: Number(d.subscription_price) || 250000,
      subscriptionActive: d.status === 'active',
      createdAt: d.created_at,
    }));
  } catch (e) {
    return [];
  }
}

export async function saveSchoolToSupabase(school: School): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  if (!school.slug || school.slug === 'college-excellence') return true; // Refuser de sauvegarder l'école exemple college-excellence
  try {
    const payload: Record<string, any> = {
      slug: school.slug,
      name: school.name,
      short_name: school.shortName,
      motto: school.motto,
      slogan: school.slogan,
      logo_color: school.logoColor || '#059669',
      city: school.city,
      country: school.country,
      district: school.district,
      phone: school.phone,
      whatsapp_phone: school.whatsappPhone,
      email: school.email,
      website: school.website,
      academic_year: school.academicYear || currentAcademicYear(),
      current_term: school.currentTerm || 'Trimestre 1',
      founder_name: school.founderName,
      director_name: school.directorName,
      subscription_plan: school.subscriptionPlan || 'annuel',
      subscription_price: school.subscriptionPrice || 250000,
      status: school.status || 'active',
      updated_at: new Date().toISOString(),
    };

    if (school.logoUrl !== undefined && school.logoUrl !== '') {
      payload.logo_url = school.logoUrl;
    }
    if (school.countryEmblemUrl !== undefined && school.countryEmblemUrl !== '') {
      payload.country_emblem_url = school.countryEmblemUrl;
    }

    const { data: upsertedSchool, error } = await supabase
      .from('schools')
      .upsert(payload, { onConflict: 'slug' })
      .select('id')
      .maybeSingle();

    if (error) {
      console.error('Erreur saveSchoolToSupabase:', error.message);
      return false;
    }

    // Sauvegarder le cachet officiel ET le code du Ministère / numéro d'agrément dans Supabase
    // Cloud (aucune colonne dédiée sur "schools" pour ces trois champs : réutilise la ligne
    // synthétique "school_stamp" déjà utilisée pour le cachet, comme le fait le reste du code
    // pour les données système sans colonne propre — ex: notes diverses, messages parents).
    const schoolId = upsertedSchool?.id;
    const hasStamp = !!(school.stampUrl && school.stampUrl.trim() !== '');
    const settings = schoolSettingsOnly(school as unknown as Record<string, any>);
    if (schoolId && (hasStamp || Object.keys(settings).length)) {
      const { data: existing, error: readErr } = await supabase
        .from('staff_users')
        .select('id, department')
        .eq('school_id', schoolId)
        .eq('role_id', 'school_stamp')
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle();
      // Lecture impossible : on n'écrit pas à l'aveugle (les réglages déjà enregistrés seraient perdus).
      if (readErr) return false;
      let stored: Record<string, any> = {};
      try {
        stored = existing?.department ? JSON.parse(existing.department) : {};
      } catch (e) {}
      const updatePayload: Record<string, any> = { department: JSON.stringify({ ...stored, ...settings }) };
      if (hasStamp) updatePayload.avatar_url = school.stampUrl;
      const { error: writeErr } = existing?.id
        ? await supabase.from('staff_users').update(updatePayload).eq('id', existing.id)
        : await supabase.from('staff_users').insert({
            school_id: schoolId,
            role_id: 'school_stamp',
            role_title: 'Cachet Officiel',
            full_name: 'Cachet & Tampon Établissement',
            auth_code: 'STAMP-2026',
            is_active: true,
            ...updatePayload,
          });
      if (writeErr) {
        console.error('Erreur sauvegarde des réglages école:', writeErr.message);
        return false;
      }
    }

    return true;
  } catch (err) {
    console.error('Erreur saveSchoolToSupabase catch:', err);
    return false;
  }
}

/**
 * Crée une TOUTE NOUVELLE école lors d'une inscription — jamais un upsert(onConflict:'slug')
 * comme saveSchoolToSupabase (adapté aux mises à jour d'une école déjà existante). Un upsert
 * ici aurait fusionné silencieusement dans la ligne d'une AUTRE école si le slug généré côté
 * client entrait en collision (course entre deux inscriptions simultanées, ou simple vérif
 * d'unicité échouée par une panne réseau passagère) : le sigle, le nom, les coordonnées de
 * l'ancienne école auraient été écrasés par les nouvelles, et le nouveau Directeur/Fondateur
 * se serait vu attribuer l'accès aux vraies données (élèves, paiements) de cette autre école.
 * Un vrai INSERT échoue proprement sur la contrainte d'unicité du slug en cas de collision
 * (code Postgres 23505) au lieu d'écraser quoi que ce soit — l'appelant peut alors régénérer
 * un autre slug et réessayer.
 */
export async function createNewSchoolInSupabase(
  school: School
): Promise<{ success: boolean; collision?: boolean; id?: string }> {
  if (!isSupabaseConfigured) return { success: false };
  if (!school.slug || school.slug === 'college-excellence') return { success: false };
  try {
    const payload: Record<string, any> = {
      slug: school.slug,
      name: school.name,
      short_name: school.shortName,
      motto: school.motto,
      slogan: school.slogan,
      logo_color: school.logoColor || '#059669',
      city: school.city,
      country: school.country,
      district: school.district,
      phone: school.phone,
      whatsapp_phone: school.whatsappPhone,
      email: school.email,
      website: school.website,
      academic_year: school.academicYear || currentAcademicYear(),
      current_term: school.currentTerm || 'Trimestre 1',
      founder_name: school.founderName,
      director_name: school.directorName,
      subscription_plan: school.subscriptionPlan || 'annuel',
      subscription_price: school.subscriptionPrice || 250000,
      status: school.status || 'active',
      updated_at: new Date().toISOString(),
    };

    const { data, error } = await supabase
      .from('schools')
      .insert(payload)
      .select('id')
      .maybeSingle();

    if (error) {
      // Code Postgres pour violation de contrainte unique/exclusion — le slug existe déjà.
      const isUniqueViolation = (error as any).code === '23505';
      if (!isUniqueViolation) {
        console.error('Erreur createNewSchoolInSupabase:', error.message);
      }
      return { success: false, collision: isUniqueViolation };
    }

    if (data?.id) {
      schoolIdCache.set(school.slug, data.id);
    }
    return { success: true, id: data?.id };
  } catch (err) {
    console.error('Erreur createNewSchoolInSupabase catch:', err);
    return { success: false };
  }
}

// Durée de chaque forfait d'abonnement, en mois — sert à calculer l'échéance réelle.
const SUBSCRIPTION_PLAN_MONTHS: Record<string, number> = {
  mensuel: 1,
  annuel: 12,
  triennal: 36,
};

export interface SchoolSubscriptionInfo {
  isExpired: boolean;
  endDate: string; // ISO
  plan: string;
  daysRemaining: number;
}

/**
 * Calcule l'échéance réelle de l'abonnement d'une école directement depuis la base Cloud
 * partagée (jamais depuis le localStorage, qui peut être vidé ou falsifié depuis l'appareil).
 * L'échéance de base = date d'inscription réelle (created_at, colonne immuable posée une seule
 * fois à la création de la ligne) + la durée du forfait souscrit. Un renouvellement manuel
 * (paiement confirmé hors application) peut prolonger cette échéance via renewSchoolSubscription
 * ci-dessous, stocké dans une fiche staff_users synthétique (même procédé déjà utilisé pour le
 * cachet officiel et les données de services — aucune colonne dédiée n'existe sur "schools").
 */
export async function getSchoolSubscriptionInfo(slug: string): Promise<SchoolSubscriptionInfo | null> {
  if (!isSupabaseConfigured || !slug) return null;
  try {
    const cleanSlug = slug === 'college-excellence' ? 'epc-manoi' : slug;
    const { data: school } = await supabase
      .from('schools')
      .select('id, created_at, subscription_plan')
      .eq('slug', cleanSlug)
      .maybeSingle();
    if (!school?.id || !school.created_at) return null;

    const months = SUBSCRIPTION_PLAN_MONTHS[school.subscription_plan] || 12;
    const baseEnd = new Date(school.created_at);
    baseEnd.setMonth(baseEnd.getMonth() + months);

    let overrideEnd: Date | null = null;
    const { data: overrideRow } = await supabase
      .from('staff_users')
      .select('department')
      .eq('school_id', school.id)
      .eq('role_id', 'system_subscription_override')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (overrideRow?.department) {
      try {
        const parsed = JSON.parse(overrideRow.department);
        if (parsed.overrideEndDate) {
          const d = new Date(parsed.overrideEndDate);
          if (!isNaN(d.getTime())) overrideEnd = d;
        }
      } catch (e) {}
    }

    // Accès illimité accordé par la plateforme : jamais d'échéance.
    const control = (await readSystemRow(school.id, 'system_access_control'))?.data as AccessControl | null;
    if (control?.unlimited) {
      return { isExpired: false, endDate: '2099-12-31T00:00:00.000Z', plan: school.subscription_plan || 'annuel', daysRemaining: 36500 };
    }

    let effectiveEnd = overrideEnd && overrideEnd.getTime() > baseEnd.getTime() ? overrideEnd : baseEnd;
    // Carte dorée à durée limitée : offerte par la plateforme (ou seul accès pour une inscription par carte).
    if (control?.goldUntil) {
      const g = new Date(control.goldUntil);
      if (!isNaN(g.getTime())) effectiveEnd = control.goldOnly ? g : g.getTime() > effectiveEnd.getTime() ? g : effectiveEnd;
    }
    const now = new Date();
    const daysRemaining = Math.ceil((effectiveEnd.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));

    return {
      isExpired: now.getTime() > effectiveEnd.getTime(),
      endDate: effectiveEnd.toISOString(),
      plan: school.subscription_plan || 'annuel',
      daysRemaining,
    };
  } catch (e) {
    return null;
  }
}

/**
 * Renouvelle manuellement l'abonnement d'une école (paiement confirmé hors application, par
 * ex. virement/Orange Money reçu directement) en prolongeant son échéance de N mois à partir
 * d'aujourd'hui OU de son échéance actuelle si elle n'est pas encore dépassée (le renouvellement
 * s'ajoute au temps restant plutôt que de le perdre).
 */
export async function renewSchoolSubscription(
  slug: string,
  additionalMonths: number,
  note?: string
): Promise<{ success: boolean; newEndDate?: string }> {
  if (!isSupabaseConfigured || !slug || additionalMonths <= 0) return { success: false };
  try {
    const cleanSlug = slug === 'college-excellence' ? 'epc-manoi' : slug;
    const schoolId = await getSchoolId(cleanSlug);
    if (!schoolId) return { success: false };

    const current = await getSchoolSubscriptionInfo(cleanSlug);
    const base = current && !current.isExpired ? new Date(current.endDate) : new Date();
    base.setMonth(base.getMonth() + additionalMonths);
    const newEndDate = base.toISOString();

    const payload = {
      overrideEndDate: newEndDate,
      renewedAt: new Date().toISOString(),
      additionalMonths,
      note: note || '',
    };

    const { data: existing } = await supabase
      .from('staff_users')
      .select('id')
      .eq('school_id', schoolId)
      .eq('role_id', 'system_subscription_override')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing?.id) {
      await supabase.from('staff_users').update({ department: JSON.stringify(payload) }).eq('id', existing.id);
    } else {
      await supabase.from('staff_users').insert({
        school_id: schoolId,
        role_id: 'system_subscription_override',
        role_title: 'Renouvellement Abonnement (Système)',
        full_name: 'SYSTEM SUBSCRIPTION OVERRIDE',
        auth_code: 'SYS-SUB-OVERRIDE',
        is_active: true,
        department: JSON.stringify(payload),
      });
    }

    return { success: true, newEndDate };
  } catch (e) {
    console.error('Erreur renewSchoolSubscription:', e);
    return { success: false };
  }
}

// 2. GESTION DES ÉLÈVES (STUDENTS)
export async function getStudentsFromSupabase(schoolSlug: string): Promise<Student[]> {
  if (!isSupabaseConfigured || !schoolSlug) return [];
  try {
    const cleanSlug = schoolSlug === 'college-excellence' ? 'epc-manoi' : schoolSlug;
    const slugs = [cleanSlug];

    const { data: schools } = await supabase
      .from('schools')
      .select('id')
      .in('slug', slugs);

    if (!schools || schools.length === 0) return [];
    const schoolIds = schools.map((s: any) => s.id);

    const { data, error } = await supabase
      .from('students')
      .select('*')
      .in('school_id', schoolIds)
      .order('student_number', { ascending: true });

    if (error || !data) return [];

    // Chaque ligne de la table est un élève réel (la base interdit déjà deux fois le même numéro
    // de dossier dans une école). On ne retire donc que les répétitions exactes d'identifiant ou de
    // numéro, JAMAIS par le nom : deux enfants homonymes (ex : deux « BAMBA Awa », CE2 et 6ème)
    // sont deux élèves distincts, et l'un des deux disparaissait de toutes les listes et effectifs.
    const seenIds = new Set<string>();
    const seenNumbers = new Set<string>();
    const uniqueData: any[] = [];
    for (const d of data) {
      if (LEGACY_DEMO_STUDENT_IDS.has(d.id)) continue;
      const numKey = (d.student_number || '').trim().toUpperCase();
      if (seenIds.has(d.id) || (numKey && seenNumbers.has(numKey))) continue;
      seenIds.add(d.id);
      if (numKey) seenNumbers.add(numKey);
      uniqueData.push(d);
    }

    return uniqueData.map((d: any) => {
      let meta: any = {};
      let cleanAddress = cleanDisplayAddress(d.address || '');
      try {
        // Le bloc [SF_META:{...}] est toujours ajouté une seule fois en fin de chaîne
        // d'adresse (voir saveStudentToSupabase / batchUpsertStudents plus bas). Un match
        // non-glouton "(.*?)\]" s'arrêtait au premier "]" rencontré — quasi systématiquement
        // celui de "secondaryPhones":[] (vide pour la quasi-totalité des élèves), qui apparaît
        // AVANT la fin réelle du JSON. Le JSON.parse échouait alors silencieusement (catch
        // vide plus bas), et TOUTES les métadonnées (date d'inscription, versements/échéances,
        // notes, internat) retombaient sur leurs valeurs par défaut à chaque lecture — même
        // juste après une sauvegarde réussie. Ancré en fin de chaîne (glouton) pour capturer le
        // JSON complet, quel que soit son contenu interne.
        const match = (d.address || '').match(/\[SF_META:([\s\S]*)\]\s*$/);
        if (match && match[1]) {
          meta = JSON.parse(match[1]);
        }
      } catch (e) {}

      // Formater la date en YYYY-MM-DD strictement valide pour les inputs de type date
      const parseIsoDate = (dt: any, fallback: string) => {
        if (!dt) return fallback;
        if (/^\d{4}-\d{2}-\d{2}$/.test(dt)) return dt;
        try {
          const parsed = new Date(dt);
          if (!isNaN(parsed.getTime())) {
            return parsed.toISOString().split('T')[0];
          }
        } catch (e) {}
        return fallback;
      };

      const defaultDate = '2026-09-07';
      const enrollmentDate = parseIsoDate(meta.enrollmentDate, defaultDate);
      const paymentDate = parseIsoDate(meta.paymentDate, enrollmentDate);
      const isBoarding = Boolean(
        meta.isBoarding ||
        (meta.notes && meta.notes.toLowerCase().includes('internat (oui)')) ||
        (d.address && d.address.toLowerCase().includes('internat (oui)'))
      );

      return {
        id: d.id,
        studentNumber: d.student_number,
        matricule: d.matricule || '',
        firstName: d.first_name,
        lastName: d.last_name,
        fullName: d.full_name,
        grade: d.grade,
        gender: d.gender,
        dateOfBirth: d.date_of_birth || '',
        placeOfBirth: meta.placeOfBirth || '',
        address: cleanAddress,
        guardianName: d.guardian_name,
        guardianPhone: d.guardian_phone,
        whatsappPhone: d.whatsapp_phone || '',
        secondaryPhones: meta.secondaryPhones || [],
        guardianEmail: meta.guardianEmail || '',
        // Pas de photo : vide (l'écran affiche les initiales). Avant, la photo d'une inconnue
        // (banque d'images) s'affichait à la place, puis était parfois enregistrée sur la fiche.
        avatar: d.avatar_url && !d.avatar_url.includes('images.unsplash.com') ? d.avatar_url : '',
        enrollmentType: d.enrollment_type || 'nouveau',
        registrationFee: Number(d.registration_fee) || 0,
        tuitionAmount: Number(d.tuition_amount) || 0,
        discountAmount: Number(d.discount_amount) || 0,
        netAmount: Number(d.net_amount) || 0,
        paidAmount: Number(d.paid_amount) || 0,
        balanceRemaining: Number(d.balance_remaining) || 0,
        tuitionStatus: d.tuition_status || 'unpaid',
        attendanceRate: Number(d.attendance_rate) || 100,
        status: d.status || 'active',
        enrollmentDate: enrollmentDate,
        paymentDate: paymentDate,
        installments: meta.installments || {},
        notes: meta.notes || '',
        isBoarding: isBoarding,
        updatedAt: meta.updatedAt || d.updated_at || d.created_at || new Date().toISOString(),
      };
    });
  } catch (err) {
    console.error('Erreur getStudentsFromSupabase:', err);
    return [];
  }
}

export async function saveStudentToSupabase(
  student: Student,
  schoolSlug: string,
  opts: { identityOnly?: boolean; expectedVersements?: number[] | null } = {}
): Promise<boolean | 'conflict'> {
  if (!isSupabaseConfigured || !schoolSlug) return false;
  try {
    const cleanSlug = schoolSlug === 'college-excellence' ? 'epc-manoi' : schoolSlug;
    // Utiliser le cache pour éviter une requête school à chaque appel
    let schoolId = await getSchoolId(cleanSlug);

    if (!schoolId) {
      // Créer l'école si inexistante
      const { data: newSchool } = await supabase
        .from('schools')
        .insert({ slug: cleanSlug, name: cleanSlug.toUpperCase() })
        .select('id')
        .single();
      if (newSchool?.id) {
        schoolId = newSchool.id;
        schoolIdCache.set(cleanSlug, newSchool.id);
      }
    }

    if (!schoolId) return false;

    const metaObj = {
      enrollmentDate: student.enrollmentDate || student.paymentDate || '2026-09-07',
      paymentDate: student.paymentDate || student.enrollmentDate || '2026-09-07',
      installments: student.installments || {},
      updatedAt: student.updatedAt || new Date().toISOString(),
      secondaryPhones: student.secondaryPhones || [],
      placeOfBirth: student.placeOfBirth || '',
      guardianEmail: student.guardianEmail || '',
      notes: student.notes || '',
      isBoarding: Boolean(student.isBoarding || (student.notes && student.notes.toLowerCase().includes('internat (oui)'))),
    };
    const cleanAddress = cleanDisplayAddress(student.address || '');
    const addressWithMeta = `${cleanAddress} [SF_META:${JSON.stringify(metaObj)}]`;

    const payload = {
      school_id: schoolId,
      student_number: student.studentNumber,
      matricule: student.matricule,
      first_name: student.firstName || student.fullName.split(' ')[0] || '',
      last_name: student.lastName || student.fullName.split(' ').slice(1).join(' ') || '',
      full_name: student.fullName,
      grade: student.grade,
      gender: student.gender,
      date_of_birth: student.dateOfBirth || null,
      address: addressWithMeta,
      guardian_name: student.guardianName,
      guardian_phone: student.guardianPhone,
      whatsapp_phone: student.whatsappPhone,
      // Jamais d'effacement de la photo par une fiche ancienne sans photo.
      ...(student.avatar ? { avatar_url: student.avatar } : {}),
      enrollment_type: student.enrollmentType || 'nouveau',
      registration_fee: safeMoney(student.registrationFee),
      tuition_amount: safeMoney(student.tuitionAmount),
      discount_amount: safeMoney(student.discountAmount),
      net_amount: safeMoney(student.netAmount) || safeMoney(student.tuitionAmount),
      paid_amount: safeMoney(student.paidAmount),
      balance_remaining: safeMoney(student.balanceRemaining),
      tuition_status: student.tuitionStatus || 'unpaid',
      attendance_rate: student.attendanceRate || 100,
      status: student.status || 'active',
      updated_at: new Date().toISOString(),
    };

    // Où écrire, sans jamais écraser la fiche d'un autre élève (voir planStudentWrite)
    const rows = await loadStudentRows(schoolId);
    const index = indexStudentRows(rows);
    const plan = planStudentWrite(student, rows, index.byId, index.byNumber, index.maxNumber);
    if (plan.action === 'skip') {
      console.warn(`saveStudentToSupabase: ${student.studentNumber} ignoré (${plan.reason}).`);
      return true;
    }
    payload.student_number = plan.studentNumber;

    if (plan.action === 'update') {
      // Modification d'identité (nom, classe, contact, statut) : les montants et l'historique des
      // versements restent ceux de la BASE. Un appareil pas à jour ne peut donc plus effacer un
      // versement enregistré entre-temps sur un autre poste en corrigeant simplement un nom.
      let updatePayload: Record<string, any> = payload;
      // Toujours lire la fiche en base : le lieu et la date de naissance déjà enregistrés ne
      // doivent jamais être effacés par un écran qui ne les connaît pas.
      let dbMeta: any = {};
      let dbBirth: string | null = null;
      {
        const { data: current, error: readErr } = await supabase
          .from('students')
          .select('address, date_of_birth')
          .eq('id', plan.id)
          .eq('school_id', schoolId)
          .maybeSingle();
        // Base illisible : on n'écrit rien plutôt que de risquer d'effacer des versements.
        if (readErr) return false;
        dbBirth = (current as any)?.date_of_birth || null;
        const m = String(current?.address || '').match(/\[SF_META:([\s\S]*)\]\s*$/);
        if (m) {
          try {
            dbMeta = JSON.parse(m[1]);
          } catch (e) {}
        }
      }

      // CONTRÔLE DES VERSEMENTS : l'écran indique les versements qu'il avait affichés à l'ouverture
      // de la fiche. Si la base en contient d'autres (versement saisi sur un autre appareil, ou fiche
      // ouverte depuis une copie ancienne sans ses versements), l'enregistrement est REFUSÉ : avant,
      // il effaçait ces versements (constaté le 04/11 : 25 000 F de SORY Khadija, 40 000 F de SAYI
      // Hamza, 60 000 F de SORY Aboubacar…). Un renvoi identique (nouvel essai) reste accepté.
      if (!opts.identityOnly && Array.isArray(opts.expectedVersements)) {
        const amounts = (inst: any) =>
          [1, 2, 3, 4, 5].map((i) => Number(inst?.[`versement${i}`]?.amount) || 0);
        const dbAmounts = amounts(dbMeta.installments);
        const expected = [0, 1, 2, 3, 4].map((i) => Number(opts.expectedVersements![i]) || 0);
        const incoming = amounts(student.installments);
        const same = (a: number[], b: number[]) => a.every((v, i) => v === b[i]);
        if (!same(dbAmounts, expected) && !same(dbAmounts, incoming)) {
          console.warn(`saveStudentToSupabase: conflit de versements pour ${student.studentNumber}, enregistrement refusé.`);
          return 'conflict';
        }
      }

      if (opts.identityOnly) {
        const mergedMeta = { ...metaObj, installments: dbMeta.installments ?? metaObj.installments };
        const {
          registration_fee: _rf,
          tuition_amount: _ta,
          discount_amount: _da,
          net_amount: _na,
          paid_amount: _pa,
          balance_remaining: _br,
          tuition_status: _ts,
          ...identity
        } = payload;
        updatePayload = { ...identity, address: `${cleanAddress} [SF_META:${JSON.stringify(mergedMeta)}]` };
      }
      // Lieu et date de naissance déjà en base : jamais remplacés par du vide (ou par la date par défaut).
      if ((!student.placeOfBirth && dbMeta.placeOfBirth) || (!student.guardianEmail && dbMeta.guardianEmail)) {
        const mm = String(updatePayload.address || '').match(/^([\s\S]*?) \[SF_META:([\s\S]*)\]\s*$/);
        if (mm) {
          try {
            const meta = {
              ...JSON.parse(mm[2]),
              ...(!student.placeOfBirth && dbMeta.placeOfBirth ? { placeOfBirth: dbMeta.placeOfBirth } : {}),
              ...(!student.guardianEmail && dbMeta.guardianEmail ? { guardianEmail: dbMeta.guardianEmail } : {}),
            };
            updatePayload = { ...updatePayload, address: `${mm[1]} [SF_META:${JSON.stringify(meta)}]` };
          } catch (e) {}
        }
      }
      if ((!student.dateOfBirth || student.dateOfBirth === '2015-05-12') && dbBirth && dbBirth !== '2015-05-12') {
        updatePayload = { ...updatePayload, date_of_birth: dbBirth };
      }
      const { error: updateErr } = await supabase
        .from('students')
        .update(updatePayload)
        .eq('id', plan.id)
        .eq('school_id', schoolId);
      if (updateErr) {
        console.error('Erreur saveStudentToSupabase update:', updateErr.message);
        return false;
      }
      // VÉRIFICATION : relecture de la fiche. La date et le lieu de naissance doivent y être, sinon
      // l'enregistrement est déclaré échoué (l'écran prévient l'utilisateur au lieu de les perdre en silence).
      {
        const { data: after, error: afterErr } = await supabase
          .from('students')
          .select('address, date_of_birth')
          .eq('id', plan.id)
          .eq('school_id', schoolId)
          .maybeSingle();
        if (!afterErr && after) {
          const wantDate = String(updatePayload.date_of_birth || '');
          const gotDate = String((after as any).date_of_birth || '');
          const wm = String(updatePayload.address || '').match(/\[SF_META:([\s\S]*)\]\s*$/);
          const gm = String((after as any).address || '').match(/\[SF_META:([\s\S]*)\]\s*$/);
          let wantPlace = '';
          let gotPlace = '';
          try { wantPlace = String(JSON.parse(wm?.[1] || '{}').placeOfBirth || ''); } catch (e) {}
          try { gotPlace = String(JSON.parse(gm?.[1] || '{}').placeOfBirth || ''); } catch (e) {}
          if ((wantDate && wantDate !== gotDate) || (wantPlace && wantPlace !== gotPlace)) {
            console.error(`saveStudentToSupabase: relecture différente pour ${student.studentNumber} (date ${wantDate}/${gotDate}, lieu ${wantPlace}/${gotPlace}).`);
            return false;
          }
        }
      }
    } else {
      const { error: insertErr } = await supabase
        .from('students')
        .insert(payload);
      if (insertErr) {
        console.error('Erreur saveStudentToSupabase insert:', insertErr.message);
        return false;
      }
    }
    return true;
  } catch (err) {
    console.error('Erreur saveStudentToSupabase catch:', err);
    return false;
  }
}

export async function batchUpsertStudents(students: Student[], schoolSlug: string): Promise<boolean> {
  if (!isSupabaseConfigured || !students || students.length === 0 || !schoolSlug) return false;
  try {
    const cleanSlug = schoolSlug === 'college-excellence' ? 'epc-manoi' : schoolSlug;
    const schoolId = await getSchoolId(cleanSlug);
    if (!schoolId) return false;

    // Résoudre l'id réel (clé primaire) de chaque élève existant avant l'upsert. La table
    // n'a pas de contrainte unique sur (school_id, student_number), donc upsert({onConflict:
    // 'school_id, student_number'}) ne détecte jamais de conflit et INSÈRE une nouvelle ligne
    // à chaque appel au lieu de mettre à jour — c'est ce qui a fait exploser la table students
    // à plus de 1600 lignes en doublon. On upsert désormais sur l'id (la vraie clé primaire).
    // Où écrire chaque élève, sans jamais écraser la fiche d'un autre (voir planStudentWrite).
    const rows = await loadStudentRows(schoolId);
    const index = indexStudentRows(rows);
    const planned: Array<{ student: Student; existingId?: string; studentNumber: string }> = [];
    for (const student of students) {
      const plan = planStudentWrite(student, rows, index.byId, index.byNumber, index.maxNumber);
      if (plan.action === 'skip') continue;
      const existingId = plan.action === 'update' ? plan.id : undefined;
      // Réserver le numéro dans ce même lot pour qu'aucun autre élève du lot ne le reprenne.
      const reserved = {
        id: existingId || `pending-${planned.length}`,
        student_number: plan.studentNumber,
        full_name: student.fullName,
        grade: student.grade,
        guardian_phone: student.guardianPhone || '',
      };
      index.byNumber.set(plan.studentNumber, reserved);
      if (!existingId) rows.push(reserved);
      if (planned.some((p) => p.existingId && p.existingId === existingId)) continue; // même fiche deux fois dans le lot
      planned.push({ student, existingId, studentNumber: plan.studentNumber });
    }
    if (planned.length === 0) return true;

    const payloads = planned.map(({ student, existingId, studentNumber }) => {
      const names = (student.fullName || `${student.firstName || ''} ${student.lastName || ''}`).trim().split(' ');
      const firstName = student.firstName || names.slice(1).join(' ') || student.fullName || 'Élève';
      const lastName = student.lastName || names[0] || 'Nom';

      // La table students n'a pas de colonne dédiée pour la date d'inscription, les versements,
      // les notes, etc. : ces champs sont encodés dans un bloc [SF_META:...] caché en fin
      // d'adresse (voir saveStudentToSupabase). Sans ce même encodage ici, chaque synchronisation
      // en arrière-plan écrasait l'adresse SANS ce bloc, effaçant silencieusement la vraie date
      // d'inscription — qui retombait alors sur la date par défaut au prochain chargement.
      const metaObj = {
        enrollmentDate: student.enrollmentDate || student.paymentDate || '2026-09-07',
        paymentDate: student.paymentDate || student.enrollmentDate || '2026-09-07',
        installments: student.installments || {},
        updatedAt: student.updatedAt || new Date().toISOString(),
        secondaryPhones: student.secondaryPhones || [],
        placeOfBirth: student.placeOfBirth || '',
        guardianEmail: student.guardianEmail || '',
        notes: student.notes || '',
        isBoarding: Boolean(student.isBoarding || (student.notes && student.notes.toLowerCase().includes('internat (oui)'))),
      };
      const cleanAddress = cleanDisplayAddress(student.address || '');
      const addressWithMeta = `${cleanAddress} [SF_META:${JSON.stringify(metaObj)}]`;

      return {
        ...(existingId ? { id: existingId } : {}),
        school_id: schoolId,
        student_number: studentNumber,
        matricule: student.matricule || null,
        first_name: firstName,
        last_name: lastName,
        full_name: student.fullName || `${firstName} ${lastName}`.trim(),
        grade: student.grade || 'Maternelle (P.S.)',
        gender: student.gender === 'female' ? 'female' : 'male',
        date_of_birth: student.dateOfBirth || null,
        address: addressWithMeta,
        guardian_name: student.guardianName || 'Parent',
        guardian_phone: student.guardianPhone || '+225 00 00 00 00',
        whatsapp_phone: student.whatsappPhone || null,
        // Jamais d'effacement de la photo par une fiche ancienne sans photo.
        ...(student.avatar ? { avatar_url: student.avatar } : {}),
        enrollment_type: student.enrollmentType || 'nouveau',
        registration_fee: safeMoney(student.registrationFee),
        tuition_amount: safeMoney(student.tuitionAmount),
        discount_amount: safeMoney(student.discountAmount),
        net_amount: safeMoney(student.netAmount) || safeMoney(student.tuitionAmount),
        paid_amount: safeMoney(student.paidAmount),
        balance_remaining: safeMoney(student.balanceRemaining),
        tuition_status: student.tuitionStatus || 'unpaid',
        attendance_rate: student.attendanceRate || 100,
        status: student.status || 'active',
        updated_at: new Date().toISOString(),
      };
    });

    const toUpdate = payloads.filter((p: any) => p.id);
    const toInsert = payloads.filter((p: any) => !p.id);

    // Lieu et date de naissance déjà en base : une copie ancienne (autre appareil) qui ne les
    // porte pas ne doit jamais les remplacer par du vide ou par la date par défaut.
    if (toUpdate.length > 0) {
      try {
        const current = new Map<string, { address: string; date_of_birth: string | null }>();
        const ids = toUpdate.map((p: any) => p.id as string);
        for (let i = 0; i < ids.length; i += 150) {
          const { data } = await supabase
            .from('students')
            .select('id, address, date_of_birth')
            .eq('school_id', schoolId)
            .in('id', ids.slice(i, i + 150));
          (data || []).forEach((r: any) => current.set(r.id, r));
        }
        for (const p of toUpdate as any[]) {
          const cur = current.get(p.id);
          if (!cur) continue;
          const mDb = String(cur.address || '').match(/\[SF_META:([\s\S]*)\]\s*$/);
          const mIn = String(p.address || '').match(/^([\s\S]*?) \[SF_META:([\s\S]*)\]\s*$/);
          if (mDb && mIn) {
            try {
              const dbM = JSON.parse(mDb[1]);
              const inM = JSON.parse(mIn[2]);
              if ((!inM.placeOfBirth && dbM.placeOfBirth) || (!inM.guardianEmail && dbM.guardianEmail)) {
                p.address = `${mIn[1]} [SF_META:${JSON.stringify({
                  ...inM,
                  ...(!inM.placeOfBirth && dbM.placeOfBirth ? { placeOfBirth: dbM.placeOfBirth } : {}),
                  ...(!inM.guardianEmail && dbM.guardianEmail ? { guardianEmail: dbM.guardianEmail } : {}),
                })}]`;
              }
            } catch (e) {}
          }
          if ((!p.date_of_birth || p.date_of_birth === '2015-05-12') && cur.date_of_birth && cur.date_of_birth !== '2015-05-12') {
            p.date_of_birth = cur.date_of_birth;
          }
        }
      } catch (e) {}
    }
    let ok = true;
    if (toUpdate.length > 0) {
      const { error } = await supabase.from('students').upsert(toUpdate);
      if (error) {
        console.error('Erreur batchUpsertStudents (mises à jour):', error.message);
        ok = false;
      }
    }
    if (toInsert.length > 0) {
      const { error } = await supabase.from('students').insert(toInsert);
      if (error) {
        console.error('Erreur batchUpsertStudents (nouveaux élèves):', error.message);
        ok = false;
      }
    }
    return ok;
  } catch (err) {
    console.error('Erreur batchUpsertStudents catch:', err);
    return false;
  }
}

/**
 * Enregistre UNIQUEMENT la photo d'un élève (colonne avatar_url) : aucune autre donnée de la fiche
 * n'est lue ni écrite, donc une copie ancienne de la fiche ne peut ni effacer cette photo ni
 * écraser un versement. Renvoie true seulement si une ligne a bien été modifiée.
 */
export async function saveStudentPhotoToSupabase(schoolSlug: string, studentId: string, photoUrl: string): Promise<boolean> {
  if (!isSupabaseConfigured || !schoolSlug || !studentId || !photoUrl) return false;
  try {
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return false;
    const { data, error } = await supabase
      .from('students')
      .update({ avatar_url: photoUrl, updated_at: new Date().toISOString() })
      .eq('id', studentId)
      .eq('school_id', schoolId)
      .select('id');
    if (error) {
      console.error('Erreur saveStudentPhotoToSupabase:', error.message);
      return false;
    }
    return Array.isArray(data) && data.length > 0;
  } catch (err) {
    console.error('Erreur saveStudentPhotoToSupabase catch:', err);
    return false;
  }
}

const isUUID = (str: string): boolean => {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(str);
};

/** Même élève si les noms contiennent exactement les mêmes mots (ordre, accents et casse ignorés). */
const isSameStudentName = (a?: string, b?: string): boolean => {
  const norm = (s?: string) =>
    (s || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9]/g, ' ')
      .split(/\s+/)
      .filter(Boolean)
      .sort()
      .join(' ');
  const na = norm(a);
  return na !== '' && na === norm(b);
};

interface StudentRowLite {
  id: string;
  student_number: string;
  full_name: string;
  grade: string;
  guardian_phone?: string | null;
}

/**
 * Même enfant = même nom, même classe ET même téléphone du parent. Le nom et la classe seuls ne
 * suffisent pas : deux homonymes dans la même classe (cas réel dans les écoles) sont deux enfants,
 * et le second inscrit était silencieusement refusé à l'enregistrement.
 */
const isSameChild = (row: StudentRowLite, student: Student): boolean => {
  if (!isSameStudentName(row.full_name, student.fullName)) return false;
  if ((row.grade || '') !== (student.grade || '')) return false;
  const a = normalizePhone(row.guardian_phone);
  const b = normalizePhone(student.guardianPhone || student.whatsappPhone);
  return !a || !b || a === b;
};

type StudentWritePlan =
  | { action: 'update'; id: string; studentNumber: string }
  | { action: 'insert'; studentNumber: string }
  | { action: 'skip'; reason: string };

/**
 * Décide où écrire un élève envoyé par un navigateur, SANS JAMAIS écraser la fiche d'un autre
 * élève. Avant, un élève encore muni de son identifiant provisoire (« stu-185 ») était retrouvé
 * par son seul numéro de dossier : si ce numéro appartenait entre-temps à un autre enfant
 * (inscrit depuis un autre appareil, ou copie locale ancienne), la fiche de cet autre enfant
 * était écrasée — les fiches « changeaient de nom » d'une synchronisation à l'autre.
 */
function planStudentWrite(
  student: Student,
  rows: StudentRowLite[],
  byId: Map<string, StudentRowLite>,
  byNumber: Map<string, StudentRowLite>,
  maxNumber: { value: number }
): StudentWritePlan {
  const number = student.studentNumber;

  // 1. Fiche déjà en base sous son identifiant définitif : on la met à jour (sans voler le
  //    numéro d'un autre élève si le numéro envoyé est déjà pris).
  //    Le numéro de dossier n'est JAMAIS modifié par un navigateur : c'est la base qui numérote
  //    (renumber_students, migration 006). Un écran resté sur d'anciens numéros ne peut donc pas
  //    remettre un ancien numéro après un décalage.
  if (student.id && isUUID(student.id) && byId.has(student.id)) {
    const row = byId.get(student.id)!;
    return { action: 'update', id: row.id, studentNumber: row.student_number || number || '' };
  }

  // 1 bis. Identifiant définitif (UUID) inconnu de la base : seule la base attribue ces
  //    identifiants, donc cette fiche a existé puis a été SUPPRIMÉE. Une copie restée dans un
  //    autre navigateur ne doit jamais la recréer (c'est ce qui obligeait à supprimer 2 ou 3 fois).
  if (student.id && isUUID(student.id)) {
    return { action: 'skip', reason: 'élève supprimé de la base' };
  }

  // 1 ter. Copie provisoire de plus de 24 h jamais enregistrée : c'est le reste d'un élève
  //    supprimé gardé par un navigateur (GBALÉ Imiran ID-192 a été recréé ainsi le 01/11). Une
  //    vraie inscription hors connexion est envoyée dès le retour du réseau, bien avant 24 h.
  const touched = student.updatedAt ? new Date(student.updatedAt).getTime() : 0;
  if (touched && touched < Date.now() - 24 * 60 * 60 * 1000) {
    return { action: 'skip', reason: 'copie provisoire ancienne, jamais enregistrée' };
  }

  const sameChildElsewhere = rows.find((r) => isSameChild(r, student));
  const owner = number ? byNumber.get(number) : undefined;

  // 2. Même numéro ET même nom : c'est bien le même élève (identifiant encore provisoire).
  if (owner && isSameStudentName(owner.full_name, student.fullName)) {
    return { action: 'update', id: owner.id, studentNumber: owner.student_number };
  }
  // 3. Le même enfant existe déjà sous un autre numéro : copie ancienne, ne rien réécrire.
  if (sameChildElsewhere) {
    return { action: 'skip', reason: `déjà enregistré sous ${sameChildElsewhere.student_number}` };
  }
  // 4. Numéro pris par un AUTRE élève : vrai nouvel élève, on lui attribue le prochain numéro libre.
  if (owner || !number) {
    maxNumber.value += 1;
    return { action: 'insert', studentNumber: `ID-${String(maxNumber.value).padStart(3, '0')}` };
  }
  // 5. Numéro libre : nouvel élève.
  return { action: 'insert', studentNumber: number };
}

interface InvoiceRowLite {
  id: string;
  invoice_number: string;
  student_id: string;
  fee_type: string;
}

/**
 * Rattache une facture envoyée par un navigateur au BON élève et à la bonne ligne. Avant, une
 * facture sans identifiant définitif était rattachée à l'élève qui portait le numéro du reçu
 * (« ID-185 ») — même s'il s'agissait d'un autre enfant — et écrasait sa facture.
 */
function planInvoiceWrite(
  inv: Invoice,
  students: StudentRowLite[],
  studentById: Map<string, StudentRowLite>,
  studentByNumber: Map<string, StudentRowLite>,
  invoices: InvoiceRowLite[]
): { studentId: string; existingId?: string; invoiceNumber: string } | null {
  let stu: StudentRowLite | undefined = inv.studentId && isUUID(inv.studentId) ? studentById.get(inv.studentId) : undefined;
  // Facture d'un élève supprimé (identifiant définitif disparu de la base) : on ne la rattache à
  // personne d'autre, même si un autre enfant porte aujourd'hui le même numéro ou le même nom.
  if (!stu && inv.studentId && isUUID(inv.studentId)) return null;
  if (!stu) {
    const digits = (inv.studentId || inv.invoiceNumber || '').replace(/\D/g, '');
    const numbers = [
      inv.studentId,
      (inv.invoiceNumber || '').replace('REC-2026-', 'ID-'),
      digits ? `ID-${digits.padStart(3, '0')}` : '',
    ].filter(Boolean) as string[];
    const candidate = numbers.map((n) => studentByNumber.get(n)).find(Boolean);
    if (inv.studentName) {
      if (candidate && isSameStudentName(candidate.full_name, inv.studentName)) {
        stu = candidate;
      } else {
        // Homonymes : on ne rattache que si UN SEUL élève correspond (au besoin en précisant la
        // classe). Sinon on ne devine pas : mieux vaut ne rien écrire que créditer le mauvais enfant.
        const named = students.filter((r) => isSameStudentName(r.full_name, inv.studentName));
        const sameGrade = named.filter((r) => (r.grade || '') === (inv.studentGrade || ''));
        stu = named.length === 1 ? named[0] : sameGrade.length === 1 ? sameGrade[0] : undefined;
      }
    } else {
      stu = candidate;
    }
  }
  if (!stu) return null;

  const feeType = inv.feeType || "Frais d'inscription & Scolarité";
  const byId = inv.id && isUUID(inv.id) ? invoices.find((r) => r.id === inv.id && r.student_id === stu!.id) : undefined;
  const sameType = invoices.find((r) => r.student_id === stu!.id && r.fee_type === feeType);
  const byNumber = inv.invoiceNumber ? invoices.find((r) => r.invoice_number === inv.invoiceNumber) : undefined;
  const existing = byId || sameType || (byNumber && byNumber.student_id === stu.id ? byNumber : undefined);

  // Reçu déjà en base : il garde son numéro (la base le renumérote avec l'élève, migration 006).
  if (existing) return { studentId: stu.id, existingId: existing.id, invoiceNumber: existing.invoice_number };

  let invoiceNumber = inv.invoiceNumber;
  if (byNumber) {
    // Numéro de reçu déjà utilisé par la facture d'un AUTRE élève : ne jamais l'écraser.
    const alt = stu.student_number;
    invoiceNumber = alt && !invoices.some((r) => r.invoice_number === alt) ? alt : `${inv.invoiceNumber}-${stu.id.slice(0, 4).toUpperCase()}`;
  }
  return { studentId: stu.id, invoiceNumber };
}

async function loadInvoiceRows(schoolId: string): Promise<InvoiceRowLite[]> {
  const { data } = await supabase
    .from('invoices')
    .select('id, invoice_number, student_id, fee_type')
    .eq('school_id', schoolId)
    .limit(20000);
  return (data || []) as InvoiceRowLite[];
}

async function loadStudentRows(schoolId: string): Promise<StudentRowLite[]> {
  const { data } = await supabase
    .from('students')
    .select('id, student_number, full_name, grade, guardian_phone')
    .eq('school_id', schoolId)
    .limit(10000);
  return (data || []) as StudentRowLite[];
}

function indexStudentRows(rows: StudentRowLite[]) {
  const byId = new Map<string, StudentRowLite>();
  const byNumber = new Map<string, StudentRowLite>();
  let max = 0;
  for (const r of rows) {
    byId.set(r.id, r);
    if (r.student_number) byNumber.set(r.student_number, r);
    const n = parseInt((r.student_number || '').replace(/\D/g, ''), 10);
    if (!isNaN(n) && n > max && n < 100000) max = n;
  }
  return { byId, byNumber, maxNumber: { value: max } };
}

export async function deleteStudentFromSupabase(identifier: string, schoolSlug: string): Promise<boolean> {
  if (!isSupabaseConfigured || !identifier) return false;
  try {
    // Utiliser le cache pour éviter une requête school répétée
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return false;

    // Suppression UNIQUEMENT par l'identifiant définitif (UUID). Avant, un numéro de dossier
    // (« ID-059 ») ou un matricule suffisait : supprimer une ancienne copie d'élève portant ce
    // numéro effaçait l'enfant qui le porte aujourd'hui. Un numéro n'identifie pas un élève.
    if (!isUUID(identifier)) return false;

    // Factures d'abord (contrainte d'intégrité), puis la fiche.
    const { error: invErr } = await supabase.from('invoices').delete().eq('school_id', schoolId).eq('student_id', identifier);
    if (invErr) {
      console.warn('deleteStudentFromSupabase (factures):', invErr.message);
      return false;
    }
    const { error } = await supabase.from('students').delete().eq('school_id', schoolId).eq('id', identifier);
    if (error) {
      console.warn('deleteStudentFromSupabase:', error.message);
      return false;
    }
    // Vérification : la fiche ne doit plus exister. On ne déclare la suppression réussie que si
    // la base le confirme (fini les suppressions « réussies » qu'il fallait refaire).
    const { data: still } = await supabase.from('students').select('id').eq('school_id', schoolId).eq('id', identifier).limit(1);
    const gone = !still || still.length === 0;
    // Les élèves suivants reculent d'un numéro (choix de l'établissement : pas de trou).
    if (gone) await renumberSchoolStudents(schoolId);
    return gone;
  } catch (err) {
    console.warn('deleteStudentFromSupabase catch:', err);
    return false;
  }
}

/**
 * LISTE DES REÇUS SUPPRIMÉS (table deleted_invoices, migration 005)
 * Un appareil qui garde une vieille copie d'un reçu supprimé la renvoyait à la synchronisation
 * suivante, et le reçu « revenait » (cas QUI-INT-003). La base retient désormais chaque reçu
 * supprimé : les envois automatiques d'arrière-plan ne peuvent plus le recréer. Un NOUVEAU reçu
 * saisi volontairement à l'écran (saveInvoiceToSupabase) reste toujours possible et efface la
 * mention. Si la migration n'est pas encore faite, ces fonctions ne font simplement rien.
 */
type InvoiceTombstoneRow = { invoice_number: string; student_id: string; fee_type: string };

async function recordDeletedInvoices(schoolId: string, rows: InvoiceTombstoneRow[]): Promise<void> {
  if (!rows.length) return;
  try {
    await supabase.from('deleted_invoices').upsert(
      rows.map((r) => ({
        school_id: schoolId,
        invoice_number: r.invoice_number || '',
        student_id: r.student_id,
        fee_type: r.fee_type || '',
        deleted_at: new Date().toISOString(),
      })),
      { onConflict: 'school_id,student_id,fee_type,invoice_number' }
    );
  } catch (e) {}
}

async function loadInvoiceTombstones(schoolId: string): Promise<{ numbers: Set<string>; keys: Set<string> }> {
  const out = { numbers: new Set<string>(), keys: new Set<string>() };
  try {
    const { data, error } = await supabase
      .from('deleted_invoices')
      .select('invoice_number, student_id, fee_type')
      .eq('school_id', schoolId)
      .limit(20000);
    if (error || !data) return out;
    for (const r of data as InvoiceTombstoneRow[]) {
      if (r.invoice_number) out.numbers.add(r.invoice_number);
      out.keys.add(`${r.student_id}|${r.fee_type || ''}`);
    }
  } catch (e) {}
  return out;
}

async function clearInvoiceTombstone(schoolId: string, studentId: string, feeType: string): Promise<void> {
  try {
    await supabase.from('deleted_invoices').delete().eq('school_id', schoolId).eq('student_id', studentId).eq('fee_type', feeType);
  } catch (e) {}
}

/**
 * Renumérote les élèves de l'école sans trou (ID-001, ID-002…) et leurs reçus avec eux, dans
 * la base, en une seule opération (fonction renumber_students, migration 006). Appelée après
 * chaque suppression d'élève. Sans la migration, ne fait rien.
 */
async function renumberSchoolStudents(schoolId: string): Promise<void> {
  try {
    const { error } = await supabase.rpc('renumber_students', { p_school: schoolId });
    if (error) console.warn('renumber_students:', error.message);
  } catch (e) {}
}

/** Supprime des factures (par id) en notant chacune dans la liste des reçus supprimés. */
async function deleteInvoiceRows(schoolId: string, rows: Array<InvoiceTombstoneRow & { id: string }>): Promise<boolean> {
  if (!rows.length) return true;
  const { error } = await supabase
    .from('invoices')
    .delete()
    .eq('school_id', schoolId)
    .in('id', rows.map((r) => r.id));
  if (error) return false;
  await recordDeletedInvoices(schoolId, rows);
  return true;
}

export type ServiceKind = 'internat' | 'cantine' | 'transport';

const SERVICE_INVOICE_PATTERNS: Record<ServiceKind, { feeType: string; prefixes: string[] }> = {
  internat: { feeType: 'internat', prefixes: ['QUI-INT-'] },
  cantine: { feeType: 'cantine', prefixes: ['QUI-CAN-', 'CAN-'] },
  transport: { feeType: 'transport', prefixes: ['QUI-TRA-', 'QUI-TRP-', 'TRP-'] },
};

/**
 * Supprime en base TOUS les reçus d'un service (internat, cantine ou transport) d'un élève, et
 * seulement ceux-là : son reçu de scolarité n'est jamais touché. Avant, l'écran demandait la
 * suppression d'un reçu « inv-boarding-… » qui n'existe pas en base : le vrai reçu restait et
 * revenait à la synchronisation suivante (« ça ne supprime pas »). Renvoie le nombre supprimé,
 * ou -1 en cas d'échec.
 */
export async function deleteServiceInvoicesFromSupabase(studentId: string, kind: ServiceKind, schoolSlug: string): Promise<number> {
  if (!isSupabaseConfigured || !isUUID(studentId) || !SERVICE_INVOICE_PATTERNS[kind]) return -1;
  try {
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return -1;
    const { feeType, prefixes } = SERVICE_INVOICE_PATTERNS[kind];
    const { data: rows, error } = await supabase
      .from('invoices')
      .select('id, invoice_number, fee_type, student_id')
      .eq('school_id', schoolId)
      .eq('student_id', studentId);
    if (error) return -1;
    const targets = (rows || []).filter(
      (r: any) =>
        (r.fee_type || '').toLowerCase().includes(feeType) ||
        prefixes.some((p) => (r.invoice_number || '').toUpperCase().startsWith(p))
    );
    if (targets.length === 0) return 0;
    return (await deleteInvoiceRows(schoolId, targets as any)) ? targets.length : -1;
  } catch (err) {
    console.warn('deleteServiceInvoicesFromSupabase catch:', err);
    return -1;
  }
}

export async function deleteInvoiceFromSupabase(identifier: string, schoolSlug: string): Promise<boolean> {
  if (!isSupabaseConfigured || !identifier) return false;
  try {
    // Utiliser le cache pour éviter une requête school répétée
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return false;

    // On relit d'abord les lignes visées pour pouvoir les noter dans la liste des reçus supprimés.
    const cols = 'id, invoice_number, fee_type, student_id';
    const targets: any[] = [];
    if (isUUID(identifier)) {
      const { data: a } = await supabase.from('invoices').select(cols).eq('school_id', schoolId).eq('id', identifier);
      const { data: b } = await supabase.from('invoices').select(cols).eq('school_id', schoolId).eq('student_id', identifier);
      targets.push(...(a || []), ...(b || []));
    } else {
      const { data: a } = await supabase.from('invoices').select(cols).eq('school_id', schoolId).eq('invoice_number', identifier);
      targets.push(...(a || []));
      const { data: foundRows } = await supabase
        .from('students')
        .select('id')
        .eq('school_id', schoolId)
        .or(`student_number.eq.${identifier},matricule.eq.${identifier}`)
        .limit(1);
      if (foundRows && foundRows.length > 0) {
        const { data: b } = await supabase.from('invoices').select(cols).eq('school_id', schoolId).eq('student_id', foundRows[0].id);
        targets.push(...(b || []));
      }
    }
    const unique = Array.from(new Map(targets.map((t) => [t.id, t])).values());
    return await deleteInvoiceRows(schoolId, unique);
  } catch (err) {
    console.warn('deleteInvoiceFromSupabase catch:', err);
    return false;
  }
}


/**
 * Montant en FCFA sûr à écrire en base : nombre fini, entier, jamais négatif, plafonné.
 * Une valeur absurde (texte, négatif, NaN, 10^20) envoyée par un navigateur modifié ou une copie
 * corrompue ne doit jamais fausser la caisse.
 */
export function safeMoney(v: unknown): number {
  const n = Math.round(Number(v));
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, 100_000_000_000);
}

/** Montants d'une facture, nettoyés (voir safeMoney) ; le solde ne peut pas être négatif. */
function invoiceMoney(inv: Invoice) {
  const amount = safeMoney(inv.amount);
  const paid = safeMoney(inv.paidAmount);
  const discount = safeMoney(inv.discountAmount);
  const net = safeMoney(inv.netAmount) || amount;
  return { amount, paid, discount, net, balance: safeMoney(inv.balanceRemaining) };
}

// 3. GESTION DES FACTURES (INVOICES)
export async function getInvoicesFromSupabase(schoolSlug: string): Promise<Invoice[]> {
  if (!isSupabaseConfigured || !schoolSlug) return [];
  try {
    const cleanSlug = schoolSlug === 'college-excellence' ? 'epc-manoi' : schoolSlug;
    const slugs = [cleanSlug];

    const { data: schools } = await supabase
      .from('schools')
      .select('id')
      .in('slug', slugs);

    if (!schools || schools.length === 0) return [];
    const schoolIds = schools.map((s: any) => s.id);

    const { data, error } = await supabase
      .from('invoices')
      .select('*, students(*)')
      .in('school_id', schoolIds)
      .order('invoice_number', { ascending: true });

    if (error || !data) return [];

    const seenInv = new Set<string>();
    const uniqueInvs: any[] = [];
    for (const d of data) {
      const invKey = (d.invoice_number || d.id || '').trim().toUpperCase();
      if (invKey && seenInv.has(invKey)) continue;
      if (invKey) seenInv.add(invKey);
      uniqueInvs.push(d);
    }

    return uniqueInvs.map((d: any) => ({
      id: d.id,
      invoiceNumber: d.invoice_number,
      studentId: d.student_id,
      studentName: d.students?.full_name || 'Élève',
      studentAvatar: d.students?.avatar_url && !d.students.avatar_url.includes('images.unsplash.com') ? d.students.avatar_url : '',
      studentGrade: d.students?.grade || '',
      studentGender: d.students?.gender || 'male',
      guardianName: d.students?.guardian_name || '',
      guardianPhone: d.students?.guardian_phone || '',
      feeType: d.fee_type || "Frais d'inscription & Scolarité",
      registrationFee: Number(d.registration_fee) || Number(d.students?.registration_fee) || 0,
      amount: Number(d.amount) || 0,
      paidAmount: Number(d.paid_amount) || 0,
      discountAmount: Number(d.discount_amount) || 0,
      netAmount: Number(d.net_amount) || 0,
      balanceRemaining: Number(d.balance_remaining) || 0,
      paymentMethod: d.payment_method || 'Espèces en caisse',
      enrollmentType: d.students?.enrollment_type || 'nouveau',
      installments: d.installments || {},
      issueDate: d.issue_date || '2026-09-07',
      dueDate: d.due_date || '2026-09-07',
      status: d.status || 'draft',
    }));
  } catch (err) {
    console.error('Erreur getInvoicesFromSupabase:', err);
    return [];
  }
}

export async function saveInvoiceToSupabase(invoice: Invoice, schoolSlug: string): Promise<boolean> {
  if (!isSupabaseConfigured || !schoolSlug) return false;
  try {
    const cleanSlug = schoolSlug === 'college-excellence' ? 'epc-manoi' : schoolSlug;
    // Utiliser le cache pour éviter une requête school à chaque appel
    let schoolId = await getSchoolId(cleanSlug);

    if (!schoolId) {
      const { data: newSchool } = await supabase
        .from('schools')
        .insert({ slug: cleanSlug, name: cleanSlug.toUpperCase() })
        .select('id')
        .single();
      if (newSchool?.id) {
        schoolId = newSchool.id;
        schoolIdCache.set(cleanSlug, newSchool.id);
      }
    }

    if (!schoolId) return false;

    // Rattacher la facture au BON élève et à la bonne ligne (voir planInvoiceWrite)
    const studentRows = await loadStudentRows(schoolId);
    const studentIndex = indexStudentRows(studentRows);
    const plan = planInvoiceWrite(invoice, studentRows, studentIndex.byId, studentIndex.byNumber, await loadInvoiceRows(schoolId));

    if (!plan) {
      console.warn('saveInvoiceToSupabase: impossible de lier la facture à un élève pour', invoice.invoiceNumber);
      return false;
    }

    const payload: Record<string, any> = {
      school_id: schoolId,
      invoice_number: plan.invoiceNumber,
      student_id: plan.studentId,
      fee_type: invoice.feeType || "Frais d'inscription & Scolarité",
      amount: invoiceMoney(invoice).amount,
      paid_amount: invoiceMoney(invoice).paid,
      discount_amount: invoiceMoney(invoice).discount,
      net_amount: invoiceMoney(invoice).net,
      balance_remaining: invoiceMoney(invoice).balance,
      payment_method: invoice.paymentMethod || 'Espèces en caisse',
      issue_date: invoice.issueDate || new Date().toISOString().split('T')[0],
      due_date: invoice.dueDate || new Date().toISOString().split('T')[0],
      status: invoice.status || 'draft',
    };

    // Facture existante : même identifiant, ou même élève + même type de frais (un élève n'a qu'une
    // facture par type), ou même numéro de reçu APPARTENANT à ce même élève.
    const existingInvoiceId = plan.existingId;

    if (existingInvoiceId) {
      const { error: updateErr } = await supabase
        .from('invoices')
        .update(payload)
        .eq('id', existingInvoiceId);
      if (updateErr) {
        console.warn('saveInvoiceToSupabase update warning:', updateErr.message);
        return false;
      }
    } else {
      const { error: insertErr } = await supabase
        .from('invoices')
        .insert(payload);
      if (insertErr) {
        console.warn('saveInvoiceToSupabase insert warning:', insertErr.message);
        return false;
      }
      // Nouveau reçu saisi volontairement : il annule une éventuelle suppression précédente.
      await clearInvoiceTombstone(schoolId, plan.studentId, payload.fee_type);
    }
    return true;
  } catch (err) {
    console.warn('saveInvoiceToSupabase catch:', err);
    return false;
  }
}

export async function batchUpsertInvoices(invoices: Invoice[], schoolSlug: string): Promise<boolean> {
  if (!isSupabaseConfigured || !invoices || invoices.length === 0 || !schoolSlug) return false;
  try {
    const cleanSlug = schoolSlug === 'college-excellence' ? 'epc-manoi' : schoolSlug;
    const schoolId = await getSchoolId(cleanSlug);
    if (!schoolId) return false;

    // Élèves et factures de l'établissement chargés une seule fois, puis chaque facture est
    // rattachée au BON élève et à la bonne ligne (voir planInvoiceWrite).
    const studentRows = await loadStudentRows(schoolId);
    const studentIndex = indexStudentRows(studentRows);
    const invoiceRows = await loadInvoiceRows(schoolId);
    const tombstones = await loadInvoiceTombstones(schoolId);

    const payloads: any[] = [];
    for (const inv of invoices) {
      const plan = planInvoiceWrite(inv, studentRows, studentIndex.byId, studentIndex.byNumber, invoiceRows);
      if (plan) {
        const existingId = plan.existingId;
        // Envoi automatique d'un reçu SUPPRIMÉ (vieille copie d'un appareil) : refusé.
        const feeKey = `${plan.studentId}|${inv.feeType || "Frais d'inscription & Scolarité"}`;
        if (!existingId && tombstones.keys.has(feeKey)) {
          continue;
        }
        // Réserver le numéro dans ce même lot
        if (!existingId) invoiceRows.push({ id: `pending-${payloads.length}`, invoice_number: plan.invoiceNumber, student_id: plan.studentId, fee_type: inv.feeType || "Frais d'inscription & Scolarité" });
        if (existingId && payloads.some((p) => p.id === existingId)) continue; // même facture deux fois dans le lot
        payloads.push({
          ...(existingId ? { id: existingId } : {}),
          school_id: schoolId,
          student_id: plan.studentId,
          invoice_number: plan.invoiceNumber,
          fee_type: inv.feeType || "Frais d'inscription & Scolarité",
          amount: invoiceMoney(inv).amount,
          paid_amount: invoiceMoney(inv).paid,
          discount_amount: invoiceMoney(inv).discount,
          net_amount: invoiceMoney(inv).net,
          balance_remaining: invoiceMoney(inv).balance,
          payment_method: inv.paymentMethod || 'Espèces en caisse',
          status: inv.status || 'draft',
          issue_date: inv.issueDate || '2026-09-07',
          due_date: inv.dueDate || '2026-09-07',
        });
      }
    }

    if (payloads.length === 0) return true;

    const toUpdate = payloads.filter((p) => p.id);
    const toInsert = payloads.filter((p) => !p.id);
    let ok = true;
    if (toUpdate.length > 0) {
      const { error } = await supabase.from('invoices').upsert(toUpdate);
      if (error) {
        console.warn('Erreur batchUpsertInvoices (mises à jour):', error.message);
        ok = false;
      }
    }
    if (toInsert.length > 0) {
      const { error } = await supabase.from('invoices').insert(toInsert);
      if (error) {
        console.warn('Erreur batchUpsertInvoices (nouvelles factures):', error.message);
        ok = false;
      }
    }
    return ok;
  } catch (err) {
    console.warn('Erreur batchUpsertInvoices catch:', err);
    return false;
  }
}

// 4. GESTION DU PERSONNEL (STAFF USERS)
export async function getStaffUsersFromSupabase(schoolSlug: string): Promise<any[]> {
  if (!isSupabaseConfigured || !schoolSlug) return [];
  try {
    const cleanSlug = schoolSlug === 'college-excellence' ? 'epc-manoi' : schoolSlug;
    const slugs = [cleanSlug];

    // Utiliser le cache pour éviter des requêtes répétées sur schools
    const schoolIds: string[] = [];
    const missingSlugs: string[] = [];
    for (const slug of slugs) {
      const cached = schoolIdCache.get(slug);
      if (cached) schoolIds.push(cached);
      else missingSlugs.push(slug);
    }
    if (missingSlugs.length > 0) {
      const { data: schools } = await supabase
        .from('schools')
        .select('id, slug')
        .in('slug', missingSlugs);
      if (schools) {
        for (const s of schools) {
          schoolIdCache.set(s.slug, s.id);
          schoolIds.push(s.id);
        }
      }
    }

    if (schoolIds.length === 0) return [];
    const schoolIds_ = schoolIds;

    const { data, error } = await supabase
      .from('staff_users')
      .select('*')
      .in('school_id', schoolIds_)
      .neq('role_id', 'school_stamp')
      .not('role_id', 'like', 'system_%')
      .order('created_at', { ascending: true });

    if (error || !data) return [];

    return data.map((d: any) => ({
      id: d.id,
      fullName: d.full_name,
      email: d.email || '',
      phone: d.phone || '',
      roleId: d.role_id,
      role: d.role_id === 'enseignant' ? cleanTeacherTitle(d.role_title, d.assigned_classes, d.full_name) : shortRoleTitle(d.role_id, d.role_title),
      authCode: d.auth_code,
      status: d.is_active ? 'Actif' : 'Verrouillé',
      avatarUrl: d.avatar_url,
      // Le matricule d'embauche saisi par la Direction (colonne « matricule », migration 010).
      // Plus de numéro fabriqué « EMP-xxxxxx » : il ne correspondait à rien de réel.
      matricule: String(d.matricule || '').trim(),
      subjectOrGrade: d.subject_or_grade || 'Administration',
      assignedClasses: d.assigned_classes || 'Toutes',
      address: staffExtra(d.department).address || d.address || 'Abidjan, Côte d’Ivoire',
      diplomaOrExperience: staffExtra(d.department).diploma || undefined,
      teachingByClass: staffExtra(d.department).byClass,
      joinDate: '01/09/2026',
      lastLogin: 'Récemment',
    }));
  } catch (err) {
    console.error('Erreur getStaffUsersFromSupabase:', err);
    return [];
  }
}

/**
 * Version LÉGÈRE pour la connexion, l'annuaire et les vérifications de code : sans photo
 * (avatar_url) ni autres colonnes volumineuses. Les photos étaient enregistrées en entier dans la
 * fiche (image encodée de plusieurs centaines de Ko) : la connexion téléchargeait celles de
 * TOUT le personnel à chaque essai, d'où une connexion très lente sur une petite connexion.
 */
export async function getStaffAuthRecords(schoolSlug: string): Promise<
  {
    id: string;
    fullName: string;
    email: string;
    phone: string;
    roleId: string;
    role: string;
    authCode: string;
    status: string;
    matricule: string;
    subjectOrGrade: string;
    assignedClasses: string;
    teachingByClass?: Record<string, string[]>;
  }[]
> {
  if (!isSupabaseConfigured || !schoolSlug) return [];
  const schoolId = await getSchoolId(schoolSlug);
  if (!schoolId) return [];
  const query = (cols: string) =>
    supabase
      .from('staff_users')
      .select(cols)
      .eq('school_id', schoolId)
      .not('role_id', 'like', 'system_%')
      .neq('role_id', 'school_stamp')
      .order('created_at', { ascending: true });
  const base = 'id, full_name, email, phone, role_id, role_title, auth_code, is_active, created_at';
  // Colonnes ajoutées par les migrations 010 (matricule) et 013 (matières, classes). Si l'une
  // manque encore dans la base, on relit sans elle : la connexion ne doit jamais tomber en panne.
  let { data, error } = await query(`${base}, matricule, subject_or_grade, assigned_classes, department`);
  if (error) ({ data, error } = await query(`${base}, matricule, subject_or_grade, assigned_classes`));
  if (error) ({ data, error } = await query(`${base}, matricule`));
  if (error) ({ data, error } = await query(base));
  if (error || !data) return [];
  return (data as any[]).map((d: any) => ({
    matricule: String(d.matricule || '').trim(),
    id: d.id,
    fullName: d.full_name || '',
    email: d.email || '',
    phone: d.phone || '',
    roleId: d.role_id,
    role: shortRoleTitle(d.role_id, d.role_title),
    authCode: d.auth_code,
    status: d.is_active ? 'Actif' : 'Verrouillé',
    subjectOrGrade: String(d.subject_or_grade || ''),
    assignedClasses: String(d.assigned_classes || ''),
    teachingByClass: staffExtra(d.department).byClass,
  }));
}

/** Fiche complète (avec photo) d'UN membre, après vérification de son code. */
/**
 * Le compte du personnel est-il toujours actif ? true = actif, false = verrouillé ou supprimé,
 * null = on ne sait pas (base injoignable : on ne bloque personne dans ce cas).
 */
export async function staffIsActive(schoolSlug: string, id: string): Promise<boolean | null> {
  if (!isSupabaseConfigured || !schoolSlug || !id || !isUUID(id)) return null;
  try {
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return null;
    const { data, error } = await supabase.from('staff_users').select('is_active').eq('school_id', schoolId).eq('id', id).maybeSingle();
    if (error) return null;
    if (!data) return false;
    return data.is_active !== false;
  } catch {
    return null;
  }
}

export async function getStaffUserById(schoolSlug: string, id: string): Promise<any | null> {
  if (!isSupabaseConfigured || !schoolSlug || !id) return null;
  const schoolId = await getSchoolId(schoolSlug);
  if (!schoolId) return null;
  const { data } = await supabase.from('staff_users').select('*').eq('school_id', schoolId).eq('id', id).maybeSingle();
  if (!data) return null;
  return {
    id: data.id,
    fullName: data.full_name,
    email: data.email || '',
    phone: data.phone || '',
    roleId: data.role_id,
    role: data.role_title,
    authCode: data.auth_code,
    status: data.is_active ? 'Actif' : 'Verrouillé',
    avatarUrl: data.avatar_url,
    // Le matricule d'embauche saisi par la Direction, jamais un numéro fabriqué.
    matricule: String(data.matricule || '').trim(),
  };
}

/** Classes qui ont au moins un élève (rien d'autre n'est lu des fiches élèves). */
export async function getActiveStudentClasses(slug: string): Promise<string[]> {
  if (!isSupabaseConfigured || !slug) return [];
  const schoolId = await getSchoolId(slug);
  if (!schoolId) return [];
  const found = new Set<string>();
  for (let from = 0; from < 10000; from += 1000) {
    const { data, error } = await supabase.from('students').select('grade').eq('school_id', schoolId).range(from, from + 999);
    if (error || !data) break;
    for (const d of data as any[]) if (d.grade) found.add(String(d.grade));
    if (data.length < 1000) break;
  }
  return Array.from(found);
}

/** Informations de l'école utiles à la connexion seulement (sans logo ni cachet). */
export async function getSchoolLoginInfo(slug: string): Promise<
  { id: string; slug: string; name: string; shortName: string; status: string; founderName: string; directorName: string; logoUrl: string } | null
> {
  if (!isSupabaseConfigured || !slug) return null;
  const cleanSlug = slug === 'college-excellence' ? 'epc-manoi' : slug;
  const { data } = await supabase
    .from('schools')
    .select('id, slug, name, short_name, status, founder_name, director_name')
    .eq('slug', cleanSlug)
    .maybeSingle();
  if (!data) return null;
  schoolIdCache.set(cleanSlug, data.id);
  return {
    id: data.id,
    slug: data.slug,
    name: data.name,
    shortName: data.short_name || '',
    status: data.status || 'active',
    founderName: data.founder_name || '',
    directorName: data.director_name || '',
    logoUrl: '',
  };
}

export async function saveStaffUserToSupabase(staff: {
  fullName: string;
  email: string;
  phone: string;
  roleId: string;
  role: string;
  authCode: string;
  status: string;
  avatarUrl?: string;
  matricule?: string;
  subjectOrGrade?: string;
  assignedClasses?: string;
}, schoolSlug: string, allowCodeChange: boolean = false): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  try {
    // Cache pour éviter la requête school répétée
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return false;

    const payload: Record<string, any> = {
      school_id: schoolId,
      full_name: staff.fullName,
      email: staff.email,
      phone: staff.phone,
      role_id: staff.roleId,
      role_title: staff.role,
      auth_code: staff.authCode,
      avatar_url: staff.avatarUrl || null,
      is_active: staff.status === 'Actif',
    };
    // Matricule d'embauche (colonne ajoutée par la migration 010) : envoyé seulement s'il est
    // fourni, jamais un numéro fabriqué.
    const mat = String(staff.matricule || '').trim().toUpperCase();
    if (mat && !/^EMP-[0-9A-F]{6}$/i.test(mat)) payload.matricule = mat;
    // Matières et classes (migration 013) : enregistrées sur la fiche, pour la vérification de
    // connexion des enseignants.
    if (typeof staff.subjectOrGrade === 'string') payload.subject_or_grade = staff.subjectOrGrade.trim().slice(0, 400);
    if (typeof staff.assignedClasses === 'string') payload.assigned_classes = staff.assignedClasses.trim().slice(0, 400);
    const withoutTeaching = (p: Record<string, any>) => {
      const { subject_or_grade: _s, assigned_classes: _a, ...rest } = p;
      return rest;
    };
    const TEACH_COL = /subject_or_grade|assigned_classes/i;

    // Retrouver la fiche existante : d'abord par son identifiant réel (un changement de code ne
    // doit pas créer une nouvelle fiche), puis par code, et pour Directeur/Fondateur par rôle (une
    // seule fiche par école). Sans cela, des enregistrements simultanés depuis plusieurs appareils
    // avaient créé 4 fiches Directeur et 4 fiches Fondateur.
    let existingStaff: { id: string }[] | null = null;
    const staffId = (staff as { id?: string }).id;
    if (staffId && isUUID(staffId)) {
      const { data } = await supabase.from('staff_users').select('id').eq('school_id', schoolId).eq('id', staffId).limit(1);
      existingStaff = data;
    }
    if (!existingStaff || existingStaff.length === 0) {
      const { data } = await supabase
        .from('staff_users')
        .select('id')
        .eq('school_id', schoolId)
        .eq('auth_code', staff.authCode)
        .limit(1);
      existingStaff = data;
    }
    if ((!existingStaff || existingStaff.length === 0) && (staff.roleId === 'directeur' || staff.roleId === 'fondateur')) {
      const { data } = await supabase
        .from('staff_users')
        .select('id')
        .eq('school_id', schoolId)
        .eq('role_id', staff.roleId)
        .order('created_at', { ascending: true })
        .limit(1);
      existingStaff = data;
    }

    const info = staff as { address?: string; diplomaOrExperience?: string; teachingByClass?: Record<string, string[]> };
    if (info.address !== undefined || info.diplomaOrExperience !== undefined || info.teachingByClass !== undefined) {
      let stored: ReturnType<typeof staffExtra> = {};
      if (existingStaff && existingStaff.length > 0) {
        const { data: row, error: readErr } = await supabase.from('staff_users').select('department').eq('id', existingStaff[0].id).maybeSingle();
        if (readErr) return false;
        stored = staffExtra((row as { department?: string } | null)?.department);
      }
      payload.department = JSON.stringify({
        address: String(info.address ?? stored.address ?? '').slice(0, 200),
        diploma: String(info.diplomaOrExperience ?? stored.diploma ?? '').slice(0, 200),
        byClass: info.teachingByClass ?? stored.byClass,
      });
    }

    if (existingStaff && existingStaff.length > 0) {
      // Le code d'accès d'une fiche existante ne change QUE sur demande explicite (modification
      // du code dans la fiche du membre). Un appareil qui garde un ancien code en mémoire ne peut
      // plus le remettre en base en enregistrant un nom, une photo ou un statut.
      const { auth_code: _code, ...withoutCode } = payload;
      const updatePayload: Record<string, any> = allowCodeChange ? payload : withoutCode;
      let { error: updateErr } = await supabase.from('staff_users').update(updatePayload).eq('id', existingStaff[0].id);
      // Colonne « matricule » pas encore créée (migration 010 non lancée) : on enregistre le reste.
      if (updateErr && /matricule/i.test(updateErr.message || '') && 'matricule' in updatePayload) {
        const { matricule: _m, ...noMat } = updatePayload;
        ({ error: updateErr } = await supabase.from('staff_users').update(noMat).eq('id', existingStaff[0].id));
      }
      // Colonnes matières / classes pas encore créées (migration 013) : on enregistre le reste.
      if (updateErr && TEACH_COL.test(updateErr.message || '')) {
        ({ error: updateErr } = await supabase.from('staff_users').update(withoutTeaching(updatePayload)).eq('id', existingStaff[0].id));
      }
      if (updateErr) {
        console.warn('saveStaffUserToSupabase update warning:', updateErr.message);
        return false;
      }
    } else {
      let { error: insertErr } = await supabase.from('staff_users').insert(payload);
      if (insertErr && /matricule/i.test(insertErr.message || '') && 'matricule' in payload) {
        const { matricule: _m, ...noMat } = payload;
        ({ error: insertErr } = await supabase.from('staff_users').insert(noMat));
      }
      if (insertErr && TEACH_COL.test(insertErr.message || '')) {
        ({ error: insertErr } = await supabase.from('staff_users').insert(withoutTeaching(payload)));
      }
      if (insertErr) {
        console.warn('saveStaffUserToSupabase insert warning:', insertErr.message);
        return false;
      }
    }
    return true;
  } catch (err) {
    console.warn('saveStaffUserToSupabase catch:', err);
    return false;
  }
}

export async function deleteStaffUserFromSupabase(authCode: string, schoolSlug: string): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  try {
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return false;

    const { error } = await supabase
      .from('staff_users')
      .delete()
      .eq('school_id', schoolId)
      .eq('auth_code', authCode);

    if (error) {
      console.warn('deleteStaffUserFromSupabase warning:', error.message);
      return false;
    }
    return true;
  } catch (err) {
    console.warn('deleteStaffUserFromSupabase catch:', err);
    return false;
  }
}

/**
 * Téléverse une photo de profil vers Supabase Storage (Bucket 'avatars')
 * et renvoie l'URL publique permanente HTTPS.
 */
export async function uploadAvatarToSupabase(
  fileOrBlob: Blob | File,
  fileName: string
): Promise<string | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const cleanFileName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const { error } = await supabase.storage
      .from('avatars')
      .upload(cleanFileName, fileOrBlob, {
        upsert: true,
        contentType: (fileOrBlob as any).type || 'image/jpeg',
      });

    if (error) {
      console.warn('uploadAvatarToSupabase notice:', error.message);
      return null;
    }

    const { data: publicData } = supabase.storage
      .from('avatars')
      .getPublicUrl(cleanFileName);

    return publicData?.publicUrl || null;
  } catch (err) {
    console.warn('uploadAvatarToSupabase catch:', err);
    return null;
  }
}

/**
 * Sauvegarde la configuration et les souscriptions des services (Internat, Cantine, Transport) dans Supabase
 */
export async function saveServicesDataToSupabase(schoolSlug: string, servicesData: any): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  try {
    // Migration 004 appliquée : abonnements et mois payés ne s'écrivent plus que ligne par ligne
    // (applyServiceChangesToSupabase). Les listes complètes envoyées par un navigateur — même
    // d'une ancienne version encore ouverte — sont ignorées : elles écrasaient le travail des
    // autres postes.
    if (servicesData && typeof servicesData === 'object' && (await serviceTablesAvailable())) {
      const rest = { ...servicesData };
      for (const k of LEGACY_SERVICE_KEYS) delete rest[k];
      if (Object.keys(rest).length === 0) return true;
      servicesData = rest;
    }
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return false;

    // Ecriture atomique (migration 009, fonction upsert_services_data) : lecture + fusion +
    // ecriture se font en une seule operation indivisible cote base de donnees, au lieu de deux
    // allers-retours separes depuis l'application (qui laissaient une fenetre ou deux appareils
    // ecrivant presque en meme temps pouvaient se marcher dessus).
    const { error } = await supabase.rpc('upsert_services_data', {
      p_school_id: schoolId,
      p_patch: servicesData,
    });
    if (error) {
      console.warn('saveServicesDataToSupabase rpc error:', error.message);
      // Filet de sécurité : si la fonction upsert_services_data n'existe pas encore en base
      // (migration 009 non exécutée), on écrit quand même — lecture + fusion + écriture de la
      // ligne canonique SYS-SRV-DATA — au lieu de perdre silencieusement la donnée (place limite
      // de l'internat qui s'affichait puis disparaissait).
      try {
        const { data: row } = await supabase
          .from('staff_users')
          .select('department')
          .eq('school_id', schoolId)
          .eq('role_id', 'system_services_data')
          .eq('auth_code', 'SYS-SRV-DATA')
          .maybeSingle();
        let current: Record<string, any> = {};
        try {
          current = row?.department ? JSON.parse(row.department) : {};
        } catch (e) {}
        const merged = { ...current, ...servicesData };
        const { error: upErr } = await supabase.from('staff_users').upsert(
          {
            school_id: schoolId,
            role_id: 'system_services_data',
            role_title: 'Services Data Sync',
            full_name: 'SYSTEM SERVICES SYNC',
            auth_code: 'SYS-SRV-DATA',
            department: JSON.stringify(merged),
            is_active: true,
          },
          { onConflict: 'school_id,auth_code' }
        );
        if (upErr) {
          console.warn('saveServicesDataToSupabase fallback error:', upErr.message);
          return false;
        }
        return true;
      } catch (e) {
        return false;
      }
    }
    return true;
  } catch (err) {
    console.warn('saveServicesDataToSupabase catch:', err);
    return false;
  }
}

/**
 * Récupère la configuration et les souscriptions des services (Internat, Cantine, Transport) depuis Supabase
 */
export async function getServicesDataFromSupabase(schoolSlug: string): Promise<any | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return null;

    // Toutes les lignes techniques de l'école (une seule en principe ; une ancienne version du
    // logiciel en avait créé d'autres). Lire seulement la plus récente faisait « disparaître » la
    // place limite. Ordre : les lignes anciennes d'abord, la ligne canonique (celle où
    // upsert_services_data écrit, auth_code SYS-SRV-DATA) en dernier, pour qu'elle l'emporte.
    const { data: rows } = await supabase
      .from('staff_users')
      .select('department, auth_code, created_at')
      .eq('school_id', schoolId)
      .eq('role_id', 'system_services_data')
      .order('created_at', { ascending: true });

    let blob: Record<string, any> | null = null;
    const ordered = [...(rows || [])].sort((a: any, b: any) => {
      const ca = a.auth_code === 'SYS-SRV-DATA' ? 1 : 0;
      const cb = b.auth_code === 'SYS-SRV-DATA' ? 1 : 0;
      return ca - cb;
    });
    for (const row of ordered as any[]) {
      if (!row?.department) continue;
      try {
        blob = { ...(blob || {}), ...JSON.parse(row.department) };
      } catch (e) {}
    }
    // Migration 004 appliquée : abonnements et mois payés viennent des vraies tables (le bloc ne
    // garde que la capacité de l'internat, le menu de la cantine et l'échéancier).
    const fromTables = await readServiceTables(schoolId);
    if (fromTables) return { ...(blob || {}), ...fromTables };
    return blob;
  } catch (err) {
    console.warn('getServicesDataFromSupabase catch:', err);
    return null;
  }
}

/* ==========================================================================
   INTERNAT / CANTINE / TRANSPORT EN VRAIES TABLES (migration 004)
   ========================================================================== */

const SERVICE_MONTHS = ['Septembre', 'Octobre', 'Novembre', 'Décembre', 'Janvier', 'Février', 'Mars', 'Avril', 'Mai'];
const LEGACY_SERVICE_KEYS = [
  'boardingSubscriptions',
  'boardingPayments',
  'canteenSubscriptions',
  'canteenPayments',
  'transportSubscriptions',
  'transportPayments',
];

let serviceTablesCache: { at: number; ok: boolean } | null = null;

/** Vrai si la migration 004 a été exécutée (résultat gardé 1 minute). */
export async function serviceTablesAvailable(): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  if (serviceTablesCache && Date.now() - serviceTablesCache.at < 60000) return serviceTablesCache.ok;
  const { error } = await supabase.from('service_subscriptions').select('id').limit(1);
  serviceTablesCache = { at: Date.now(), ok: !error };
  return !error;
}

/**
 * Relit les tables et les présente sous la forme attendue par les écrans (mêmes clés que
 * l'ancien bloc) : aucun écran de lecture n'a besoin de changer. null si tables absentes.
 */
async function readServiceTables(schoolId: string): Promise<Record<string, any> | null> {
  if (!(await serviceTablesAvailable())) return null;
  const [subsRes, payRes] = await Promise.all([
    supabase
      .from('service_subscriptions')
      .select('student_id, service, monthly_rate, discount, details, student:students(full_name, grade, gender, matricule, guardian_name, guardian_phone, whatsapp_phone)')
      .eq('school_id', schoolId)
      .limit(20000),
    // Migration 014 : détail de chaque règlement. Sans elle, on relit les colonnes d'origine.
    supabase
      .from('service_month_payments')
      .select('student_id, service, month, paid_at, payment_date, amount, payment_method, receipt_number')
      .eq('school_id', schoolId)
      .limit(100000)
      .then(async (res) =>
        res.error
          ? supabase.from('service_month_payments').select('student_id, service, month, paid_at').eq('school_id', schoolId).limit(100000)
          : res
      ),
  ]);
  if (subsRes.error || payRes.error) return null;

  const boardingSubscriptions: any[] = [];
  const canteenSubscriptions: Record<string, any> = {};
  const transportSubscriptions: Record<string, any> = {};
  // Tarif + nom par (eleve, service), pour calculer le montant de chaque reglement du journal
  // des paiements sans avoir a rejoindre a nouveau la table des eleves.
  const rateMap = new Map<string, { rate: number; studentName: string; grade: string; gender: string; matricule: string; guardianName: string; phone: string }>();
  for (const s of (subsRes.data || []) as any[]) {
    const st = Array.isArray(s.student) ? s.student[0] : s.student;
    const d = (s.details && typeof s.details === 'object' ? s.details : {}) as Record<string, any>;
    const female = st?.gender === 'female';
    rateMap.set(`${s.student_id}__${s.service}`, {
      rate: s.monthly_rate || 0,
      studentName: st?.full_name || '',
      grade: st?.grade || '',
      gender: female ? 'F' : 'M',
      matricule: st?.matricule || '',
      guardianName: st?.guardian_name || '',
      phone: st?.whatsapp_phone || st?.guardian_phone || '',
    });
    if (s.service === 'internat') {
      boardingSubscriptions.push({
        studentId: s.student_id,
        studentName: st?.full_name || '',
        matricule: st?.matricule || '',
        className: st?.grade || '',
        gender: female ? 'F' : 'M',
        parentContact: d.parentContact || st?.whatsapp_phone || st?.guardian_phone || '',
        pavilion: d.pavilion || (female ? 'Pavillon B (Filles)' : 'Pavillon A (Garçons)'),
        roomNumber: d.roomNumber || '',
        monthlyRate: s.monthly_rate,
        paymentDate: d.paymentDate || '',
      });
    } else {
      const target = s.service === 'cantine' ? canteenSubscriptions : transportSubscriptions;
      target[s.student_id] = { ...d, rate: s.monthly_rate, discount: s.discount, studentName: st?.full_name || '' };
    }
  }

  const payments: Record<string, Record<string, Record<string, boolean>>> = { internat: {}, cantine: {}, transport: {} };
  // Journal des paiements : UNE ligne par reglement reel (eleve + service + mois), avec sa vraie
  // date (paid_at) et son vrai montant (tarif du mois concerne) — pour que le "Journal des
  // Paiements & Encaissements" puisse afficher "Novembre payé, 25 000 F, le 05/11/2026" au lieu
  // du cumul de tous les mois jamais réglés par cet élève pour ce service.
  const serviceMonthPaymentLog: Array<{
    studentId: string; service: string; month: string;
    /** Date SAISIE du règlement (AAAA-MM-JJ) ; vide si inconnue (mois coché avant la migration 014). */
    paidAt: string; amount: number;
    studentName: string; grade: string; gender: string; matricule: string;
    paymentMethod: string; receiptNumber: string; guardianName: string; phone: string;
  }> = [];
  for (const p of (payRes.data || []) as any[]) {
    const bucket = payments[p.service];
    if (!bucket) continue;
    (bucket[p.student_id] ||= {})[p.month] = true;
    const info = rateMap.get(`${p.student_id}__${p.service}`);
    serviceMonthPaymentLog.push({
      studentId: p.student_id,
      service: p.service,
      month: p.month,
      // Date saisie : colonne payment_date (migration 014) ; à défaut (base sans 014), la date
      // saisie était gardée dans paid_at à « T12:00:00 » pile — une heure d'insertion réelle n'est
      // jamais prise pour une date de règlement. Sans ce repli, toutes les dates saisies
      // « disparaissaient » sur les autres appareils.
      paidAt:
        typeof p.payment_date === 'string' && p.payment_date
          ? p.payment_date.slice(0, 10)
          : typeof p.paid_at === 'string' && /T12:00:00(\.0+)?(Z|\+00(:?00)?)?$/.test(p.paid_at)
          ? p.paid_at.slice(0, 10)
          : '',
      amount: p.amount != null ? Number(p.amount) : info?.rate || 0,
      studentName: info?.studentName || '',
      grade: info?.grade || '',
      gender: info?.gender || 'M',
      matricule: info?.matricule || '',
      paymentMethod: p.payment_method || '',
      receiptNumber: p.receipt_number || '',
      guardianName: info?.guardianName || '',
      phone: info?.phone || '',
    });
  }

  return {
    boardingSubscriptions,
    boardingPayments: payments.internat,
    canteenSubscriptions,
    canteenPayments: payments.cantine,
    transportSubscriptions,
    transportPayments: payments.transport,
    serviceMonthPaymentLog,
  };
}

export interface ServiceChange {
  service: ServiceKind;
  /** Identifiant, numéro de dossier ou matricule de l'élève. */
  studentKey: string;
  action: 'subscribe' | 'unsubscribe' | 'setMonth';
  monthlyRate?: number;
  discount?: number;
  details?: Record<string, unknown>;
  month?: string;
  paid?: boolean;
  /** Détail d'un règlement (mois coché) : date saisie, montant du mois, moyen de paiement. */
  paymentDate?: string;
  amount?: number;
  paymentMethod?: string;
  receiptNumber?: string;
}

export interface ServiceChangeResult {
  ok: boolean;
  /** true si la migration 004 n'est pas encore faite (l'ancien bloc reste utilisé). */
  legacy: boolean;
  applied: number;
  skipped: string[];
  /** true si l'envoi a été refusé par le garde-fou (retraits massifs). */
  refused?: boolean;
}

/**
 * Applique des changements LIGNE PAR LIGNE (un abonnement, un mois) : un poste ne peut plus
 * écraser les abonnements ou les mois enregistrés par un autre poste.
 */
export async function applyServiceChangesToSupabase(schoolSlug: string, changes: ServiceChange[]): Promise<ServiceChangeResult> {
  const result: ServiceChangeResult = { ok: true, legacy: false, applied: 0, skipped: [] };
  if (!isSupabaseConfigured || !Array.isArray(changes)) return { ...result, ok: false };
  if (!(await serviceTablesAvailable())) return { ...result, legacy: true };
  const schoolId = await getSchoolId(schoolSlug);
  if (!schoolId) return { ...result, ok: false };

  const valid = changes
    .filter((c) => c && ['internat', 'cantine', 'transport'].includes(c.service) && typeof c.studentKey === 'string' && c.studentKey)
    .slice(0, 500);
  if (valid.length === 0) return result;

  // GARDE-FOU : une action à l'écran ne retire jamais qu'UN élève d'un service à la fois.
  // Un envoi qui en retire plusieurs (ou décoche les mois de plusieurs élèves) vient forcément
  // d'un écran à la liste incomplète ou périmée : on refuse tout, rien n'est effacé.
  const removedStudents = new Set(
    valid.filter((c) => c.action === 'unsubscribe' || (c.action === 'setMonth' && !c.paid)).map((c) => `${c.service}:${c.studentKey}`)
  );
  if (removedStudents.size > 2) {
    console.error(`applyServiceChanges refusé : ${removedStudents.size} retraits en un seul envoi`, Array.from(removedStudents).slice(0, 10));
    return { ...result, ok: false, refused: true };
  }

  // Résolution des élèves (identifiant, numéro de dossier ou matricule) en une requête.
  const keys = Array.from(new Set(valid.map((c) => c.studentKey)));
  const uuids = keys.filter(isUUID);
  const others = keys.filter((k) => !isUUID(k));
  const found: any[] = [];
  if (uuids.length) {
    const { data } = await supabase.from('students').select('id, student_number, matricule').eq('school_id', schoolId).in('id', uuids);
    found.push(...(data || []));
  }
  if (others.length) {
    const { data: byNum } = await supabase.from('students').select('id, student_number, matricule').eq('school_id', schoolId).in('student_number', others);
    const { data: byMat } = await supabase.from('students').select('id, student_number, matricule').eq('school_id', schoolId).in('matricule', others);
    found.push(...(byNum || []), ...(byMat || []));
  }
  const resolve = (key: string): string | undefined =>
    (found.find((s) => s.id === key) || found.find((s) => s.student_number === key) || found.find((s) => s.matricule && s.matricule === key))?.id;

  for (const c of valid) {
    const studentId = resolve(c.studentKey);
    if (!studentId) {
      result.skipped.push(c.studentKey);
      continue;
    }
    const base = { school_id: schoolId, student_id: studentId, service: c.service };
    let error: any = null;
    if (c.action === 'subscribe') {
      ({ error } = await supabase.from('service_subscriptions').upsert(
        {
          ...base,
          monthly_rate: Math.max(0, Math.round(Number(c.monthlyRate) || 0)),
          discount: Math.max(0, Math.round(Number(c.discount) || 0)),
          details: c.details && typeof c.details === 'object' ? c.details : {},
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'school_id,student_id,service' }
      ));
    } else if (c.action === 'unsubscribe') {
      ({ error } = await supabase.from('service_month_payments').delete().match(base));
      if (!error) ({ error } = await supabase.from('service_subscriptions').delete().match(base));
    } else if (c.action === 'setMonth' && c.month && SERVICE_MONTHS.includes(c.month)) {
      if (c.paid) {
        // Le mois reçoit la date SAISIE pour ce règlement (et non l'heure d'insertion) ainsi que
        // son montant, son moyen de paiement et son numéro de reçu (migration 014).
        // Date valide uniquement (AAAA-MM-JJ) : un texte quelconque ferait échouer tout l'enregistrement.
        const payDate = /^\d{4}-\d{2}-\d{2}$/.test(String(c.paymentDate || '')) ? String(c.paymentDate) : '';
        const detail = {
          payment_date: payDate || null,
          amount: c.amount != null ? safeMoney(c.amount) : null,
          payment_method: c.paymentMethod ? String(c.paymentMethod).slice(0, 60) : null,
          receipt_number: c.receiptNumber ? String(c.receiptNumber).slice(0, 60) : null,
          paid_at: payDate ? `${payDate}T12:00:00` : new Date().toISOString(),
        };
        const row = { ...base, month: c.month, ...detail };
        ({ error } = await supabase
          .from('service_month_payments')
          .upsert(row, { onConflict: 'school_id,student_id,service,month' }));
        // Base encore sans la migration 014 : on enregistre le mois sans son détail.
        if (error && /payment_date|payment_method|receipt_number|amount/i.test(error.message || '')) {
          ({ error } = await supabase
            .from('service_month_payments')
            .upsert({ ...base, month: c.month, paid_at: detail.paid_at }, { onConflict: 'school_id,student_id,service,month' }));
        }
      } else {
        ({ error } = await supabase.from('service_month_payments').delete().match({ ...base, month: c.month }));
      }
    } else {
      result.skipped.push(c.studentKey);
      continue;
    }
    if (error) {
      console.warn('applyServiceChangesToSupabase:', error.message);
      result.ok = false;
    } else {
      result.applied += 1;
    }
  }
  return result;
}

// ─── CORBEILLE ET JOURNAL (migration 007) ─────────────────────────────────

export interface JournalEntry {
  id: number;
  at: string;
  op: 'INSERT' | 'UPDATE' | 'DELETE';
  table: 'students' | 'invoices' | 'service_subscriptions' | 'service_month_payments';
  rowId: string | null;
  studentId: string | null;
  /** Nom et numéro actuels de l'élève (ou ceux de la fiche supprimée). */
  studentName: string;
  studentNumber: string;
  oldRow: Record<string, any> | null;
  newRow: Record<string, any> | null;
  /** Nom du membre du personnel (ou son rôle), jamais son code d'accès. */
  actor: string;
  restoredAt: string | null;
  restoredBy: string | null;
}

export interface JournalPage {
  available: boolean;
  entries: JournalEntry[];
}

const ROLE_LABELS: Record<string, string> = {
  fondateur: 'Fondateur',
  directeur: 'Directeur',
  comptable: 'Comptable',
  secretaire: 'Secrétaire',
  assistant_direction: 'Assistant(e) de direction',
  enseignant: 'Enseignant(e)',
  educateur: 'Éducateur',
  parent: 'Parent',
  base: 'Base de données (script)',
};

/**
 * Lit le journal de l'école. `kind` = 'trash' (suppressions), 'changes' (modifications) ou
 * 'all'. Les lignes techniques sont regroupées côté écran.
 */
export async function getJournalFromSupabase(schoolSlug: string, kind: 'trash' | 'changes' | 'all' = 'trash', limit = 400): Promise<JournalPage> {
  const empty: JournalPage = { available: false, entries: [] };
  if (!isSupabaseConfigured) return empty;
  try {
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return empty;
    let q = supabase
      .from('data_journal')
      .select('id, at, op, table_name, row_id, student_id, old_row, new_row, actor, restored_at, restored_by')
      .eq('school_id', schoolId)
      .order('at', { ascending: false })
      .limit(Math.min(Math.max(limit, 1), 1000));
    if (kind === 'trash') q = q.eq('op', 'DELETE');
    else if (kind === 'changes') q = q.in('op', ['UPDATE', 'INSERT']);
    const { data, error } = await q;
    if (error) return empty;
    const rows = (data || []) as any[];

    // Noms des élèves actuels, et noms des membres du personnel (pour « qui »).
    const studentIds = Array.from(new Set(rows.map((r) => r.student_id).filter(Boolean)));
    const names = new Map<string, { name: string; number: string }>();
    if (studentIds.length) {
      const { data: st } = await supabase.from('students').select('id, full_name, student_number').in('id', studentIds.slice(0, 1000));
      (st || []).forEach((s: any) => names.set(s.id, { name: s.full_name || '', number: s.student_number || '' }));
    }
    // Élèves supprimés : leur nom vient de la fiche gardée dans le journal.
    rows.forEach((r) => {
      if (r.table_name === 'students' && r.student_id && !names.has(r.student_id)) {
        const row = r.old_row || r.new_row || {};
        names.set(r.student_id, { name: row.full_name || '', number: row.student_number || '' });
      }
    });
    const missing = studentIds.filter((id) => !names.has(id));
    if (missing.length) {
      const { data: gone } = await supabase
        .from('data_journal')
        .select('student_id, old_row')
        .eq('school_id', schoolId)
        .eq('table_name', 'students')
        .eq('op', 'DELETE')
        .in('student_id', missing.slice(0, 500));
      (gone || []).forEach((g: any) => {
        if (!names.has(g.student_id)) names.set(g.student_id, { name: g.old_row?.full_name || '', number: g.old_row?.student_number || '' });
      });
    }

    const staffIds = Array.from(
      new Set(rows.map((r) => String(r.actor || '').split('|')[1]).filter(Boolean))
    );
    const staffNames = new Map<string, string>();
    if (staffIds.length) {
      const { data: staff } = await supabase.from('staff_users').select('id, full_name').in('id', staffIds.slice(0, 200));
      (staff || []).forEach((s: any) => staffNames.set(String(s.id), s.full_name || ''));
    }
    const actorName = (raw: string | null): string => {
      const [role, staffId] = String(raw || 'base').split('|');
      const person = staffId ? staffNames.get(staffId) : '';
      const roleName = ROLE_LABELS[role] || role || 'Inconnu';
      return person ? `${person} (${roleName})` : roleName;
    };

    return {
      available: true,
      entries: rows.map((r) => {
        const who = r.student_id ? names.get(r.student_id) : undefined;
        return {
          id: Number(r.id),
          at: r.at,
          op: r.op,
          table: r.table_name,
          rowId: r.row_id,
          studentId: r.student_id,
          studentName: who?.name || '',
          studentNumber: who?.number || '',
          oldRow: r.old_row,
          newRow: r.new_row,
          actor: actorName(r.actor),
          restoredAt: r.restored_at,
          restoredBy: r.restored_by ? actorName(r.restored_by) : null,
        } as JournalEntry;
      }),
    };
  } catch (e) {
    return empty;
  }
}

/** Restaure une suppression (avec ce qui a été supprimé en même temps) ou annule une modification. */
export async function restoreJournalInSupabase(
  schoolSlug: string,
  entryId: number,
  actor: string
): Promise<{ ok: boolean; restored?: number; message: string }> {
  if (!isSupabaseConfigured || !Number.isFinite(entryId)) return { ok: false, message: 'Requête invalide.' };
  try {
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return { ok: false, message: 'Établissement introuvable.' };
    const { data, error } = await supabase.rpc('restore_journal', { p_school: schoolId, p_id: entryId, p_actor: actor });
    if (error) return { ok: false, message: `La base a refusé la restauration : ${error.message}` };
    const res = (data || {}) as any;
    return { ok: Boolean(res.ok), restored: Number(res.restored) || 0, message: String(res.message || '') };
  } catch (e: any) {
    return { ok: false, message: 'Erreur de connexion avec la base.' };
  }
}

/**
 * SUPPRESSION DÉFINITIVE depuis la corbeille : efface du journal une suppression (avec ce qui a été
 * supprimé en même temps, selon les mêmes règles que restore_journal), ou toute la corbeille
 * (entryId = 'all'). Ensuite, plus aucune restauration n'est possible.
 */
export async function purgeJournalInSupabase(
  schoolSlug: string,
  entryId: number | 'all'
): Promise<{ ok: boolean; removed: number; message: string }> {
  if (!isSupabaseConfigured) return { ok: false, removed: 0, message: 'Base non configurée.' };
  try {
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return { ok: false, removed: 0, message: 'Établissement introuvable.' };

    let ids: number[] = [];
    if (entryId === 'all') {
      const { data, error } = await supabase
        .from('data_journal')
        .select('id')
        .eq('school_id', schoolId)
        .eq('op', 'DELETE')
        .is('restored_at', null)
        .limit(5000);
      if (error) return { ok: false, removed: 0, message: 'Lecture de la corbeille impossible.' };
      ids = (data || []).map((r: any) => Number(r.id));
    } else {
      if (!Number.isFinite(entryId)) return { ok: false, removed: 0, message: 'Requête invalide.' };
      const { data: e, error } = await supabase
        .from('data_journal')
        .select('id, at, op, table_name, student_id, old_row, restored_at')
        .eq('school_id', schoolId)
        .eq('id', entryId)
        .maybeSingle();
      if (error || !e) return { ok: false, removed: 0, message: 'Élément introuvable.' };
      if (e.op !== 'DELETE') return { ok: false, removed: 0, message: 'Seuls les éléments de la corbeille peuvent être supprimés définitivement.' };
      if (e.restored_at) return { ok: false, removed: 0, message: 'Cet élément a déjà été restauré.' };
      ids = [Number(e.id)];
      if (e.student_id && (e.table_name === 'students' || e.table_name === 'service_subscriptions')) {
        const t = new Date(e.at).getTime();
        const { data: near } = await supabase
          .from('data_journal')
          .select('id, table_name, old_row')
          .eq('school_id', schoolId)
          .eq('op', 'DELETE')
          .is('restored_at', null)
          .eq('student_id', e.student_id)
          .gte('at', new Date(t - 15 * 60 * 1000).toISOString())
          .lte('at', new Date(t + 15 * 60 * 1000).toISOString());
        const svc = String(e.old_row?.service || '');
        (near || []).forEach((o: any) => {
          const same =
            e.table_name === 'students' ||
            ((o.table_name === 'service_subscriptions' || o.table_name === 'service_month_payments') && o.old_row?.service === svc) ||
            (o.table_name === 'invoices' && svc && String(o.old_row?.fee_type || '').toLowerCase().includes(svc.toLowerCase()));
          if (same && !ids.includes(Number(o.id))) ids.push(Number(o.id));
        });
      }
    }
    if (ids.length === 0) return { ok: true, removed: 0, message: 'La corbeille est déjà vide.' };

    let removed = 0;
    for (let i = 0; i < ids.length; i += 500) {
      const chunk = ids.slice(i, i + 500);
      const { error } = await supabase.from('data_journal').delete().eq('school_id', schoolId).in('id', chunk);
      if (error) return { ok: false, removed, message: `La base a refusé la suppression : ${error.message}` };
      removed += chunk.length;
    }
    return { ok: true, removed, message: `${removed} élément(s) supprimé(s) définitivement.` };
  } catch (e) {
    return { ok: false, removed: 0, message: 'Erreur de connexion avec la base.' };
  }
}

/** Élèves restaurés depuis la corbeille ces 30 derniers jours (pour les retirer des listes noires locales). */
export async function getRestoredStudentIds(schoolSlug: string): Promise<string[]> {
  if (!isSupabaseConfigured) return [];
  try {
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return [];
    const since = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
    const { data, error } = await supabase
      .from('data_journal')
      .select('student_id')
      .eq('school_id', schoolId)
      .eq('table_name', 'students')
      .eq('op', 'DELETE')
      .gte('restored_at', since)
      .limit(1000);
    if (error) return [];
    return Array.from(new Set((data || []).map((r: any) => r.student_id).filter(Boolean)));
  } catch (e) {
    return [];
  }
}

/** Compteur de version de l'école (augmente à chaque modification, migration 004). */
export async function getSchoolDataVersion(schoolSlug: string): Promise<number | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return null;
    const { data, error } = await supabase.from('school_data_versions').select('version').eq('school_id', schoolId).maybeSingle();
    if (error || !data) return null;
    return Number(data.version);
  } catch (e) {
    return null;
  }
}

/**
 * Sauvegarde/récupère les Notes Diverses de tous les collaborateurs d'une école dans Supabase
 * (même mécanisme que saveServicesDataToSupabase). Chaque note porte son authorCode ; le
 * cloisonnement par collaborateur reste appliqué côté client au moment de l'affichage — ce
 * blob partagé sert uniquement de support de synchronisation multi-appareils.
 */
export async function saveDiverseNotesToSupabase(schoolSlug: string, notes: any[]): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  try {
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return false;

    const payload = {
      school_id: schoolId,
      role_id: 'system_diverse_notes',
      role_title: 'Diverse Notes Sync',
      full_name: 'SYSTEM DIVERSE NOTES SYNC',
      auth_code: 'SYS-NOTES-DATA',
      department: JSON.stringify(notes || []),
      is_active: true,
    };

    const { data: existing } = await supabase
      .from('staff_users')
      .select('id')
      .eq('school_id', schoolId)
      .eq('role_id', 'system_diverse_notes')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing?.id) {
      await supabase.from('staff_users').update({ department: payload.department }).eq('id', existing.id);
    } else {
      await supabase.from('staff_users').insert(payload);
    }
    return true;
  } catch (err) {
    console.warn('saveDiverseNotesToSupabase catch:', err);
    return false;
  }
}

export async function getDiverseNotesFromSupabase(schoolSlug: string): Promise<any[] | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return null;

    const { data, error } = await supabase
      .from('staff_users')
      .select('department')
      .eq('school_id', schoolId)
      .eq('role_id', 'system_diverse_notes')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    // null = lecture impossible (l'appelant ne doit alors rien écraser) ; [] = aucune note.
    if (error) return null;
    if (data?.department) return JSON.parse(data.department);
    return [];
  } catch (err) {
    console.warn('getDiverseNotesFromSupabase catch:', err);
    return null;
  }
}

/**
 * Sauvegarde/récupère les messages envoyés par les parents à la Direction dans Supabase.
 * Visibilité restreinte côté route (proxy.ts) et navigation (sidebar) au fondateur, directeur,
 * secrétaire et assistant de direction — jamais aux enseignants.
 */
export async function saveParentMessagesToSupabase(schoolSlug: string, messages: any[]): Promise<boolean> {
  if (!isSupabaseConfigured) return false;
  try {
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return false;

    const payload = {
      school_id: schoolId,
      role_id: 'system_parent_messages',
      role_title: 'Parent Messages Sync',
      full_name: 'SYSTEM PARENT MESSAGES SYNC',
      auth_code: 'SYS-MSG-DATA',
      department: JSON.stringify(messages || []),
      is_active: true,
    };

    const { data: existing } = await supabase
      .from('staff_users')
      .select('id')
      .eq('school_id', schoolId)
      .eq('role_id', 'system_parent_messages')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing?.id) {
      await supabase.from('staff_users').update({ department: payload.department }).eq('id', existing.id);
    } else {
      await supabase.from('staff_users').insert(payload);
    }
    return true;
  } catch (err) {
    console.warn('saveParentMessagesToSupabase catch:', err);
    return false;
  }
}

export async function getParentMessagesFromSupabase(schoolSlug: string): Promise<any[] | null> {
  if (!isSupabaseConfigured) return null;
  try {
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return null;

    const { data, error } = await supabase
      .from('staff_users')
      .select('department')
      .eq('school_id', schoolId)
      .eq('role_id', 'system_parent_messages')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    // null = lecture impossible (l'appelant ne doit alors rien écraser) ; [] = aucun message.
    if (error) return null;
    if (data?.department) return JSON.parse(data.department);
    return [];
  } catch (err) {
    console.warn('getParentMessagesFromSupabase catch:', err);
    return null;
  }
}

/**
 * Met à jour UNIQUEMENT les coordonnées (nom, email, téléphone, photo) du membre du personnel
 * identifié par son code — jamais son rôle, son code ni son statut. Utilisé quand un membre
 * non-administrateur met à jour sa propre fiche à la connexion.
 */
export async function updateStaffContactInSupabase(
  schoolSlug: string,
  authCode: string,
  contact: { fullName?: string; email?: string; phone?: string; avatarUrl?: string }
): Promise<boolean> {
  if (!isSupabaseConfigured || !authCode) return false;
  try {
    const schoolId = await getSchoolId(schoolSlug);
    if (!schoolId) return false;

    const update: Record<string, any> = {};
    if (contact.fullName) update.full_name = contact.fullName;
    if (contact.email !== undefined) update.email = contact.email;
    if (contact.phone !== undefined) update.phone = contact.phone;
    if (contact.avatarUrl) update.avatar_url = contact.avatarUrl;
    if (Object.keys(update).length === 0) return true;

    const { error } = await supabase
      .from('staff_users')
      .update(update)
      .eq('school_id', schoolId)
      .eq('auth_code', authCode)
      .not('role_id', 'like', 'system_%');
    return !error;
  } catch (err) {
    console.warn('updateStaffContactInSupabase catch:', err);
    return false;
  }
}

/* ==========================================================================
   ESPACE PLATEFORME (propriétaire de SchoolFlow) : abonnements & paiements
   Les infos d'abonnement sont gardées dans des fiches staff_users « système »
   (même procédé que le cachet et les services : aucune colonne dédiée).
   ========================================================================== */

export interface PaymentEvent {
  at: string; // ISO
  amount: number;
  plan: string;
  method: string; // wave | orange | card | code | autre
  phone?: string;
  kind: 'inscription' | 'renouvellement';
  status: 'confirme' | 'en_attente';
  note?: string;
}

export interface SignupInfo {
  studentTier?: string;
  paymentMethod?: string;
  paymentPhone?: string;
  activationCodeGiven?: boolean;
  signedUpAt?: string;
  /** Politique de confidentialité acceptée à l'inscription (version, date, adresse IP). */
  privacyVersion?: string;
  privacyAcceptedAt?: string;
  privacyAcceptedFrom?: string;
  promoCode?: string;
  promoPercent?: number;
  goldenCard?: boolean;
}

async function readSystemRow(schoolId: string, roleId: string): Promise<{ id: string; data: any } | null> {
  const { data } = await supabase
    .from('staff_users')
    .select('id, department')
    .eq('school_id', schoolId)
    .eq('role_id', roleId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data?.id) return null;
  let parsed: any = null;
  try {
    parsed = data.department ? JSON.parse(data.department) : null;
  } catch (e) {}
  return { id: data.id, data: parsed };
}

async function writeSystemRow(schoolId: string, roleId: string, title: string, authCode: string, payload: any): Promise<boolean> {
  const existing = await readSystemRow(schoolId, roleId);
  if (existing) {
    const { error } = await supabase.from('staff_users').update({ department: JSON.stringify(payload) }).eq('id', existing.id);
    return !error;
  }
  const { error } = await supabase.from('staff_users').insert({
    school_id: schoolId,
    role_id: roleId,
    role_title: title,
    full_name: title.toUpperCase(),
    auth_code: authCode,
    is_active: true,
    department: JSON.stringify(payload),
  });
  return !error;
}

/** Enregistre la tranche d'effectif et le moyen de règlement choisis à l'inscription. */
export async function saveSignupInfo(slug: string, info: SignupInfo): Promise<boolean> {
  if (!isSupabaseConfigured || !slug) return false;
  try {
    const schoolId = await getSchoolId(slug);
    if (!schoolId) return false;
    const current = (await readSystemRow(schoolId, 'system_signup_info'))?.data || {};
    return await writeSystemRow(schoolId, 'system_signup_info', 'Inscription Abonnement (Système)', 'SYS-SIGNUP-INFO', { ...current, ...info });
  } catch (e) {
    console.error('Erreur saveSignupInfo:', e);
    return false;
  }
}

/** Ajoute un paiement d'abonnement au journal de l'école (visible dans l'espace plateforme). */
export async function recordSchoolPayment(slug: string, event: PaymentEvent): Promise<boolean> {
  if (!isSupabaseConfigured || !slug) return false;
  try {
    const schoolId = await getSchoolId(slug);
    if (!schoolId) return false;
    const current = (await readSystemRow(schoolId, 'system_payments'))?.data;
    const events: PaymentEvent[] = Array.isArray(current?.events) ? current.events : [];
    events.push(event);
    return await writeSystemRow(schoolId, 'system_payments', 'Paiements Abonnement (Système)', 'SYS-PAYMENTS', { events });
  } catch (e) {
    console.error('Erreur recordSchoolPayment:', e);
    return false;
  }
}

export interface PlatformSchoolRow {
  id: string;
  slug: string;
  name: string;
  shortName: string;
  city: string;
  phone: string;
  email: string;
  directorName: string;
  founderName: string;
  status: string;
  plan: string;
  planPrice: number;
  createdAt: string;
  endDate: string | null;
  daysRemaining: number | null;
  isExpired: boolean;
  academicYear: string;
  studentTier: string | null;
  studentCount: number;
  staffCount: number;
  lastActivityAt: string | null;
  services: { boarding: number; canteen: number; transport: number };
  signup: SignupInfo | null;
  payments: PaymentEvent[];
  totalPaid: number;
  access: AccessControl;
  /** Codes d'accès des responsables (Fondateur, DGA, Directeur, Comptable) — visibles par la plateforme seulement. */
  leaders: { roleId: string; fullName: string; matricule: string; authCode: string }[];
}

function countOf(v: any): number {
  if (Array.isArray(v)) return v.length;
  if (v && typeof v === 'object') return Object.keys(v).length;
  return 0;
}

/** Vue d'ensemble de toutes les écoles abonnées (réservée à l'espace plateforme). */
export async function getPlatformOverview(): Promise<{ schools: PlatformSchoolRow[]; serviceRevenue: ServiceRevenueMap }> {
  if (!isSupabaseConfigured) return { schools: [], serviceRevenue: {} };
  const { data: schools, error } = await supabase.from('schools').select('*').order('created_at', { ascending: false });
  if (error || !schools) return { schools: [], serviceRevenue: {} };

  const serviceRevenue = await readServiceRevenue();
  const rows = await Promise.all(
    schools.map(async (s: any): Promise<PlatformSchoolRow> => {
      const safe = async <T,>(fn: () => PromiseLike<T>, fallback: T): Promise<T> => {
        try {
          return await fn();
        } catch (e) {
          return fallback;
        }
      };
      const [studentsRes, staffRes, kvRes, sub, signupRow, payRow, services, accessSys, leadersRes] = await Promise.all([
        safe(() => supabase.from('students').select('id', { count: 'exact', head: true }).eq('school_id', s.id), { count: 0 } as any),
        safe(
          () => supabase.from('staff_users').select('id', { count: 'exact', head: true }).eq('school_id', s.id).not('role_id', 'like', 'system_%').neq('role_id', 'school_stamp'),
          { count: 0 } as any
        ),
        safe(
          () => supabase.from('school_kv').select('updated_at').eq('school_id', s.id).order('updated_at', { ascending: false }).limit(1).maybeSingle(),
          { data: null } as any
        ),
        safe(() => getSchoolSubscriptionInfo(s.slug), null),
        safe(() => readSystemRow(s.id, 'system_signup_info'), null),
        safe(() => readSystemRow(s.id, 'system_payments'), null),
        safe(() => getServicesDataFromSupabase(s.slug), null),
        safe(() => readSystemRow(s.id, 'system_access_control'), null),
        safe(
          () => supabase.from('staff_users').select('full_name, role_id, auth_code, matricule').eq('school_id', s.id).in('role_id', ['fondateur', 'fondateur_adjoint', 'directeur', 'comptable']),
          { data: null } as any
        ),
      ]);
      const roleOrder = ['fondateur', 'fondateur_adjoint', 'directeur', 'comptable'];
      const leaders = (((leadersRes as any)?.data as any[]) || [])
        .map((d) => ({ roleId: String(d.role_id), fullName: d.full_name || '', matricule: String(d.matricule || '').trim(), authCode: String(d.auth_code || '') }))
        .sort((a, b) => roleOrder.indexOf(a.roleId) - roleOrder.indexOf(b.roleId));

      const payments: PaymentEvent[] = Array.isArray(payRow?.data?.events) ? payRow!.data.events : [];
      const totalPaid = payments.filter((p) => p.status === 'confirme').reduce((sum, p) => sum + (Number(p.amount) || 0), 0);
      const lastKv = (kvRes as any)?.data?.updated_at || null;
      const lastActivity = [lastKv, s.updated_at].filter(Boolean).sort().pop() || null;
      const signup = (signupRow?.data as SignupInfo) || null;
      const accessRow: AccessControl = { ...DEFAULT_ACCESS, ...((accessSys as any)?.data || {}), blocked: s.status === 'suspended' };
      if (s.slug === 'epc-manoi') accessRow.unlimited = true; // École pilote : carte dorée à vie

      return {
        id: s.id,
        slug: s.slug,
        name: s.name,
        shortName: s.short_name || '',
        city: s.city || '',
        phone: s.phone || '',
        email: s.email || '',
        directorName: s.director_name || '',
        founderName: s.founder_name || '',
        status: s.status || 'active',
        plan: s.subscription_plan || 'annuel',
        planPrice: Number(s.subscription_price) || 0,
        createdAt: s.created_at,
        endDate: (sub as any)?.endDate || null,
        daysRemaining: typeof (sub as any)?.daysRemaining === 'number' ? (sub as any).daysRemaining : null,
        isExpired: !!(sub as any)?.isExpired,
        academicYear: s.academic_year || '',
        studentTier: signup?.studentTier || null,
        studentCount: Number((studentsRes as any)?.count) || 0,
        staffCount: Number((staffRes as any)?.count) || 0,
        lastActivityAt: lastActivity,
        services: {
          boarding: countOf((services as any)?.boardingSubscriptions),
          canteen: countOf((services as any)?.canteenSubscriptions),
          transport: countOf((services as any)?.transportSubscriptions),
        },
        signup,
        payments,
        totalPaid,
        access: accessRow,
        leaders,
      };
    })
  );
  return { schools: rows, serviceRevenue };
}

/* ---------- Contrôle d'accès par la plateforme : blocage, accès illimité, code promo ---------- */

export interface PromoInfo {
  code: string;
  percent: number; // 1 à 100
  note?: string;
  expiresAt?: string; // ISO, facultatif
}

export interface AccessControl {
  blocked: boolean;
  blockMessage: string;
  unlimited: boolean;
  promo: PromoInfo | null;
  /** Carte dorée à durée limitée : accès offert jusqu'à cette date (ISO). */
  goldUntil?: string | null;
  /** Carte dorée utilisée à l'inscription : seule cette date compte (pas de forfait payé). */
  goldOnly?: boolean;
  /** Bannissement : l'école sera supprimée à cette date (ISO). */
  deleteAt?: string | null;
}

export const DEFAULT_ACCESS: AccessControl = { blocked: false, blockMessage: '', unlimited: false, promo: null, goldUntil: null, goldOnly: false, deleteAt: null };
export const DEFAULT_BLOCK_MESSAGE = 'L’accès de votre établissement a été suspendu par SchoolFlow Africa. Veuillez contacter le support.';
export const SUPPORT_PHONE = '01 70 36 36 56';

/** Supprime définitivement une école (toutes ses données partent en cascade). Jamais l'école pilote. */
export async function deleteSchoolCompletely(slug: string): Promise<boolean> {
  const clean = slug === 'college-excellence' ? 'epc-manoi' : slug;
  if (!isSupabaseConfigured || !clean || clean === 'epc-manoi') return false;
  try {
    const schoolId = await getSchoolId(clean);
    if (!schoolId) return true;
    const { error } = await supabase.from('schools').delete().eq('id', schoolId);
    return !error;
  } catch (e) {
    console.error('Erreur deleteSchoolCompletely:', e);
    return false;
  }
}

/* ---------- Cartes d'accès dorées & codes promo (globaux, créés par la plateforme) ---------- */

export interface GoldenCard {
  code: string; // 12 chiffres
  months: number | null; // null = illimité
  label?: string;
  createdAt: string;
  usedBy?: string; // slug
  usedAt?: string;
}
export interface PromoCode {
  code: string;
  percent: number;
  expiresAt?: string;
  uses: { slug: string; at: string }[];
}
export interface PlatformCodes {
  cards: GoldenCard[];
  promos: PromoCode[];
}

const CODES_ROLE = 'system_platform_codes';

export async function readPlatformCodes(): Promise<PlatformCodes> {
  try {
    const id = await getSchoolId('epc-manoi');
    if (!id) return { cards: [], promos: [] };
    const d = (await readSystemRow(id, CODES_ROLE))?.data;
    return { cards: Array.isArray(d?.cards) ? d.cards : [], promos: Array.isArray(d?.promos) ? d.promos : [] };
  } catch (e) {
    return { cards: [], promos: [] };
  }
}

export async function writePlatformCodes(codes: PlatformCodes): Promise<boolean> {
  try {
    const id = await getSchoolId('epc-manoi');
    if (!id) return false;
    return await writeSystemRow(id, CODES_ROLE, 'Codes Plateforme (Système)', 'SYS-PLATFORM-CODES', codes);
  } catch (e) {
    return false;
  }
}

export function generateGoldenCode(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => String(b % 10)).join('');
}

/** Valide une carte dorée sans la consommer (null si inconnue ou déjà utilisée). */
export async function findUnusedGoldenCard(code: string): Promise<GoldenCard | null> {
  const clean = String(code || '').replace(/\D/g, '');
  if (clean.length < 12) return null;
  const { cards } = await readPlatformCodes();
  return cards.find((c) => c.code === clean && !c.usedBy) || null;
}

export async function consumeGoldenCard(code: string, slug: string): Promise<boolean> {
  const codes = await readPlatformCodes();
  const card = codes.cards.find((c) => c.code === code && !c.usedBy);
  if (!card) return false;
  card.usedBy = slug;
  card.usedAt = new Date().toISOString();
  return writePlatformCodes(codes);
}

/** Code promo valide (non expiré), sinon null. */
export async function findPromoCode(code: string): Promise<PromoCode | null> {
  const clean = String(code || '').trim().toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  if (!clean) return null;
  const { promos } = await readPlatformCodes();
  const p = promos.find((x) => x.code === clean);
  if (!p) return null;
  if (p.expiresAt && new Date(p.expiresAt).getTime() < Date.now()) return null;
  return p;
}

export async function recordPromoUse(code: string, slug: string): Promise<void> {
  const codes = await readPlatformCodes();
  const p = codes.promos.find((x) => x.code === code);
  if (!p) return;
  p.uses = [...(p.uses || []), { slug, at: new Date().toISOString() }];
  await writePlatformCodes(codes);
}

/** Lit l'état d'accès d'une école (jamais bloquée : l'école pilote epc-manoi). */
export async function getAccessControl(slug: string): Promise<AccessControl> {
  const clean = slug === 'college-excellence' ? 'epc-manoi' : slug;
  if (!isSupabaseConfigured || !clean || clean === 'epc-manoi') return { ...DEFAULT_ACCESS };
  try {
    const { data: school } = await supabase.from('schools').select('id, status').eq('slug', clean).maybeSingle();
    if (!school?.id) return { ...DEFAULT_ACCESS };
    const row = (await readSystemRow(school.id, 'system_access_control'))?.data || {};
    return { ...DEFAULT_ACCESS, ...row, blocked: school.status === 'suspended' };
  } catch (e) {
    return { ...DEFAULT_ACCESS };
  }
}

/** Modifie l'état d'accès. Le blocage passe aussi par schools.status = 'suspended' (refus à la connexion). */
export async function setAccessControl(slug: string, patch: Partial<AccessControl>): Promise<{ success: boolean; access?: AccessControl }> {
  const clean = slug === 'college-excellence' ? 'epc-manoi' : slug;
  if (!isSupabaseConfigured || !clean || clean === 'epc-manoi') return { success: false };
  try {
    const schoolId = await getSchoolId(clean);
    if (!schoolId) return { success: false };
    const current = (await readSystemRow(schoolId, 'system_access_control'))?.data || {};
    const next: AccessControl = { ...DEFAULT_ACCESS, ...current, ...patch };
    if (typeof patch.blocked === 'boolean') {
      const { error } = await supabase.from('schools').update({ status: patch.blocked ? 'suspended' : 'active', updated_at: new Date().toISOString() }).eq('id', schoolId);
      if (error) return { success: false };
    }
    const { blocked, ...persist } = next;
    const ok = await writeSystemRow(schoolId, 'system_access_control', 'Contrôle Accès (Système)', 'SYS-ACCESS', persist);
    return ok ? { success: true, access: { ...next, blocked: typeof patch.blocked === 'boolean' ? patch.blocked : blocked } } : { success: false };
  } catch (e) {
    console.error('Erreur setAccessControl:', e);
    return { success: false };
  }
}

/* ---------- Encaissements des services (internat / cantine / transport) par école et par mois ---------- */

export type ServiceRevenueMap = Record<string, Record<string, { internat: number; cantine: number; transport: number }>>;

async function readServiceRevenue(): Promise<ServiceRevenueMap> {
  const out: ServiceRevenueMap = {};
  try {
    if (!(await serviceTablesAvailable())) return out;
    const res = await supabase.from('service_month_payments').select('school_id, service, amount, paid_at, payment_date').limit(200000);
    if (res.error || !res.data) return out;
    for (const p of res.data as any[]) {
      const amount = Number(p.amount);
      if (!amount || amount < 0) continue;
      const raw = (typeof p.payment_date === 'string' && p.payment_date) || (typeof p.paid_at === 'string' && p.paid_at) || '';
      const ym = raw.slice(0, 7);
      if (!/^\d{4}-\d{2}$/.test(ym)) continue;
      const svc = p.service === 'internat' ? 'internat' : p.service === 'cantine' ? 'cantine' : p.service === 'transport' ? 'transport' : null;
      if (!svc) continue;
      const bySchool = (out[p.school_id] ||= {});
      const cell = (bySchool[ym] ||= { internat: 0, cantine: 0, transport: 0 });
      cell[svc] += amount;
    }
  } catch (e) {}
  return out;
}

// ─── Code d'accès du propriétaire de la plateforme (modifiable depuis son tableau de bord) ───
const OWNER_ROLE = 'system_platform_owner';
export type PlatformOwnerSecret = { salt: string; hash: string; updatedAt: string };

export async function readPlatformOwnerSecret(): Promise<PlatformOwnerSecret | null> {
  try {
    const id = await getSchoolId('epc-manoi');
    if (!id) return null;
    const d = (await readSystemRow(id, OWNER_ROLE))?.data;
    return d?.salt && d?.hash ? { salt: String(d.salt), hash: String(d.hash), updatedAt: String(d.updatedAt || '') } : null;
  } catch (e) {
    return null;
  }
}

export async function writePlatformOwnerSecret(secret: PlatformOwnerSecret): Promise<boolean> {
  try {
    const id = await getSchoolId('epc-manoi');
    if (!id) return false;
    return await writeSystemRow(id, OWNER_ROLE, 'Code propriétaire plateforme (Système)', 'SYS-PLATFORM-OWNER', secret);
  } catch (e) {
    return false;
  }
}