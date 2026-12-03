'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Calendar, ChevronDown, Archive, Loader2 } from 'lucide-react';

/**
 * Année scolaire de la barre du haut : un clic ouvre la liste des années PASSÉES (clôturées) de l'école.
 * Choisir une année ouvre ses données archivées (lecture seule) dans la page Archives.
 * Tant qu'aucune année n'a été clôturée avec SchoolFlow Africa, un message l'explique.
 */
export function YearSwitcher({ year, schoolSlug, roleId }: { year: string; schoolSlug: string; roleId: string }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [years, setYears] = useState<string[] | null>(null);
  const [msg, setMsg] = useState('');
  const ref = useRef<HTMLDivElement | null>(null);
  // Seuls le Fondateur, le DGA et le Directeur peuvent changer d'année : pour tous les autres, l'année est seulement affichée.
  const founder = roleId === 'fondateur' || roleId === 'fondateur_adjoint' || roleId === 'directeur';
  // Les hooks restent AVANT tout « return » : sinon React plante (« rendered more hooks ») quand le poste se charge après coup.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  if (!founder) {
    return (
      <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50/80 border border-emerald-200 text-emerald-800 text-xs font-bold shadow-2xs">
        <Calendar className="w-3.5 h-3.5 text-emerald-600" />
        <span>{year}</span>
      </div>
    );
  }

  const toggle = async () => {
    const next = !open;
    setOpen(next);
    if (!next) return;
    setMsg('');
    if (!founder) {
      setYears(null);
      setMsg('Les années passées sont consultables par le Fondateur et le DGA (page Archives).');
      return;
    }
    setLoading(true);
    try {
      const res = await fetch(`/api/archives?t=${Date.now()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setYears(null);
        setMsg(json?.error || 'Lecture des années impossible pour le moment.');
      } else {
        const closed = Array.from(new Set<string>((json.archives || []).filter((a: any) => a.kind === 'cloture').map((a: any) => String(a.academic_year)))).sort().reverse();
        setYears(closed.filter((y) => y !== year));
      }
    } catch {
      setYears(null);
      setMsg('Connexion impossible. Réessayez.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="relative" ref={ref}>
      <button
        type="button"
        onClick={toggle}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50/80 border border-emerald-200 text-emerald-800 text-xs font-bold shadow-2xs cursor-pointer hover:bg-emerald-100/80"
      >
        <Calendar className="w-3.5 h-3.5 text-emerald-600" />
        <span>{year}</span>
        <ChevronDown className={`w-3 h-3 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute right-0 top-full mt-2 w-72 max-w-[calc(100vw-24px)] z-[60] bg-white rounded-2xl border border-slate-200 shadow-xl p-2 text-xs">
          <p className="px-2 pt-1 pb-1.5 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">Années scolaires</p>
          <div className="px-2.5 py-2 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between font-bold text-emerald-800">
            <span>{year}</span>
            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-emerald-600 text-white">Année en cours</span>
          </div>
          {loading ? (
            <p className="px-2.5 py-3 flex items-center gap-2 text-slate-500">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Recherche des années passées…
            </p>
          ) : msg ? (
            <p className="px-2.5 py-3 text-slate-600">{msg}</p>
          ) : years && years.length === 0 ? (
            <p className="px-2.5 py-3 text-slate-600">
              Aucune année scolaire n’a encore été clôturée avec SchoolFlow Africa : il n’y a pas d’année passée à consulter.
            </p>
          ) : (
            <ul className="mt-1.5 space-y-1">
              {(years || []).map((y) => (
                <li key={y}>
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      router.push(`/${schoolSlug}/admin/archives?annee=${encodeURIComponent(y)}`);
                    }}
                    className="w-full px-2.5 py-2 rounded-xl border border-slate-200 hover:bg-slate-50 flex items-center justify-between font-bold text-slate-800 cursor-pointer"
                  >
                    <span>{y}</span>
                    <span className="inline-flex items-center gap-1 text-[10px] text-slate-500 font-semibold">
                      <Archive className="w-3 h-3" /> Consulter
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
