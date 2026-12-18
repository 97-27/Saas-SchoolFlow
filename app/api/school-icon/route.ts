import { NextRequest, NextResponse } from 'next/server';
import { loadSchoolPwaIdentity } from '@/lib/server/school-pwa';

export const dynamic = 'force-dynamic';

/**
 * Icône d'installation de l'application : le LOGO de l'école (et non celui de SchoolFlow).
 * Public (lu par le navigateur avant connexion) ; ne renvoie que le logo déjà affiché sur la
 * page de connexion de l'école. Sans logo, l'icône SchoolFlow par défaut est utilisée.
 */
export async function GET(req: NextRequest) {
  const ecole = req.nextUrl.searchParams.get('ecole') || '';
  const size = Math.min(512, Math.max(48, parseInt(req.nextUrl.searchParams.get('size') || '512', 10) || 512));
  const fallback = () => NextResponse.redirect(new URL(size <= 192 ? '/icons/icon-192.png' : '/icons/icon-512.png', req.url), 302);

  try {
    const { logoUrl } = await loadSchoolPwaIdentity(ecole);
    if (!logoUrl) return fallback();

    let bytes: Buffer;
    if (logoUrl.startsWith('data:image/')) {
      const b64 = logoUrl.split(',')[1] || '';
      bytes = Buffer.from(b64, 'base64');
    } else if (/^https:\/\//i.test(logoUrl) && new URL(logoUrl).hostname.endsWith('.supabase.co')) {
      // Seul le stockage de l'application est interrogé (jamais une adresse arbitraire).
      const r = await fetch(logoUrl, { signal: AbortSignal.timeout(6000) });
      if (!r.ok) return fallback();
      bytes = Buffer.from(await r.arrayBuffer());
    } else {
      return fallback();
    }
    if (bytes.length === 0 || bytes.length > 8 * 1024 * 1024) return fallback();

    // Carré blanc avec le logo centré (marge de 10 %) : lisible sur tous les écrans d'accueil.
    const sharp = (await import('sharp')).default;
    const inner = Math.round(size * 0.8);
    const logo = await sharp(bytes).resize(inner, inner, { fit: 'contain', background: { r: 255, g: 255, b: 255, alpha: 0 } }).png().toBuffer();
    const png = await sharp({ create: { width: size, height: size, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } })
      .composite([{ input: logo, gravity: 'center' }])
      .png()
      .toBuffer();

    return new NextResponse(new Uint8Array(png), {
      headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=300' },
    });
  } catch {
    return fallback();
  }
}
