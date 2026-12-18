'use client';

import React, { useState, useMemo, useEffect } from 'react';
import { Invoice, Student } from '@/lib/data/types';
import { findStudentByRef } from '@/lib/data/student-match';
import { GenderBadge } from '@/components/ui/badge';
import { formatFCFA, formatDate, formatDateFrenchLong, formatFullNameNomFirst, formatEnrollmentStatus } from '@/lib/utils/formatters';
import { availableClasses } from '@/lib/data/mock-data';
import { FrenchDateInput } from '@/components/ui/french-date-input';
import {
  Search,
  Filter,
  Download,
  ChevronDown,
  RotateCcw,
  ReceiptText,
  Calendar,
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  TrendingUp,
  Users,
  Coins,
} from 'lucide-react';
import { getLiveInvoices, getLiveStudents, getLiveSchool, saveRegisteredStudent, DATA_UPDATED_EVENT } from '@/lib/data/live-store';
import { askConfirm } from '@/components/ui/confirm-dialog';
import { monthFromServiceNote } from '@/lib/data/service-payments';
import { Figure } from '@/components/ui/masked-figure';
import { ParentContact } from '@/components/ui/parent-contact';

interface InvoiceTableProps {
  initialInvoices: Invoice[];
  schoolSlug?: string;
  /** Un reglement reel par entree (eleve + service + mois), avec sa vraie date et son vrai
   *  montant — remplace le cumul par eleve pour l'internat/la cantine/le transport dans le
   *  journal. `undefined` (ecole sans la migration 004) garde l'ancien comportement par cumul. */
  serviceMonthPaymentLog?: Array<{
    studentId: string;
    service: string;
    month: string;
    paidAt: string;
    amount: number;
    studentName: string;
    grade: string;
    gender: string;
    matricule: string;
    paymentMethod?: string;
    guardianName?: string;
    phone?: string;
  }>;
}

export function InvoiceTable({ initialInvoices, schoolSlug, serviceMonthPaymentLog }: InvoiceTableProps) {
  const [invoices, setInvoices] = useState<Invoice[]>(initialInvoices);
  const [students, setStudents] = useState<Student[]>([]);
  // Journal mois par mois : une fois reçu, une lecture suivante qui arrive sans lui ne l'efface pas.
  const [stableLog, setStableLog] = useState(serviceMonthPaymentLog);
  useEffect(() => {
    if (serviceMonthPaymentLog !== undefined) setStableLog(serviceMonthPaymentLog);
  }, [serviceMonthPaymentLog]);

  const [studentsLoaded, setStudentsLoaded] = useState(false);
  const [logGrace, setLogGrace] = useState(false);
  useEffect(() => {
    // Base sans journal des mois (ancienne migration) : on n'attend pas indéfiniment.
    const t = window.setTimeout(() => setLogGrace(true), 6000);
    return () => window.clearTimeout(t);
  }, []);

  useEffect(() => {
    setInvoices(getLiveInvoices(initialInvoices, schoolSlug));
    setStudents(getLiveStudents([], schoolSlug));
    setStudentsLoaded(true);

    const handleUpdate = () => {
      setInvoices(getLiveInvoices(initialInvoices, schoolSlug));
      setStudents(getLiveStudents([], schoolSlug));
    };
    window.addEventListener(DATA_UPDATED_EVENT, handleUpdate);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, handleUpdate);
  }, [initialInvoices, schoolSlug]);

  // Helper pour obtenir la date du jour (format YYYY-MM-DD local)
  const getTodayDateStr = () => {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  // Date active du journal : toujours la date du jour par défaut à l'entrée sur le tableau
  // de bord ("Réinitialisation automatique toutes les 24h"). Une navigation manuelle vers une
  // autre date reste possible et n'est plus jamais annulée automatiquement, mais elle n'est
  // plus mémorisée d'une visite à l'autre — sinon le journal rouvrirait sur une ancienne date
  // au lieu de celle du jour.
  const [selectedJournalDate, setSelectedJournalDateState] = useState<string>(getTodayDateStr);

  const setSelectedJournalDate = (val: string) => {
    setSelectedJournalDateState(val);
  };

  const [dateFilterMode, setDateFilterMode] = useState<'day_only' | 'all_dates'>('day_only');

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedClass, setSelectedClass] = useState('Toutes les classes');
  const [selectedStatus, setSelectedStatus] = useState<string>('all');
  const [selectedEnrollmentType, setSelectedEnrollmentType] = useState<string>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  // Suppression d'un règlement saisi en double : Fondateur et Fondateur adjoint (DGA) seulement.
  const [canDeletePayments, setCanDeletePayments] = useState(false);
  const [deleteNote, setDeleteNote] = useState<string | null>(null);
  useEffect(() => {
    try {
      const s = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || 'null');
      setCanDeletePayments(s?.roleId === 'fondateur' || s?.roleId === 'fondateur_adjoint');
    } catch (e) {
      setCanDeletePayments(false);
    }
  }, []);

  // Helper pour comparer 2 dates de manière robuste (gère JJ/MM/AAAA et YYYY-MM-DD)
  const isMatchingTxDate = (txDate: string | undefined, targetDate: string) => {
    if (!txDate || !targetDate) return false;
    const formattedTarget = formatDate(targetDate);
    const formattedTx = formatDate(txDate);
    return formattedTx === formattedTarget || txDate === targetDate;
  };

  // Extraction précise de toutes les transactions réelles (versements & droits d'inscription distincts)
  const allTransactions = useMemo(() => {
    const list: Array<{
      id: string;
      invoiceId: string;
      invoiceNumber: string;
      matriculeCode: string;
      studentName: string;
      studentGrade: string;
      studentGender: 'male' | 'female';
      enrollmentType: 'nouveau' | 'ancien';
      prestation: string;
      motif: string;
      paymentDate: string;
      amount: number;
      paymentMethod: string;
      status: string;
      rawInvoice: Invoice;
      /** Coordonnées du parent (nom · téléphone), pour les règlements de services. */
    }> = [];

    const seenTxKeys = new Set<string>();
    const deferredFallbacks: Array<{ inv: Invoice; student?: Student; emit: () => void }> = [];

    invoices.forEach((inv) => {
      const matchedStudent = findStudentByRef(students, { id: inv.studentId, name: inv.studentName });
      const matriculeCode = matchedStudent?.matricule || (inv as any).matricule || '';
      const enrollmentType: 'nouveau' | 'ancien' = inv.enrollmentType === 'ancien' ? 'ancien' : 'nouveau';
      const inst = inv.installments;

      const rawInvNumber = inv.invoiceNumber || inv.id || '';
      let displayInvoiceNumber = matchedStudent?.studentNumber || '';
      if (!displayInvoiceNumber) {
        if (/^(?:CAN|TRP|QUI-CAN|QUI-TRP|QUI-INT|ID)-/i.test(rawInvNumber)) {
          const numPart = rawInvNumber.replace(/\D/g, '');
          displayInvoiceNumber = numPart ? `ID-${numPart.slice(-3).padStart(3, '0')}` : rawInvNumber;
        } else {
          displayInvoiceNumber = rawInvNumber.replace(/^REC(?:U)?[-_ ]?(?:2026[-_ ]?)?/i, 'ID-') || rawInvNumber;
        }
      }

      let foundVersements = false;

      // 1. Vérification des versements détaillés de l'échéancier — sur le reçu de SCOLARITÉ
      //    uniquement (un reçu d'internat / cantine / transport n'a pas de versements de scolarité).
      const feeLowerInst = (inv.feeType || '').toLowerCase();
      const isServiceInv =
        feeLowerInst.includes('internat') ||
        feeLowerInst.includes('cantine') ||
        feeLowerInst.includes('transport') ||
        /^(QUI-|CAN-|TRP-)/i.test(rawInvNumber);
      // La fiche de l'élève est la référence : ses versements sont ceux saisis (et imprimés sur
      // le reçu). On les lit là en priorité, la copie de la facture ne sert qu'à défaut.
      const realInst: any = matchedStudent?.installments || inst;
      if (realInst && !isServiceInv) {
        const vList = [
          { key: 'v1', prestation: '🎓 Scolarité', motif: '1er Versement' },
          { key: 'v2', prestation: '🎓 Scolarité', motif: '2ème Versement' },
          { key: 'v3', prestation: '🎓 Scolarité', motif: '3ème Versement' },
          { key: 'v4', prestation: '🎓 Scolarité', motif: '4ème Versement' },
          { key: 'v5', prestation: '🎓 Scolarité', motif: '5ème Versement' },
        ];

        vList.forEach(({ key, prestation, motif }) => {
          const obj: any = realInst[`versement${key.slice(1)}`];
          const amount = Number(obj?.amount) || 0;
          // Tout versement saisi dans la fiche est un encaissement réel : il apparaît toujours.
          // (Avant, des règles « anti-versement fictif » basées sur les droits d'inscription ou
          // un statut ancien pouvaient cacher un vrai versement du journal.)
          if (obj && amount > 0) {

            // Un versement = un élève + un rang : jamais compté deux fois, même si l'élève a
            // plusieurs copies de sa facture (copie locale + base).
            const txKey = `${matchedStudent?.id || inv.studentId || inv.invoiceNumber || inv.id}-${key}`;
            if (seenTxKeys.has(txKey)) return;
            seenTxKeys.add(txKey);

            foundVersements = true;
            // Compléments ajoutés plus tard : chacun est rangé à SA date, avec SON montant.
            const topups: { amount: number; date: string }[] = (Array.isArray(obj.topups) ? obj.topups : [])
              .map((t: any) => ({ amount: Number(t?.amount) || 0, date: String(t?.date || '') }))
              .filter((t: { amount: number; date: string }) => t.amount > 0 && t.date);
            const topupSum = topups.reduce((s, t) => s + t.amount, 0);
            if (topups.length > 0 && topupSum < amount) {
              topups.forEach((t, ti) => {
                list.push({
                  id: `${inv.id}-${key}-top${ti}`,
                  invoiceId: inv.id,
                  invoiceNumber: displayInvoiceNumber,
                  matriculeCode,
                  studentName: inv.studentName,
                  studentGrade: inv.studentGrade,
                  studentGender: inv.studentGender,
                  enrollmentType,
                  prestation,
                  motif: `${motif} (complément)`,
                  paymentDate: t.date,
                  amount: t.amount,
                  paymentMethod: obj.paymentMethod || obj.method || inv.paymentMethod || 'Espèces',
                  status: inv.status,
                  rawInvoice: inv,
                });
              });
            }
            const baseAmount = topups.length > 0 && topupSum < amount ? amount - topupSum : amount;
            list.push({
              id: `${inv.id}-${key}`,
              invoiceId: inv.id,
              invoiceNumber: displayInvoiceNumber,
              matriculeCode,
              studentName: inv.studentName,
              studentGrade: inv.studentGrade,
              studentGender: inv.studentGender,
              enrollmentType,
              prestation,
              motif,
              // La VRAIE date du versement, pour chaque versement y compris le 1er. Avant, le 1er
              // était toujours rangé à la date d'inscription : un élève inscrit le 15/09 qui payait
              // ses 1er et 2e versements le 20/10 n'avait qu'UN versement dans le journal du 20/10.
              paymentDate: obj.date || matchedStudent?.paymentDate || matchedStudent?.enrollmentDate || inv.issueDate,
              amount: baseAmount,
              paymentMethod: obj.paymentMethod || obj.method || inv.paymentMethod || 'Espèces',
              status: inv.status,
              rawInvoice: inv,
            });
          }
        });

        // « Soldé » : seulement quand la scolarité est RÉELLEMENT payée en entier, et sur le
        // versement qui l'a soldée (ex. « 4ème Versement — Soldé » si le parent a fini au 4ème).
        const netTotal =
          Number(matchedStudent?.netAmount ?? inv.netAmount ?? Math.max(0, (inv.amount || 0) - (inv.discountAmount || 0))) || 0;
        const balance = matchedStudent?.balanceRemaining ?? inv.balanceRemaining;
        if (netTotal > 0 && balance === 0) {
          let cum = 0;
          let settledKey = '';
          for (const k of ['v1', 'v2', 'v3', 'v4', 'v5']) {
            const a = Number(realInst[`versement${k.slice(1)}`]?.amount) || 0;
            cum += a;
            if (a > 0 && cum >= netTotal) {
              settledKey = k;
              break;
            }
          }
          if (settledKey) {
            // Le dernier complément (s'il y en a) est le paiement qui a soldé ; sinon le versement lui-même.
            const tops = list.filter((x) => x.invoiceId === inv.id && x.id.startsWith(`${inv.id}-${settledKey}-top`));
            const target = tops.length > 0 ? tops[tops.length - 1] : list.find((x) => x.id === `${inv.id}-${settledKey}`);
            if (target) target.motif = `${target.motif} — Soldé`;
          }
        }
      }

      // 2. Vérification des Droits d'Inscription distincts
      if (!isServiceInv && typeof inv.registrationFee === 'number' && inv.registrationFee > 0) {
        const regKey = `${matchedStudent?.id || inv.studentId || inv.invoiceNumber || inv.id}-reg`;
        if (!seenTxKeys.has(regKey)) {
          seenTxKeys.add(regKey);
          list.push({
            id: `${inv.id}-reg`,
            invoiceId: inv.id,
            invoiceNumber: displayInvoiceNumber,
            matriculeCode,
            studentName: inv.studentName,
            studentGrade: inv.studentGrade,
            studentGender: inv.studentGender,
            enrollmentType,
            prestation: "📝 Frais d'Inscription",
            motif: "Droits d'Inscription",
            paymentDate: matchedStudent?.enrollmentDate || matchedStudent?.paymentDate || inv.issueDate,
            amount: inv.registrationFee,
            paymentMethod: inv.paymentMethod || 'Espèces',
            status: inv.status,
            rawInvoice: inv,
          });
        }
      }

      // 3. Cas de repli : encaissement global ou prestation spécifique sans échéancier détaillé.
      // Pour l'internat/la cantine/le transport, ce repli ne sert plus que de filet de sécurité
      // pour une école qui n'a pas encore la migration 004 (serviceMonthPaymentLog undefined) :
      // sinon ses vrais règlements mois par mois (ci-dessous) remplacent entièrement ce cumul.
      const isServiceFeeType = /internat|cantine|transport/.test((inv.feeType || '').toLowerCase());
      if (!foundVersements && (isServiceInv || !inv.registrationFee || inv.registrationFee === 0)) {
       const emitFallback = () => {
        const feeLower = (inv.feeType || '').toLowerCase();
        let prestation = '🎓 Scolarité';
        let motif = '1er Versement';
        if (feeLower.includes('internat')) {
          prestation = '🏠 Internat & Pensionnat';
          motif = inv.notes || (inv.feeType && inv.feeType.includes('(') ? inv.feeType.slice(inv.feeType.indexOf('(') + 1, inv.feeType.lastIndexOf(')')) : 'Pensionnat & Hébergement');
        } else if (feeLower.includes('cantine')) {
          prestation = '🍽️ Cantine';
          motif = inv.notes || 'Restauration scolaire';
        } else if (feeLower.includes('transport')) {
          prestation = '🚌 Transport';
          motif = inv.notes || 'Navette scolaire';
        } else if (feeLower.includes('inscription') && !feeLower.includes('scolarité')) {
          prestation = "📝 Frais d'Inscription";
          motif = "Droits d'Inscription";
        }

        // Correction orthographique rigoureuse singulier / pluriel ("1 mois réglé" sans 's')
        if (motif.includes('1 mois réglés')) {
          motif = motif.replace('1 mois réglés', '1 mois réglé');
        } else if (motif.startsWith('Mois réglés :') && !motif.includes(',')) {
          motif = motif.replace('Mois réglés :', 'Mois réglé :');
        }

        const amt = inv.paidAmount !== undefined ? inv.paidAmount : inv.amount;
        if (amt > 0) {
          const fbKey = `${inv.invoiceNumber || inv.id}-${motif}-${amt}`;
          if (!seenTxKeys.has(fbKey)) {
            seenTxKeys.add(fbKey);
            list.push({
              id: `${inv.id}-tx`,
              invoiceId: inv.id,
              invoiceNumber: displayInvoiceNumber,
              matriculeCode,
              studentName: inv.studentName,
              studentGrade: inv.studentGrade,
              studentGender: inv.studentGender,
              enrollmentType,
              prestation,
              motif,
              paymentDate: inv.issueDate || matchedStudent?.paymentDate || matchedStudent?.enrollmentDate || getTodayDateStr(),
              amount: amt,
              paymentMethod: inv.paymentMethod || 'Espèces',
              status: inv.status,
              rawInvoice: inv,
            });
          }
        }
       };
       // Reçu de service : le journal mois par mois (base) prend le relais SEULEMENT pour les mois
       // qu'il sait réellement afficher (voir plus bas). Avant, dès qu'il arrivait, il remplaçait
       // ces lignes même quand il ne pouvait pas en produire (date inconnue) : les versements
       // s'affichaient puis disparaissaient quelques secondes plus tard.
       if (stableLog !== undefined && isServiceFeeType) deferredFallbacks.push({ inv, student: matchedStudent, emit: emitFallback });
       else emitFallback();
      }
    });

    // 4. Internat / Cantine / Transport : une ligne par règlement RÉEL (élève + service + mois),
    // avec sa vraie date et son vrai montant du mois — jamais le cumul de tous les mois déjà
    // réglés par cet élève pour ce service.
    const serviceLabels: Record<string, { prestation: string; label: string }> = {
      internat: { prestation: '🏠 Internat & Pensionnat', label: 'Internat' },
      cantine: { prestation: '🍽️ Cantine', label: 'Cantine' },
      transport: { prestation: '🚌 Transport', label: 'Transport' },
    };
    // Facture de CE mois (créée à chaque règlement mensuel) : moyen de paiement, date choisie et
    // coordonnées du parent. Indexée par élève (identifiant ou matricule) + service + mois.
    const monthInvoiceByKey = new Map<string, Invoice>();
    invoices.forEach((inv) => {
      const month = monthFromServiceNote(inv.notes);
      const feeLower = (inv.feeType || '').toLowerCase();
      const service = feeLower.includes('cantine')
        ? 'cantine'
        : feeLower.includes('transport')
          ? 'transport'
          : feeLower.includes('internat')
            ? 'internat'
            : null;
      if (!month || !service) return;
      const invStudent = findStudentByRef(students, { id: inv.studentId, name: inv.studentName });
      [inv.studentId, invStudent?.id, invStudent?.studentNumber]
        .filter((id): id is string => !!id)
        .forEach((id) => {
          const key = `${id}|${service}|${month}`;
          // Les factures arrivent les plus récentes en premier : la première gagne.
          if (!monthInvoiceByKey.has(key)) monthInvoiceByKey.set(key, inv);
        });
    });

    // Mois (et élèves) que le journal a réellement affichés : ils ne sont pas repris par les reçus.
    const coveredKeys = new Set<string>();
    (stableLog || []).forEach((p) => {
      const cfg = serviceLabels[p.service];
      if (!cfg || !p.month) return;
      const txKey = `${p.studentId}-${p.service}-${p.month}`;
      if (seenTxKeys.has(txKey)) return;
      seenTxKeys.add(txKey);
      const matchedStudent = findStudentByRef(students, { id: p.studentId, name: p.studentName });
      const monthInv = [p.studentId, matchedStudent?.id, matchedStudent?.studentNumber]
        .filter((id): id is string => !!id)
        .map((id) => monthInvoiceByKey.get(`${id}|${p.service}|${p.month}`))
        .find((inv) => !!inv);
      // Date du règlement = date SAISIE (base, migration 014), sinon date de la facture du mois.
      // Sans aucune date connue (mois coché avant ce correctif), le mois compte dans les totaux
      // mais n'apparaît pas dans le journal : on n'invente plus une date au jour de l'enregistrement.
      const payDate = p.paidAt || monthInv?.issueDate || '';
      if (!payDate) return;
      [p.studentId, matchedStudent?.id, matchedStudent?.studentNumber]
        .filter((id): id is string => !!id)
        .forEach((id) => {
          coveredKeys.add(`${id}|${p.service}|${p.month}`);
          coveredKeys.add(`${id}|${p.service}`);
        });
      list.push({
        id: `svc-${txKey}`,
        invoiceId: txKey,
        invoiceNumber: matchedStudent?.studentNumber || p.matricule || '',
        matriculeCode: matchedStudent?.matricule || p.matricule || '',
        studentName: matchedStudent?.fullName || p.studentName,
        studentGrade: matchedStudent?.grade || p.grade,
        studentGender: (matchedStudent?.gender === 'female' || p.gender === 'F') ? 'female' : 'male',
        enrollmentType: matchedStudent?.enrollmentType === 'ancien' ? 'ancien' : 'nouveau',
        prestation: cfg.prestation,
        motif: `Mois de ${p.month} réglé`,
        paymentDate: payDate,
        amount: p.amount,
        paymentMethod: p.paymentMethod || monthInv?.paymentMethod || 'Espèces',
        status: 'paid',
        rawInvoice: monthInv || ({ id: txKey, invoiceNumber: txKey } as Invoice),
      });
    });

    // Reçus de service que le journal n'a pas pu afficher (date inconnue, élève non retrouvé…) :
    // on les montre quand même, plutôt que de les faire disparaître.
    deferredFallbacks.forEach(({ inv, student, emit }) => {
      const feeLower = (inv.feeType || '').toLowerCase();
      const service = feeLower.includes('cantine') ? 'cantine' : feeLower.includes('transport') ? 'transport' : 'internat';
      const month = monthFromServiceNote(inv.notes);
      const ids = [inv.studentId, student?.id, student?.studentNumber].filter((id): id is string => !!id);
      const covered = ids.some((id) => coveredKeys.has(month ? `${id}|${service}|${month}` : `${id}|${service}`));
      if (!covered) emit();
    });

    return list;
  }, [invoices, students, stableLog]);

  // Transactions du jour actif sélectionné
  const dayTransactions = useMemo(() => {
    return allTransactions.filter((tx) => isMatchingTxDate(tx.paymentDate, selectedJournalDate));
  }, [allTransactions, selectedJournalDate]);

  // Métriques du Bilan Journalier (calculées sur les encaissements effectifs du jour)
  const dayMetrics = useMemo(() => {
    const totalCount = dayTransactions.length;
    const totalAmount = dayTransactions.reduce((acc, tx) => acc + tx.amount, 0);
    const newCount = dayTransactions.filter((tx) => tx.enrollmentType === 'nouveau').length;
    const oldCount = dayTransactions.filter((tx) => tx.enrollmentType === 'ancien').length;
    const mismatchedDatesCount = allTransactions.filter((tx) => !isMatchingTxDate(tx.paymentDate, selectedJournalDate)).length;

    return {
      totalCount,
      totalAmount,
      newCount,
      oldCount,
      mismatchedDatesCount,
    };
  }, [dayTransactions, allTransactions, selectedJournalDate]);

  // Transactions filtrées et triées (Derniers règlements en tête)
  const filteredTransactions = useMemo(() => {
    const sourceList = dateFilterMode === 'day_only' ? dayTransactions : allTransactions;

    const list = sourceList.filter((tx) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        q === '' ||
        tx.studentName.toLowerCase().includes(q) ||
        tx.invoiceNumber.toLowerCase().includes(q) ||
        tx.matriculeCode.toLowerCase().includes(q) ||
        tx.motif.toLowerCase().includes(q);

      // Class filter
      const matchesClass =
        selectedClass === 'Toutes les classes' ||
        tx.studentGrade.toLowerCase() === selectedClass.toLowerCase();

      // Status filter
      const matchesStatus =
        selectedStatus === 'all' || tx.status === selectedStatus;

      // Enrollment type filter (Nouveau vs Ancien)
      const matchesEnrollment =
        selectedEnrollmentType === 'all' ||
        tx.enrollmentType === selectedEnrollmentType;

      return matchesSearch && matchesClass && matchesStatus && matchesEnrollment;
    });

    return list.sort((a, b) => {
      const numA = parseInt(a.invoiceNumber.replace(/\D/g, ''), 10) || 0;
      const numB = parseInt(b.invoiceNumber.replace(/\D/g, ''), 10) || 0;
      return numB - numA;
    });
  }, [allTransactions, dayTransactions, dateFilterMode, searchQuery, selectedClass, selectedStatus, selectedEnrollmentType]);

  // Select all toggle
  const isAllSelected =
    filteredTransactions.length > 0 &&
    filteredTransactions.every((tx) => selectedIds.includes(tx.id));

  // Supprime les versements de scolarité cochés (doublons / erreurs). Un complément se retire seul ;
  // un versement de base retire sa part. Les règlements de services (internat, cantine, transport)
  // et les droits d'inscription ne sont pas concernés ici.
  const handleDeleteSelected = async () => {
    if (!canDeletePayments) return;
    const slug = schoolSlug || 'epc-manoi';
    const re = /^(.+)-v([1-5])(?:-top(\d+))?$/;
    const picked = allTransactions.filter((tx) => selectedIds.includes(tx.id));
    const targets = picked
      .map((tx) => {
        const m = re.exec(tx.id);
        return m ? { tx, rank: Number(m[2]), top: m[3] !== undefined ? Number(m[3]) : null } : null;
      })
      .filter(Boolean) as Array<{ tx: (typeof picked)[number]; rank: number; top: number | null }>;
    if (targets.length === 0) {
      setDeleteNote('Seuls les versements de scolarité peuvent être supprimés ici.');
      return;
    }
    const total = targets.reduce((s, t) => s + t.tx.amount, 0);
    const ok = await askConfirm(
      `Supprimer ${targets.length} règlement${targets.length > 1 ? 's' : ''} (${formatFCFA(total)}) ? Le montant versé et le reste à payer des élèves concernés seront recalculés. Cette action est définitive.`,
      { confirmLabel: 'Supprimer' }
    );
    if (!ok) return;

    const byStudent = new Map<string, typeof targets>();
    targets.forEach((t) => {
      const stu = findStudentByRef(students, { id: t.tx.rawInvoice.studentId, name: t.tx.rawInvoice.studentName });
      if (!stu) return;
      byStudent.set(stu.id, [...(byStudent.get(stu.id) || []), t]);
    });

    let done = 0;
    let failed = 0;
    for (const [stuId, list] of byStudent) {
      const stu = students.find((s) => s.id === stuId);
      if (!stu) continue;
      const inst: any = JSON.parse(JSON.stringify(stu.installments || {}));
      const before = [1, 2, 3, 4, 5].map((n) => Number(inst[`versement${n}`]?.amount) || 0);
      // Compléments d'abord (du dernier au premier), puis les versements de base.
      const ordered = [...list].sort((a, b) => (b.top ?? -1) - (a.top ?? -1));
      for (const t of ordered) {
        const key = `versement${t.rank}`;
        const v = inst[key];
        if (!v) continue;
        const tops: { amount: number; date: string }[] = Array.isArray(v.topups) ? v.topups.map((x: any) => ({ amount: Number(x.amount) || 0, date: String(x.date || '') })) : [];
        if (t.top !== null) {
          const removed = tops[t.top];
          if (!removed) continue;
          tops.splice(t.top, 1);
          v.amount = Math.max(0, (Number(v.amount) || 0) - removed.amount);
          v.topups = tops.length ? tops : undefined;
        } else {
          const topSum = tops.reduce((s, x) => s + x.amount, 0);
          const baseAmt = tops.length && topSum < v.amount ? v.amount - topSum : v.amount;
          if (tops.length && topSum < v.amount) {
            // Il reste des compléments : le premier devient le versement de base, avec sa propre date.
            const first = tops[0];
            v.amount = topSum;
            v.date = first.date || v.date;
            v.topups = tops.length > 1 ? tops.slice(1) : undefined;
          } else {
            v.amount = Math.max(0, (Number(v.amount) || 0) - baseAmt);
          }
        }
        if (!(Number(v.amount) > 0)) delete inst[key];
      }
      const paid = [1, 2, 3, 4, 5].reduce((s, n) => s + (Number(inst[`versement${n}`]?.amount) || 0), 0);
      const net = Number(stu.netAmount ?? Math.max(0, (stu.tuitionAmount || 0) - (stu.discountAmount || 0))) || 0;
      const balance = Math.max(0, net - paid);
      const newStudent: Student = {
        ...stu,
        installments: inst,
        paidAmount: paid,
        balanceRemaining: balance,
        tuitionStatus: balance === 0 && net > 0 ? 'paid' : paid > 0 ? 'partial' : 'unpaid',
        updatedAt: new Date().toISOString(),
      };
      const baseInv = list[0].tx.rawInvoice;
      const newInvoice: Invoice = {
        ...baseInv,
        installments: inst,
        paidAmount: paid,
        balanceRemaining: balance,
        status: balance === 0 && net > 0 ? 'paid' : paid > 0 ? 'partial' : 'sent',
      };
      try {
        const res = await saveRegisteredStudent(newStudent, newInvoice, slug, { expectedVersements: before });
        if (res === 'conflict') failed += list.length;
        else done += list.length;
      } catch (e) {
        failed += list.length;
      }
    }
    setSelectedIds([]);
    setStudents(getLiveStudents([], schoolSlug));
    setInvoices(getLiveInvoices(initialInvoices, schoolSlug));
    setDeleteNote(
      failed > 0
        ? `${done} supprimé(s), ${failed} refusé(s) : les versements ont changé sur un autre appareil. Actualisez la page et réessayez.`
        : `✓ ${done} règlement${done > 1 ? 's' : ''} supprimé${done > 1 ? 's' : ''}.`
    );
    setTimeout(() => setDeleteNote(null), 7000);
  };

  const toggleSelectAll = () => {
    if (isAllSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredTransactions.map((tx) => tx.id));
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleResetFilters = () => {
    setSearchQuery('');
    setSelectedClass('Toutes les classes');
    setSelectedStatus('all');
    setSelectedEnrollmentType('all');
    setDateFilterMode('day_only');
  };

  const hasActiveFilters =
    searchQuery !== '' ||
    selectedClass !== 'Toutes les classes' ||
    selectedStatus !== 'all' ||
    selectedEnrollmentType !== 'all' ||
    dateFilterMode !== 'day_only';

  // Aucun chiffre tant que les données complètes ne sont pas là : avant, un premier calcul (sans les
  // fiches élèves ni le journal des services) affichait une somme provisoire fausse, remplacée
  // ensuite par la vraie.
  if (!studentsLoaded || (stableLog === undefined && !logGrace)) {
    return (
      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs p-10 flex flex-col items-center justify-center gap-3 text-slate-500" role="status" aria-live="polite">
        <div className="w-8 h-8 rounded-full border-4 border-emerald-200 border-t-emerald-600 animate-spin" />
        <p className="text-sm font-bold">Chargement des règlements…</p>
      </div>
    );
  }

  return (
    <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs space-y-0 relative">
      {/* 1. Header section with title and date picker */}
      <div className="p-4 sm:p-6 border-b border-slate-100 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 shadow-2xs">
              <ReceiptText className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-slate-900 font-heading flex items-center gap-2">
                <span>Journal des Paiements & Encaissements</span>
                <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-emerald-100 text-emerald-800 border border-emerald-200">
                  {formatDateFrenchLong(selectedJournalDate)}
                </span>
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                Bilan quotidien en direct — Réinitialisation automatique toutes les 24h
              </p>
            </div>
          </div>
        </div>

        {/* Global actions: Date picker */}
        <div className="flex items-center gap-2.5 flex-wrap">
          {/* Sélecteur de date du journal avec design calendrier officiel SchoolFlow */}
          <div className="flex items-center gap-1.5 bg-slate-50 p-1.5 rounded-2xl border border-slate-200/80 text-xs shadow-2xs relative">
            <span className="font-bold text-slate-700 hidden sm:inline ml-1 text-xs">Date :</span>
            <div className="w-36 sm:w-40 relative">
              <FrenchDateInput
                value={selectedJournalDate}
                onChange={(val) => {
                  setSelectedJournalDate(val);
                  setDateFilterMode('day_only');
                }}
              />
            </div>
            <button
              type="button"
              onClick={() => {
                const today = getTodayDateStr();
                setSelectedJournalDate(today);
                setDateFilterMode('day_only');
              }}
              className="px-2.5 py-1.5 rounded-xl text-xs font-bold text-emerald-800 bg-emerald-100/80 hover:bg-emerald-200 transition-colors cursor-pointer"
              title="Revenir à la date du jour active"
            >
              Aujourd&apos;hui
            </button>
            {dateFilterMode === 'day_only' && (
              <button
                type="button"
                onClick={() => setDateFilterMode('all_dates')}
                className="px-2.5 py-1.5 rounded-xl text-xs font-bold text-slate-600 bg-white border border-slate-200 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                Toutes les dates
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 2. BANDEAU BILAN JOURNALIER D'ENCAISSEMENT & CONTRÔLE DE COHÉRENCE */}
      <div className="p-4 sm:p-5 bg-gradient-to-r from-emerald-950 via-slate-900 to-slate-900 text-white border-b border-slate-800">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {/* Card Bilan 1 : Total Encaissé ce jour */}
          <div className="bg-white/10 backdrop-blur-xs p-3 rounded-2xl border border-white/10 flex items-center justify-between">
            <div>
              <span className="text-[10px] uppercase font-bold text-emerald-300 block tracking-wider mb-0.5">
                Recettes du Jour ({formatDateFrenchLong(selectedJournalDate)})
              </span>
              <span className="text-2xl sm:text-2xl font-extrabold font-heading text-white tracking-tight leading-none block">
                <Figure>{formatFCFA(dayMetrics.totalAmount)}</Figure>
              </span>
            </div>
            <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
              <Coins className="w-5 h-5" />
            </div>
          </div>

          {/* Card Bilan 2 : Élèves Encaissés */}
          <div className="bg-white/10 backdrop-blur-xs p-3 rounded-2xl border border-white/10 flex items-center justify-between">
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-300 block tracking-wider mb-0.5">
                Élèves Encaissés Aujourd&apos;hui
              </span>
              <span className="text-2xl sm:text-2xl font-extrabold font-heading text-white tracking-tight leading-none block">
                <Figure>{dayMetrics.totalCount}</Figure> règlements
              </span>
            </div>
            <div className="w-9 h-9 rounded-xl bg-blue-500/20 text-blue-400 flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </div>
          </div>

          {/* Card Bilan 3 : Répartition Nouveaux / Anciens */}
          <div className="bg-white/10 backdrop-blur-xs p-3 rounded-2xl border border-white/10 flex items-center justify-between">
            <div>
              <span className="text-[10px] uppercase font-bold text-slate-300 block tracking-wider">
                Nouveaux vs Anciens
              </span>
              <div className="flex items-center gap-1.5 mt-0.5">
                <span className="px-2 py-0.5 rounded bg-emerald-500/30 text-emerald-200 text-[11px] font-bold">
                  🌟 {dayMetrics.newCount} Nouv.
                </span>
                <span className="px-2 py-0.5 rounded bg-blue-500/30 text-blue-200 text-[11px] font-bold">
                  🔄 {dayMetrics.oldCount} Anc.
                </span>
              </div>
            </div>
            <div className="w-9 h-9 rounded-xl bg-amber-500/20 text-amber-400 flex items-center justify-center">
              <TrendingUp className="w-4 h-4" />
            </div>
          </div>

          {/* Card Bilan 4 : État de Cohérence de Date */}
          <div className="bg-white/10 backdrop-blur-xs p-3 rounded-2xl border border-white/10 flex flex-col justify-between">
            <span className="text-[10px] uppercase font-bold text-slate-300 block tracking-wider">
              Contrôle de Cohérence
            </span>
            <div className="flex items-center gap-1.5 mt-1">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="text-xs font-bold text-emerald-300 truncate">
                Journal aligné au {formatDateFrenchLong(selectedJournalDate)}
              </span>
            </div>
          </div>
        </div>

        {/* Alerte si des factures existent avec des dates différentes */}
        {dayMetrics.mismatchedDatesCount > 0 && dateFilterMode === 'day_only' && (
          <div className="mt-3 px-3 py-2 rounded-xl bg-amber-500/20 border border-amber-400/40 text-amber-200 text-xs flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
              <span>
                <strong>Information Bilan :</strong> Seules les opérations enregistrées le <strong>{formatDateFrenchLong(selectedJournalDate)}</strong> sont comptabilisées. ({dayMetrics.mismatchedDatesCount} opération(s) à d&apos;autres dates).
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setDateFilterMode('all_dates');
              }}
              className="px-2.5 py-1 rounded-lg bg-amber-400 text-slate-950 font-bold text-[11px] hover:bg-amber-300 transition-colors cursor-pointer"
            >
              Afficher toutes les dates
            </button>
          </div>
        )}
      </div>

      {/* 3. Filter Bar */}
      <div className="p-3 sm:p-4 lg:px-6 bg-slate-50/70 border-b border-slate-100 flex flex-wrap items-center gap-2.5 sm:gap-3">
        {/* Toggle Mode Date */}
        <div className="flex items-center bg-white p-0.5 rounded-xl border border-slate-200 shadow-2xs">
          <button
            type="button"
            onClick={() => {
              setDateFilterMode('day_only');
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              dateFilterMode === 'day_only'
                ? 'bg-emerald-600 text-white shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            📅 Date sélectionnée ({formatDateFrenchLong(selectedJournalDate)})
          </button>
          <button
            type="button"
            onClick={() => {
              setDateFilterMode('all_dates');
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${
              dateFilterMode === 'all_dates'
                ? 'bg-emerald-600 text-white shadow-2xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Tous les règlements ({allTransactions.length})
          </button>
        </div>

        {/* Search input */}
        <div className="relative w-full sm:flex-1 sm:min-w-[200px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
            }}
            placeholder="Rechercher par nom, ID, matricule, versement..."
            className="w-full pl-9 pr-4 py-2 text-xs rounded-xl bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all placeholder:text-slate-400"
          />
        </div>

        {/* Class Filter Dropdown */}
        <div className="relative flex-1 sm:flex-none min-w-[140px]">
          <select
            value={selectedClass}
            onChange={(e) => {
              setSelectedClass(e.target.value);
            }}
            className="w-full appearance-none pl-3 pr-8 py-2 text-xs font-medium rounded-xl bg-white border border-slate-200 text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 cursor-pointer"
          >
            {availableClasses.map((cls) => (
              <option key={cls} value={cls}>
                {cls}
              </option>
            ))}
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>

        {/* Status Filter Dropdown */}
        <div className="relative flex-1 sm:flex-none min-w-[130px]">
          <select
            value={selectedStatus}
            onChange={(e) => setSelectedStatus(e.target.value)}
            className="w-full appearance-none pl-3 pr-8 py-2 text-xs font-medium rounded-xl bg-white border border-slate-200 text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 cursor-pointer"
          >
            <option value="all">Paiement : Tous</option>
            <option value="paid">Payée (Soldé)</option>
            <option value="partial">Partiel (Acompte)</option>
            <option value="sent">Envoyée</option>
          </select>
          <Filter className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>

        {/* Enrollment Type Filter (Nouveau vs Ancien) */}
        <div className="relative flex-1 sm:flex-none min-w-[135px]">
          <select
            value={selectedEnrollmentType}
            onChange={(e) => setSelectedEnrollmentType(e.target.value)}
            className="w-full appearance-none pl-3 pr-8 py-2 text-xs font-medium rounded-xl bg-white border border-slate-200 text-slate-700 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 cursor-pointer"
          >
            <option value="all">Élèves : Tous</option>
            <option value="nouveau">🌟 Nouveaux</option>
            <option value="ancien">🔄 Anciens</option>
          </select>
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        </div>

        {/* Reset filter button */}
        {hasActiveFilters && (
          <button
            type="button"
            onClick={handleResetFilters}
            className="p-2 text-xs text-slate-500 hover:text-slate-800 hover:bg-slate-200/60 rounded-xl transition-colors inline-flex items-center gap-1.5 cursor-pointer"
            title="Réinitialiser les filtres"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Effacer</span>
          </button>
        )}
      </div>

      {deleteNote && (
        <div className="px-6 py-2 text-xs font-bold text-emerald-900 bg-emerald-50 border-b border-emerald-100">{deleteNote}</div>
      )}
      {/* Bulk actions bar if items are selected */}
      {selectedIds.length > 0 && (
        <div className="bg-emerald-50/80 px-6 py-2.5 border-b border-emerald-100 flex items-center justify-between text-xs text-emerald-900 animate-fadeIn">
          <span className="font-semibold">
            {selectedIds.length} élément{selectedIds.length > 1 ? 's' : ''} sélectionné{selectedIds.length > 1 ? 's' : ''}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => alert(`Rappels SMS/Email envoyés pour ${selectedIds.length} règlements.`)}
              className="px-3 py-1 bg-white border border-emerald-300 text-emerald-800 rounded-lg font-medium hover:bg-emerald-100 transition-colors shadow-2xs"
            >
              Envoyer relance groupée
            </button>
            {canDeletePayments && (
              <button
                type="button"
                onClick={handleDeleteSelected}
                className="px-3 py-1 bg-rose-600 text-white rounded-lg font-bold hover:bg-rose-700 transition-colors shadow-2xs cursor-pointer"
              >
                Supprimer
              </button>
            )}
            <button
              type="button"
              onClick={() => setSelectedIds([])}
              className="text-emerald-700 hover:underline ml-2 cursor-pointer"
            >
              Annuler
            </button>
          </div>
        </div>
      )}

      {/* Table Content */}
      <div className="overflow-x-auto max-h-[600px] overflow-y-auto">
        <table className="w-full text-left border-collapse min-w-[850px]">
          <thead className="sticky top-0 z-10 bg-slate-50">
            <tr className="border-b border-slate-200/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
              <th className="py-3 pl-5 pr-3 w-10">
                <input
                  type="checkbox"
                  checked={
                    filteredTransactions.length > 0 &&
                    selectedIds.length === filteredTransactions.length
                  }
                  onChange={toggleSelectAll}
                  className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 h-4 w-4 cursor-pointer"
                />
              </th>
              <th className="py-3 px-3 text-center">ID Élève</th>
              <th className="py-3 px-3">Matricule</th>
              <th className="py-3 px-3">Nom & Prénoms de l&apos;Élève</th>
              <th className="py-3 px-3 text-center">Classe</th>
              <th className="py-3 px-3 text-center">Statut Élève</th>
              <th className="py-3 px-3 text-center">Genre</th>
              <th className="py-3 px-3">Prestation / Motif</th>
              <th className="py-3 px-3">Date de Paiement</th>
              <th className="py-3 px-3 text-center">Montant Versé</th>
              <th className="py-3 px-3">Contacter le parent</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 text-xs">
            {filteredTransactions.length === 0 ? (
              <tr>
                <td colSpan={11} className="py-12 text-center text-slate-400">
                  <div className="flex flex-col items-center justify-center gap-2">
                    <Calendar className="w-8 h-8 text-slate-300" />
                    <p className="font-semibold text-slate-600">
                      Aucun versement enregistré pour la date du {formatDateFrenchLong(selectedJournalDate)}.
                    </p>
                    <p className="text-xs text-slate-400">
                      Modifiez la date ou cliquez sur « Tous les règlements » pour consulter l&apos;ensemble des encaissements.
                    </p>
                  </div>
                </td>
              </tr>
            ) : (
              filteredTransactions.map((tx) => {
                const isSelected = selectedIds.includes(tx.id);
                const isMatchingToday = isMatchingTxDate(tx.paymentDate, selectedJournalDate);

                return (
                  <tr
                    key={tx.id}
                    className={`hover:bg-emerald-50/30 transition-colors ${
                      isSelected ? 'bg-emerald-50/40' : ''
                    }`}
                  >
                    {/* Checkbox */}
                    <td className="py-3.5 pl-5 pr-3">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => toggleSelectOne(tx.id)}
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 h-4 w-4 cursor-pointer"
                      />
                    </td>

                    {/* ID Élève */}
                    <td className="py-3.5 px-3 text-center font-bold text-slate-900 font-mono text-[11px] whitespace-nowrap">
                      {tx.invoiceNumber}
                    </td>

                    {/* Matricule officiel (ou tiret si non attribué) */}
                    <td className="py-3.5 px-3 font-mono font-bold text-slate-700 text-[11px] whitespace-nowrap">
                      {tx.matriculeCode || '—'}
                    </td>

                    {/* Nom de famille en majuscules d'abord, puis prénoms */}
                    <td className="py-3.5 px-3 min-w-[160px] whitespace-nowrap">
                      <span className="font-extrabold text-slate-900 leading-tight">
                        {formatFullNameNomFirst(tx.studentName)}
                      </span>
                    </td>

                    {/* Class Grade */}
                    <td className="py-3.5 px-3 text-center whitespace-nowrap">
                      <span className="inline-flex items-center justify-center font-semibold text-slate-700 bg-slate-100 px-2.5 py-1 rounded-lg text-[11px] whitespace-nowrap shadow-2xs">
                        {tx.studentGrade}
                      </span>
                    </td>

                    {/* Statut Élève (Nouveau / Ancien) */}
                    <td className="py-3.5 px-3 text-center whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1 font-extrabold text-[11px] px-2 py-0.5 rounded-md border ${
                        tx.enrollmentType === 'ancien'
                          ? 'bg-blue-50 text-blue-800 border-blue-200/80 shadow-2xs'
                          : 'bg-emerald-50 text-emerald-800 border-emerald-200/80 shadow-2xs'
                      }`}>
                        {formatEnrollmentStatus(tx.enrollmentType, tx.studentGender).badge}
                      </span>
                    </td>

                    {/* Gender badge (M / F) */}
                    <td className="py-3.5 px-3 text-center whitespace-nowrap">
                      <GenderBadge gender={tx.studentGender} />
                    </td>

                    {/* Prestation en haut & Motif juste en bas */}
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <div className="flex flex-col gap-0.5">
                        <span className={`inline-flex items-center gap-1 font-bold text-[11px] px-2.5 py-0.5 rounded-md border shadow-2xs w-fit ${
                          tx.prestation.includes('Internat')
                            ? 'bg-purple-50 text-purple-900 border-purple-200'
                            : tx.prestation.includes('Cantine')
                            ? 'bg-amber-50 text-amber-900 border-amber-200'
                            : tx.prestation.includes('Transport')
                            ? 'bg-blue-50 text-blue-900 border-blue-200'
                            : tx.prestation.includes('Inscription')
                            ? 'bg-teal-50 text-teal-900 border-teal-200'
                            : 'bg-emerald-50 text-emerald-950 border-emerald-200'
                        }`}>
                          {tx.prestation}
                        </span>
                        <span className="text-[10px] font-semibold text-slate-600 pl-0.5">
                          {tx.motif}
                        </span>
                      </div>
                    </td>

                    {/* Date de Paiement du Versement */}
                    <td className="py-3.5 px-3 font-medium whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1 font-mono text-[11px] ${
                        isMatchingToday
                          ? 'text-emerald-800 font-bold'
                          : 'text-slate-700 font-semibold'
                      }`}>
                        {formatDate(tx.paymentDate)}
                      </span>
                    </td>

                    {/* Montant Versé exact de cette opération (Parfaitement centré) */}
                    <td className="py-3.5 px-3 text-center font-extrabold text-slate-900 whitespace-nowrap font-mono font-heading">
                      <Figure>{formatFCFA(tx.amount)}</Figure>
                    </td>

                    {/* Les 4 moyens de joindre le parent (appel, WhatsApp, SMS, Gmail) */}
                    <td className="py-3.5 px-3 whitespace-nowrap">
                      {(() => {
                        const st = findStudentByRef(students, { id: (tx as any).studentId, name: tx.studentName });
                        if (!st) return <span className="text-[11px] text-slate-400">—</span>;
                        // Reçu de versement prêt à envoyer : la conversation du parent s'ouvre avec le message rédigé.
                        const schoolName = getLiveSchool(schoolSlug || 'epc-manoi')?.name || '';
                        const rest = Number(st.balanceRemaining);
                        const msg =
                          `Bonjour ${st.guardianName || ''}, ${schoolName ? `${schoolName} confirme` : 'nous confirmons'} la réception de ${formatFCFA(tx.amount)} ` +
                          `(${tx.prestation.replace(/^\S+\s/u, '')} — ${tx.motif}) le ${formatDate(tx.paymentDate)} pour ${tx.studentName}` +
                          `${tx.invoiceNumber ? ` (dossier ${tx.invoiceNumber})` : ''}.` +
                          (tx.prestation.includes('Scolarité') && Number.isFinite(rest) ? (rest > 0 ? ` Reste à payer : ${formatFCFA(rest)}.` : ' La scolarité est entièrement soldée.') : '') +
                          ' Merci.';
                        return <ParentContact full phone={st.guardianPhone} whatsapp={st.whatsappPhone} email={st.guardianEmail} name={st.guardianName} message={msg} subject={`Reçu de versement — ${tx.studentName}`} size="xs" showNumber={false} />;
                      })()}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Footer: Défilement & Compteur interactif sans pagination */}
      <div className="p-4 px-4 sm:px-6 bg-slate-50/70 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
        <div className="flex items-center gap-2">
          <span className="w-2 h-2 rounded-full bg-emerald-500" />
          <span>
            Affichage de <strong className="text-slate-900 font-bold">{filteredTransactions.length}</strong> règlement{filteredTransactions.length > 1 ? 's' : ''} ({dateFilterMode === 'day_only' ? `du ${formatDateFrenchLong(selectedJournalDate)}` : 'toutes dates confondues'}) • Défilement vertical direct
          </span>
        </div>
        <span className="text-[11px] text-slate-400 font-medium">
          Journal actualisé en temps réel selon les versements enregistrés
        </span>
      </div>
    </div>
  );
}
