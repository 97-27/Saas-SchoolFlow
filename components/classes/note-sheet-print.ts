import type { School, Student } from '@/lib/data/types';
import { schoolPhonesText } from '@/lib/data/school-phones';

const esc = (v: unknown) =>
  String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

/** Adresse d'image sûre pour le document imprimé (https ou image intégrée uniquement). */
const safeImg = (u?: string) => (u && /^(https:\/\/|data:image\/)/i.test(u) ? esc(u) : '');

/**
 * FICHE DE NOTES VIERGE (secondaire) — liste de classe en PAYSAGE avec 5 colonnes d'interrogations et
 * 3 colonnes de devoirs, pour que le professeur note à la main avant la saisie. Une fiche par matière :
 * matière, professeur et trimestre sont à compléter à la main.
 */
export function noteSheetHtml(students: Student[], school: School, cls: string): string {
  const phones = schoolPhonesText(school);
  const place = [school.district, school.city].filter(Boolean).join(' — ');
  const sigle = school.shortName && school.shortName.trim() !== school.name?.trim() ? school.shortName : '';
  const logo = safeImg(school.logoUrl);
  const emblem = safeImg(school.countryEmblemUrl);

  const cells = (n: number) => Array.from({ length: n }, () => '<td class="g"></td>').join('');
  const rows = students
    .map(
      (s, i) =>
        `<tr><td class="c">${i + 1}</td><td class="m">${esc(s.matricule || s.studentNumber)}</td><td class="n">${esc(s.fullName)}</td>${cells(5)}${cells(3)}<td class="g avg"></td></tr>`
    )
    .join('');

  const head = `<div class="hd">
    <div class="lg">${logo ? `<img src="${logo}" alt="">` : ''}</div>
    <div class="ct">
      <p class="nm">${esc(school.name)}</p>
      ${sigle ? `<p class="sg">${esc(sigle)}</p>` : ''}
      ${school.motto ? `<p class="mt">« ${esc(school.motto)} »</p>` : ''}
      ${phones ? `<p class="sm">Tél : ${esc(phones)}</p>` : ''}
      ${place ? `<p class="sm">${esc(place)}</p>` : ''}
      ${school.ministryCode ? `<p class="sm b">Code établissement : ${esc(school.ministryCode)}</p>` : ''}
    </div>
    <div class="lg">${emblem ? `<img src="${emblem}" alt="">` : ''}</div>
  </div>`;

  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><title>Liste de classe — ${esc(cls)}</title>
<style>
@page{size:A4 landscape;margin:8mm}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
html,body{margin:0;padding:0;background:#fff;color:#0f172a;font-family:Arial,Helvetica,sans-serif}
.hd{display:flex;align-items:center;justify-content:space-between;gap:8px;border-bottom:2px solid #1e293b;padding-bottom:4px}
.lg{width:56px;height:56px;display:flex;align-items:center;justify-content:center}
.lg img{max-width:100%;max-height:100%;object-fit:contain}
.ct{flex:1;text-align:center;line-height:1.25}
.nm{margin:0;font-size:13px;font-weight:900;text-transform:uppercase}
.sg{margin:0;font-size:11px;font-weight:800;color:#047857;letter-spacing:.08em}
.mt{margin:0;font-size:9.5px;font-style:italic;color:#b45309;font-weight:600}
.sm{margin:0;font-size:9px;color:#334155}.b{font-weight:700}
.tt{text-align:center;margin:6px 0 4px}
.tt span{display:inline-block;background:#0f172a;color:#fff;font-weight:800;font-size:12px;letter-spacing:.06em;text-transform:uppercase;padding:3px 12px;border-radius:3px}
.tt p{margin:3px 0 0;font-size:10px;font-weight:700;color:#334155}
.meta{display:flex;gap:16px;font-size:10px;margin:4px 0 6px}
.meta div{flex:1;border-bottom:1px dotted #475569;padding-bottom:1px;white-space:nowrap}
table{width:100%;border-collapse:collapse;font-size:10px}
th,td{border:1px solid #0f172a;padding:0 3px;height:20px}
th{background:#e2e8f0;font-size:9px;text-transform:uppercase;text-align:center}
td.c{text-align:center;width:24px;font-weight:700}
td.m{width:78px;font-family:monospace;text-align:center;font-size:9px}
td.n{font-weight:700;text-transform:uppercase;white-space:nowrap}
td.g{width:33px}
td.avg{width:44px}
thead{display:table-header-group}tr{page-break-inside:avoid}
.ft{display:flex;justify-content:space-between;margin-top:8px;font-size:10px;font-weight:700;text-transform:uppercase}
.ft div{width:30%;text-align:center}.ft i{display:block;height:34px}
</style></head><body>
${head}
<div class="tt"><span>Liste de classe : ${esc(cls)}</span><p>Année scolaire ${esc(school.academicYear)} — Effectif : ${students.length} élève(s)</p></div>
<div class="meta"><div>Matière : </div><div>Professeur : </div><div>Trimestre : </div></div>
<table>
<thead>
<tr><th rowspan="2" style="width:24px">N°</th><th rowspan="2">Matricule</th><th rowspan="2" style="text-align:left">Nom &amp; Prénoms</th><th colspan="5">Interrogations</th><th colspan="3">Devoirs</th><th rowspan="2">Moy.</th></tr>
<tr><th>1</th><th>2</th><th>3</th><th>4</th><th>5</th><th>1</th><th>2</th><th>3</th></tr>
</thead>
<tbody>${rows}</tbody>
</table>
<div class="ft"><div>Le Professeur<i></i></div><div>Le Professeur Principal<i></i></div><div>La Direction des Études<i></i></div></div>
</body></html>`;
}
