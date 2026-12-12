import React from 'react';
import { schoolPhonesText } from '@/lib/data/school-phones';
import type { School } from '@/lib/data/types';

/**
 * EN-TÊTE UNIQUE DES DOCUMENTS IMPRIMÉS — une information par ligne, toujours dans cet ordre :
 * nom, sigle, devise, slogan, numéros, localisation, code établissement.
 * Une ligne vide n'est pas affichée (aucune valeur inventée). Logo à gauche, emblème à droite (facultatif).
 */
export function PrintSchoolHeader({ school, showEmblem = false, emblemUrl }: { school: School; showEmblem?: boolean; emblemUrl?: string }) {
  const phones = schoolPhonesText(school);
  const place = [school.district, school.city].filter(Boolean).join(' — ');
  const sigle = school.shortName && school.shortName.trim() !== school.name?.trim() ? school.shortName : '';
  return (
    <div className="flex items-center justify-between gap-2 border-b-2 border-slate-800 pb-1.5">
      <div className="h-14 w-14 shrink-0 flex items-center justify-center">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {school.logoUrl ? <img src={school.logoUrl} alt="Logo de l’école" className="max-h-full max-w-full object-contain" /> : null}
      </div>
      <div className="flex-1 min-w-0 text-center leading-tight">
        <p className="text-[13px] font-black uppercase break-words">{school.name}</p>
        {sigle ? <p className="text-[11px] font-extrabold tracking-wider text-emerald-800">{sigle}</p> : null}
        {school.motto ? <p className="text-[9.5px] italic font-semibold text-amber-700">« {school.motto} »</p> : null}
        {school.slogan ? <p className="text-[9.5px] italic text-slate-600">{school.slogan}</p> : null}
        {phones ? <p className="text-[9px] text-slate-700">Tél : {phones}</p> : null}
        {place ? <p className="text-[9px] text-slate-700">{place}</p> : null}
        {school.ministryCode ? <p className="text-[9px] font-bold font-mono text-slate-900">Code établissement : {school.ministryCode}</p> : null}
      </div>
      <div className="h-14 w-14 shrink-0 flex items-center justify-center">
        {showEmblem ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={emblemUrl || school.countryEmblemUrl || 'https://upload.wikimedia.org/wikipedia/commons/thumb/9/9d/Coat_of_arms_of_Ivory_Coast.svg/300px-Coat_of_arms_of_Ivory_Coast.svg.png'} alt="Emblème national" className="max-h-full max-w-full object-contain" />
        ) : null}
      </div>
    </div>
  );
}
