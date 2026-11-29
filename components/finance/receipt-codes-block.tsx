'use client';

import React, { useEffect, useState } from 'react';
import { fetchReceiptCodes, type ReceiptCodeItem, type ReceiptCodeResult } from '@/lib/client/receipt-code';

/**
 * Codes d'authenticité d'un reçu affiché à l'écran (puis imprimé ou envoyé en image) : un code par
 * règlement, le début seulement (K7QM-****-****). Le reste n'est connu que de la Direction, qui le
 * retrouve dans « Vérifier l'authenticité d'un reçu » (page Inscriptions).
 */
export function ReceiptCodesBlock({ items }: { items: ReceiptCodeItem[] }) {
  const key = JSON.stringify(items);
  const [codes, setCodes] = useState<ReceiptCodeResult[] | null>(null);

  useEffect(() => {
    let alive = true;
    if (items.length === 0) {
      setCodes(null);
      return;
    }
    fetchReceiptCodes(items).then((r) => {
      if (alive) setCodes(r);
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  if (!codes || !codes.some((c) => c.masked)) return null;
  return (
    <div className="pt-2 border-t border-slate-200 space-y-0.5">
      <p className="text-[9px] text-slate-400 italic">Code d’authenticité de chaque règlement (début visible, le reste est masqué)</p>
      <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[9.5px] text-slate-600">
        {items.map((it, i) =>
          codes[i]?.masked ? (
            <span key={`${it.number}-${it.part}`}>
              {it.part} : <b>{codes[i].masked}</b>
            </span>
          ) : null
        )}
      </div>
    </div>
  );
}
