import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

/** Heure exacte du serveur (millisecondes) : base commune de toutes les ouvertures programmées. */
export async function GET() {
  return NextResponse.json({ now: Date.now() }, { headers: { 'Cache-Control': 'no-store' } });
}
