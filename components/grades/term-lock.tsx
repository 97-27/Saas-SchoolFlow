'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { KeyRound, Lock, LockOpen, Send } from 'lucide-react';

/**
 * Trimestre terminé : l'enseignant ne modifie plus ses notes de ce trimestre sans l'autorisation de la
 * Direction (Fondateur, DGA ou Directeur), qui lui remet un code. La Direction n'est pas concernée.
 */

const TERM_KEYS = ['t1', 't2', 't3'] as const;
const TERMS = ['Trimestre 1', 'Trimestre 2', 'Trimestre 3'];
export const RESTRICTED_TERM_ROLES = ['enseignant', 'educateur'];

/** Vrai quand la date de fin du trimestre est dépassée (le jour même, il reste ouvert). */
export function isTermClosed(termEnds: { t1?: string; t2?: string; t3?: string } | undefined, term: string, now: Date = new Date()): boolean {
  const i = TERMS.indexOf(term);
  if (i < 0 || !termEnds) return false;
  const d = termEnds[TERM_KEYS[i]];
  if (!d) return false;
  const end = new Date(`${d}T23:59:59`).getTime();
  return !isNaN(end) && now.getTime() > end;
}

type Mine = { status: 'pending' | 'granted' | 'denied' | 'used'; to: string; at: string; attempts: number; unlocked: boolean; unlockedUntil?: string } | null;

export function useTermUnlock(restricted: boolean, term: string, closed: boolean) {
  const [mine, setMine] = useState<Mine>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const active = restricted && closed;

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/term-unlock', { cache: 'no-store' });
      const j = await res.json().catch(() => null);
      if (res.ok && j?.success && j.role === 'member') setMine(j.mine?.[term] || null);
    } catch {}
  }, [term]);

  useEffect(() => {
    if (!active) return;
    load();
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, 8000);
    return () => window.clearInterval(t);
  }, [active, load]);

  const post = async (payload: Record<string, unknown>) => {
    setBusy(true);
    setError('');
    try {
      const res = await fetch('/api/term-unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ term, ...payload }) });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) throw new Error(j?.error || 'Action impossible pour le moment.');
      setMine(j.request || null);
      return true;
    } catch (e: any) {
      setError(e?.message || 'Action impossible.');
      return false;
    } finally {
      setBusy(false);
    }
  };

  return {
    /** Saisie verrouillée : trimestre terminé, enseignant, et pas de réouverture accordée. */
    locked: active && !mine?.unlocked,
    mine,
    error,
    busy,
    request: (to: string, note: string) => post({ action: 'request', to, note }),
    verify: (code: string) => post({ action: 'verify', code }),
  };
}

const TO_LABELS: Record<string, string> = { directeur: 'Directeur', fondateur_adjoint: 'Fondateur adjoint (DGA)', fondateur: 'Fondateur' };

/** Bandeau affiché à l'enseignant : trimestre terminé, demande d'autorisation, saisie du code. */
export function TermLockNotice({ term, unlock }: { term: string; unlock: ReturnType<typeof useTermUnlock> }) {
  const [to, setTo] = useState('directeur');
  const [note, setNote] = useState('');
  const [code, setCode] = useState('');
  const { mine } = unlock;

  if (mine?.unlocked) {
    return (
      <div className="flex items-start gap-2 p-3 rounded-2xl border border-emerald-300 bg-emerald-50 text-xs text-emerald-900 font-semibold print:hidden">
        <LockOpen className="w-4 h-4 mt-0.5 shrink-0" />
        <span>
          {term} rouvert pour vous par la Direction
          {mine.unlockedUntil ? ` jusqu’à ${new Date(mine.unlockedUntil).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}.
        </span>
      </div>
    );
  }
  if (!unlock.locked) return null;

  return (
    <div className="p-3.5 rounded-2xl border border-amber-300 bg-amber-50 text-xs text-amber-950 space-y-2.5 print:hidden">
      <p className="flex items-start gap-2 font-extrabold">
        <Lock className="w-4 h-4 mt-0.5 shrink-0" />
        <span>{term} est terminé : les notes ne peuvent plus être modifiées sans l’autorisation de la Direction.</span>
      </p>
      {(!mine || mine.status === 'denied' || mine.status === 'used') && (
        <div className="space-y-2">
          {mine?.status === 'denied' && <p className="font-bold text-rose-700">La Direction a refusé votre dernière demande. Vous pouvez en refaire une.</p>}
          {mine?.status === 'used' && <p className="font-bold text-slate-600">La réouverture accordée a expiré. Vous pouvez demander une nouvelle autorisation.</p>}
          <div className="flex flex-wrap items-center gap-2">
            <select value={to} onChange={(e) => setTo(e.target.value)} className="px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white font-bold">
              {Object.entries(TO_LABELS).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
            <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="Motif (facultatif)" className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white font-semibold" />
            <button type="button" disabled={unlock.busy} onClick={() => void unlock.request(to, note)} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 text-white font-bold hover:bg-amber-700 disabled:opacity-50 cursor-pointer">
              <Send className="w-3.5 h-3.5" /> Demander l’autorisation
            </button>
          </div>
        </div>
      )}
      {mine?.status === 'pending' && <p className="font-bold">Demande envoyée au {TO_LABELS[mine.to] || mine.to}. Vous recevrez le code ici dès qu’il vous sera remis.</p>}
      {mine?.status === 'granted' && (
        <div className="flex flex-wrap items-center gap-2">
          <KeyRound className="w-4 h-4 shrink-0" />
          <span className="font-bold">La Direction vous a remis un code :</span>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
            inputMode="numeric"
            placeholder="Code à 6 chiffres"
            className="w-36 px-2.5 py-1.5 rounded-lg border border-amber-300 bg-white font-mono font-bold tracking-widest text-center"
          />
          <button type="button" disabled={unlock.busy || code.length < 6} onClick={() => void unlock.verify(code).then((ok) => ok && setCode(''))} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer">
            Valider
          </button>
        </div>
      )}
      {unlock.error && <p className="font-bold text-rose-700">{unlock.error}</p>}
    </div>
  );
}

type Req = { staffId: string; fullName: string; term: string; to: string; note?: string; at: string; status: 'pending' | 'granted' | 'denied' | 'used'; code?: string; unlockedUntil?: string };

/** Panneau de la Direction : demandes de réouverture, code à communiquer à l’enseignant. */
export function TermUnlockRequests({ enabled }: { enabled: boolean }) {
  const [list, setList] = useState<Req[]>([]);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/term-unlock', { cache: 'no-store' });
      const j = await res.json().catch(() => null);
      if (res.ok && j?.success && j.role === 'manager') setList(j.requests || []);
    } catch {}
  }, []);

  useEffect(() => {
    if (!enabled) return;
    load();
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') load();
    }, 10000);
    return () => window.clearInterval(t);
  }, [enabled, load]);

  if (!enabled) return null;
  const act = async (r: Req, action: 'grant' | 'deny', renew = false) => {
    setBusy(`${r.staffId}|${r.term}`);
    setError('');
    try {
      const res = await fetch('/api/term-unlock', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, staffId: r.staffId, term: r.term, renew }) });
      const j = await res.json().catch(() => null);
      if (!res.ok || !j?.success) throw new Error(j?.error || 'Action impossible.');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Action impossible.');
    } finally {
      setBusy('');
    }
  };

  const open = list.filter((r) => r.status === 'pending' || r.status === 'granted' || (r.status === 'used' && r.unlockedUntil && Date.parse(r.unlockedUntil) > Date.now()));
  if (open.length === 0) return null;
  return (
    <div className="p-3.5 rounded-2xl border border-indigo-300 bg-indigo-50 text-xs text-indigo-950 space-y-2 print:hidden">
      <p className="font-extrabold flex items-center gap-2">
        <KeyRound className="w-4 h-4" /> Demandes de réouverture de trimestre ({open.filter((r) => r.status === 'pending').length} en attente)
      </p>
      {error && <p className="font-bold text-rose-700">{error}</p>}
      {open.map((r) => (
        <div key={`${r.staffId}|${r.term}`} className="flex flex-wrap items-center gap-2 bg-white rounded-xl border border-indigo-200 p-2.5">
          <div className="flex-1 min-w-[180px]">
            <p className="font-extrabold">{r.fullName} — {r.term}</p>
            <p className="text-slate-600">{r.note ? `« ${r.note} » · ` : ''}{new Date(r.at).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}</p>
          </div>
          {r.status === 'pending' && (
            <>
              <button type="button" disabled={!!busy} onClick={() => void act(r, 'grant')} className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white font-bold hover:bg-emerald-700 disabled:opacity-50 cursor-pointer">Accorder (générer le code)</button>
              <button type="button" disabled={!!busy} onClick={() => void act(r, 'deny')} className="px-3 py-1.5 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 font-bold hover:bg-rose-100 disabled:opacity-50 cursor-pointer">Refuser</button>
            </>
          )}
          {r.status === 'granted' && (
            <>
              <span className="px-3 py-1.5 rounded-lg bg-slate-900 text-white font-mono font-black tracking-widest text-sm">{r.code}</span>
              <span className="text-slate-600">À communiquer à l’enseignant</span>
              <button type="button" disabled={!!busy} onClick={() => void act(r, 'grant', true)} className="px-2.5 py-1.5 rounded-lg border border-slate-300 font-bold hover:bg-slate-50 disabled:opacity-50 cursor-pointer">Nouveau code</button>
              <button type="button" disabled={!!busy} onClick={() => void act(r, 'deny')} className="px-2.5 py-1.5 rounded-lg text-rose-700 border border-rose-200 font-bold hover:bg-rose-50 disabled:opacity-50 cursor-pointer">Annuler</button>
            </>
          )}
          {r.status === 'used' && <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 font-bold">Rouvert jusqu’à {new Date(r.unlockedUntil as string).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span>}
        </div>
      ))}
    </div>
  );
}
