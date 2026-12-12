import { schoolPhonesText } from '@/lib/data/school-phones';
import type { School } from '@/lib/data/types';

/**
 * Texte de l'en-tête des reçus dessinés sur canvas — une information par ligne, dans cet ordre :
 * nom, sigle, devise, slogan, numéros, localisation, code établissement. Les lignes vides sont sautées
 * et l'espacement s'adapte pour que tout reste dans la hauteur [top, bottom]. Retourne le y de la dernière ligne.
 */
export function drawSchoolHeaderText(ctx: CanvasRenderingContext2D, school: School, cx: number, top: number, bottom: number): number {
  const s: any = school;
  const name = String(s.receiptHeaderFullName || school.name || '').toUpperCase();
  const sigle = school.shortName && school.shortName.trim().toUpperCase() !== name ? school.shortName.trim().toUpperCase() : '';
  const motto = String(s.receiptHeaderMotto || school.motto || '').trim();
  const slogan = String(s.receiptHeaderSlogan || school.slogan || '').trim();
  const phones = schoolPhonesText(school);
  const place = String(s.receiptHeaderAddress || [school.district, school.city].filter(Boolean).join(' — ') || '').trim();
  const code = String(school.ministryCode || '').trim();

  const lines: { text: string; font: string; color: string }[] = [
    { text: name, font: '900 24px Outfit, sans-serif', color: '#0f172a' },
    sigle ? { text: sigle, font: 'bold 18px Outfit, sans-serif', color: '#047857' } : null,
    motto ? { text: `« ${motto} »`, font: 'italic bold 15px Outfit, sans-serif', color: '#047857' } : null,
    slogan ? { text: slogan, font: 'italic bold 13px Outfit, sans-serif', color: '#b45309' } : null,
    phones ? { text: `Tél : ${phones}`, font: 'bold 14px Inter, sans-serif', color: '#334155' } : null,
    place ? { text: place, font: 'bold 14px Inter, sans-serif', color: '#334155' } : null,
    code ? { text: `Code établissement : ${code}`, font: 'bold 13px monospace', color: '#0f172a' } : null,
  ].filter(Boolean) as { text: string; font: string; color: string }[];

  const step = Math.min(26, (bottom - top) / Math.max(1, lines.length - 1 || 1));
  ctx.save();
  ctx.textAlign = 'center';
  let y = top;
  for (const l of lines) {
    ctx.fillStyle = l.color;
    ctx.font = l.font;
    ctx.fillText(l.text, cx, y, 860);
    y += step;
  }
  ctx.restore();
  return y - step;
}
