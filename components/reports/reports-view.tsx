'use client';
import { currentAcademicYear } from '@/lib/data/school-calendar';

import { schoolPhonesText } from '@/lib/data/school-phones';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { printOnePage } from '@/lib/client/print-one-page';
import { Student, Invoice, School } from '@/lib/data/types';
import { formatFCFA, formatDate } from '@/lib/utils/formatters';
import { getLiveStudents, getLiveInvoices, getLiveSchool, DATA_UPDATED_EVENT } from '@/lib/data/live-store';
import {
  BarChart3,
  TrendingUp,
  Coins,
  Wallet,
  Users,
  Calendar,
  Download,
  Printer,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  PieChart,
  ArrowUpRight,
  ShieldCheck,
  Building2,
  GraduationCap,
  Sparkles,
  Layers,
  ChevronRight,
  Filter,
} from 'lucide-react';

interface ReportsViewProps {
  initialStudents: Student[];
  initialInvoices: Invoice[];
  school: School;
  schoolSlug: string;
}

export function ReportsView({
  initialStudents,
  initialInvoices,
  school,
  schoolSlug,
}: ReportsViewProps) {
  const [students, setStudents] = useState<Student[]>(initialStudents);
  const [invoices, setInvoices] = useState<Invoice[]>(initialInvoices);
  const [schoolState, setSchoolState] = useState<School>(school);
  const [selectedCycle, setSelectedCycle] = useState<'all' | 'maternelle' | 'primaire' | 'secondaire'>('all');
  const printRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setStudents(getLiveStudents(initialStudents, schoolSlug));
    setInvoices(getLiveInvoices(initialInvoices, schoolSlug));
    setSchoolState(getLiveSchool(schoolSlug, school));

    const handleUpdate = () => {
      setStudents(getLiveStudents(initialStudents, schoolSlug));
      setInvoices(getLiveInvoices(initialInvoices, schoolSlug));
      setSchoolState(getLiveSchool(schoolSlug, school));
    };

    window.addEventListener(DATA_UPDATED_EVENT, handleUpdate);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, handleUpdate);
  }, [initialStudents, initialInvoices, schoolSlug, school]);

  // Salaires versés et dépenses (hors salaires) : lus dans les mêmes données que les pages
  // Salaires et Dépenses, relus à chaque mise à jour.
  const [outflows, setOutflows] = useState<{ salaries: number; otherExpenses: number }>({ salaries: 0, otherExpenses: 0 });
  useEffect(() => {
    const read = () => {
      const pilot = !schoolSlug || schoolSlug === 'epc-manoi';
      const parse = (key: string): any[] => {
        try {
          const v = JSON.parse(localStorage.getItem(key) || '[]');
          return Array.isArray(v) ? v : [];
        } catch (e) {
          return [];
        }
      };
      // Salaires : un seul salaire par personne, par mois et par montant (doublons écartés).
      const seen = new Set<string>();
      let salaries = 0;
      for (const s of parse(pilot ? 'schoolflow_staff_salaries_v1' : `schoolflow_staff_salaries_v1_${schoolSlug}`)) {
        if (!s || typeof s !== 'object') continue;
        const key = [String(s.staffName || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(), s.payPeriod, s.netSalary].join('|');
        if (seen.has(key)) continue;
        seen.add(key);
        salaries += Number(s.netSalary) || 0;
      }
      let otherExpenses = 0;
      const expList = parse(`schoolflow_school_expenses_v1_${schoolSlug}`);
      const list = expList.length > 0 || !pilot ? expList : parse('schoolflow_school_expenses_v1');
      for (const e of list) {
        if (!e || typeof e !== 'object') continue;
        const amount = Number(e.amount) || 0;
        if (e.category === 'Salaires & Primes du Personnel') salaries += amount;
        else otherExpenses += amount;
      }
      setOutflows({ salaries, otherExpenses });
    };
    read();
    window.addEventListener(DATA_UPDATED_EVENT, read);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, read);
  }, [schoolSlug]);

  // Classification par cycles (Maternelle jusqu'au Lycée)
  const isMaternelle = (grade: string) => {
    if (!grade) return false;
    const g = grade.toLowerCase();
    return (
      g.includes('maternelle') ||
      g.includes('p.s.') ||
      g.includes('m.s.') ||
      g.includes('g.s.') ||
      g.includes('petite') ||
      g.includes('moyenne') ||
      g.includes('grande')
    );
  };

  const isPrimaire = (grade: string) => {
    if (!grade) return false;
    const g = grade.toUpperCase();
    return ['CP1', 'CP2', 'CE1', 'CE2', 'CM1', 'CM2'].some((p) => g.includes(p));
  };

  const isCollege = (grade: string) => {
    if (!grade) return false;
    const g = grade.toLowerCase();
    return (
      g.includes('6ème') ||
      g.includes('6eme') ||
      g.includes('6e') ||
      g.includes('5ème') ||
      g.includes('5eme') ||
      g.includes('5e') ||
      g.includes('4ème') ||
      g.includes('4eme') ||
      g.includes('4e') ||
      g.includes('3ème') ||
      g.includes('3eme') ||
      g.includes('3e')
    );
  };

  const isLycee = (grade: string) => {
    if (!grade) return false;
    const g = grade.toLowerCase();
    return (
      g.includes('2nde') ||
      g.includes('1ère') ||
      g.includes('1ere') ||
      g.includes('terminale') ||
      g.includes('tle')
    );
  };

  // Secondaire = collège + lycée réunis (de la 6ème à la Terminale)
  const isSecondaire = (grade: string) => isCollege(grade) || isLycee(grade);

  // Exigible = scolarité nette ; reste = exigible − encaissé (jamais négatif) ; taux = encaissé / exigible (max 100 %).
  // SCOLARITÉ UNIQUEMENT (jamais les droits d'inscription, frais annexes, tenue, cantine…) : l'encaissé
  // d'un élève est la somme de ses versements 1 à 5 — exactement ce qu'additionnent les blocs des
  // échéances —, ou son total payé quand le détail par versement n'a jamais été saisi.
  const exigibleOf = (s: Student) => (s.netAmount !== undefined ? s.netAmount : s.tuitionAmount || 0);
  const collectedOf = (s: Student) => {
    const inst: any = s.installments;
    const fromInst = inst ? [1, 2, 3, 4, 5].reduce((sum, i) => sum + (Number(inst[`versement${i}`]?.amount) || 0), 0) : 0;
    return fromInst > 0 ? fromInst : Number(s.paidAmount) || 0;
  };
  const rateOf = (collected: number, exigible: number) => (exigible > 0 ? Math.min(100, (collected / exigible) * 100).toFixed(1) : '100');

  // Filtrage des données
  const filteredStudents = useMemo(() => {
    return students.filter((s) => {
      if (selectedCycle === 'maternelle') return isMaternelle(s.grade);
      if (selectedCycle === 'primaire') return isPrimaire(s.grade);
      if (selectedCycle === 'secondaire') return isSecondaire(s.grade);
      return true;
    });
  }, [students, selectedCycle]);

  // Indicateurs Financiers Dynamiques Annuels (Strictement sur toute l'année scolaire)
  const stats = useMemo(() => {
    // Calcul par tranche de versement
    let v1Total = 0, v2Total = 0, v3Total = 0, v4Total = 0, v5Total = 0;

    filteredStudents.forEach((stu) => {
      const inst = stu.installments;

      // Uniquement le détail réellement enregistré — aucune estimation/répartition inventée
      // quand ce détail manque (même logique que le tableau de bord, revenue-summary.tsx) :
      // un dossier sans versement détaillé ne contribue à aucune des 5 tranches tant que la
      // saisie réelle n'a pas eu lieu, plutôt que d'afficher un chiffre qui n'existe pas.
      let p1 = 0, p2 = 0, p3 = 0, p4 = 0, p5 = 0;
      if (inst && (inst.versement1 || inst.versement2 || inst.versement3 || inst.versement4 || inst.versement5)) {
        p1 = inst.versement1?.amount || 0;
        p2 = inst.versement2?.amount || 0;
        p3 = inst.versement3?.amount || 0;
        p4 = inst.versement4?.amount || 0;
        p5 = inst.versement5?.amount || 0;
      } else if (stu.paidAmount && stu.paidAmount > 0) {
        // Montant réellement encaissé sur un dossier ancien jamais ventilé par tranche : classé
        // par défaut en 1ère échéance (jamais inventé, c'est le vrai total payé) plutôt que
        // d'en faire disparaître la trace de tout tableau de tranches.
        p1 = stu.paidAmount;
      }

      v1Total += p1;
      v2Total += p2;
      v3Total += p3;
      v4Total += p4;
      v5Total += p5;
    });

    const periodLabel = `Bilan Financier Annuel (${school.academicYear || currentAcademicYear()})`;
    const periodSub = 'Recouvrement cumulé de toutes les échéances sur toute l’année scolaire (Septembre à Juin)';

    // Montant exigible/encaissé = scolarité UNIQUEMENT (jamais les droits d'inscription, les
    // frais annexes ou la tenue, qui ne sont pas des montants chiffrés sur la fiche élève).
    // Le montant exigible omettait jusqu'ici les droits d'inscription (toujours réglés dès
    // l'inscription, cf. registrationFee), ne comptant que la scolarité — ce qui sous-évaluait
    // le budget exigible réel par cycle.
    const totalExigible = filteredStudents.reduce((acc, s) => acc + exigibleOf(s), 0);
    const totalCollected = filteredStudents.reduce((acc, s) => acc + collectedOf(s), 0);
    const totalOverdue = filteredStudents.reduce((acc, s) => acc + Math.max(0, exigibleOf(s) - collectedOf(s)), 0);
    const rate = rateOf(totalCollected, totalExigible);

    const girlsCount = filteredStudents.filter((s) => s.gender === 'female').length;
    const boysCount = filteredStudents.filter((s) => s.gender === 'male').length;
    const newCount = filteredStudents.filter((s) => s.enrollmentType === 'nouveau' || !s.enrollmentType).length;
    const returningCount = filteredStudents.filter((s) => s.enrollmentType === 'ancien').length;

    // Détail par cycle calculé directement sur les données élèves réelles
    const cyclesData = [
      { name: 'Maternelle (P.S. à G.S.)', check: isMaternelle, icon: Sparkles, color: 'emerald' },
      { name: 'Primaire (CP1 à CM2)', check: isPrimaire, icon: GraduationCap, color: 'blue' },
      { name: 'Secondaire (6ème à Tle)', check: isSecondaire, icon: Building2, color: 'amber' },
    ].map((c) => {
      const cycStus = students.filter((s) => c.check(s.grade));

      const cycExigible = cycStus.reduce((acc, s) => acc + exigibleOf(s), 0);
      const cycCollected = cycStus.reduce((acc, s) => acc + collectedOf(s), 0);
      const cycRemaining = cycStus.reduce((acc, s) => acc + Math.max(0, exigibleOf(s) - collectedOf(s)), 0);
      const cycRate = rateOf(cycCollected, cycExigible);

      return {
        ...c,
        studentsCount: cycStus.length,
        girls: cycStus.filter((s) => s.gender === 'female').length,
        boys: cycStus.filter((s) => s.gender === 'male').length,
        exigible: cycExigible,
        collected: cycCollected,
        remaining: cycRemaining,
        rate: cycRate,
      };
    });

    return {
      periodLabel,
      periodSub,
      totalStudents: filteredStudents.length,
      girlsCount,
      boysCount,
      newCount,
      returningCount,
      totalExigible,
      totalCollected,
      totalOverdue,
      rate,
      v1Total,
      v2Total,
      v3Total,
      v4Total,
      v5Total,
      cyclesData,
    };
  }, [filteredStudents, students]);

  // Bilan de l'école : toujours sur TOUS les élèves (les salaires et dépenses ne se répartissent
  // pas par cycle). Scolarité exigible seulement — les frais d'inscription ne sont pas comptés.
  const bilan = useMemo(() => {
    const exigibleAll = students.reduce((acc, s) => acc + exigibleOf(s), 0);
    return {
      exigibleAll,
      salaries: outflows.salaries,
      otherExpenses: outflows.otherExpenses,
      profit: exigibleAll - outflows.salaries - outflows.otherExpenses,
    };
  }, [students, outflows]);

  return (
    <div className="space-y-6 pb-12">
      {/* 0. Section Imprimable A4 Spécifique (Visible uniquement lors du Ctrl+P ou clic sur Imprimer) */}
      <div ref={printRef} className="hidden print:block bg-white text-slate-900 p-6 font-sans space-y-5">
        {/* Entête Officiel */}
        <div className="border-b-2 border-slate-900 pb-3 flex items-center justify-between gap-4">
          {/* Les deux logos de l'école : emblème du pays (gauche) et logo de l'établissement */}
          {schoolState.countryEmblemUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={schoolState.countryEmblemUrl} alt="" className="h-14 w-14 object-contain shrink-0" />
          )}
          <div className="flex-1 min-w-0 text-center space-y-1">
            <h1 className="text-base font-black font-heading uppercase text-slate-950 leading-tight break-words">
              {schoolState.name}
            </h1>
            {schoolState.shortName && schoolState.shortName !== schoolState.name ? (
              <p className="text-[11px] font-extrabold text-emerald-800 tracking-wider leading-snug">{schoolState.shortName}</p>
            ) : null}
            {schoolState.motto ? <p className="text-[10px] italic font-semibold text-amber-700 leading-snug">« {schoolState.motto} »</p> : null}
            {schoolState.slogan ? <p className="text-[10px] italic text-slate-600 leading-snug">{schoolState.slogan}</p> : null}
            {schoolPhonesText(schoolState) ? <p className="text-[10px] text-slate-700 font-medium leading-snug">Tél : {schoolPhonesText(schoolState)}</p> : null}
            {[schoolState.district, schoolState.city].filter(Boolean).length ? (
              <p className="text-[10px] text-slate-700 font-medium leading-snug">{[schoolState.district, schoolState.city].filter(Boolean).join(' — ')}</p>
            ) : null}
            {schoolState.ministryCode ? <p className="text-[10px] font-mono font-bold text-slate-900 leading-snug">Code établissement : {schoolState.ministryCode}</p> : null}
          </div>
          {schoolState.logoUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={schoolState.logoUrl} alt="" className="h-14 w-14 object-contain shrink-0" />
          )}
        </div>
        <p className="text-[10px] text-slate-500 text-right font-medium">
          Année scolaire {schoolState.academicYear} • Édité le {formatDate(new Date().toISOString().split('T')[0])}
        </p>

        {/* Titre */}
        <div className="text-center py-2 bg-slate-50 border border-slate-300 rounded-lg">
          <h2 className="text-sm font-black uppercase tracking-wide font-heading text-slate-900">
            BILAN FINANCIER & STATISTIQUE D&apos;ACTIVITÉ
          </h2>
          <p className="text-[11px] text-slate-600">
            Recouvrement global des scolarités et effectifs par cycle
          </p>
        </div>

        {/* Indicateurs essentiels : scolarité, encaissé, effectif, salaires, dépenses, bénéfice */}
        <div className="grid grid-cols-3 gap-2.5">
          <div className="border border-slate-300 p-2.5 rounded-lg text-center bg-slate-50">
            <span className="text-[9.5px] font-bold text-slate-500 uppercase block">Effectif Total</span>
            <span className="text-base font-black font-heading text-slate-900 block">{stats.totalStudents} Élèves</span>
            <span className="text-[9.5px] text-slate-500">♀ {stats.girlsCount} • ♂ {stats.boysCount}</span>
          </div>
          <div className="border border-slate-300 p-2.5 rounded-lg text-center bg-slate-50">
            <span className="text-[9.5px] font-bold text-slate-500 uppercase block">Budget Exigible (scolarité)</span>
            <span className="text-base font-black font-heading text-slate-900 block">{formatFCFA(stats.totalExigible)}</span>
            <span className="text-[9.5px] text-slate-500">Scolarités nettes</span>
          </div>
          <div className="border border-emerald-400 p-2.5 rounded-lg text-center bg-emerald-50/50">
            <span className="text-[9.5px] font-bold text-emerald-800 uppercase block">Total Encaissé</span>
            <span className="text-base font-black font-heading text-emerald-950 block">{formatFCFA(stats.totalCollected)}</span>
            <span className="text-[9.5px] text-emerald-800 font-bold">Taux : {stats.rate}% • Reste : {formatFCFA(stats.totalOverdue)}</span>
          </div>
          <div className="border border-blue-300 p-2.5 rounded-lg text-center bg-blue-50/50">
            <span className="text-[9.5px] font-bold text-blue-800 uppercase block">Salaires versés</span>
            <span className="text-base font-black font-heading text-blue-950 block">{formatFCFA(bilan.salaries)}</span>
            <span className="text-[9.5px] text-blue-800">Personnel, à ce jour</span>
          </div>
          <div className="border border-amber-300 p-2.5 rounded-lg text-center bg-amber-50/50">
            <span className="text-[9.5px] font-bold text-amber-800 uppercase block">Autres dépenses</span>
            <span className="text-base font-black font-heading text-amber-950 block">{formatFCFA(bilan.otherExpenses)}</span>
            <span className="text-[9.5px] text-amber-800">Électricité, eau, fournitures… (hors salaires)</span>
          </div>
          <div className={`border p-2.5 rounded-lg text-center ${bilan.profit >= 0 ? 'border-emerald-500 bg-emerald-50' : 'border-rose-400 bg-rose-50'}`}>
            <span className="text-[9.5px] font-bold uppercase block">{bilan.profit >= 0 ? 'Bénéfice' : 'Déficit'}</span>
            <span className="text-base font-black font-heading block">{formatFCFA(Math.abs(bilan.profit))}</span>
            <span className="text-[9.5px] text-slate-600">Exigible − salaires − dépenses</span>
          </div>
        </div>

        {/* Calcul du bénéfice, ligne par ligne */}
        <table className="w-full text-left border-collapse border border-slate-300 text-[11px]">
          <tbody>
            <tr className="border-b border-slate-200">
              <td className="p-1.5 border-r border-slate-300 font-bold">Scolarité exigible de tous les élèves</td>
              <td className="p-1.5 text-right font-mono font-bold">{formatFCFA(bilan.exigibleAll)}</td>
            </tr>
            <tr className="border-b border-slate-200">
              <td className="p-1.5 border-r border-slate-300">− Salaires versés au personnel</td>
              <td className="p-1.5 text-right font-mono">{formatFCFA(bilan.salaries)}</td>
            </tr>
            <tr className="border-b border-slate-200">
              <td className="p-1.5 border-r border-slate-300">− Autres dépenses (hors salaires)</td>
              <td className="p-1.5 text-right font-mono">{formatFCFA(bilan.otherExpenses)}</td>
            </tr>
            <tr className="bg-slate-100 font-black border-t-2 border-slate-400">
              <td className="p-1.5 border-r border-slate-300 uppercase">{bilan.profit >= 0 ? 'Bénéfice de l’école' : 'Déficit de l’école'}</td>
              <td className="p-1.5 text-right font-mono">{formatFCFA(Math.abs(bilan.profit))}</td>
            </tr>
          </tbody>
        </table>
        <p className="text-[9px] text-slate-500 -mt-3">Frais d’inscription non comptés : le calcul repose sur la scolarité seulement.</p>

        {/* Tableau des Cycles */}
        <div className="space-y-1.5">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-800">
            1. Répartition Financière par Cycle Pédagogique
          </h3>
          <table className="w-full text-left border-collapse border border-slate-300 text-[11px]">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-300 font-bold uppercase text-[9.5px]">
                <th className="p-1.5 border-r border-slate-300">Cycle d&apos;Enseignement</th>
                <th className="p-1.5 border-r border-slate-300 text-center">Effectif</th>
                <th className="p-1.5 border-r border-slate-300 text-center">F / M</th>
                <th className="p-1.5 border-r border-slate-300 text-right">Montant Exigible</th>
                <th className="p-1.5 border-r border-slate-300 text-right">Montant Encaissé</th>
                <th className="p-1.5 border-r border-slate-300 text-right">Reste à Percevoir</th>
                <th className="p-1.5 text-center">Taux</th>
              </tr>
            </thead>
            <tbody>
              {stats.cyclesData.map((c, i) => (
                <tr key={i} className="border-b border-slate-200">
                  <td className="p-1.5 border-r border-slate-300 font-bold">{c.name}</td>
                  <td className="p-1.5 border-r border-slate-300 text-center font-mono">{c.studentsCount}</td>
                  <td className="p-1.5 border-r border-slate-300 text-center text-[9.5px]">♀ {c.girls} • ♂ {c.boys}</td>
                  <td className="p-1.5 border-r border-slate-300 text-right font-mono font-bold">{formatFCFA(c.exigible)}</td>
                  <td className="p-1.5 border-r border-slate-300 text-right font-mono font-bold text-emerald-900">{formatFCFA(c.collected)}</td>
                  <td className="p-1.5 border-r border-slate-300 text-right font-mono font-bold text-rose-900">{formatFCFA(c.remaining)}</td>
                  <td className="p-1.5 text-center font-bold">{c.rate}%</td>
                </tr>
              ))}
              <tr className="bg-slate-100 font-black border-t-2 border-slate-400">
                <td className="p-1.5 border-r border-slate-300 uppercase">TOTAL GÉNÉRAL</td>
                <td className="p-1.5 border-r border-slate-300 text-center font-mono">{stats.totalStudents}</td>
                <td className="p-1.5 border-r border-slate-300 text-center text-[9.5px]">♀ {stats.girlsCount} • ♂ {stats.boysCount}</td>
                <td className="p-1.5 border-r border-slate-300 text-right font-mono">{formatFCFA(stats.totalExigible)}</td>
                <td className="p-1.5 border-r border-slate-300 text-right font-mono text-emerald-950">{formatFCFA(stats.totalCollected)}</td>
                <td className="p-1.5 border-r border-slate-300 text-right font-mono text-rose-950">{formatFCFA(stats.totalOverdue)}</td>
                <td className="p-1.5 text-center text-emerald-950">{stats.rate}%</td>
              </tr>
            </tbody>
          </table>
        </div>

        {/* Ventilation par tranche : visible à l'écran seulement, pas dans le bilan imprimé (non essentiel) */}
        <div className="hidden">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-800">
            2. Ventilation par Tranche de Versement
          </h3>
          <table className="w-full text-left border-collapse border border-slate-300 text-[11px]">
            <thead>
              <tr className="bg-slate-100 border-b border-slate-300 font-bold uppercase text-[9.5px]">
                <th className="p-1.5 border-r border-slate-300">Échéance</th>
                <th className="p-1.5 border-r border-slate-300 text-right">Montant Perçu</th>
                <th className="p-1.5 text-center">Part du Total Encaissé</th>
              </tr>
            </thead>
            <tbody>
              {[
                { label: '1er Versement (Rentrée scolaire)', amount: stats.v1Total },
                { label: '2ème Versement (Trimestre 1)', amount: stats.v2Total },
                { label: '3ème Versement (Trimestre 2 début)', amount: stats.v3Total },
                { label: '4ème Versement (Trimestre 2 fin)', amount: stats.v4Total },
                { label: '5ème Versement (Trimestre 3 Solde)', amount: stats.v5Total },
              ].map((v, i) => (
                <tr key={i} className="border-b border-slate-200">
                  <td className="p-1.5 border-r border-slate-300 font-medium">{v.label}</td>
                  <td className="p-1.5 border-r border-slate-300 text-right font-mono font-bold">{formatFCFA(v.amount)}</td>
                  <td className="p-1.5 text-center font-bold">
                    {stats.totalCollected > 0 ? ((v.amount / stats.totalCollected) * 100).toFixed(1) : 0}%
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* Signatures */}
        <div className="pt-6 grid grid-cols-2 gap-8 text-center text-xs">
          <div className="space-y-12">
            <p className="font-bold uppercase text-slate-700">L&apos;Agent Comptable / Économe</p>
            <p className="text-[10px] text-slate-400 italic">Signature & Date</p>
          </div>
          <div className="space-y-12">
            <p className="font-bold uppercase text-slate-700">Le Chef d&apos;Établissement</p>
            <div className="border border-slate-300 border-dashed rounded-full w-20 h-20 mx-auto flex items-center justify-center text-[9px] text-slate-400">
              Cachet Officiel
            </div>
          </div>
        </div>
      </div>

      {/* 1. Header principal Écran (Masqué à l'impression) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 print:hidden">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl lg:text-2xl font-extrabold text-slate-900 tracking-tight font-heading">
              Rapports & Statistiques Financières
            </h1>
            <span className="inline-flex px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200 shadow-2xs">
              {schoolState.academicYear}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1 font-sans">
            Bilan d&apos;activité, taux de recouvrement FCFA, répartition par cycles et versements
          </p>
        </div>

        {/* Actions Rapides */}
        <div className="flex items-center gap-2 flex-wrap">
          <button
            type="button"
            onClick={() => {
              // Le bilan s'imprime SEUL, sur UNE page A4 : plus de blocs coupés entre deux pages.
              const el = printRef.current;
              if (el) void printOnePage(el.innerHTML, { title: 'Bilan financier et statistique', minScale: 0.6, fill: true, maxScale: 1.5 });
              else window.print();
            }}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 transition-all shadow-2xs cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-emerald-600" />
            <span>Imprimer le Bilan</span>
          </button>
        </div>
      </div>

      {/* 2. Barre de Filtres de Cycle */}
      <div className="print:hidden bg-white rounded-2xl border border-slate-200/80 p-3.5 sm:p-4 shadow-xs flex flex-wrap items-center justify-between gap-3">
        {/* Filtre Cycles */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-xs font-bold text-slate-600 mr-1 flex items-center gap-1">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <span>Cycle :</span>
          </span>
          {[
            { id: 'all', label: 'Tous les Cycles' },
            { id: 'maternelle', label: 'Maternelle' },
            { id: 'primaire', label: 'Primaire' },
            { id: 'secondaire', label: 'Secondaire (6ème à Tle)' },
          ].map((c) => (
            <button
              key={c.id}
              type="button"
              onClick={() => setSelectedCycle(c.id as any)}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                selectedCycle === c.id
                  ? 'bg-emerald-600 text-white shadow-2xs'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
              }`}
            >
              {c.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <span className="px-3 py-1.5 rounded-xl text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
            Année Scolaire Complète ({school.academicYear || currentAcademicYear()})
          </span>
        </div>
      </div>

      {/* 3. Cartes KPI Principales (Pandhowan Style) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
        {/* Total Scolarités Exigibles */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs flex flex-col justify-between">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-700 flex items-center justify-center shrink-0 shadow-2xs">
              <Wallet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 font-sans">
                Budget Exigible Total
              </h3>
              <p className="text-[11px] text-slate-400">Scolarités nettes attendues</p>
            </div>
          </div>
          <div className="space-y-1">
            <span className="text-xl sm:text-2xl font-extrabold text-slate-950 font-heading">
              {formatFCFA(stats.totalExigible)}
            </span>
            <div className="text-[11px] text-slate-500 font-medium">
              Sur {stats.totalStudents} élèves inscrits
            </div>
          </div>
        </div>

        {/* Total Encaissé en Caisse */}
        <div className="bg-white rounded-2xl p-5 border border-emerald-200/80 shadow-xs flex flex-col justify-between bg-gradient-to-b from-white to-emerald-50/20">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0 shadow-2xs">
              <Coins className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-900 font-sans">
                Total Encaissé ce jour
              </h3>
              <p className="text-[11px] text-emerald-700">Versements certifiés</p>
            </div>
          </div>
          <div className="space-y-1">
            <div className="flex items-baseline gap-2">
              <span className="text-xl sm:text-2xl font-extrabold text-emerald-900 font-heading">
                {formatFCFA(stats.totalCollected)}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[11px] font-bold text-emerald-700">
              <span>Taux de recouvrement :</span>
              <span className="px-2 py-0.5 rounded-full bg-emerald-100 border border-emerald-300">
                {stats.rate}%
              </span>
            </div>
            <div className="h-2 rounded-full bg-emerald-100 overflow-hidden">
              <div className="h-full bg-emerald-600 transition-all duration-500" style={{ width: `${Math.min(100, Number(stats.rate))}%` }} />
            </div>
            <div className="text-[11px] font-bold text-slate-600">
              Reste à encaisser : <span className={stats.totalOverdue > 0 ? 'text-red-600' : 'text-emerald-700'}>{formatFCFA(stats.totalOverdue)}</span>
            </div>
          </div>
        </div>

        {/* Effectifs & Répartition F/M */}
        <div className="bg-white rounded-2xl p-5 border border-slate-200/80 shadow-xs flex flex-col justify-between">
          <div className="flex items-center gap-3 mb-3">
            <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center shrink-0 shadow-2xs">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 font-sans">
                Effectifs Inscrits
              </h3>
              <p className="text-[11px] text-slate-400">Répertoire nominatif</p>
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-baseline gap-2">
              <span className="text-xl sm:text-2xl font-extrabold text-slate-950 font-heading">
                {stats.totalStudents}
              </span>
              <span className="text-xs text-slate-500 font-medium">élèves inscrits</span>
            </div>
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="px-2 py-0.5 rounded-md bg-pink-50 text-pink-700 border border-pink-200 font-bold text-[11px]">
                ♀ {stats.girlsCount} Filles
              </span>
              <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 font-bold text-[11px]">
                ♂ {stats.boysCount} Garçons
              </span>
              <span className="px-2 py-0.5 rounded-md bg-purple-50 text-purple-700 border border-purple-200 font-bold text-[11px]">
                🏠 {filteredStudents.filter(s => s.isBoarding).length} Internes
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* 3 bis. Bilan de l'école : salaires versés, autres dépenses, bénéfice (scolarité seulement) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
        <div className="bg-white rounded-2xl p-5 border border-blue-200/80 shadow-xs">
          <h3 className="text-xs font-bold uppercase tracking-wider text-blue-900">Salaires versés au personnel</h3>
          <p className="text-[11px] text-slate-400 mb-2">Total payé aux enseignants et au personnel jusqu’à ce jour</p>
          <span className="text-xl sm:text-2xl font-extrabold text-blue-900 font-heading">{formatFCFA(bilan.salaries)}</span>
        </div>
        <div className="bg-white rounded-2xl p-5 border border-amber-200/80 shadow-xs">
          <h3 className="text-xs font-bold uppercase tracking-wider text-amber-900">Autres dépenses de l’école</h3>
          <p className="text-[11px] text-slate-400 mb-2">Dépenses hors salaires, jusqu’à ce jour</p>
          <span className="text-xl sm:text-2xl font-extrabold text-amber-900 font-heading">{formatFCFA(bilan.otherExpenses)}</span>
        </div>
        <div className={`bg-white rounded-2xl p-5 border shadow-xs ${bilan.profit >= 0 ? 'border-emerald-200/80' : 'border-red-200/80'}`}>
          <h3 className={`text-xs font-bold uppercase tracking-wider ${bilan.profit >= 0 ? 'text-emerald-900' : 'text-red-800'}`}>
            {bilan.profit >= 0 ? 'Bénéfice de l’école' : 'Déficit de l’école'}
          </h3>
          <p className="text-[11px] text-slate-400 mb-2">
            Scolarité exigible de tous les élèves ({formatFCFA(bilan.exigibleAll)}) − salaires − autres dépenses. Frais d’inscription non comptés.
          </p>
          <span className={`text-xl sm:text-2xl font-extrabold font-heading ${bilan.profit >= 0 ? 'text-emerald-900' : 'text-red-700'}`}>
            {formatFCFA(Math.abs(bilan.profit))}
          </span>
        </div>
      </div>

      {/* 4. Tableau Détaillé par Cycle (Maternelle, Primaire, Collège, Lycée) */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs overflow-hidden">
        <div className="p-5 sm:p-6 border-b border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-base font-bold text-slate-900 font-heading">
                {stats.periodLabel} — Recouvrement par Cycle
              </h2>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              {stats.periodSub}
            </p>
          </div>
          <span className="text-xs font-bold text-emerald-800 bg-emerald-50 px-3 py-1.5 rounded-xl border border-emerald-200 self-start sm:self-auto shadow-2xs">
            {stats.cyclesData.length} Cycles Actifs
          </span>
        </div>

        <div className="overflow-x-auto scrollbar-top">
          <table className="w-full text-left border-collapse min-w-[750px]">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3.5 pl-6 pr-3">Cycle d&apos;Enseignement</th>
                <th className="py-3.5 px-3 text-center">Effectif</th>
                <th className="py-3.5 px-3 text-center">Répartition F / M</th>
                <th className="py-3.5 px-3 text-right">Montant Exigible</th>
                <th className="py-3.5 px-3 text-right">Montant Encaissé</th>
                <th className="py-3.5 px-3 text-right">Reste à Payer</th>
                <th className="py-3.5 pr-6 px-3 text-center">Taux Recouvrement</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {stats.cyclesData.map((cyc, idx) => {
                const Icon = cyc.icon;
                return (
                  <tr key={idx} className="hover:bg-slate-50/70 transition-colors">
                    <td className="py-4 pl-6 pr-3 font-bold text-slate-900">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-emerald-50 text-emerald-700 flex items-center justify-center font-bold">
                          <Icon className="w-4 h-4" />
                        </div>
                        <div>
                          <span className="font-extrabold block text-slate-950 font-heading">{cyc.name}</span>
                          <span className="text-[10px] text-slate-400 font-normal">Programme officiel MENA</span>
                        </div>
                      </div>
                    </td>
                    <td className="py-4 px-3 text-center font-mono font-bold text-slate-900">
                      {cyc.studentsCount}
                    </td>
                    <td className="py-4 px-3 text-center">
                      <div className="inline-flex items-center gap-1.5">
                        <span className="px-1.5 py-0.5 rounded bg-pink-50 text-pink-700 font-semibold text-[10.5px]">
                          ♀ {cyc.girls}
                        </span>
                        <span className="px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-semibold text-[10.5px]">
                          ♂ {cyc.boys}
                        </span>
                      </div>
                    </td>
                    <td className="py-4 px-3 text-right font-mono font-bold text-slate-900">
                      {formatFCFA(cyc.exigible)}
                    </td>
                    <td className="py-4 px-3 text-right font-mono font-black text-emerald-800">
                      {formatFCFA(cyc.collected)}
                    </td>
                    <td className="py-4 px-3 text-right font-mono font-black text-rose-700">
                      {cyc.remaining > 0 ? formatFCFA(cyc.remaining) : '0 FCFA'}
                    </td>
                    <td className="py-4 pr-6 px-3 text-center">
                      <div className="inline-flex flex-col items-center gap-1">
                        <span className={`px-2.5 py-0.5 rounded-full text-xs font-black border ${
                          parseFloat(cyc.rate) >= 80
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-300'
                            : 'bg-amber-50 text-amber-800 border-amber-300'
                        }`}>
                          {cyc.rate}%
                        </span>
                        <div className="w-20 bg-slate-100 h-1.5 rounded-full overflow-hidden">
                          <div
                            className="bg-emerald-500 h-full rounded-full"
                            style={{ width: `${Math.min(100, parseFloat(cyc.rate))}%` }}
                          />
                        </div>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="bg-slate-100/90 font-black text-slate-950 border-t-2 border-slate-300">
                <td className="py-3.5 pl-6 pr-3 font-heading uppercase text-xs">
                  TOTAL GÉNÉRAL (ANNUEL)
                </td>
                <td className="py-3.5 px-3 text-center font-mono">{stats.totalStudents}</td>
                <td className="py-3.5 px-3 text-center text-[11px]">
                  ♀ {stats.girlsCount} • ♂ {stats.boysCount}
                </td>
                <td className="py-3.5 px-3 text-right font-mono text-sm">{formatFCFA(stats.totalExigible)}</td>
                <td className="py-3.5 px-3 text-right font-mono text-sm text-emerald-900">{formatFCFA(stats.totalCollected)}</td>
                <td className="py-3.5 px-3 text-right font-mono text-sm text-rose-800">{formatFCFA(stats.totalOverdue)}</td>
                <td className="py-3.5 pr-6 px-3 text-center text-sm text-emerald-900">{stats.rate}%</td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* 5. Suivi des 5 Tranches de Versements */}
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs p-5 sm:p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900 font-heading flex items-center gap-2">
              <Coins className="w-5 h-5 text-emerald-600" />
              <span>Répartition des Encaissements par Tranche de Versement</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Ventilation des montants perçus pour chaque échéance échelonnée de scolarité
            </p>
          </div>
          <span className="text-xs font-semibold text-slate-500 bg-slate-100 px-3 py-1 rounded-xl">
            5 Échéances Annuelles
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
          {[
            { label: '1ère Échéance (Octobre)', amount: stats.v1Total },
            { label: '2ème Échéance (Novembre)', amount: stats.v2Total },
            { label: '3ème Échéance (Janvier)', amount: stats.v3Total },
            { label: '4ème Échéance (Mars)', amount: stats.v4Total },
            { label: '5ème Échéance (Mai / Solde)', amount: stats.v5Total },
          ].map((v, i) => (
            <div
              key={i}
              className="p-4 rounded-2xl border bg-slate-50/90 border-emerald-300 shadow-xs space-y-1.5"
            >
              <span className="text-[11px] font-bold text-slate-800 block truncate">{v.label}</span>
              <span className="text-base sm:text-lg font-black font-mono text-slate-950 block">
                {formatFCFA(v.amount)}
              </span>
              <div className="flex items-center justify-between text-[10px] text-slate-500 pt-1 border-t border-slate-200/70">
                <span>Part du total :</span>
                <span className="font-bold text-slate-800">
                  {stats.totalCollected > 0 ? ((v.amount / stats.totalCollected) * 100).toFixed(1) : 0}%
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
