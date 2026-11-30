'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  UserX,
  Search,
  RefreshCw,
  X,
  Printer,
  Wallet,
  AlertTriangle,
  Loader2,
  Phone,
  GraduationCap,
  Receipt,
  BedDouble,
  RotateCcw,
  CheckCircle2,
  UtensilsCrossed,
  Bus,
} from 'lucide-react';
import { DELETION_REASONS, reasonLabel, type DeletedService, type DeletedStudentRecord } from '@/lib/data/deleted-students';
import { getLiveSchool, syncSchoolDataWithServer } from '@/lib/data/live-store';
import { getJournal, restoreJournalEntry } from '@/lib/supabase/remote';
import { FOUNDER_ROLES } from '@/lib/auth/roles';
import { printOnePage } from '@/lib/client/print-one-page';

/**
 * ÉLÈVES SUPPRIMÉS
 * Mémoire de tous les élèves retirés de l'école : pourquoi (motif choisi ou écrit), qui, quand, et
 * où ils en étaient (inscription, scolarité, frais annexes, tenue, internat, cantine, transport,
 * versements, reçus). Le Fondateur et le DGA peuvent restaurer un élève ou une sélection.
 */

const money = (v: unknown) => `${new Intl.NumberFormat('fr-FR').format(Math.round(Number(v) || 0))} F`;

function fmtDate(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' });
}
function fmtDateTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

const ROLE_NAMES: Record<string, string> = {
  fondateur: 'Fondateur',
  fondateur_adjoint: 'Fondateur adjoint (DGA)',
  directeur: 'Directeur des Études',
  comptable: 'Comptable',
};

const REASON_STYLE: Record<string, string> = {
  parents: 'bg-sky-50 text-sky-700 border-sky-200',
  transfert: 'bg-violet-50 text-violet-700 border-violet-200',
  demenagement: 'bg-teal-50 text-teal-700 border-teal-200',
  impayes: 'bg-amber-50 text-amber-800 border-amber-200',
  discipline: 'bg-rose-50 text-rose-700 border-rose-200',
  abandon: 'bg-orange-50 text-orange-700 border-orange-200',
  doublon: 'bg-slate-100 text-slate-700 border-slate-200',
  autre: 'bg-slate-100 text-slate-700 border-slate-200',
};

const STATUS_LABEL: Record<string, string> = { paid: 'Soldé', partial: 'Partiel', unpaid: 'Non payé' };

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
}

function ReasonChip({ id }: { id: string }) {
  return (
    <span className={`inline-flex items-center px-2 py-0.5 rounded-lg border text-[11px] font-bold ${REASON_STYLE[id] || REASON_STYLE.autre}`}>
      {reasonLabel(id)}
    </span>
  );
}

function StatTile({ label, value, tone }: { label: string; value: string; tone: string }) {
  return (
    <div className="bg-white p-4 rounded-3xl border border-slate-200/80 shadow-xs">
      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <p className={`mt-1 text-lg sm:text-xl font-extrabold font-heading tracking-tight ${tone}`}>{value}</p>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value?: string }) {
  return (
    <div className="min-w-0">
      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">{label}</p>
      <p className="text-xs font-semibold text-slate-800 break-words">{value || '—'}</p>
    </div>
  );
}

/** Une ligne du tableau financier : ce qui était dû, ce qui a été payé, ce qui reste. */
interface FinanceRow {
  label: string;
  sub?: string;
  due: number | null;
  paid: number | null;
  /** Texte à la place des montants (« Non inscrit », « Payé »…). */
  text?: string;
  muted?: boolean;
}

function serviceRow(label: string, s: DeletedService | undefined, extra: string): FinanceRow {
  if (!s || !s.subscribed) return { label, text: 'Non inscrit', due: null, paid: null, muted: true };
  const months = s.paidMonths.length ? `Mois payés (${s.paidMonths.length}/9) : ${s.paidMonths.join(', ')}` : 'Aucun mois payé';
  const parts = [s.detail, extra, `Tarif ${money(s.monthlyRate)}/mois`, s.discount > 0 ? `remise ${money(s.discount)}` : '', months].filter(Boolean);
  return { label, sub: parts.join(' • '), due: s.dueAmount, paid: s.paidAmount };
}

function buildFinanceRows(r: DeletedStudentRecord): FinanceRow[] {
  const f = r.finance;
  const rows: FinanceRow[] = [];
  rows.push(
    f.registrationFee > 0
      ? { label: 'Inscription', sub: `Droits d’inscription (${r.student.enrollmentType === 'ancien' ? 'ancien élève' : 'nouvel élève'})`, due: f.registrationFee, paid: f.registrationFee }
      : { label: 'Inscription', text: 'Aucun droit enregistré', due: null, paid: null, muted: true }
  );
  rows.push({
    label: 'Scolarité',
    sub:
      f.discountAmount > 0
        ? `${money(f.tuitionAmount)} − réduction ${money(f.discountAmount)} = ${money(f.netAmount)}`
        : `Scolarité annuelle ${money(f.tuitionAmount)}`,
    due: f.netAmount,
    paid: f.paidAmount,
  });
  (r.extraFees || []).forEach((x) => {
    if (x.legacy) rows.push({ label: x.label, text: x.legacy === 'paid' ? 'Payé (montant non noté)' : 'Non payé', due: null, paid: null });
    else rows.push({ label: x.label, sub: x.date ? `Dernier versement le ${fmtDate(x.date)}` : undefined, due: x.total, paid: x.paid });
  });
  const hasDetail = Boolean(r.services);
  rows.push(serviceRow('Internat', r.services?.internat, ''));
  rows.push(serviceRow('Cantine', r.services?.cantine, ''));
  rows.push(serviceRow('Transport', r.services?.transport, ''));
  if (!hasDetail) rows.push({ label: 'Prestations', text: 'Non conservées (ancienne suppression)', due: null, paid: null, muted: true });
  return rows;
}

export function DeletedStudentsView({ schoolSlug }: { schoolSlug: string }) {
  const slug = schoolSlug === 'college-excellence' ? 'epc-manoi' : schoolSlug;
  const [items, setItems] = useState<DeletedStudentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [reasonFilter, setReasonFilter] = useState('all');
  const [classFilter, setClassFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'deleted' | 'restored' | 'all'>('deleted');
  const [open, setOpen] = useState<DeletedStudentRecord | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<DeletedStudentRecord[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const [roleId, setRoleId] = useState('');
  const [userName, setUserName] = useState('');
  const [schoolName, setSchoolName] = useState('');
  const sheetRef = useRef<HTMLDivElement>(null);

  const canRestore = FOUNDER_ROLES.includes(roleId);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/deleted-students', { cache: 'no-store' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) throw new Error(data?.error || 'Chargement impossible.');
      setItems(Array.isArray(data.items) ? data.items : []);
    } catch (e: any) {
      setError(e?.message || 'Chargement impossible. Vérifiez la connexion puis réessayez.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    try {
      setSchoolName(getLiveSchool(slug)?.name || '');
      const s = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || '{}');
      setRoleId(s.roleId || '');
      setUserName(s.fullName || s.name || '');
    } catch {}
  }, [load, slug]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 7000);
    return () => clearTimeout(t);
  }, [toast]);

  const classes = useMemo(() => Array.from(new Set(items.map((i) => i.student.grade).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'fr')), [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter(
      (i) =>
        (statusFilter === 'all' || (statusFilter === 'restored' ? Boolean(i.restoredAt) : !i.restoredAt)) &&
        (reasonFilter === 'all' || i.reasonId === reasonFilter) &&
        (classFilter === 'all' || i.student.grade === classFilter) &&
        (!q ||
          i.student.fullName.toLowerCase().includes(q) ||
          i.student.studentNumber.toLowerCase().includes(q) ||
          i.student.matricule.toLowerCase().includes(q) ||
          i.student.guardianName.toLowerCase().includes(q) ||
          i.note.toLowerCase().includes(q))
    );
  }, [items, query, reasonFilter, classFilter, statusFilter]);

  const restorable = useMemo(() => filtered.filter((i) => !i.restoredAt), [filtered]);
  const selectedRecords = useMemo(() => items.filter((i) => selected.has(i.id) && !i.restoredAt), [items, selected]);

  const stats = useMemo(() => {
    const paid = filtered.reduce((s, i) => s + i.finance.paidAmount, 0);
    const owed = filtered.reduce((s, i) => s + i.finance.balanceRemaining, 0);
    const counts = new Map<string, number>();
    filtered.forEach((i) => counts.set(i.reasonId, (counts.get(i.reasonId) || 0) + 1));
    const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0];
    return { paid, owed, top: top ? `${reasonLabel(top[0])} (${top[1]})` : '—' };
  }, [filtered]);

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allSelected = restorable.length > 0 && restorable.every((i) => selected.has(i.id));
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(restorable.map((i) => i.id)));

  const restore = async (recs: DeletedStudentRecord[]) => {
    setConfirm(null);
    if (recs.length === 0) return;
    setBusy(true);
    try {
      const journal = await getJournal('trash', slug);
      if (!journal || !journal.available) {
        setToast({ ok: false, text: 'La Corbeille est indisponible pour le moment. Réessayez dans un instant.' });
        return;
      }
      const done: string[] = [];
      const failed: string[] = [];
      for (const rec of recs) {
        const entry = journal.entries
          .filter((e) => e.op === 'DELETE' && e.table === 'students' && !e.restoredAt && (e.studentId === rec.id || e.rowId === rec.id))
          .sort((a, b) => (a.at < b.at ? 1 : -1))[0];
        if (!entry) {
          failed.push(rec.student.fullName);
          continue;
        }
        const res = await restoreJournalEntry(entry.id, slug);
        if (res.ok) done.push(rec.id);
        else failed.push(rec.student.fullName);
      }
      if (done.length > 0) {
        await fetch('/api/deleted-students', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'restored', ids: done, by: userName }),
        }).catch(() => {});
        syncSchoolDataWithServer(slug, true);
      }
      setSelected(new Set());
      setOpen(null);
      await load();
      const okText = done.length > 0 ? `${done.length} élève${done.length > 1 ? 's' : ''} restauré${done.length > 1 ? 's' : ''} avec ses reçus et prestations.` : '';
      const koText =
        failed.length > 0
          ? `Impossible de restaurer : ${failed.slice(0, 4).join(', ')}${failed.length > 4 ? '…' : ''} (introuvable dans la Corbeille : trop ancien ou jamais enregistré en base).`
          : '';
      setToast({ ok: done.length > 0, text: [okText, koText].filter(Boolean).join(' ') });
    } catch {
      setToast({ ok: false, text: 'La restauration a échoué. Vérifiez la connexion puis réessayez.' });
    } finally {
      setBusy(false);
    }
  };

  const printSheet = () => {
    if (!sheetRef.current || !open) return;
    void printOnePage(sheetRef.current.outerHTML, { title: `Élève supprimé — ${open.student.fullName}`, minScale: 0.55 });
  };

  const rows = open ? buildFinanceRows(open) : [];
  const totalPaid = rows.reduce((s, r) => s + (r.paid || 0), 0);
  const totalDue = rows.reduce((s, r) => s + (r.due || 0), 0);
  const totalRest = rows.reduce((s, r) => s + Math.max(0, (r.due || 0) - (r.paid || 0)), 0);

  return (
    <div className="space-y-6 pb-12">
      {/* En-tête */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center shrink-0">
            <UserX className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg sm:text-xl lg:text-2xl font-extrabold text-slate-900 tracking-tight font-heading">Élèves supprimés</h1>
            <p className="text-xs text-slate-500">
              {items.filter((i) => !i.restoredAt).length} supprimé{items.filter((i) => !i.restoredAt).length > 1 ? 's' : ''} • motif, scolarité, prestations et versements gardés
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 disabled:opacity-60 cursor-pointer self-start"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualiser
        </button>
      </div>

      {toast && (
        <div
          className={`p-3.5 rounded-2xl border text-xs font-semibold flex items-start gap-2 ${
            toast.ok ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {toast.ok ? <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" /> : <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />}
          <span className="flex-1">{toast.text}</span>
          <button type="button" onClick={() => setToast(null)} aria-label="Fermer" className="cursor-pointer opacity-60 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Chiffres */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile label="Élèves affichés" value={String(filtered.length)} tone="text-slate-900" />
        <StatTile label="Scolarité déjà payée" value={money(stats.paid)} tone="text-emerald-700" />
        <StatTile label="Scolarité restant due" value={money(stats.owed)} tone="text-rose-600" />
        <StatTile label="Motif le plus fréquent" value={stats.top} tone="text-slate-900 !text-sm sm:!text-base" />
      </div>

      {/* Filtres */}
      <div className="bg-white p-4 rounded-3xl border border-slate-200/80 shadow-xs space-y-2.5">
        <div className="flex flex-col lg:flex-row gap-2.5">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Nom, numéro, matricule, parent ou motif…"
              className="w-full pl-9 pr-3 py-2 text-xs rounded-xl bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500"
            />
          </div>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as any);
              setSelected(new Set());
            }}
            className="px-3 py-2 text-xs font-medium rounded-xl bg-white border border-slate-200 text-slate-700 cursor-pointer"
          >
            <option value="deleted">Supprimés</option>
            <option value="restored">Restaurés</option>
            <option value="all">Tous</option>
          </select>
          <select
            value={reasonFilter}
            onChange={(e) => setReasonFilter(e.target.value)}
            className="px-3 py-2 text-xs font-medium rounded-xl bg-white border border-slate-200 text-slate-700 cursor-pointer"
          >
            <option value="all">Tous les motifs</option>
            {DELETION_REASONS.map((r) => (
              <option key={r.id} value={r.id}>
                {r.label}
              </option>
            ))}
          </select>
          <select
            value={classFilter}
            onChange={(e) => setClassFilter(e.target.value)}
            className="px-3 py-2 text-xs font-medium rounded-xl bg-white border border-slate-200 text-slate-700 cursor-pointer"
          >
            <option value="all">Toutes les classes</option>
            {classes.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
        </div>

        {/* Restauration en groupe */}
        {restorable.length > 0 &&
          (canRestore ? (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2.5 border-t border-slate-100">
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none">
                <input type="checkbox" checked={allSelected} onChange={toggleAll} className="w-4 h-4 accent-emerald-600 cursor-pointer" />
                Tout sélectionner ({restorable.length})
              </label>
              <button
                type="button"
                disabled={selectedRecords.length === 0 || busy}
                onClick={() => setConfirm(selectedRecords)}
                className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                Restaurer la sélection ({selectedRecords.length})
              </button>
            </div>
          ) : (
            <p className="pt-2.5 border-t border-slate-100 text-[11px] text-slate-500">Seuls le Fondateur et le DGA peuvent restaurer un élève.</p>
          ))}
      </div>

      {/* Liste */}
      {error ? (
        <div className="p-4 rounded-2xl bg-rose-50 border border-rose-200 text-xs text-rose-800 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      ) : loading && items.length === 0 ? (
        <div className="py-16 flex items-center justify-center text-slate-400">
          <Loader2 className="w-6 h-6 animate-spin" />
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-16 text-center bg-white rounded-3xl border border-dashed border-slate-300">
          <UserX className="w-9 h-9 text-slate-300 mx-auto" />
          <p className="mt-2 text-sm font-bold text-slate-700">{items.length === 0 ? 'Aucun élève supprimé' : 'Aucun résultat'}</p>
          <p className="text-xs text-slate-500 mt-0.5 px-4">
            {items.length === 0
              ? 'Les élèves que vous supprimerez apparaîtront ici avec leur motif et leur situation financière.'
              : 'Modifiez la recherche ou les filtres.'}
          </p>
        </div>
      ) : (
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {filtered.map((i) => {
            const sv = i.services;
            return (
              <div
                key={i.id}
                className={`relative bg-white rounded-3xl border shadow-xs transition ${
                  selected.has(i.id) ? 'border-emerald-400 ring-2 ring-emerald-500/15' : 'border-slate-200/80 hover:border-emerald-300 hover:shadow-md'
                }`}
              >
                {canRestore && !i.restoredAt && (
                  <label className="absolute top-3.5 right-3.5 z-10 p-1 cursor-pointer" title="Sélectionner pour restaurer">
                    <input type="checkbox" checked={selected.has(i.id)} onChange={() => toggle(i.id)} className="w-4 h-4 accent-emerald-600 cursor-pointer" />
                  </label>
                )}
                <button type="button" onClick={() => setOpen(i)} className="w-full text-left p-4 space-y-3 cursor-pointer">
                  <div className="flex items-start gap-3 pr-6">
                    <div className="w-11 h-11 rounded-2xl bg-slate-100 text-slate-600 font-extrabold text-sm flex items-center justify-center shrink-0 overflow-hidden">
                      {i.student.avatar ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={i.student.avatar} alt="" className="w-full h-full object-cover" />
                      ) : (
                        initials(i.student.fullName)
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-extrabold text-slate-900 truncate">{i.student.fullName}</p>
                      <p className="text-xs text-slate-500 truncate">
                        {i.student.grade || 'Classe inconnue'}
                        {i.student.studentNumber ? ` • ${i.student.studentNumber}` : ''}
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <ReasonChip id={i.reasonId} />
                    {i.restoredAt && (
                      <span className="inline-flex items-center px-2 py-0.5 rounded-lg border text-[11px] font-bold bg-emerald-50 text-emerald-700 border-emerald-200">
                        Restauré le {fmtDate(i.restoredAt)}
                      </span>
                    )}
                    {sv?.internat?.subscribed && <span className="px-2 py-0.5 rounded-lg bg-indigo-50 text-indigo-700 text-[11px] font-bold">Internat</span>}
                    {sv?.cantine?.subscribed && <span className="px-2 py-0.5 rounded-lg bg-orange-50 text-orange-700 text-[11px] font-bold">Cantine</span>}
                    {sv?.transport?.subscribed && <span className="px-2 py-0.5 rounded-lg bg-sky-50 text-sky-700 text-[11px] font-bold">Transport</span>}
                  </div>
                  {i.note && <p className="text-xs text-slate-600 line-clamp-2">{i.note}</p>}
                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
                    <div>
                      <p className="text-[11px] text-slate-400 font-bold uppercase tracking-wider">Scolarité payée</p>
                      <p className="text-xs font-extrabold text-emerald-700">{money(i.finance.paidAmount)}</p>
                    </div>
                    <div>
                      <p className="text-[11px] text-slate-400 font-bold uppercase tracking-wider">Reste dû</p>
                      <p className={`text-xs font-extrabold ${i.finance.balanceRemaining > 0 ? 'text-rose-600' : 'text-slate-700'}`}>
                        {money(i.finance.balanceRemaining)}
                      </p>
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Supprimé le {fmtDate(i.deletedAt)}
                    {i.deletedBy ? ` par ${i.deletedBy}` : ''}
                  </p>
                </button>
                {canRestore && !i.restoredAt && (
                  <div className="px-4 pb-4 -mt-1">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirm([i])}
                      className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      Restaurer cet élève
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Confirmation de restauration */}
      {confirm && (
        <div className="fixed inset-0 z-[150] flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md bg-white rounded-3xl border border-slate-200 shadow-2xl p-5 sm:p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
                <RotateCcw className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-base font-extrabold text-slate-900 font-heading tracking-tight">
                  Restaurer {confirm.length > 1 ? `${confirm.length} élèves` : 'cet élève'} ?
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 break-words">
                  {confirm.slice(0, 4).map((c) => c.student.fullName).join(', ')}
                  {confirm.length > 4 ? '…' : ''}
                </p>
              </div>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              {confirm.length > 1 ? 'Ils retrouvent' : 'Il retrouve'} leur place dans leur classe, avec leurs reçus et leurs prestations (internat, cantine, transport).
            </p>
            <div className="flex items-center justify-end gap-2.5">
              <button type="button" onClick={() => setConfirm(null)} className="px-4 py-2.5 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer">
                Annuler
              </button>
              <button
                type="button"
                onClick={() => void restore(confirm)}
                className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-md shadow-emerald-600/30 cursor-pointer"
              >
                Restaurer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fiche détaillée */}
      {open && (
        <div
          className="fixed inset-0 z-[140] flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-3 sm:p-4"
          onMouseDown={(e) => e.target === e.currentTarget && setOpen(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-3xl max-h-[calc(100dvh-1.5rem)] overflow-y-auto bg-white rounded-3xl border border-slate-200 shadow-2xl">
            <div className="sticky top-0 z-10 flex items-center justify-between gap-2 px-4 sm:px-6 py-3 bg-white/95 backdrop-blur border-b border-slate-100">
              <p className="text-sm font-extrabold text-slate-900 font-heading truncate">Fiche de l’élève supprimé</p>
              <div className="flex items-center gap-1.5 shrink-0">
                {canRestore && !open.restoredAt && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setConfirm([open])}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restaurer
                  </button>
                )}
                <button
                  type="button"
                  onClick={printSheet}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  Imprimer
                </button>
                <button
                  type="button"
                  onClick={() => setOpen(null)}
                  aria-label="Fermer"
                  className="p-2 rounded-xl text-slate-400 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Contenu imprimable */}
            <div ref={sheetRef} className="p-4 sm:p-6 space-y-5 bg-white text-slate-800">
              <div className="text-center space-y-0.5 pb-3 border-b border-slate-200">
                {schoolName && <p className="text-xs font-bold uppercase tracking-widest text-slate-500">{schoolName}</p>}
                <p className="text-lg font-extrabold text-slate-900 font-heading">Fiche d’élève supprimé</p>
                <p className="text-xs text-slate-500">
                  Supprimé le {fmtDateTime(open.deletedAt)}
                  {open.deletedBy ? ` par ${open.deletedBy}` : ''}
                  {open.deletedRole ? ` (${ROLE_NAMES[open.deletedRole] || open.deletedRole})` : ''}
                </p>
                {open.restoredAt && <p className="text-xs font-bold text-emerald-700">Restauré le {fmtDateTime(open.restoredAt)}{open.restoredBy ? ` par ${open.restoredBy}` : ''}</p>}
              </div>

              {/* Identité */}
              <div className="flex items-start gap-3">
                <div className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-600 font-extrabold flex items-center justify-center shrink-0 overflow-hidden">
                  {open.student.avatar ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={open.student.avatar} alt="" className="w-full h-full object-cover" />
                  ) : (
                    initials(open.student.fullName)
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-base font-extrabold text-slate-900 break-words">{open.student.fullName}</p>
                  <p className="text-xs text-slate-500">
                    {open.student.grade || 'Classe inconnue'}
                    {open.student.studentNumber ? ` • N° ${open.student.studentNumber}` : ''}
                    {open.student.matricule ? ` • Matricule ${open.student.matricule}` : ''}
                  </p>
                </div>
              </div>

              {/* Motif */}
              <div className="p-4 rounded-2xl bg-rose-50/60 border border-rose-100 space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-rose-500">Motif de la suppression</p>
                <ReasonChip id={open.reasonId} />
                {open.note ? (
                  <p className="text-xs text-slate-700 whitespace-pre-wrap leading-relaxed">{open.note}</p>
                ) : (
                  <p className="text-xs text-slate-400">Aucune précision écrite.</p>
                )}
              </div>

              {/* Identité détaillée */}
              <section className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                  <GraduationCap className="w-4 h-4 text-emerald-600" /> Identité et inscription
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3">
                  <InfoRow label="Sexe" value={open.student.gender === 'female' ? 'Féminin' : open.student.gender === 'male' ? 'Masculin' : ''} />
                  <InfoRow label="Né(e) le" value={fmtDate(open.student.dateOfBirth)} />
                  <InfoRow label="Lieu de naissance" value={open.student.placeOfBirth} />
                  <InfoRow label="Inscrit le" value={fmtDate(open.student.enrollmentDate)} />
                  <InfoRow label="Type d’inscription" value={open.student.enrollmentType === 'ancien' ? 'Ancien élève' : 'Nouvel élève'} />
                  <InfoRow label="Adresse" value={open.student.address} />
                </div>
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {open.services?.internat?.subscribed || open.student.isBoarding ? (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-100 px-2.5 py-1 rounded-lg">
                      <BedDouble className="w-3.5 h-3.5" /> Était à l’internat
                    </span>
                  ) : null}
                  {open.services?.cantine?.subscribed && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-orange-700 bg-orange-50 border border-orange-100 px-2.5 py-1 rounded-lg">
                      <UtensilsCrossed className="w-3.5 h-3.5" /> Inscrit à la cantine
                    </span>
                  )}
                  {open.services?.transport?.subscribed && (
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-sky-700 bg-sky-50 border border-sky-100 px-2.5 py-1 rounded-lg">
                      <Bus className="w-3.5 h-3.5" /> Inscrit au transport
                    </span>
                  )}
                </div>
              </section>

              {/* Parent */}
              <section className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                  <Phone className="w-4 h-4 text-emerald-600" /> Parent / tuteur
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-3">
                  <InfoRow label="Nom" value={open.student.guardianName} />
                  <InfoRow label="Téléphone" value={open.student.guardianPhone} />
                  <InfoRow label="WhatsApp" value={open.student.whatsappPhone} />
                </div>
              </section>

              {/* Situation financière détaillée */}
              <section className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                  <Wallet className="w-4 h-4 text-emerald-600" /> Situation financière au moment de la suppression
                </h3>
                <div className="overflow-x-auto rounded-2xl border border-slate-200">
                  <table className="w-full text-xs">
                    <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                      <tr>
                        <th className="py-2 px-3 text-left">Rubrique</th>
                        <th className="py-2 px-3 text-right">À payer</th>
                        <th className="py-2 px-3 text-right">Payé</th>
                        <th className="py-2 px-3 text-right">Reste</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {rows.map((r) => {
                        const rest = r.due !== null && r.paid !== null ? Math.max(0, r.due - r.paid) : null;
                        return (
                          <tr key={r.label} className={r.muted ? 'text-slate-400' : ''}>
                            <td className="py-2.5 px-3 align-top">
                              <p className={`font-bold ${r.muted ? 'text-slate-400' : 'text-slate-900'}`}>{r.label}</p>
                              {r.sub && <p className="text-[11px] text-slate-500 leading-snug mt-0.5">{r.sub}</p>}
                            </td>
                            {r.text ? (
                              <td colSpan={3} className="py-2.5 px-3 text-right align-top font-semibold">
                                {r.text}
                              </td>
                            ) : (
                              <>
                                <td className="py-2.5 px-3 text-right align-top font-semibold text-slate-700">{money(r.due)}</td>
                                <td className="py-2.5 px-3 text-right align-top font-extrabold text-emerald-700">{money(r.paid)}</td>
                                <td className={`py-2.5 px-3 text-right align-top font-extrabold ${rest && rest > 0 ? 'text-rose-600' : 'text-slate-500'}`}>
                                  {rest && rest > 0 ? money(rest) : 'Soldé'}
                                </td>
                              </>
                            )}
                          </tr>
                        );
                      })}
                    </tbody>
                    <tfoot className="bg-slate-50 font-extrabold text-slate-900">
                      <tr>
                        <td className="py-2.5 px-3">Total</td>
                        <td className="py-2.5 px-3 text-right">{money(totalDue)}</td>
                        <td className="py-2.5 px-3 text-right text-emerald-700">{money(totalPaid)}</td>
                        <td className={`py-2.5 px-3 text-right ${totalRest > 0 ? 'text-rose-600' : 'text-slate-600'}`}>{totalRest > 0 ? money(totalRest) : 'Soldé'}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
                <p className="text-[11px] text-slate-500">
                  Statut de la scolarité : <b>{STATUS_LABEL[open.finance.tuitionStatus] || open.finance.tuitionStatus || '—'}</b>. Les droits d’inscription sont comptés comme réglés à l’inscription.
                </p>

                {open.finance.versements.length > 0 && (
                  <div className="overflow-x-auto rounded-2xl border border-slate-200">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="py-2 px-3 text-left">Versement de scolarité</th>
                          <th className="py-2 px-3 text-left">Date</th>
                          <th className="py-2 px-3 text-right">Montant</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {open.finance.versements.map((v) => (
                          <tr key={v.n}>
                            <td className="py-2 px-3 font-semibold text-slate-800">Versement {v.n}</td>
                            <td className="py-2 px-3 text-slate-600">{fmtDate(v.date)}</td>
                            <td className="py-2 px-3 text-right font-extrabold text-slate-900">{money(v.amount)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>

              {/* Reçus */}
              {open.receipts.length > 0 && (
                <section className="space-y-2">
                  <h3 className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                    <Receipt className="w-4 h-4 text-emerald-600" /> Reçus émis
                  </h3>
                  <div className="overflow-x-auto rounded-2xl border border-slate-200">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="py-2 px-3 text-left">Reçu</th>
                          <th className="py-2 px-3 text-left">Nature</th>
                          <th className="py-2 px-3 text-left">Date</th>
                          <th className="py-2 px-3 text-right">Payé</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {open.receipts.map((r, idx) => (
                          <tr key={`${r.number}-${idx}`}>
                            <td className="py-2 px-3 font-mono font-semibold text-slate-800">{r.number || '—'}</td>
                            <td className="py-2 px-3 text-slate-600">{r.feeType || '—'}</td>
                            <td className="py-2 px-3 text-slate-600">{fmtDate(r.date)}</td>
                            <td className="py-2 px-3 text-right font-extrabold text-slate-900">{money(r.paid)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </section>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
