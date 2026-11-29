'use client';

/**
 * Codes d'authenticité des reçus (voir lib/server/receipt-code.ts). Le serveur calcule et
 * enregistre le code ; l'impression n'affiche que le début (K7QM-****-****).
 */

export type ReceiptCodeItem = {
  number: string;
  /** « v1 » … « v5 » pour un versement de scolarité, « 1 » pour un reçu à paiement unique. */
  part: string;
  amount: number;
  date: string;
  name: string;
  kind: string;
};

export type ReceiptCodeResult = { masked: string; code?: string };

const cache = new Map<string, ReceiptCodeResult>();
const keyOf = (i: ReceiptCodeItem) => `${i.number}|${i.part}|${Math.round(i.amount)}|${i.date}`;

/** Un code par reçu / versement ; null si le serveur est injoignable (le reçu sort alors sans code). */
export async function fetchReceiptCodes(items: ReceiptCodeItem[]): Promise<ReceiptCodeResult[] | null> {
  const todo = items.filter((i) => i.number && !cache.has(keyOf(i)));
  if (todo.length > 0) {
    try {
      const res = await fetch('/api/receipt-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: todo }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success || !Array.isArray(j.items)) return null;
      todo.forEach((i, idx) => {
        const r = j.items[idx];
        if (r?.masked) cache.set(keyOf(i), r);
      });
    } catch {
      return null;
    }
  }
  return items.map((i) => cache.get(keyOf(i)) || { masked: '' });
}
