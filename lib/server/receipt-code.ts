import { createHmac } from 'crypto';

/**
 * CODE D'AUTHENTICITÉ DES REÇUS
 * Chaque reçu (et chaque versement) porte un code de 12 caractères, calculé avec un secret que seul
 * le serveur connaît : impossible à deviner ou à fabriquer sur un faux reçu. Le parent voit le début
 * seulement (K7QM-****-****) ; la Direction voit le code entier et peut le saisir pour vérifier
 * qu'un reçu présenté est bien celui émis par l'école.
 */

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sans I, O, 0, 1 : pas de confusion à la lecture

function secret(): string {
  const s = process.env.RECEIPT_SECRET || process.env.SESSION_SECRET;
  if (s) return s;
  if (process.env.NODE_ENV !== 'production') return 'dev-receipt-secret';
  throw new Error('Secret des reçus absent.');
}

export function makeReceiptCode(slug: string, number: string, part: string, amount: number, date: string): string {
  const digest = createHmac('sha256', secret()).update(`${slug}|${number}|${part}|${amount}|${date}`).digest();
  let out = '';
  for (let i = 0; i < 12; i++) out += ALPHABET[digest[i] % ALPHABET.length];
  return `${out.slice(0, 4)}-${out.slice(4, 8)}-${out.slice(8, 12)}`;
}

/** Ce que voit le parent : le début du code, le reste en étoiles. */
export const maskReceiptCode = (code: string) => `${code.slice(0, 4)}-****-****`;

export const normalizeReceiptCode = (v: string) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Clé d'enregistrement (hors des familles synchronisées : jamais lisible depuis un navigateur). */
export const receiptRegistryKey = (code: string) => `sf_private_receiptcode_${normalizeReceiptCode(code)}`;
export const RECEIPT_REGISTRY_PREFIX = 'sf_private_receiptcode_';

export type ReceiptCodeRecord = {
  code: string;
  number: string;
  part: string;
  amount: number;
  date: string;
  name: string;
  kind: string;
  at: string;
  by: string;
};

/** Postes qui voient le code entier et peuvent vérifier un reçu. */
export const RECEIPT_CODE_ROLES = ['fondateur', 'fondateur_adjoint', 'directeur', 'comptable', 'secretaire', 'informaticien'];
