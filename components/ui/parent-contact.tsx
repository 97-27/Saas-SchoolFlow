'use client';

import React from 'react';
import { Mail, MessageCircle, MessageSquareText, Phone } from 'lucide-react';

/** Numéro international (Côte d'Ivoire par défaut), chiffres seulement. */
function intl(raw?: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.startsWith('225') || digits.length > 10 ? digits : `225${digits}`;
}

const validEmail = (v?: string) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(v || '').trim());

/**
 * Moyens de joindre un parent : Appeler et WhatsApp dans les listes ; les quatre avec « full » (rappels) :
 *  - Appeler (bleu)  : ouvre directement l'application Téléphone et lance l'appel ;
 *  - WhatsApp (vert) : ouvre la conversation ;
 *  - SMS (gris foncé): ouvre l'application SMS avec le numéro ;
 *  - Gmail (rouge)   : ouvre directement la rédaction d'un message vers l'adresse du parent.
 * `message` : texte déjà rédigé (ex. rappel de versement) repris par WhatsApp, SMS et Gmail.
 * `data-no-sms` : le module d'ajout automatique de SMS ne rajoute pas de second bouton.
 */
export function ParentContact({
  phone,
  whatsapp,
  email,
  name,
  message,
  subject,
  showNumber = true,
  size = 'sm',
  whatsappOnly = false,
  full = false,
}: {
  phone?: string;
  whatsapp?: string;
  email?: string;
  name?: string;
  message?: string;
  subject?: string;
  showNumber?: boolean;
  size?: 'xs' | 'sm';
  /** Bulletins : seul WhatsApp est proposé (ni appel, ni SMS, ni Gmail). */
  whatsappOnly?: boolean;
  /** Rappels et messages : ajoute SMS et Gmail. */
  full?: boolean;
}) {
  const call = intl(phone || whatsapp);
  const wa = intl(whatsapp || phone);
  const mail = validEmail(email) ? String(email).trim() : '';
  if (!call && !(full && mail)) return <span className="text-[11px] font-semibold text-rose-600">Aucun contact</span>;
  if (whatsappOnly) {
    if (!wa) return <span className="text-[11px] font-semibold text-rose-600">Aucun numéro WhatsApp</span>;
    const t = message ? `?text=${encodeURIComponent(message)}` : '';
    return (
      <div className="flex flex-col items-start gap-1" data-no-sms onClick={(e) => e.stopPropagation()}>
        {showNumber && <span className="font-mono text-[11px] font-semibold text-slate-700">{whatsapp || phone}</span>}
        <a
          href={`https://wa.me/${wa}${t}`}
          target="_blank"
          rel="noopener noreferrer"
          title={`WhatsApp${name ? ` ${name}` : ''}`}
          className={`inline-flex items-center justify-center gap-1 rounded-lg font-bold text-white cursor-pointer whitespace-nowrap bg-[#25D366] hover:bg-[#1ebe5b] ${size === 'xs' ? 'w-[4.7rem] px-1 py-1 text-[10px]' : 'w-[5.6rem] px-1.5 py-1.5 text-[11px]'}`}
        >
          <MessageCircle className="w-3 h-3" /> WhatsApp
        </a>
      </div>
    );
  }
  // Largeur identique pour les 4 boutons (Appeler, WhatsApp, SMS, Gmail) : alignés d'une ligne à l'autre.
  const pad = size === 'xs' ? 'justify-center w-[4.7rem] px-1 py-1 text-[10px]' : 'justify-center w-[5.6rem] px-1.5 py-1.5 text-[11px]';
  const btn = `inline-flex items-center gap-1 rounded-lg font-bold text-white cursor-pointer whitespace-nowrap ${pad}`;
  const label = name ? ` ${name}` : '';
  const text = message ? encodeURIComponent(message) : '';
  return (
    <div className="flex flex-col items-start gap-1" data-no-sms onClick={(e) => e.stopPropagation()}>
      {showNumber && call && <span className="font-mono text-[11px] font-semibold text-slate-700">{phone || whatsapp}</span>}
      {/* Deux boutons par ligne (2 × 2) : la ligne reste courte et ne grandit plus */}
      <div className="grid grid-cols-2 gap-1 w-fit">
      {call && (
        <>
          <a href={`tel:+${call}`} title={`Appeler${label}`} className={`${btn} bg-sky-600 hover:bg-sky-700`}>
            <Phone className="w-3 h-3" /> Appeler
          </a>
          <a href={`https://wa.me/${wa}${text ? `?text=${text}` : ''}`} target="_blank" rel="noopener noreferrer" title={`WhatsApp${label}`} className={`${btn} bg-[#25D366] hover:bg-[#1ebe5b]`}>
            <MessageCircle className="w-3 h-3" /> WhatsApp
          </a>
          {full && <a href={`sms:+${call}${text ? `?&body=${text}` : ''}`} title={`SMS${label}`} className={`${btn} bg-slate-700 hover:bg-slate-800`}>
            <MessageSquareText className="w-3 h-3" /> SMS
          </a>}
        </>
      )}
      {!full ? null : mail ? (
        <a
          href={`https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(mail)}${subject ? `&su=${encodeURIComponent(subject)}` : ''}${text ? `&body=${text}` : ''}`}
          target="_blank"
          rel="noopener noreferrer"
          title={`Gmail : ${mail}`}
          className={`${btn} bg-[#EA4335] hover:bg-[#d33426]`}
        >
          <Mail className="w-3 h-3" /> Gmail
        </a>
      ) : (
        <span title="Adresse e-mail non renseignée : à ajouter dans la fiche de l'élève" className={`inline-flex items-center gap-1 rounded-lg font-bold bg-slate-100 text-slate-400 whitespace-nowrap ${pad}`}>
          <Mail className="w-3 h-3" /> Gmail ?
        </span>
      )}
      </div>
    </div>
  );
}
