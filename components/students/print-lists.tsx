'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Printer, ChevronDown } from 'lucide-react';
import type { Student } from '@/lib/data/types';
import { compareStudentsAlpha } from '@/lib/utils/alpha';
import { availableClasses } from '@/lib/data/mock-data';

const esc = (v: unknown) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

const nameOf = (s: Student) => {
  const last = String(s.lastName || '').trim();
  const first = String(s.firstName || '').trim();
  return last || first ? `${last.toUpperCase()} ${first}`.trim() : String(s.fullName || '').trim();
};

function classSection(title: string, list: Student[], schoolName: string, year: string, withClassCol: boolean): string {
  const sorted = [...list].sort(compareStudentsAlpha);
  const boys = sorted.filter((s) => s.gender === 'male').length;
  const girls = sorted.filter((s) => s.gender === 'female').length;
  const sex = (s: Student) => (s.gender === 'male' ? 'M' : s.gender === 'female' ? 'F' : '');
  const rows = sorted
    .map(
      (s, i) =>
        `<tr><td class="c">${i + 1}</td><td>${esc(nameOf(s))}</td><td class="c">${sex(s)}</td>${
          withClassCol ? `<td class="c">${esc(s.grade || '')}</td>` : ''
        }<td class="c">${esc(s.studentNumber || '')}</td><td></td></tr>`
    )
    .join('');
  return `<section>
    <h1>${esc(schoolName)}</h1>
    <p class="sub">Année scolaire ${esc(year)}</p>
    <h2>Liste des élèves — ${esc(title)}</h2>
    <p class="eff">Effectif : <b>${sorted.length}</b> &nbsp;·&nbsp; Garçons : <b>${boys}</b> &nbsp;·&nbsp; Filles : <b>${girls}</b></p>
    <table><thead><tr><th style="width:36px">N°</th><th>Nom et prénoms</th><th style="width:44px">Sexe</th>${
      withClassCol ? '<th style="width:90px">Classe</th>' : ''
    }<th style="width:80px">Matricule</th><th style="width:130px">Observations</th></tr></thead><tbody>${rows || '<tr><td colspan="6" class="c">Aucun élève</td></tr>'}</tbody></table>
  </section>`;
}

function openPrint(sections: string[]) {
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Liste des élèves</title><style>
    @page{size:A4;margin:14mm}
    body{font-family:Arial,Helvetica,sans-serif;color:#0f172a;margin:0}
    section{page-break-after:always}
    section:last-child{page-break-after:auto}
    h1{font-size:16px;margin:0;text-align:center;color:#047857;text-transform:uppercase}
    .sub{text-align:center;font-size:11px;margin:2px 0 10px;color:#475569}
    h2{font-size:14px;margin:6px 0 2px;text-align:center}
    .eff{text-align:center;font-size:11px;margin:0 0 10px}
    table{width:100%;border-collapse:collapse;font-size:11px}
    th,td{border:1px solid #94a3b8;padding:4px 6px;text-align:left}
    th{background:#ecfdf5;color:#065f46}
    td.c{text-align:center}
    tr{page-break-inside:avoid}
  </style></head><body>${sections.join('')}<script>window.onload=function(){setTimeout(function(){window.print()},300)}</script></body></html>`;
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
  schoolName,
  year,
}: {
  students: Student[];
  selectedClass: string;
  schoolName: string;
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
    openPrint([classSection(c, inClass(c), schoolName, year, false)]);
  };
  const printEachClass = () => {
    setOpen(false);
    const known = new Set(classes.map((c) => c.toLowerCase()));
    const sections = classes.filter((c) => inClass(c).length > 0).map((c) => classSection(c, inClass(c), schoolName, year, false));
    const others = students.filter((s) => !known.has(String(s.grade || '').toLowerCase()));
    if (others.length) sections.push(classSection('Autres classes', others, schoolName, year, true));
    openPrint(sections.length ? sections : [classSection('Établissement', [], schoolName, year, false)]);
  };
  const printAll = () => {
    setOpen(false);
    openPrint([classSection('Tout l’établissement', students, schoolName, year, true)]);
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
