'use client';

import React, { useState } from 'react';
import { BarChart3, X, Loader2 } from 'lucide-react';

type Win = { expected: number; present: number; absent: number; justified: number; noDeparture: number };
type Row = { id: string; fullName: string; roleLabel: string; week: Win; month: Win; quarter: Win; year: Win };
type Key = 'week' | 'month' | 'quarter' | 'year';

const TABS: { key: Key; label: string }[] = [
  { key: 'week', label: '7 jours' },
  { key: 'month', label: '30 jours' },
  { key: 'quarter', label: '3 mois' },
  { key: 'year', label: 'Année scolaire' },
];

/** Bouton + fenêtre « Assiduité du personnel » : absences et départs non pointés d'un coup d'œil (Direction). */
export function AttendanceStats() {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Key>('month');
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'absent' | 'name'>('absent');
  const [yearStart, setYearStart] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/pointage?stats=1&t=${Date.now()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) setError(json?.error || 'Lecture impossible pour le moment.');
      else {
        setRows(json.members || []);
        setYearStart(json.yearStart || '');
      }
    } catch {
      setError('Le serveur ne répond pas. Réessayez.');
    }
    setLoading(false);
  };

  const list = rows
    .filter((r) => !q.trim() || r.fullName.toLowerCase().includes(q.trim().toLowerCase()))
    .sort((a, b) => (sort === 'name' ? a.fullName.localeCompare(b.fullName, 'fr') : b[tab].absent - a[tab].absent || a.fullName.localeCompare(b.fullName, 'fr')));

  const totals = list.reduce((t, r) => ({ absent: t.absent + r[tab].absent, justified: t.justified + r[tab].justified, noDeparture: t.noDeparture + r[tab].noDeparture }), { absent: 0, justified: 0, noDeparture: 0 });

  const pill = (n: number, tone: 'rose' | 'amber' | 'slate' | 'emerald') => {
    const cls = {
      rose: n > 0 ? 'bg-rose-100 text-rose-700' : 'bg-slate-100 text-slate-400',
      amber: n > 0 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-400',
      slate: n > 0 ? 'bg-orange-100 text-orange-800' : 'bg-slate-100 text-slate-400',
      emerald: 'bg-emerald-100 text-emerald-700',
    }[tone];
    return <span className={`inline-flex min-w-[2rem] justify-center px-2 py-0.5 rounded-lg text-xs font-extrabold ${cls}`}>{n}</span>;
  };

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          void load();
        }}
        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm cursor-pointer"
      >
        <BarChart3 className="w-4 h-4" /> Assiduité du personnel
      </button>
      {open && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-3 bg-slate-950/70 backdrop-blur-sm">
          <div className="w-full max-w-4xl max-h-[92vh] bg-white rounded-3xl shadow-2xl border border-emerald-100 flex flex-col overflow-hidden">
            <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <BarChart3 className="w-5 h-5 text-emerald-600" /> Assiduité du personnel
                </h3>
                <p className="text-[11px] text-slate-500">Absences, absences avec motif et départs non pointés, jours de pointage seulement.</p>
              </div>
              <button type="button" onClick={() => setOpen(false)} className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Fermer">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="px-5 py-3 flex flex-wrap items-center gap-2 border-b border-slate-100">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => setTab(t.key)}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${tab === t.key ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
                >
                  {t.label}
                </button>
              ))}
              <input
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Rechercher un nom…"
                className="ml-auto w-full sm:w-52 px-3 py-1.5 rounded-xl border border-slate-200 text-xs focus:border-emerald-500 focus:outline-none"
              />
              <button type="button" onClick={() => setSort(sort === 'absent' ? 'name' : 'absent')} className="px-3 py-1.5 rounded-xl text-xs font-bold bg-white border border-slate-200 text-slate-700 cursor-pointer">
                Tri : {sort === 'absent' ? 'plus d’absences' : 'A → Z'}
              </button>
            </div>
            <div className="overflow-auto flex-1 px-2 sm:px-5 py-3">
              {loading && (
                <p className="flex items-center gap-2 text-xs text-slate-500 py-8 justify-center">
                  <Loader2 className="w-4 h-4 animate-spin" /> Calcul en cours…
                </p>
              )}
              {error && !loading && <p className="text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-3">{error}</p>}
              {!loading && !error && (
                <table className="w-full text-xs">
                  <thead className="text-[11px] uppercase text-slate-500">
                    <tr>
                      <th className="text-left py-2 px-2">Membre</th>
                      <th className="py-2 px-1">Jours</th>
                      <th className="py-2 px-1">Présent</th>
                      <th className="py-2 px-1">Absent</th>
                      <th className="py-2 px-1">Avec motif</th>
                      <th className="py-2 px-1">Départ non pointé</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {list.map((r) => {
                      const w = r[tab];
                      return (
                        <tr key={r.id} className="hover:bg-slate-50">
                          <td className="py-2 px-2">
                            <div className="font-bold text-slate-900">{r.fullName}</div>
                            <div className="text-[10px] text-slate-500">{r.roleLabel}</div>
                          </td>
                          <td className="text-center">{w.expected}</td>
                          <td className="text-center">{pill(w.present, 'emerald')}</td>
                          <td className="text-center">{pill(w.absent, 'rose')}</td>
                          <td className="text-center">{pill(w.justified, 'amber')}</td>
                          <td className="text-center">{pill(w.noDeparture, 'slate')}</td>
                        </tr>
                      );
                    })}
                    {list.length === 0 && (
                      <tr>
                        <td colSpan={6} className="py-8 text-center text-slate-400">
                          Aucun membre à afficher (pointage non activé ou aucun résultat).
                        </td>
                      </tr>
                    )}
                  </tbody>
                  {list.length > 0 && (
                    <tfoot>
                      <tr className="font-extrabold text-slate-800 border-t-2 border-slate-200">
                        <td className="py-2 px-2" colSpan={3}>
                          Total ({list.length} membre{list.length > 1 ? 's' : ''})
                        </td>
                        <td className="text-center">{totals.absent}</td>
                        <td className="text-center">{totals.justified}</td>
                        <td className="text-center">{totals.noDeparture}</td>
                      </tr>
                    </tfoot>
                  )}
                </table>
              )}
              {yearStart && !loading && !error && <p className="mt-3 text-[10px] text-slate-400">Année scolaire comptée depuis le {yearStart.split('-').reverse().join('/')}. Rien n’est compté avant l’activation du pointage.</p>}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
