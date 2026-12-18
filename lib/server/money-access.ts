import { effectivePages, STUDENT_WRITE_ROLES } from '@/lib/auth/roles';
import { getPageOverrides } from '@/lib/server/page-access';

/** Pages dont l'accès donne droit de voir les montants (reçus, versements, soldes). */
const MONEY_PAGES = ['dashboard', 'inscriptions', 'versements', 'rapports', 'reductions', 'depenses', 'salaires', 'cantine', 'transport', 'internat'];

/**
 * Le poste peut-il voir les montants payés par les familles ? Un enseignant, un éducateur ou un
 * poste sans page financière n'a aucune raison de recevoir les reçus ni les soldes des élèves.
 */
export async function sessionCanSeeMoney(session: { roleId: string; staffId?: string | null }, slug: string): Promise<boolean> {
  if (STUDENT_WRITE_ROLES.includes(session.roleId)) return true;
  try {
    const pages = effectivePages(session.roleId, await getPageOverrides(slug), session.staffId);
    return pages.some((p) => MONEY_PAGES.includes(p));
  } catch {
    return false;
  }
}

const MONEY_FIELDS = ['registrationFee', 'tuitionAmount', 'discountAmount', 'netAmount', 'paidAmount', 'balanceRemaining', 'tuitionStatus', 'installments'];

/** Copie de la fiche élève sans aucun montant. */
export function stripStudentMoney<T extends Record<string, any>>(s: T): T {
  const out: Record<string, any> = { ...s };
  for (const k of MONEY_FIELDS) delete out[k];
  return out as T;
}
