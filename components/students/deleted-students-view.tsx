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
  CalendarDays,
  BedDouble,
} from 'lucide-react';
import { DELETION_REASONS, reasonLabel, type DeletedStudentRecord } from '@/lib/data/deleted-students';
import { getLiveSchool } from '@/lib/data/live-store';
import { printOnePage } from '@/lib/client/print-one-page';

/**
 * ÉLÈVES SUPPRIMÉS
 * Mémoire de tous les élèves retirés de l'école : pourquoi (motif choisi ou écrit), qui, quand, et
 * où ils en étaient (inscription, scolarité, versements, reçus). Rien n'est perdu de vue.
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

export function DeletedStudentsView({ schoolSlug }: { schoolSlug: string }) {
  const slug = schoolSlug === 'college-excellence' ? 'epc-manoi' : schoolSlug;
  const [items, setItems] = useState<DeletedStudentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [reasonFilter, setReasonFilter] = useState('all');
  const [classFilter, setClassFilter] = useState('all');
  const [open, setOpen] = useState<DeletedStudentRecord | null>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [schoolName, setSchoolName] = useState('');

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
    } catch {}
  }, [load, slug]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(null);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open]);

  const classes = useMemo(() => Array.from(new Set(items.map((i) => i.student.grade).filter(Boolean))).sort((a, b) => a.localeCompare(b, 'fr')), [items]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return items.filter(
      (i) =>
        (reasonFilter === 'all' || i.reasonId === reasonFilter) &&
        (classFilter === 'all' || i.student.grade === classFilter) &&
        (!q ||
          i.student.fullName.toLowerCase().includes(q) ||
          i.student.studentNumber.toLowerCase().includes(q) ||
          i.student.matricule.toLowerCase().includes(q) ||
          i.student.guardianName.toLowerCase().includes(q) ||
          i.note.toLowerCase().includes(q))
    );
  }, [items, query, reasonFilter, classFilter]);

  const stats = useMemo(() => {
    const paid = filtered.reduce((s, i) => s + i.finance.paidAmount, 0);
    const owed = filtered.reduce((s, i) => s + i.finance.balanceRemaining, 0);
    const counts = new Map<string, number>();
    filtered.forEach((i) => counts.set(i.reasonId, (counts.get(i.reasonId) || 0) + 1));
    const top = Array.from(counts.entries()).sort((a, b) => b[1] - a[1])[0];
    return { paid, owed, top: top ? `${reasonLabel(top[0])} (${top[1]})` : '—' };
  }, [filtered]);

  const printSheet = () => {
    if (!sheetRef.current || !open) return;
    void printOnePage(sheetRef.current.outerHTML, { title: `Élève supprimé — ${open.student.fullName}`, minScale: 0.6 });
  };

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
              {items.length} élève{items.length > 1 ? 's' : ''} retiré{items.length > 1 ? 's' : ''} de l’école • motif, scolarité et versements gardés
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

      {/* Chiffres */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatTile label="Élèves supprimés" value={String(filtered.length)} tone="text-slate-900" />
        <StatTile label="Déjà payé" value={money(stats.paid)} tone="text-emerald-700" />
        <StatTile label="Reste dû" value={money(stats.owed)} tone="text-rose-600" />
        <StatTile label="Motif le plus fréquent" value={stats.top} tone="text-slate-900 !text-sm sm:!text-base" />
      </div>

      {/* Filtres */}
      <div className="bg-white p-4 rounded-3xl border border-slate-200/80 shadow-xs flex flex-col lg:flex-row gap-2.5">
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
          {filtered.map((i) => (
            <button
              key={i.id}
              type="button"
              onClick={() => setOpen(i)}
              className="text-left bg-white p-4 rounded-3xl border border-slate-200/80 shadow-xs hover:border-emerald-300 hover:shadow-md transition cursor-pointer space-y-3"
            >
              <div className="flex items-start gap-3">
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
              <ReasonChip id={i.reasonId} />
              {i.note && <p className="text-xs text-slate-600 line-clamp-2">{i.note}</p>}
              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-slate-100">
                <div>
                  <p className="text-[11px] text-slate-400 font-bold uppercase tracking-wider">Payé</p>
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
          ))}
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
                {open.student.isBoarding && (
                  <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-700 bg-indigo-50 border border-indigo-100 px-2.5 py-1 rounded-lg">
                    <BedDouble className="w-3.5 h-3.5" /> Était à l’internat
                  </p>
                )}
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

              {/* Scolarité */}
              <section className="space-y-2">
                <h3 className="flex items-center gap-1.5 text-xs font-extrabold text-slate-900 uppercase tracking-wider">
                  <Wallet className="w-4 h-4 text-emerald-600" /> Scolarité au moment de la suppression
                </h3>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  <InfoRow label="Frais d’inscription" value={money(open.finance.registrationFee)} />
                  <InfoRow label="Scolarité" value={money(open.finance.tuitionAmount)} />
                  <InfoRow label="Réduction" value={money(open.finance.discountAmount)} />
                  <InfoRow label="Net à payer" value={money(open.finance.netAmount)} />
                  <InfoRow label="Statut" value={STATUS_LABEL[open.finance.tuitionStatus] || open.finance.tuitionStatus} />
                  <div>
                    <p className="text-[11px] font-bold uppercase tracking-wider text-slate-400">Déjà payé / Reste</p>
                    <p className="text-xs font-extrabold">
                      <span className="text-emerald-700">{money(open.finance.paidAmount)}</span>
                      <span className="text-slate-300"> / </span>
                      <span className={open.finance.balanceRemaining > 0 ? 'text-rose-600' : 'text-slate-700'}>{money(open.finance.balanceRemaining)}</span>
                    </p>
                  </div>
                </div>

                {open.finance.versements.length > 0 && (
                  <div className="overflow-x-auto rounded-2xl border border-slate-200">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="py-2 px-3 text-left">Versement</th>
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
                    <Receipt className="w-4 h-4 text-emerald-600" /> Reçus et prestations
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

              {open.student.notes && (
                <p className="text-xs text-slate-500 flex items-start gap-1.5">
                  <CalendarDays className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                  <span>{open.student.notes}</span>
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
