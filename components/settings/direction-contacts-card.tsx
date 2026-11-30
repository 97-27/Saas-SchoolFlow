'use client';

import React, { useEffect, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import { DIRECTION_CONTACT_ROLES, DirectionContacts, getDirectionContacts, setDirectionContact } from '@/lib/data/direction-contacts';

/**
 * Nom et numéro WhatsApp du Fondateur, du DGA et du Directeur. Quand un membre du personnel
 * ne peut pas pointer, sa demande de code d'absence s'ouvre dans le WhatsApp de la personne choisie.
 */
export function DirectionContactsCard({ slug, founderName, directorName }: { slug: string; founderName?: string; directorName?: string }) {
  const [contacts, setContacts] = useState<DirectionContacts>({});
  useEffect(() => setContacts(getDirectionContacts(slug)), [slug]);

  const update = (roleId: string, patch: { name?: string; phone?: string }) => {
    setDirectionContact(slug, roleId, patch);
    setContacts(getDirectionContacts(slug));
  };

  return (
    <div className="sm:col-span-2 p-3.5 rounded-2xl bg-slate-50/70 border border-slate-200/60 space-y-3">
      <div>
        <p className="text-xs font-extrabold text-slate-900 flex items-center gap-1.5">
          <MessageCircle className="w-3.5 h-3.5 text-emerald-600" /> Contacts WhatsApp de la Direction
        </p>
        <p className="text-[10px] text-slate-500 mt-0.5">
          Quand un membre du personnel demande un code d’absence, WhatsApp s’ouvre directement sur le numéro de la personne choisie. Enregistré automatiquement.
        </p>
      </div>
      <div className="space-y-2.5">
        {DIRECTION_CONTACT_ROLES.map((r) => {
          const fixedName = r.id === 'fondateur' ? founderName : r.id === 'directeur' ? directorName : '';
          return (
            <div key={r.id} className="grid grid-cols-1 sm:grid-cols-[150px_1fr_1fr] gap-2 items-center">
              <span className="text-[11px] font-bold text-slate-700">{r.label}</span>
              {fixedName !== '' && r.id !== 'fondateur_adjoint' ? (
                <span className="px-3 py-2 text-xs rounded-xl bg-white border border-slate-200 text-slate-700 font-semibold">{fixedName || '— (voir plus haut)'}</span>
              ) : (
                <input
                  value={contacts[r.id]?.name || ''}
                  onChange={(e) => update(r.id, { name: e.target.value })}
                  placeholder="Nom et prénom du DGA"
                  className="px-3 py-2 text-xs rounded-xl bg-white border border-slate-200 text-slate-900 font-semibold focus:outline-none focus:border-emerald-500"
                />
              )}
              <input
                value={contacts[r.id]?.phone || ''}
                onChange={(e) => update(r.id, { phone: e.target.value })}
                inputMode="tel"
                placeholder="N° WhatsApp (ex: 07 00 00 00 00)"
                className="px-3 py-2 text-xs rounded-xl bg-white border border-slate-200 text-slate-900 font-mono focus:outline-none focus:border-emerald-500"
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
