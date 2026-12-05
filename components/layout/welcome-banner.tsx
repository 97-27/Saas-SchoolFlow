'use client';

import React, { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { welcomeLines } from '@/lib/utils/welcome';

/**
 * Bandeau d'accueil PERMANENT en haut de chaque page : salutation selon l'heure et le poste,
 * phrases qui se relaient en douceur (elle viennent, s'en vont, reviennent) sans jamais disparaître.
 */
export function WelcomeBanner() {
  const [session, setSession] = useState<{ roleId: string; name: string } | null>(null);
  const [idx, setIdx] = useState(0);
  const [visible, setVisible] = useState(true);
  const [, setClock] = useState(0);

  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || 'null');
      if (s) setSession({ roleId: String(s.roleId || ''), name: String(s.pureName || s.fullName || '') });
    } catch (e) {}
  }, []);

  // Rotation : la phrase s'efface puis la suivante arrive ; l'heure est relue (matin → après-midi → soir).
  useEffect(() => {
    const t = setInterval(() => {
      setVisible(false);
      window.setTimeout(() => {
        setIdx((n) => n + 1);
        setClock((n) => n + 1);
        setVisible(true);
      }, 450);
    }, 6000);
    return () => clearInterval(t);
  }, []);

  if (!session) return null;
  const { hello, lines } = welcomeLines(session.roleId, session.name);
  const line = lines[idx % lines.length];

  return (
    <div className="sf-welcome relative overflow-hidden rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50 via-white to-amber-50 px-4 py-2.5 mb-4 flex items-center gap-3 print:hidden">
      <span className="sf-welcome-icon w-8 h-8 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
        <Sparkles className="w-4 h-4" />
      </span>
      <p className="min-w-0 text-xs sm:text-sm text-slate-700 leading-snug">
        <strong className="text-emerald-800 font-extrabold">{hello}</strong>{' '}
        <span className={`inline-block transition-all duration-500 ${visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-1'}`}>{line}</span>
      </p>
    </div>
  );
}
