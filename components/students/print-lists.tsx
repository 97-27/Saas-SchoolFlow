'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Printer, ChevronDown } from 'lucide-react';
import type { School, Student } from '@/lib/data/types';
import { compareStudentsAlpha } from '@/lib/utils/alpha';
import { availableClasses } from '@/lib/data/mock-data';
import { schoolPhonesText } from '@/lib/data/school-phones';

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const nameOf = (s: Student) => {
  const last = String(s.lastName || '').trim();
  const first = String(s.firstName || '').trim();
  return last || first ? `${last.toUpperCase()} ${first}`.trim() : String(s.fullName || '').trim();
};

const frDate = (v?: string) => {
  const s = String(v || '').trim();
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
};
const statusOf = (s: Student) =>
  s.status === 'transferred' ? 'Transféré' : s.status === 'on_leave' ? 'En congé' : s.enrollmentType === 'ancien' ? 'Ancien' : 'Nouveau';

function schoolHead(school: School, year: string): string {
  const logo = (u?: string) => (u ? `<img src="${esc(u)}" alt="" />` : '<span></span>');
  const line = (label: string, v?: string) => (v && String(v).trim() ? `<div>${label}${esc(v)}</div>` : '');
  const place = [school.district, school.city].filter((x) => x && String(x).trim()).join(' — ');
  const sigle = school.shortName && school.shortName !== school.name ? school.shortName : '';
  // Une information par ligne : nom, sigle, devise, slogan, numéros, localisation, code établissement.
  return `<div class="head">
    <div class="lg">${logo(school.logoUrl)}</div>
    <div class="info">
      <div class="nm">${esc(school.name)}</div>
      ${sigle ? `<div class="sg">${esc(sigle)}</div>` : ''}${school.motto ? `<div class="mt">« ${esc(school.motto)} »</div>` : ''}${line('', school.slogan)}${line('Tél : ', schoolPhonesText(school))}${line('', place)}${line('Code établissement : ', school.ministryCode)}
      <div class="yr">Année scolaire ${esc(year)}</div>
    </div>
    <div class="lg">${logo(school.countryEmblemUrl)}</div>
  </div>`;
}

function classSection(title: string, list: Student[], school: School, year: string, withClassCol: boolean): string {
  const sorted = [...list].sort(compareStudentsAlpha);
  const boys = sorted.filter((s) => s.gender === 'male').length;
  const girls = sorted.filter((s) => s.gender === 'female').length;
  const news = sorted.filter((s) => s.status !== 'transferred' && s.enrollmentType !== 'ancien').length;
  const olds = sorted.filter((s) => s.enrollmentType === 'ancien').length;
  const sex = (s: Student) => (s.gender === 'male' ? 'M' : s.gender === 'female' ? 'F' : '');
  const phonesOf = (s: Student) =>
    Array.from(new Set([s.guardianPhone, s.whatsappPhone, ...(s.secondaryPhones || [])].map((p) => String(p || '').trim()).filter(Boolean))).join('<br>');
  const rows = sorted
    .map(
      (s, i) =>
        `<tr><td class="c">${i + 1}</td><td><b>${esc(nameOf(s))}</b></td><td class="c">${sex(s)}</td><td class="c">${esc(frDate(s.dateOfBirth))}${
          s.placeOfBirth ? `<br><small>${esc(s.placeOfBirth)}</small>` : ''
        }</td>${withClassCol ? `<td class="c">${esc(s.grade || '')}</td>` : ''}<td class="c">${statusOf(s)}</td><td class="c">${esc(
          frDate(s.enrollmentDate || s.paymentDate)
        )}</td><td>${esc(s.guardianName || '')}</td><td>${phonesOf(s)}</td><td class="c">${esc(s.studentNumber || '')}${
          s.matricule ? `<br><small>${esc(s.matricule)}</small>` : ''
        }</td></tr>`
    )
    .join('');
  const cols = withClassCol ? 10 : 9;
  return `<section>
    ${schoolHead(school, year)}
    <h2>Liste des élèves — ${esc(title)}</h2>
    <p class="eff">Effectif : <b>${sorted.length}</b> &nbsp;·&nbsp; Garçons : <b>${boys}</b> &nbsp;·&nbsp; Filles : <b>${girls}</b> &nbsp;·&nbsp; Nouveaux : <b>${news}</b> &nbsp;·&nbsp; Anciens : <b>${olds}</b></p>
    <table><thead><tr><th style="width:22px">N°</th><th>Nom et prénoms</th><th style="width:26px">Sexe</th><th style="width:62px">Né(e) le</th>${
      withClassCol ? '<th style="width:48px">Classe</th>' : ''
    }<th style="width:44px">Statut</th><th style="width:56px">Inscrit le</th><th style="width:90px">Parent / Tuteur</th><th style="width:80px">Téléphones</th><th style="width:60px">N° / Matricule</th></tr></thead><tbody>${
    rows || `<tr><td colspan="${cols}" class="c">Aucun élève</td></tr>`
  }</tbody></table>
  </section>`;
}

function openPrint(sections: string[]) {
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Liste des élèves</title><style>
    @page{size:A4 portrait;margin:8mm}
    *{-webkit-print-color-adjust:exact;print-color-adjust:exact}
    body{font-family:Arial,Helvetica,sans-serif;color:#0f172a;margin:0}
    section{page-break-after:always}
    section:last-child{page-break-after:auto}
    .head{display:flex;align-items:center;justify-content:space-between;gap:12px;border-bottom:2px solid #047857;padding-bottom:6px;margin-bottom:6px}
    .lg{width:74px;height:74px;display:flex;align-items:center;justify-content:center}
    .lg img{max-width:74px;max-height:74px;object-fit:contain}
    .info{flex:1;text-align:center;font-size:10px;line-height:1.35;color:#334155}
    .nm{font-size:15px;font-weight:800;color:#047857;text-transform:uppercase}
    .sg{font-size:12px;font-weight:800;color:#0f172a}
    .mt{font-style:italic}
    .yr{font-weight:700;color:#0f172a;margin-top:2px}
    h2{font-size:13px;margin:4px 0 1px;text-align:center}
    .eff{text-align:center;font-size:10.5px;margin:0 0 6px}
    table{width:100%;border-collapse:collapse;font-size:9px;table-layout:auto}
    th,td{border:1px solid #94a3b8;padding:2px 3px;text-align:left;vertical-align:middle;word-break:break-word}
    th{background:#ecfdf5;color:#065f46}
    td.c{text-align:center}
    small{color:#64748b;font-size:8.5px}
    tr{page-break-inside:avoid}
    thead{display:table-header-group}
  </style></head><body>${sections.join('')}<script>window.onload=function(){setTimeout(function(){window.print()},500)}</script></body></html>`;
  const w = window.open('', '_blank');
  if (!w) {
    alert('Autorisez les fenêtres pop-up pour imprimer la liste.');
    return;
  }
  w.document.open();
  w.document.write(html);
  w.document.close();
}
/** Bouton « Imprimer les listes » : classe choisie, une page par classe, ou tout l'établissement. */
export function PrintListsButton({
  students,
  selectedClass,
  school,
  year,
}: {
  students: Student[];
  selectedClass: string;
  school: School;
  year: string;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const classes = availableClasses.filter((c) => c !== 'Toutes les classes');
  const inClass = (c: string) => students.filter((s) => String(s.grade || '').toLowerCase() === c.toLowerCase());
  const oneClassChosen = selectedClass && selectedClass !== 'Toutes les classes';

  const printOne = (c: string) => {
    setOpen(false);
    openPrint([classSection(c, inClass(c), school, year, false)]);
  };
  const printEachClass = () => {
    setOpen(false);
    const known = new Set(classes.map((c) => c.toLowerCase()));
    const sections = classes.filter((c) => inClass(c).length > 0).map((c) => classSection(c, inClass(c), school, year, false));
    const others = students.filter((s) => !known.has(String(s.grade || '').toLowerCase()));
    if (others.length) sections.push(classSection('Autres classes', others, school, year, true));
    openPrint(sections.length ? sections : [classSection('Établissement', [], school, year, false)]);
  };
  const printAll = () => {
    setOpen(false);
    openPrint([classSection('Tout l’établissement', students, school, year, true)]);
  };

  const item = 'w-full text-left px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-emerald-50 hover:text-emerald-800 cursor-pointer';
  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-emerald-200 text-emerald-700 text-xs font-bold hover:bg-emerald-50 cursor-pointer"
      >
        <Printer className="w-3.5 h-3.5" />
        <span>Imprimer les listes</span>
        <ChevronDown className="w-3 h-3" />
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-1 w-64 max-h-80 overflow-y-auto bg-white rounded-xl border border-slate-200 shadow-xl py-1">
          {oneClassChosen && (
            <button type="button" className={item} onClick={() => printOne(selectedClass)}>
              🖨️ Liste de {selectedClass} ({inClass(selectedClass).length} élèves)
            </button>
          )}
          <button type="button" className={item} onClick={printEachClass}>
            📚 Une page par classe (toutes les classes)
          </button>
          <button type="button" className={item} onClick={printAll}>
            🏫 Tout l’établissement ({students.length} élèves, A → Z)
          </button>
          <div className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase text-slate-400">Une classe précise</div>
          {classes.map((c) => (
            <button key={c} type="button" className={item} onClick={() => printOne(c)}>
              {c} <span className="text-slate-400">({inClass(c).length})</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

