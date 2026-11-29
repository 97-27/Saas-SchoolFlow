'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { ShieldCheck, ShieldAlert, Search, ChevronDown } from 'lucide-react';
import { formatFCFA } from '@/lib/utils/formatters';

type Rec = { code: string; number: string; part: string; amount: number; date: string; name: string; kind: string; at: string };

const PART_LABEL = (p: string) => (/^v\d$/.test(p) ? `${p.slice(1)}${p === 'v1' ? 'er' : 'e'} versement` : 'Paiement');
const frDate = (d: string) => {
  const m = String(d || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : d || '—';
};

/**
 * Vérification d'un reçu par son code (Direction). Le code est imprimé masqué sur le reçu remis au
 * parent (K7QM-****-****) ; la Direction connaît le code entier (liste ci-dessous) et le saisit
 * pour savoir si le reçu présenté est authentique ou falsifié, et comparer le montant et la date.
 */
export function ReceiptVerifier() {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ authentic: boolean; record?: Rec } | null>(null);
  const [error, setError] = useState('');
  const [list, setList] = useState<Rec[] | null>(null);
  const [q, setQ] = useState('');
  // Réservé à la Direction (le serveur le contrôle aussi) : les autres postes ne voient pas la carte.
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    try {
      const role = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || '{}').roleId;
      setAllowed(['fondateur', 'fondateur_adjoint', 'directeur', 'comptable', 'secretaire', 'informaticien'].includes(role));
    } catch {}
  }, []);

  useEffect(() => {
    if (!allowed || !open || list) return;
    fetch('/api/receipt-code', { cache: 'no-store' })
      .then((r) => r.json())
      .then((j) => setList(j?.success ? j.items : []))
      .catch(() => setList([]));
  }, [allowed, open, list]);

  const verify = async (value: string) => {
    setBusy(true);
    setError('');
    setResult(null);
    try {
      const res = await fetch('/api/receipt-code', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: value }),
      });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) throw new Error(j?.error || 'Vérification impossible. Réessayez.');
      setResult({ authentic: !!j.authentic, record: j.record });
    } catch (e: any) {
      setError(e?.message || 'Vérification impossible.');
    } finally {
      setBusy(false);
    }
  };

  const shown = useMemo(() => {
    const s = q.trim().toLowerCase();
    return (list || []).filter((r) => !s || `${r.name} ${r.number} ${r.code} ${r.kind}`.toLowerCase().includes(s)).slice(0, 60);
  }, [list, q]);

  if (!allowed) return null;

  return (
    <div className="bg-white rounded-2xl border border-slate-200/80 shadow-xs print:hidden">
      <button type="button" onClick={() => setOpen((v) => !v)} className="w-full flex items-center justify-between gap-3 px-3.5 py-2 cursor-pointer">
        <span className="flex items-center gap-2 text-xs font-extrabold text-slate-900 font-heading">
          <ShieldCheck className="w-4 h-4 text-emerald-600" /> Vérifier l’authenticité d’un reçu
        </span>
        <ChevronDown className={`w-4 h-4 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="px-3.5 pb-3 space-y-2.5 border-t border-slate-100 pt-2.5">
          <p className="text-[11px] leading-snug text-slate-500">
            Chaque versement porte un code. Sur le reçu du parent, seul le début est lisible (K7QM-****-****). Saisissez ici le code entier (voir la liste ci-dessous) : si le reçu est faux, le code n’existe pas.
          </p>
          <form
            className="flex flex-col sm:flex-row gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void verify(code);
            }}
          >
            <input
              value={code}
              onChange={(e) => setCode(e.target.value.toUpperCase())}
              placeholder="Code du reçu : XXXX-XXXX-XXXX"
              autoComplete="off"
              className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 font-mono text-xs font-bold tracking-wider text-slate-900 focus:border-emerald-600"
            />
            <button type="submit" disabled={busy || code.replace(/[^A-Za-z0-9]/g, '').length < 12} className="px-3 py-1.5 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 cursor-pointer">
              {busy ? 'Vérification…' : 'Vérifier'}
            </button>
          </form>
          {error && <p className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">{error}</p>}
          {result &&
            (result.authentic && result.record ? (
              <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-400 space-y-0.5">
                <p className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-900">
                  <ShieldCheck className="w-4 h-4" /> Reçu AUTHENTIQUE
                </p>
                <p className="text-xs text-emerald-900">
                  <b>{result.record.name || '—'}</b> • {result.record.kind || 'Reçu'} • {PART_LABEL(result.record.part)} • N° {result.record.number}
                </p>
                <p className="text-xs text-emerald-900">
                  Montant enregistré : <b>{formatFCFA(result.record.amount)}</b> • Date : <b>{frDate(result.record.date)}</b>
                </p>
                <p className="text-[11px] text-emerald-800">Comparez ces informations avec le reçu présenté : toute différence signale une falsification.</p>
              </div>
            ) : (
              <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-400">
                <p className="flex items-center gap-1.5 text-xs font-extrabold text-rose-900">
                  <ShieldAlert className="w-4 h-4" /> Code INCONNU — reçu non reconnu
                </p>
                <p className="text-xs text-rose-800">Ce code n’a jamais été émis par l’école : le reçu est probablement faux (ou le code est mal recopié).</p>
              </div>
            ))}

          <div className="space-y-2">
            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Codes émis (vous seul(e) voyez les codes entiers)</p>
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Chercher un nom, un numéro de reçu…" className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200" />
            </div>
            <div className="max-h-40 overflow-y-auto divide-y divide-slate-100 rounded-xl border border-slate-200">
              {list === null && <p className="p-4 text-xs text-slate-500 text-center">Chargement…</p>}
              {list && shown.length === 0 && <p className="p-4 text-xs text-slate-500 text-center">Aucun code émis pour le moment. Ils apparaissent dès qu’un reçu est généré.</p>}
              {shown.map((r) => (
                <button
                  key={r.code}
                  type="button"
                  onClick={() => {
                    setCode(r.code);
                    void verify(r.code);
                  }}
                  className="w-full text-left px-3 py-2 hover:bg-slate-50 cursor-pointer"
                >
                  <span className="font-mono text-xs font-bold text-slate-900">{r.code}</span>
                  <span className="block text-[11px] text-slate-500">
                    {r.name || '—'} • {r.kind} • {PART_LABEL(r.part)} • {formatFCFA(r.amount)} • {frDate(r.date)} • N° {r.number}
                  </span>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
