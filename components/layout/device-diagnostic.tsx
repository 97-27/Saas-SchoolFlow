'use client';

import React, { useState } from 'react';
import { Stethoscope, X, RefreshCw, Wrench } from 'lucide-react';
import { getLiveStudents } from '@/lib/data/live-store';

type Report = {
  slug: string;
  role: string;
  online: boolean;
  localStudents: number;
  serverStudents: number | null;
  fromDatabase: boolean | null;
  serverInvoices: number | null;
  pending: number;
  error: string;
  at: string;
};

const REPAIR_PREFIXES = [
  'schoolflow_registered_students_v1',
  'schoolflow_registered_invoices_v1',
  'schoolflow_db_students_snapshot_v1_',
  'schoolflow_db_invoice_numbers_v1_',
  'schoolflow_kv_cursor_v1_',
  'schoolflow_kv_migrated_v1_',
];

/** « Diagnostic de cet appareil » : compare ce que l'appareil affiche avec ce que la base contient, et le répare. */
export function DeviceDiagnostic({ schoolSlug, onOpen }: { schoolSlug: string; onOpen?: () => void }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const slug = schoolSlug === 'college-excellence' ? 'epc-manoi' : schoolSlug;

  const run = async () => {
    setBusy(true);
    const r: Report = {
      slug,
      role: '',
      online: typeof navigator !== 'undefined' ? navigator.onLine : true,
      localStudents: 0,
      serverStudents: null,
      fromDatabase: null,
      serverInvoices: null,
      pending: 0,
      error: '',
      at: new Date().toLocaleTimeString('fr-FR'),
    };
    try {
      r.role = String(JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || '{}').roleId || '—');
      r.localStudents = getLiveStudents([], slug).length;
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || '';
        if (k.startsWith('schoolflow_pending_student_saves_v1_')) {
          try {
            r.pending += Object.keys(JSON.parse(localStorage.getItem(k) || '{}')).length;
          } catch {}
        }
      }
    } catch {}
    try {
      const res = await fetch(`/api/sync?slug=${encodeURIComponent(slug)}&t=${Date.now()}`, { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        r.error = json?.error || `Le serveur a répondu « ${res.status} ».`;
      } else {
        r.serverStudents = Array.isArray(json.data?.students) ? json.data.students.length : null;
        r.fromDatabase = json.data?.studentsFromDatabase === true;
        r.serverInvoices = Array.isArray(json.data?.invoices) ? json.data.invoices.length : null;
      }
    } catch {
      r.error = 'Le serveur ne répond pas (connexion coupée ou trop lente).';
    }
    setReport(r);
    setBusy(false);
  };

  const repair = () => {
    try {
      const doomed: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i) || '';
        if (REPAIR_PREFIXES.some((p) => k.startsWith(p))) doomed.push(k);
      }
      doomed.forEach((k) => localStorage.removeItem(k));
    } catch {}
    window.location.reload();
  };

  const openIt = () => {
    onOpen?.();
    setOpen(true);
    void run();
  };

  const mismatch = report && report.serverStudents !== null && report.serverStudents !== report.localStudents;
  const row = (label: string, value: React.ReactNode) => (
    <div className="flex items-center justify-between gap-3 py-1.5 border-b border-slate-100 text-xs">
      <span className="text-slate-500 font-semibold">{label}</span>
      <span className="font-extrabold text-slate-900 text-right">{value}</span>
    </div>
  );

  return (
    <>
      <button
        type="button"
        onClick={openIt}
        className="w-full px-4 py-2 rounded-xl text-xs font-bold text-slate-700 bg-slate-50 hover:bg-slate-100 flex items-center justify-center gap-2 border border-slate-200 transition-colors cursor-pointer"
      >
        <Stethoscope className="w-4 h-4 text-emerald-600" />
        <span>Diagnostic de cet appareil</span>
      </button>
      {open && (
        <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-slate-950/70 backdrop-blur-sm">
          <div className="w-full max-w-md bg-white rounded-3xl border border-emerald-100 shadow-2xl p-5 space-y-3 max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                <Stethoscope className="w-5 h-5 text-emerald-600" /> Diagnostic de l’appareil
              </h3>
              <button type="button" onClick={() => setOpen(false)} className="p-1.5 rounded-xl text-slate-400 hover:text-slate-700 cursor-pointer" aria-label="Fermer">
                <X className="w-5 h-5" />
              </button>
            </div>
            {busy && !report && <p className="text-xs text-slate-500">Vérification en cours…</p>}
            {report && (
              <div>
                {row('École', report.slug)}
                {row('Poste connecté', report.role)}
                {row('Connexion internet', report.online ? '✅ oui' : '❌ coupée')}
                {row('Élèves affichés sur cet appareil', report.localStudents)}
                {row('Élèves dans la base', report.serverStudents === null ? '— (non reçu)' : report.serverStudents)}
                {row('Liste lue depuis la base', report.fromDatabase === null ? '—' : report.fromDatabase ? '✅ oui' : '⚠️ non (réponse de secours)')}
                {row('Reçus dans la base', report.serverInvoices === null ? '—' : report.serverInvoices)}
                {row('Inscriptions en attente d’envoi', report.pending)}
                {row('Vérifié à', report.at)}
                {report.error && <p className="mt-2 text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl p-2.5">{report.error}</p>}
                <p
                  className={`mt-3 text-xs font-bold rounded-xl p-2.5 border ${
                    report.error || mismatch || report.fromDatabase === false
                      ? 'text-amber-900 bg-amber-50 border-amber-200'
                      : 'text-emerald-800 bg-emerald-50 border-emerald-200'
                  }`}
                >
                  {report.error
                    ? 'Le serveur est injoignable : vérifiez la connexion puis relancez le diagnostic.'
                    : mismatch
                      ? 'Cet appareil ne montre pas la même chose que la base : appuyez sur « Réparer cet appareil ».'
                      : report.fromDatabase === false
                        ? 'La base n’a pas répondu à temps : relancez le diagnostic dans un instant.'
                        : 'Tout est en ordre : cet appareil est aligné sur la base.'}
                </p>
              </div>
            )}
            <div className="flex flex-col sm:flex-row gap-2 pt-1">
              <button
                type="button"
                onClick={() => void run()}
                disabled={busy}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`w-4 h-4 ${busy ? 'animate-spin' : ''}`} /> Relancer
              </button>
              <button
                type="button"
                onClick={repair}
                className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer"
              >
                <Wrench className="w-4 h-4" /> Réparer cet appareil
              </button>
            </div>
            <p className="text-[11px] text-slate-500 leading-relaxed">
              « Réparer » vide seulement la copie gardée sur cet appareil puis recharge tout depuis la base : aucune donnée de l’école n’est perdue. Les inscriptions en attente d’envoi sont conservées.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
