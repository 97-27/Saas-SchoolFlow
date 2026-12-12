'use client';
import { ReceiptVerifier } from '@/components/finance/receipt-verifier';
import { ParentContact } from '@/components/ui/parent-contact';
import { currentAcademicYear } from '@/lib/data/school-calendar';
import { compareStudentsAlpha } from '@/lib/utils/alpha';

import { schoolPhonesText } from '@/lib/data/school-phones';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import { Student, School, Invoice } from '@/lib/data/types';
import { GenderBadge } from '@/components/ui/badge';
import { formatFCFA, formatDate } from '@/lib/utils/formatters';
import { availableClasses, mockStudents } from '@/lib/data/mock-data';
import { getLiveStudents, getLiveInvoices, getLiveSchool, saveLivePaymentInvoice, DATA_UPDATED_EVENT, updateRegisteredStudent, deleteLiveStudents, requestDeletionReason, broadcastLiveUpdate, saveLiveTransportData, deleteServiceReceipts } from '@/lib/data/live-store';
import { FrenchDateInput } from '@/components/ui/french-date-input';
import { ServicePrintListButton } from '@/components/services/service-print-list';
import {
  Bus,
  MapPin,
  Clock,
  Download,
  PlusCircle,
  Search,
  Filter,
  ChevronDown,
  RotateCcw,
  Printer,
  MessageCircle,
  AlertCircle,
  CheckCircle2,
  Calendar,
  X,
  Navigation,
  ShieldCheck,
  ReceiptText,
  Save,
  Send,
  UserCheck,
  ChevronLeft,
  ChevronRight,
  Coins,
  BadgePercent,
  Copy,
  Loader2,
  Smartphone,
  Trash2,
} from 'lucide-react';
import { Figure } from '@/components/ui/masked-figure';
import { ServiceBilan } from '@/components/services/service-bilan';
import { SCHOOL_MONTHS, buildServiceMonthInvoice, isPlaceholderInvoice, serviceMonthDetails, toIsoPayDate, type ServiceMonthDetail } from '@/lib/data/service-payments';
import type { ServicePaymentMeta } from '@/lib/data/live-store';
import { captureReceiptPng, copyPngToClipboard, downloadPng } from '@/lib/client/receipt-share';
import { ReceiptShareModal, type ReceiptShareData } from '@/components/services/receipt-share-modal';

interface TransportViewProps {
  initialSubscriptions?: any[];
  school: School;
  schoolSlug: string;
}

const MONTHS_LIST = [
  'Septembre',
  'Octobre',
  'Novembre',
  'Décembre',
  'Janvier',
  'Février',
  'Mars',
  'Avril',
  'Mai',
];

const TRANSPORT_PAYMENTS_KEY = 'schoolflow_transport_monthly_payments_v2';
import { currentServiceMonth, markServiceStart } from '@/lib/data/service-start';
import { ReceiptCodesBlock } from '@/components/finance/receipt-codes-block';

const TRANSPORT_SUBSCRIPTIONS_KEY = 'schoolflow_transport_subscriptions_v2';

export function TransportView({
  school,
  schoolSlug,
}: TransportViewProps) {
  // L'école pilote (epc-manoi) garde les clés historiques non suffixées (données réelles déjà
  // stockées ainsi) ; toute autre école reçoit une clé dédiée pour ne jamais partager ses
  // abonnés/paiements transport avec une autre école sur le même navigateur.
  const isPilotSchool = !schoolSlug || schoolSlug === 'epc-manoi';
  const scopedTransportSubKey = isPilotSchool ? TRANSPORT_SUBSCRIPTIONS_KEY : `${TRANSPORT_SUBSCRIPTIONS_KEY}_${schoolSlug}`;
  const scopedTransportPayKey = isPilotSchool ? TRANSPORT_PAYMENTS_KEY : `${TRANSPORT_PAYMENTS_KEY}_${schoolSlug}`;

  // Relit toujours la version la plus fraîche depuis localStorage juste avant de fusionner un
  // changement, plutôt que de se fier à la copie en mémoire chargée au montage ou au dernier
  // DATA_UPDATED_EVENT (même bug que celui déjà corrigé sur la page Présences et Cantine).
  const readFreshTransportSubMap = (): Record<string, { stop: string; rate: number; discount?: number }> => {
    if (typeof window === 'undefined') return {};
    try {
      const saved = localStorage.getItem(scopedTransportSubKey);
      return saved ? JSON.parse(saved) : {};
    } catch (e) {
      return {};
    }
  };
  const readFreshTransportPayMap = (): Record<string, Record<string, boolean>> => {
    if (typeof window === 'undefined') return {};
    try {
      const saved = localStorage.getItem(scopedTransportPayKey);
      return saved ? JSON.parse(saved) : {};
    } catch (e) {
      return {};
    }
  };

  const [students, setStudents] = useState<Student[]>([]);
  const [currentSchool, setCurrentSchool] = useState<School>(school);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedClass, setSelectedClass] = useState('Toutes les classes');
  const [selectedStop, setSelectedStop] = useState('all');
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [receiptShare, setReceiptShare] = useState<ReceiptShareData | null>(null);

  // Défilement horizontal synchronisé
  const topScrollRef = useRef<HTMLDivElement>(null);
  const tableContainerRef = useRef<HTMLDivElement>(null);
  const receiptCardRef = useRef<HTMLDivElement>(null);
  const [tableScrollWidth, setTableScrollWidth] = useState(1200);

  // Modales
  const [selectedStudentForMonths, setSelectedStudentForMonths] = useState<any | null>(null);
  const [selectedStudentForReceipt, setSelectedStudentForReceipt] = useState<any | null>(null);
  const [isItinerairesModalOpen, setIsItinerairesModalOpen] = useState(false);
  const [isNewSubModalOpen, setIsNewSubModalOpen] = useState(false);
  const [showDeleteTransportModal, setShowDeleteTransportModal] = useState(false);
  const [isDeletingTransport, setIsDeletingTransport] = useState(false);
  const [monthsPaymentDate, setMonthsPaymentDate] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const [monthsPaymentMethod, setMonthsPaymentMethod] = useState<string>('Espèces');
  // Date propre à chaque mois coché : sans date saisie, le mois prend la date par défaut.
  const [monthDates, setMonthDates] = useState<Record<string, string>>({});
  const modalStudentId = selectedStudentForMonths?.id as string | undefined;
  // Mois déjà réglés avant d'ouvrir la fiche : leur date ne se modifie pas ici.
  const modalPreviouslyPaid = useMemo<Record<string, boolean>>(
    () => (modalStudentId ? readFreshTransportPayMap()[modalStudentId] || {} : {}),
    [modalStudentId]
  );
  // Détail de chaque mois déjà facturé (date, montant, mode) : permet de corriger la date d'un mois réglé.
  const modalDetails = useMemo<Record<string, ServiceMonthDetail>>(
    () =>
      selectedStudentForMonths
        ? serviceMonthDetails(
            'transport',
            [selectedStudentForMonths.id, selectedStudentForMonths.studentNumber],
            getLiveInvoices([], schoolSlug)
          )
        : {},
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [modalStudentId, schoolSlug]
  );
  useEffect(() => {
    setMonthDates({});
  }, [modalStudentId]);

  // Formulaire nouvelle souscription
  const [newSubStudentId, setNewSubStudentId] = useState('');
  const [newSubStop, setNewSubStop] = useState('');
  const [newSubRate, setNewSubRate] = useState('35000');
  const [newSubDiscount, setNewSubDiscount] = useState('0');
  const [newSubSearchQuery, setNewSubSearchQuery] = useState('');
  const [newSubGradeFilter, setNewSubGradeFilter] = useState('Toutes les classes');

  // Suivi des mois payés : studentId -> { [monthName]: boolean }
  const [monthlyPayments, setMonthlyPayments] = useState<Record<string, Record<string, boolean>>>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem(scopedTransportPayKey);
        if (saved) return JSON.parse(saved);
      } catch (e) {}
    }
    return {};
  });

  // Souscriptions personnalisées : studentId -> { stop, rate, discount }
  const [customTransportMap, setCustomTransportMap] = useState<Record<string, { stop: string; rate: number; discount?: number }>>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem(scopedTransportSubKey);
        if (saved) return JSON.parse(saved);
      } catch (e) {}
    }
    return {};
  });

  const [invoices, setInvoices] = useState<Invoice[]>([]);

  // Lignes et circuits de transport personnalisables par l'établissement
  const [customLines, setCustomLines] = useState<string[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem(`schoolflow_transport_lines_${schoolSlug}`);
        if (saved) return JSON.parse(saved);
      } catch (e) {}
    }
    return [
      'Ligne 1 : Abobo Gare - Carrefour Diallo - Établissement',
      'Ligne 2 : Angré 8e Tranche - Petro Ivoire - Établissement',
      'Ligne 3 : Riviera Palmeraie - Rond-point Faya',
      'Ligne 4 : Plateau Dokui - Abobo Samaké',
    ];
  });
  const [newLineName, setNewLineName] = useState('');

  const handleAddCustomLine = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLineName.trim()) return;
    const updated = [...customLines, newLineName.trim()];
    setCustomLines(updated);
    setNewLineName('');
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(`schoolflow_transport_lines_${schoolSlug}`, JSON.stringify(updated));
      } catch (e) {}
    }
    setToastMessage(`✓ Ligne « ${newLineName.trim()} » ajoutée avec succès !`);
    setTimeout(() => setToastMessage(null), 3500);
  };

  const handleDeleteCustomLine = (indexToDelete: number) => {
    const updated = customLines.filter((_, idx) => idx !== indexToDelete);
    setCustomLines(updated);
    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(`schoolflow_transport_lines_${schoolSlug}`, JSON.stringify(updated));
      } catch (e) {}
    }
    setToastMessage('✓ Ligne supprimée.');
    setTimeout(() => setToastMessage(null), 3000);
  };

  // Synchronisation des élèves et des factures/quittances
  useEffect(() => {
    const activeSlug = (schoolSlug === 'college-excellence' ? 'epc-manoi' : schoolSlug) || 'epc-manoi';
    setStudents(getLiveStudents(mockStudents, activeSlug));
    setInvoices(getLiveInvoices([], activeSlug));
    setCurrentSchool(getLiveSchool(activeSlug, school));

    const handleUpdate = () => {
      setStudents(getLiveStudents(mockStudents, activeSlug));
      setInvoices(getLiveInvoices([], activeSlug));
      setCurrentSchool(getLiveSchool(activeSlug, school));
      if (typeof window !== 'undefined') {
        try {
          const savedPayments = localStorage.getItem(scopedTransportPayKey);
          if (savedPayments) setMonthlyPayments(JSON.parse(savedPayments));
          const savedCustom = localStorage.getItem(scopedTransportSubKey);
          if (savedCustom) setCustomTransportMap(JSON.parse(savedCustom));
        } catch (e) {}
      }
    };

    // Synchronisation centralisée assurée par le LiveStore et l'événement DATA_UPDATED_EVENT

    window.addEventListener(DATA_UPDATED_EVENT, handleUpdate);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, handleUpdate);
  }, [schoolSlug, school]);

  // Synchronisation de la barre de défilement horizontal en haut
  useEffect(() => {
    const updateWidth = () => {
      if (tableContainerRef.current) {
        setTableScrollWidth(Math.max(1200, tableContainerRef.current.scrollWidth));
      }
    };
    updateWidth();
    window.addEventListener('resize', updateWidth);
    return () => window.removeEventListener('resize', updateWidth);
  }, [students]);

  const handleTopScroll = () => {
    if (topScrollRef.current && tableContainerRef.current) {
      tableContainerRef.current.scrollLeft = topScrollRef.current.scrollLeft;
    }
  };

  const handleTableScroll = () => {
    if (topScrollRef.current && tableContainerRef.current) {
      topScrollRef.current.scrollLeft = tableContainerRef.current.scrollLeft;
    }
  };

  const handleScrollLeft = () => {
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollBy({ left: -300, behavior: 'smooth' });
    }
  };

  const handleScrollRight = () => {
    if (tableContainerRef.current) {
      tableContainerRef.current.scrollBy({ left: 300, behavior: 'smooth' });
    }
  };

  // Filtrage des élèves pour la modale de transport
  const filteredStudentsForNewSub = useMemo(() => {
    // Recherche sans accents ni majuscules, mots dans n'importe quel ordre (« kone lassina »).
    const norm = (v: string) => (v || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const words = norm(newSubSearchQuery).split(/\s+/).filter(Boolean);
    return students.filter((s) => {
      const hay = norm(`${s.fullName || ''} ${s.lastName || ''} ${s.firstName || ''} ${s.studentNumber || ''} ${s.matricule || ''}`);
      const matchSearch = words.every((w) => hay.includes(w));
      const matchGrade =
        newSubGradeFilter === 'Toutes les classes' || s.grade === newSubGradeFilter;
      return matchSearch && matchGrade;
    });
  }, [students, newSubSearchQuery, newSubGradeFilter]);

  // Déterminer l'élève sélectionné dans le formulaire nouvelle souscription
  const selectedStudentInNewSub = useMemo(() => {
    return students.find((s) => s.id === newSubStudentId) || null;
  }, [students, newSubStudentId]);

  // Liste des abonnés au transport scolaire (inclus élèves avec transport coché ou facturé)
  const subscribers = useMemo(() => {
    const transportInvoiceStudentIds = new Set(
      invoices
        .filter((inv) => inv.feeType === 'Transport' || inv.invoiceNumber?.startsWith('TRP-') || inv.notes?.toLowerCase().includes('transport'))
        .map((inv) => inv.studentId)
    );

    return students
      .filter((stu) => {
        const hasCustom = Boolean(customTransportMap[stu.id]);
        const monthsState = monthlyPayments[stu.id] || {};
        const hasPaidMonths = Object.values(monthsState).some(Boolean);
        const hasInvoice = transportInvoiceStudentIds.has(stu.id);
        return hasCustom || hasPaidMonths || hasInvoice;
      })
      .map((stu) => {
        const custom = customTransportMap[stu.id];
        const cleanAddress = stu.address?.replace(/internat\s*\(oui\)/gi, '').replace(/cantine\s*\(oui\)/gi, '').replace(/transport\s*\(oui\)/gi, '').trim();
        const stop = custom?.stop || (cleanAddress && !cleanAddress.toLowerCase().includes('abidjan,') ? cleanAddress : 'Arrêt selon quartier');
        const monthlyRate = custom?.rate || 35000;
        const discountAmount = custom?.discount || 0;

        const monthsState = monthlyPayments[stu.id] || {
          Septembre: false,
          Octobre: false,
          Novembre: false,
          Décembre: false,
          Janvier: false,
          Février: false,
          Mars: false,
          Avril: false,
          Mai: false,
        };

        const paidMonths = Object.keys(monthsState).filter((m) => monthsState[m]);
        const paidMonthsCount = paidMonths.length;
        let grossAmount = paidMonthsCount * monthlyRate;
        let totalPaidAmount = Math.max(0, grossAmount - discountAmount);

        // Si aucun mois n'est encore coché manuellement mais qu'un paiement Transport existe dans invoices
        const matchingInvoices = invoices.filter(
          (inv) =>
            // Par identifiant ; le nom ne sert que pour une ancienne facture sans identifiant.
            (inv.studentId ? inv.studentId === stu.id || inv.studentId === stu.studentNumber : inv.studentName === stu.fullName) &&
            (inv.feeType === 'Transport' || inv.invoiceNumber?.startsWith('TRP-') || inv.notes?.toLowerCase().includes('transport'))
        );
        const invoicePaidTotal = matchingInvoices.reduce((sum, inv) => sum + (inv.paidAmount || 0), 0);

        if (totalPaidAmount === 0 && invoicePaidTotal > 0) {
          totalPaidAmount = invoicePaidTotal;
          grossAmount = invoicePaidTotal + discountAmount;
        }

        return {
          ...stu,
          pickupStop: stop,
          monthlyRate,
          discountAmount,
          grossAmount,
          monthsState,
          paidMonths,
          paidMonthsCount,
          totalPaidAmount,
        };
      });
  }, [students, customTransportMap, monthlyPayments, invoices]);

  // Filtrage
  const filteredSubscribers = useMemo(() => {
    return [...subscribers].sort(compareStudentsAlpha).filter((sub) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        q === '' ||
        sub.fullName.toLowerCase().includes(q) ||
        sub.matricule.toLowerCase().includes(q) ||
        sub.studentNumber.toLowerCase().includes(q) ||
        sub.pickupStop.toLowerCase().includes(q);

      const matchesClass =
        selectedClass === 'Toutes les classes' ||
        sub.grade.toLowerCase() === selectedClass.toLowerCase();

      const matchesStop =
        selectedStop === 'all' ||
        sub.pickupStop.toLowerCase().includes(selectedStop.toLowerCase());

      return matchesSearch && matchesClass && matchesStop;
    });
  }, [subscribers, searchQuery, selectedClass, selectedStop]);

  // Statistiques Transport
  const stats = useMemo(() => {
    const totalSubscribers = subscribers.length;
    const girls = subscribers.filter((s) => s.gender === 'female').length;
    const boys = subscribers.filter((s) => s.gender === 'male').length;

    const totalCollected = subscribers.reduce((acc, s) => acc + s.totalPaidAmount, 0);
    const totalExigible = subscribers.reduce((acc, s) => acc + (s.monthlyRate * 9 - s.discountAmount), 0);
    const recoveryRate = totalExigible > 0 ? ((totalCollected / totalExigible) * 100).toFixed(1) : '0';

    return {
      totalSubscribers,
      girls,
      boys,
      totalCollected,
      totalExigible,
      recoveryRate,
    };
  }, [subscribers]);

  // Modification directe et immédiate du tarif mensuel
  const handleQuickUpdateRate = (stuId: string, newRateStr: string) => {
    const newRate = parseInt(newRateStr, 10) || 0;
    const current = subscribers.find((s) => s.id === stuId);
    if (!current) return;

    const nextMap = {
      ...readFreshTransportSubMap(),
      [stuId]: {
        stop: current.pickupStop,
        rate: newRate,
        discount: current.discountAmount || 0,
      },
    };

    setCustomTransportMap(nextMap);
    saveLiveTransportData(nextMap, readFreshTransportPayMap(), schoolSlug);
  };

  // Basculer le statut d'un mois
  const toggleMonthStatus = (month: string) => {
    if (!selectedStudentForMonths) return;

    setSelectedStudentForMonths((prev: any) => {
      if (!prev) return null;
      const currentMonths = prev.monthsState || {};
      const nextMonths = {
        ...currentMonths,
        [month]: !currentMonths[month],
      };
      const paidMonths = Object.keys(nextMonths).filter((m) => nextMonths[m]);
      const paidMonthsCount = paidMonths.length;
      const gross = paidMonthsCount * prev.monthlyRate;
      const net = Math.max(0, gross - (prev.discountAmount || 0));

      return {
        ...prev,
        monthsState: nextMonths,
        paidMonths,
        paidMonthsCount,
        grossAmount: gross,
        totalPaidAmount: net,
      };
    });
  };

  // Enregistrer le suivi des mois, tarif et réduction
  const handleSaveMonthlyPayments = () => {
    if (!selectedStudentForMonths) return;
    const stuId = selectedStudentForMonths.id;
    // Mois déjà réglés AVANT cette modification : seuls les mois nouvellement cochés donnent un encaissement.
    const previousMonths: Record<string, boolean> = readFreshTransportPayMap()[stuId] || {};
    const newPayments = {
      ...readFreshTransportPayMap(),
      [stuId]: selectedStudentForMonths.monthsState,
    };

    const newTransportMap = {
      ...readFreshTransportSubMap(),
      [stuId]: {
        stop: selectedStudentForMonths.pickupStop,
        rate: selectedStudentForMonths.monthlyRate,
        discount: selectedStudentForMonths.discountAmount || 0,
      },
    };

    setMonthlyPayments(newPayments);
    setCustomTransportMap(newTransportMap);
    // Détail de chaque mois nouvellement coché : date saisie, montant du mois, moyen de paiement.
    const defaultPayDate = monthsPaymentDate || new Date().toISOString().split('T')[0];
    const payDateOf = (m: string) => toIsoPayDate(monthDates[m] || defaultPayDate);
    const newlyPaidMonths = SCHOOL_MONTHS.filter(
      (m) => selectedStudentForMonths.monthsState?.[m] && !previousMonths[m]
    );
    // Mois DÉJÀ réglés dont la date a été corrigée : on met à jour leur ligne et leur facture.
    const editedMonths = SCHOOL_MONTHS.filter(
      (m) =>
        selectedStudentForMonths.monthsState?.[m] &&
        previousMonths[m] &&
        monthDates[m] &&
        toIsoPayDate(monthDates[m]) !== (modalDetails[m]?.date || '')
    );
    const paymentMeta: ServicePaymentMeta = { [stuId]: {} };
    newlyPaidMonths.forEach((m) => {
      paymentMeta[stuId][m] = {
        date: payDateOf(m),
        amount: selectedStudentForMonths.monthlyRate,
        method: monthsPaymentMethod || 'Espèces',
      };
    });
    editedMonths.forEach((m) => {
      paymentMeta[stuId][m] = {
        date: payDateOf(m),
        amount: modalDetails[m]?.amount || selectedStudentForMonths.monthlyRate,
        method: modalDetails[m]?.method || 'Espèces',
      };
    });
    saveLiveTransportData(newTransportMap, newPayments, schoolSlug, paymentMeta);

    // Journal des encaissements : un règlement = un mois nouvellement coché, avec son montant du
    // mois, sa date, son moyen de paiement et les coordonnées du parent (jamais le cumul).
    // Mois déjà réglé et date corrigée : on réécrit SA facture (même numéro), sans en créer une autre.
    editedMonths.forEach((month) => {
      const detail = modalDetails[month];
      if (detail && !isPlaceholderInvoice(detail.invoice)) {
        saveLivePaymentInvoice({ ...detail.invoice, issueDate: payDateOf(month), dueDate: payDateOf(month) }, schoolSlug);
      }
    });
    newlyPaidMonths.forEach((month) => {
      saveLivePaymentInvoice(
        buildServiceMonthInvoice({
          service: 'transport',
          studentId: stuId,
          studentNumber: selectedStudentForMonths.studentNumber,
          fullName: selectedStudentForMonths.fullName,
          avatar: selectedStudentForMonths.avatar,
          grade: selectedStudentForMonths.grade,
          gender: selectedStudentForMonths.gender,
          guardianName: selectedStudentForMonths.guardianName,
          guardianPhone: selectedStudentForMonths.whatsappPhone || selectedStudentForMonths.guardianPhone,
          enrollmentType: selectedStudentForMonths.enrollmentType,
          month,
          amount: selectedStudentForMonths.monthlyRate,
          paymentMethod: monthsPaymentMethod || 'Espèces',
          paymentDate: payDateOf(month),
        }),
        schoolSlug
      );
    });

    setToastMessage(`✓ Cotisations & Réduction enregistrées pour ${selectedStudentForMonths.fullName}`);
    setTimeout(() => setToastMessage(null), 4000);
    setSelectedStudentForMonths(null);
  };

  // Enregistrer une nouvelle souscription au transport
  const handleCreateNewSubscription = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newSubStudentId) {
      alert('Veuillez sélectionner un élève.');
      return;
    }

    const rate = parseInt(newSubRate, 10) || 35000;
    const discount = parseInt(newSubDiscount, 10) || 0;

    const nextCustom = {
      ...readFreshTransportSubMap(),
      [newSubStudentId]: {
        stop: newSubStop,
        rate,
        discount,
      },
    };
    setCustomTransportMap(nextCustom);

    // Le service commence CE mois-ci : le premier règlement est celui du mois en cours, et les mois
    // déjà écoulés ne sont pas dus (ils n'apparaîtront pas dans le Suivi des versements).
    const startMonth = currentServiceMonth();
    markServiceStart(schoolSlug, 'transport', newSubStudentId, startMonth);
    const nextPayments = {
      ...readFreshTransportPayMap(),
      [newSubStudentId]: {
        Septembre: false,
        Octobre: false,
        Novembre: false,
        Décembre: false,
        Janvier: false,
        Février: false,
        Mars: false,
        Avril: false,
        Mai: false,
        [startMonth]: true,
      },
    };
    setMonthlyPayments(nextPayments);

    if (typeof window !== 'undefined') {
      try {
        localStorage.setItem(scopedTransportSubKey, JSON.stringify(nextCustom));
        localStorage.setItem(scopedTransportPayKey, JSON.stringify(nextPayments));
      } catch (e) {}
    }

    // Créer la transaction de transport pour Septembre et enregistrer l'élève
    const targetStu = students.find((s) => s.id === newSubStudentId);
    if (targetStu) {
      const updatedStu = {
        ...targetStu,
        isTransport: true,
        address: targetStu.address?.includes('Transport (Oui)')
          ? targetStu.address
          : `${targetStu.address || ''} | Transport (Oui)`.trim(),
        updatedAt: new Date().toISOString(),
      };
      updateRegisteredStudent(updatedStu, schoolSlug);
      // Le premier mois (Septembre) est un règlement comme les autres : une facture au montant du mois.
      const todayStr = new Date().toISOString().split('T')[0];
      saveLivePaymentInvoice(
        buildServiceMonthInvoice({
          service: 'transport',
          studentId: newSubStudentId,
          studentNumber: targetStu.studentNumber,
          fullName: targetStu.fullName,
          avatar: targetStu.avatar,
          grade: targetStu.grade,
          gender: targetStu.gender,
          guardianName: targetStu.guardianName,
          guardianPhone: targetStu.whatsappPhone || targetStu.guardianPhone,
          enrollmentType: targetStu.enrollmentType,
          month: startMonth,
          amount: rate,
          paymentMethod: 'Espèces',
          paymentDate: todayStr,
        }),
        schoolSlug
      );
    }

    saveLiveTransportData(nextCustom, nextPayments, schoolSlug, {
      [newSubStudentId]: {
        [startMonth]: { date: new Date().toISOString().split('T')[0], amount: rate, method: 'Espèces' },
      },
    });
    setIsNewSubModalOpen(false);
    setToastMessage('✓ Nouvelle souscription au transport enregistrée avec succès.');
    setTimeout(() => setToastMessage(null), 4000);
  };

  // 1. Retirer uniquement de l'abonnement de transport
  const handleRemoveFromTransportOnly = async () => {
    if (!selectedStudentForReceipt) return;
    setIsDeletingTransport(true);
    try {
      const studentId = selectedStudentForReceipt.id;
      const studentNumber = selectedStudentForReceipt.studentNumber;
      const matricule = selectedStudentForReceipt.matricule;

      // a. Mettre à jour l'élève (isTransport: false)
      const foundStudent = students.find((s) => s.id === studentId);
      if (foundStudent) {
        const updatedStudent: Student = {
          ...foundStudent,
          isTransport: false,
          notes: (foundStudent.notes || '').replace(/transport\s*\(oui\)/gi, '').trim(),
        };
        updateRegisteredStudent(updatedStudent, schoolSlug);
      }

      // b. Nettoyer customTransportMap
      const nextMap = { ...readFreshTransportSubMap() };
      delete nextMap[studentId];
      if (studentNumber) delete nextMap[studentNumber];
      if (matricule) delete nextMap[matricule];
      setCustomTransportMap(nextMap);
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(scopedTransportSubKey, JSON.stringify(nextMap));
        } catch (e) {}
      }

      // c. Nettoyer monthlyPayments
      const nextPayments = { ...readFreshTransportPayMap() };
      delete nextPayments[studentId];
      if (studentNumber) delete nextPayments[studentNumber];
      if (matricule) delete nextPayments[matricule];
      setMonthlyPayments(nextPayments);
      // Enregistrer le retrait EN BASE (avant, il ne l'était que dans ce navigateur : l'élève
      // réapparaissait dans le transport au rechargement ou sur un autre poste).
      saveLiveTransportData(nextMap, nextPayments, schoolSlug);

      // d. Supprimer les reçus de TRANSPORT de l'élève (ici et en base, confirmé) — jamais son
      //    reçu de scolarité.
      const receiptsDeleted = await deleteServiceReceipts({ id: studentId, studentNumber }, 'transport', schoolSlug);

      // e. Diffuser l'événement
      broadcastLiveUpdate({
        action: 'transport_removed',
        studentId,
        schoolSlug,
      });
      window.dispatchEvent(new CustomEvent(DATA_UPDATED_EVENT, { detail: { action: 'transport_removed' } }));

      setShowDeleteTransportModal(false);
      setSelectedStudentForReceipt(null);
      if (!receiptsDeleted) return;
      setToastMessage(`✓ L'élève ${selectedStudentForReceipt.fullName} a été retiré du transport scolaire.`);
      setTimeout(() => setToastMessage(null), 4000);
    } catch (err) {
      console.error('Erreur lors du retrait du transport:', err);
    } finally {
      setIsDeletingTransport(false);
    }
  };

  // 2. Supprimer définitivement l'élève et tous ses reçus (si doublon accidentel)
  const handleDeleteEntireTransportStudent = async () => {
    if (!selectedStudentForReceipt) return;
    // Motif de la suppression demandé AVANT de toucher aux données (annuler = rien n'est supprimé).
    const reason = await requestDeletionReason([selectedStudentForReceipt.id, selectedStudentForReceipt.studentNumber, selectedStudentForReceipt.matricule].filter(Boolean) as string[], schoolSlug);
    if (!reason) return;
    setIsDeletingTransport(true);
    try {
      const studentId = selectedStudentForReceipt.id;
      const studentNumber = selectedStudentForReceipt.studentNumber;
      const matricule = selectedStudentForReceipt.matricule;

      // Nettoyer transport map et payments
      const nextMap = { ...readFreshTransportSubMap() };
      delete nextMap[studentId];
      if (studentNumber) delete nextMap[studentNumber];
      if (matricule) delete nextMap[matricule];
      setCustomTransportMap(nextMap);
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(scopedTransportSubKey, JSON.stringify(nextMap));
        } catch (e) {}
      }

      const nextPayments = { ...readFreshTransportPayMap() };
      delete nextPayments[studentId];
      if (studentNumber) delete nextPayments[studentNumber];
      if (matricule) delete nextPayments[matricule];
      setMonthlyPayments(nextPayments);
      if (typeof window !== 'undefined') {
        try {
          localStorage.setItem(scopedTransportPayKey, JSON.stringify(nextPayments));
        } catch (e) {}
      }

      // Supprimer définitivement l'élève et tous ses reçus (confirmé par la base)
      saveLiveTransportData(nextMap, nextPayments, schoolSlug);
      const idsToDelete = [studentId, studentNumber, matricule].filter(Boolean) as string[];
      const confirmed = await deleteLiveStudents(idsToDelete, schoolSlug, { reason });

      setShowDeleteTransportModal(false);
      setSelectedStudentForReceipt(null);
      if (!confirmed) return;
      setToastMessage(`✓ Reçu et dossier de ${selectedStudentForReceipt.fullName} définitivement supprimés.`);
      setTimeout(() => setToastMessage(null), 4000);
    } catch (err) {
      console.error('Erreur suppression totale transport:', err);
    } finally {
      setIsDeletingTransport(false);
    }
  };

  // Partage WhatsApp du reçu avec copie d'image dans le presse-papier
  // Le reçu part sur WhatsApp : la discussion s'ouvre pendant le clic, l'image est photographiée,
  // téléchargée automatiquement sur l'appareil et copiée ; l'aperçu permet de la recopier ou de la
  // retélécharger à tout moment (voir lib/client/receipt-share.ts).
  const handleSendReceiptWhatsApp = async (sub: any) => {
    if (!sub) return;
    const rawPhone = sub.whatsappPhone || sub.guardianPhone || '';
    const cleanPhone = rawPhone.replace(/[^0-9]/g, '');
    const monthsLabel = sub.paidMonths.length > 1 ? 'Mois réglés' : 'Mois réglé';
    const message = `Bonjour,\nVoici le reçu officiel de cotisation au Transport Scolaire pour votre enfant *${sub.fullName}* (${sub.grade}) pour l'année ${currentSchool.academicYear || currentAcademicYear()}.\n• Arrêt : ${sub.pickupStop}\n• Total encaissé : ${formatFCFA(sub.totalPaidAmount)}\n• ${monthsLabel} : ${sub.paidMonths.length > 0 ? sub.paidMonths.join(', ') : 'Aucun'}\n• Établissement : ${currentSchool.name}.`;
    const waUrl = cleanPhone
      ? `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(message)}`
      : `https://api.whatsapp.com/send?text=${encodeURIComponent(message)}`;
    // Ouvert pendant le clic, sinon le navigateur bloque la fenêtre.
    window.open(waUrl, '_blank');

    setIsGeneratingImage(true);
    try {
      const blob = await captureReceiptPng(receiptCardRef.current);
      if (!blob) {
        setToastMessage('⚠️ Image du reçu non générée. Utilisez « Imprimer le Reçu » puis envoyez-le sur WhatsApp.');
        setTimeout(() => setToastMessage(null), 6000);
        return;
      }
      const fileName = `Recu-Transport-${sub.studentNumber || 'ELEVE'}-${String(sub.fullName).replace(/\s+/g, '_')}.png`;
      downloadPng(blob, fileName);
      const copied = await copyPngToClipboard(blob);
      setReceiptShare({
        imageUrl: URL.createObjectURL(blob),
        blob,
        fileName,
        waUrl,
        recipient: rawPhone || 'non renseigné',
        name: sub.fullName,
        copied,
      });
    } finally {
      setIsGeneratingImage(false);
    }
  };

  return (
    <div className="space-y-6 sm:space-y-7 animate-fadeIn">
      <div className="print:hidden"><ReceiptVerifier /></div>
      {/* 1. EN-TÊTE DE PAGE */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-slate-200/80 pb-5 print:hidden">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 animate-pulse" />
            <span className="text-xs font-extrabold uppercase tracking-wider text-emerald-800 font-heading">
              Logistique & Navettes
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl lg:text-2xl font-extrabold text-slate-900 tracking-tight font-heading">
            Transport Scolaire
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 font-sans mt-0.5">
            Suivi des circuits de ramassage, cartes de bus, arrêts et cotisations mensuelles.
          </p>
        </div>

        <div className="flex items-center gap-2.5 flex-wrap">
          <ServicePrintListButton
            serviceName="Transport"
            detailLabel="Arrêt / ligne"
            signatureLabel="Présence"
            schoolName={currentSchool.name}
            grades={availableClasses.filter((c) => c !== 'Toutes les classes')}
            subscribers={subscribers.map((s) => ({
              id: s.id,
              fullName: s.fullName,
              studentNumber: s.studentNumber,
              grade: s.grade,
              detail: s.pickupStop,
              monthsState: s.monthsState,
            }))}
          />
          <button
            type="button"
            onClick={() => setIsItinerairesModalOpen(true)}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition-all shadow-2xs cursor-pointer"
          >
            <Navigation className="w-4 h-4 text-emerald-600" />
            <span>Itinéraires & Cars</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setNewSubStudentId('');
              setNewSubStop('');
              setNewSubRate('35000');
              setNewSubDiscount('0');
              setIsNewSubModalOpen(true);
            }}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 shadow-sm shadow-emerald-600/30 transition-all transform hover:-translate-y-0.5 cursor-pointer"
          >
            <PlusCircle className="w-4 h-4" />
            <span>Nouvelle souscription</span>
          </button>
        </div>
      </div>

      {/* Toast Centré au Milieu de l'Écran */}
      {toastMessage && (
        <div className="fixed inset-x-0 bottom-5 z-[9999] flex justify-center px-4 pointer-events-none animate-in fade-in duration-200">
          <div className="pointer-events-auto bg-slate-900/95 text-white border border-emerald-500/50 px-6 py-4 rounded-3xl shadow-2xl backdrop-blur-md flex items-center gap-3 text-xs sm:text-sm font-bold animate-in zoom-in-95 duration-200 max-w-md text-center">
            <div className="w-8 h-8 rounded-full bg-emerald-500/20 text-emerald-400 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <span className="leading-snug text-left flex-1">{toastMessage}</span>
            <button
              type="button"
              onClick={() => setToastMessage(null)}
              className="p-1 rounded-full text-slate-400 hover:text-white hover:bg-slate-800 transition-all cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* 2. LES 3 CARTES KPI TRANSPORT */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-5 print:hidden">
        {/* Card 1 : Total Inscrits Transport */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/70 shadow-xs hover:shadow-md transition-all flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2.5 mb-3">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0 shadow-xs">
                <Bus className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <h3 className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-500 font-sans truncate">
                Total Abonnés Navettes
              </h3>
            </div>
            <div className="flex items-baseline justify-between gap-2 flex-wrap">
              <span className="text-xl sm:text-2xl xl:text-2xl font-extrabold text-slate-900 tracking-tight font-heading whitespace-nowrap">
                {stats.totalSubscribers} élèves
              </span>
              <span className="px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                sur {students.length}
              </span>
            </div>

            <div className="mt-3 flex items-center gap-2 flex-wrap">
              <span className="px-2 py-0.5 rounded-md bg-pink-50 text-pink-700 border border-pink-200 font-semibold text-[11px]">
                ♀ {stats.girls} Filles
              </span>
              <span className="px-2 py-0.5 rounded-md bg-blue-50 text-blue-700 border border-blue-200 font-semibold text-[11px]">
                ♂ {stats.boys} Garçons
              </span>
            </div>
          </div>
          <div className="mt-3.5 pt-3 border-t border-slate-100 text-[11px] text-slate-500 flex items-center justify-between">
            <span>Taux de couverture</span>
            <span className="font-semibold text-slate-800">
              {students.length > 0 ? ((stats.totalSubscribers / students.length) * 100).toFixed(0) : 0}% des élèves
            </span>
          </div>
        </div>

        {/* Card 2 : Recouvrement Transport */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/70 shadow-xs hover:shadow-md transition-all flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2.5 mb-3">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0 shadow-xs">
                <MapPin className="w-4 h-4 sm:w-5 sm:h-5" />
              </div>
              <h3 className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-500 font-sans truncate">
                Recouvrement Navettes
              </h3>
            </div>
            <div className="flex items-baseline justify-between gap-2 flex-wrap">
              <span className="text-xl sm:text-2xl xl:text-2xl font-extrabold text-slate-900 tracking-tight font-heading whitespace-nowrap text-blue-900">
                <Figure>{formatFCFA(stats.totalCollected)}</Figure>
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              Cotisations mensuelles perçues à ce jour
            </p>
          </div>
          <div className="mt-3.5 pt-3 border-t border-slate-100 text-[11px] text-blue-700 font-medium flex items-center justify-between">
            <span>Taux de recouvrement</span>
            <span className="font-bold bg-blue-50 px-2 py-0.5 rounded-full border border-blue-200">
              <Figure>{stats.recoveryRate}</Figure>% perçu
            </span>
          </div>
        </div>

        {/* Card 3 : Flotte & Lignes de Transport */}
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/70 shadow-xs hover:shadow-md transition-all flex flex-col justify-between bg-amber-50/15">
          <div>
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0 shadow-xs">
                  <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5" />
                </div>
                <h3 className="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-amber-900 font-sans truncate">
                  Flotte & Lignes de Transport
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsItinerairesModalOpen(true)}
                className="px-2.5 py-1 rounded-lg text-xs font-bold text-amber-900 bg-amber-100 hover:bg-amber-200 transition-all cursor-pointer"
              >
                + Gérer les lignes
              </button>
            </div>
            <div className="flex items-baseline justify-between gap-2 flex-wrap">
              <span className="text-xl sm:text-2xl xl:text-2xl font-extrabold text-amber-900 tracking-tight font-heading whitespace-nowrap">
                {customLines.length === 0 ? '0 Ligne configurée' : `${customLines.length} Ligne${customLines.length > 1 ? 's' : ''} Active${customLines.length > 1 ? 's' : ''}`}
              </span>
            </div>
            <p className="mt-2 text-xs text-slate-500">
              {customLines.length === 0
                ? 'Aucune ligne configurée — Cliquez sur « Gérer les lignes » pour ajouter vos circuits.'
                : 'Lignes personnalisées par l’établissement avec circuits dédiés.'}
            </p>
          </div>
          <div className="mt-3.5 pt-3 border-t border-slate-100 text-[11px] text-amber-800 font-medium flex items-center justify-between">
            <span>Configuration des circuits</span>
            <span className="font-bold">
              {customLines.length > 0 ? '✓ Personnalisée & Active' : 'À définir'}
            </span>
          </div>
        </div>
      </div>

      <ServiceBilan
        title="Bilan financier du Transport"
        accent="sky"
        rows={subscribers.map((s) => ({
          id: s.id,
          name: s.fullName,
          grade: s.grade,
          paidMonthsCount: s.paidMonthsCount,
          totalPaid: s.totalPaidAmount,
          totalDue: Math.max(0, s.monthlyRate * 9 - s.discountAmount),
          monthlyRate: s.monthlyRate,
          monthsState: s.monthsState,
        }))}
      />

      {/* 3. Table des Inscrits Transport avec Défilement en Haut */}
      <div className="bg-white rounded-2xl border border-slate-200/70 shadow-xs overflow-hidden">
        {/* Toolbar */}
        <div className="p-3.5 sm:p-4 bg-slate-50/60 border-b border-slate-100 flex flex-wrap items-center gap-2.5 sm:gap-3">
          <div className="relative w-full sm:flex-1 sm:min-w-[220px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher élève, arrêt, matricule..."
              className="w-full pl-9 pr-4 py-2 text-xs rounded-xl bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>

          <div className="relative flex-1 sm:flex-none min-w-[150px]">
            <select
              value={selectedClass}
              onChange={(e) => setSelectedClass(e.target.value)}
              className="w-full appearance-none pl-3 pr-8 py-2 text-xs font-medium rounded-xl bg-white border border-slate-200 text-slate-700 cursor-pointer"
            >
              <option value="Toutes les classes">Toutes les classes</option>
              {availableClasses.map((cls) => (
                <option key={cls} value={cls}>
                  {cls}
                </option>
              ))}
            </select>
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          </div>

          {/* Boutons de défilement horizontal rapide en haut */}
          <div className="flex items-center gap-1 bg-white p-1 rounded-xl border border-slate-200 shadow-2xs">
            <button
              type="button"
              onClick={handleScrollLeft}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
              title="Faire défiler vers la gauche"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-[10px] font-bold text-slate-500 uppercase px-1">Défilement</span>
            <button
              type="button"
              onClick={handleScrollRight}
              className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-600 hover:text-slate-900 transition-colors cursor-pointer"
              title="Faire défiler vers la droite"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>

          {(searchQuery || selectedClass !== 'Toutes les classes') && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSelectedClass('Toutes les classes');
                setSelectedStop('all');
              }}
              className="p-2 text-xs text-slate-500 hover:text-slate-800 rounded-xl inline-flex items-center gap-1 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Effacer</span>
            </button>
          )}
        </div>

        {/* Barre de défilement horizontal EN HAUT DU TABLEAU */}
        <div
          ref={topScrollRef}
          onScroll={handleTopScroll}
          className="custom-top-scrollbar overflow-x-auto bg-slate-100/90 border-b border-slate-200"
          style={{ height: '16px' }}
        >
          <div style={{ width: `${tableScrollWidth}px`, height: '1px' }} />
        </div>

        {/* Tableau */}
        <div
          ref={tableContainerRef}
          onScroll={handleTableScroll}
          className="overflow-x-auto no-scrollbar [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden"
          style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        >
          <table className="w-full text-left border-collapse min-w-[1100px]">
            <thead>
              <tr className="bg-slate-100/90 border-b border-slate-200 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                <th className="py-3.5 pl-5 pr-3 w-10">
                  <input
                    type="checkbox"
                    className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 h-4 w-4 cursor-pointer"
                  />
                </th>
                <th className="py-3.5 px-3 whitespace-nowrap">ID Élève</th>
                <th className="py-3.5 px-3 whitespace-nowrap min-w-[180px]">Matricule & Élève</th>
                <th className="py-3.5 px-3 text-center whitespace-nowrap">Classe</th>
                <th className="py-3.5 px-3 whitespace-nowrap">Arrêt de Ramassage</th>
                <th className="py-3.5 px-3 whitespace-nowrap text-right">Tarif Mensuel</th>
                <th className="py-3.5 px-3 whitespace-nowrap text-right">Remise / Réduction</th>
                <th className="py-3.5 px-3 whitespace-nowrap">Contact WhatsApp</th>
                <th className="py-3.5 px-3 text-center whitespace-nowrap">Suivi des Mois</th>
                <th className="py-3.5 pr-5 pl-3 text-center whitespace-nowrap">Action & Reçu</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-xs">
              {filteredSubscribers.length === 0 ? (
                <tr>
                  <td colSpan={10} className="py-12 text-center text-slate-400">
                    Aucun élève inscrit au transport scolaire trouvé.
                  </td>
                </tr>
              ) : (
                filteredSubscribers.map((sub) => (
                  <tr key={sub.id} className="hover:bg-emerald-50/20 transition-colors">
                    <td className="py-3.5 pl-5 pr-3">
                      <input
                        type="checkbox"
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 h-4 w-4 cursor-pointer"
                      />
                    </td>

                    <td className="py-3.5 px-3 font-mono font-bold text-slate-900 text-[11px] whitespace-nowrap">
                      <span className="px-2 py-0.5 rounded bg-slate-100 border border-slate-200">
                        {sub.studentNumber}
                      </span>
                    </td>

                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-2">
                        <div>
                          <span className="font-extrabold text-slate-950 uppercase block font-heading">
                            {sub.fullName}
                          </span>
                          <span className="font-mono text-[10px] text-slate-400">
                            {sub.matricule}
                          </span>
                        </div>
                        <GenderBadge gender={sub.gender} />
                      </div>
                    </td>

                    <td className="py-3.5 px-3 text-center whitespace-nowrap">
                      <span className="inline-flex items-center justify-center font-semibold text-slate-700 bg-slate-100 px-2.5 py-1 rounded-lg text-[11px] whitespace-nowrap shadow-2xs">
                        {sub.grade}
                      </span>
                    </td>

                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <div className="flex items-center gap-1.5 text-slate-800 font-semibold">
                        <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>{sub.pickupStop}</span>
                      </div>
                    </td>

                    {/* Tarif Mensuel */}
                    <td className="py-3.5 px-3 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1 justify-end">
                        <input
                          type="number"
                          defaultValue={sub.monthlyRate}
                          onBlur={(e) => handleQuickUpdateRate(sub.id, e.target.value)}
                          className="w-24 px-2 py-1 text-right font-mono font-bold text-slate-900 rounded-lg border border-slate-200 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500 bg-white"
                          title="Cliquez pour modifier directement le tarif mensuel"
                        />
                        <span className="text-[10px] text-slate-400 font-bold">F</span>
                      </div>
                    </td>

                    {/* Réduction Spéciale */}
                    <td className="py-3.5 px-3 text-right whitespace-nowrap">
                      <span className={`font-mono font-bold text-xs ${
                        sub.discountAmount > 0 ? 'text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200' : 'text-slate-400'
                      }`}>
                        {sub.discountAmount > 0 ? `-${formatFCFA(sub.discountAmount)}` : '0 FCFA'}
                      </span>
                    </td>

                    <td className="py-3.5 px-3 whitespace-nowrap">
                      <ParentContact phone={sub.guardianPhone} whatsapp={sub.whatsappPhone} email={sub.guardianEmail} size="xs" />
                    </td>

                    {/* Suivi des Mois */}
                    <td className="py-3.5 px-3 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedStudentForMonths(sub)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-slate-900 bg-white border border-slate-300 hover:bg-emerald-50 hover:text-emerald-900 hover:border-emerald-300 transition-all cursor-pointer shadow-2xs"
                      >
                        <Calendar className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Mois ({sub.paidMonthsCount}/9)</span>
                      </button>
                    </td>

                    {/* COLONNE D'ACTION : MODIFIER & REÇU */}
                    <td className="py-3.5 pr-5 pl-3 text-center whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => setSelectedStudentForReceipt(sub)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 transition-all cursor-pointer shadow-2xs"
                      >
                        <ReceiptText className="w-3.5 h-3.5 text-white" />
                        <span>Voir le reçu</span>
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div className="p-4 px-6 bg-slate-50/70 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
          <span>
            Total affiché : <strong className="text-slate-900 font-bold">{filteredSubscribers.length}</strong> élèves inscrits au circuit de ramassage
          </span>
          <span className="text-[11px] text-slate-400">
            Gestion sécurisée des cars scolaires • Défilement horizontal disponible en haut
          </span>
        </div>
      </div>

      {/* ================= MODALE 1 : SUIVI DES MOIS, RÉDUCTION & TARIF TRANSPORT ================= */}
      {selectedStudentForMonths && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-lg w-full p-6 sm:p-7 space-y-5 animate-in zoom-in-95">
            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-emerald-100 text-emerald-800 flex items-center justify-center font-black text-base uppercase">
                  {selectedStudentForMonths.firstName[0]}{selectedStudentForMonths.lastName[0]}
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-black text-slate-950 font-heading uppercase">
                    {selectedStudentForMonths.fullName}
                  </h3>
                  <p className="text-xs text-slate-500 font-mono">
                    {selectedStudentForMonths.studentNumber} • {selectedStudentForMonths.matricule} • {selectedStudentForMonths.grade}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStudentForMonths(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Ajustement Tarif Mensuel & Réduction Spéciale */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Tarif Mensuel (FCFA)</label>
                <input
                  type="number"
                  value={selectedStudentForMonths.monthlyRate}
                  onChange={(e) => {
                    const newRate = parseInt(e.target.value, 10) || 0;
                    setSelectedStudentForMonths((prev: any) => {
                      const gross = prev.paidMonthsCount * newRate;
                      const net = Math.max(0, gross - (prev.discountAmount || 0));
                      return {
                        ...prev,
                        monthlyRate: newRate,
                        grossAmount: gross,
                        totalPaidAmount: net,
                      };
                    });
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono font-bold text-slate-900"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Réduction / Remise</label>
                <input
                  type="number"
                  value={selectedStudentForMonths.discountAmount || 0}
                  onChange={(e) => {
                    const discount = parseInt(e.target.value, 10) || 0;
                    setSelectedStudentForMonths((prev: any) => {
                      const gross = prev.paidMonthsCount * prev.monthlyRate;
                      const net = Math.max(0, gross - discount);
                      return {
                        ...prev,
                        discountAmount: discount,
                        grossAmount: gross,
                        totalPaidAmount: net,
                      };
                    });
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-emerald-300 font-mono font-bold text-emerald-800 bg-emerald-50/50"
                  placeholder="0"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Arrêt de Ramassage</label>
                <input
                  type="text"
                  value={selectedStudentForMonths.pickupStop}
                  onChange={(e) => {
                    const val = e.target.value;
                    setSelectedStudentForMonths((prev: any) => ({
                      ...prev,
                      pickupStop: val,
                    }));
                  }}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 font-medium text-slate-900"
                />
              </div>
            </div>

            {/* Date et Mode de Règlement du versement */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs bg-slate-50 p-3 rounded-2xl border border-slate-200">
              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Date par défaut *</label>
                <FrenchDateInput
                  value={monthsPaymentDate}
                  onChange={setMonthsPaymentDate}
                  className="w-full text-xs"
                />
              </div>
              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Mode de Règlement *</label>
                <select
                  value={monthsPaymentMethod}
                  onChange={(e) => setMonthsPaymentMethod(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 font-semibold text-slate-900 bg-white cursor-pointer"
                >
                  <option value="Espèces">Espèces</option>
                  <option value="Paiement en ligne (Wave)">Paiement en ligne (Wave)</option>
                  <option value="Orange Money">Orange Money</option>
                  <option value="MTN Money">MTN Money</option>
                  <option value="Moov Money">Moov Money</option>
                  <option value="Virement bancaire">Virement bancaire</option>
                  <option value="Chèque">Chèque</option>
                </select>
              </div>
            </div>

            {/* Total réglé calculé */}
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200 flex items-center justify-between text-xs">
              <div>
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Mois Validés</span>
                <strong className="text-slate-900 font-heading text-sm">{selectedStudentForMonths.paidMonthsCount} sur 9 mois</strong>
              </div>
              <div className="text-right">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Total Net Encaissé</span>
                <strong className="text-emerald-800 font-mono font-extrabold text-base">
                  {formatFCFA(selectedStudentForMonths.totalPaidAmount)}
                </strong>
              </div>
            </div>

            {/* Grille des mois */}
            <div className="space-y-2">
              <label className="font-bold text-slate-900 text-xs flex items-center justify-between">
                <span>Pointage des 9 mois scolaires :</span>
                <span className="text-[11px] text-slate-400">Cliquez pour valider/invalider</span>
              </label>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                {MONTHS_LIST.map((month) => {
                  const isPaid = !!selectedStudentForMonths.monthsState?.[month];
                  const isNewlyChecked = isPaid && !modalPreviouslyPaid[month];
                  return (
                    <div key={month} className="flex flex-col gap-1">
                      <button
                        type="button"
                        onClick={() => toggleMonthStatus(month)}
                        className={`p-2 rounded-xl border text-center font-bold text-xs transition-all cursor-pointer ${
                          isPaid
                            ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                            : 'bg-slate-50 text-slate-400 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {month.slice(0, 4)}.
                        <span className="block text-[10px] font-normal">{isPaid ? '✓ Réglé' : 'Impayé'}</span>
                      </button>
                      {isPaid && (
                        <div className="text-[10px]">
                          <FrenchDateInput
                            value={monthDates[month] ?? (isNewlyChecked ? monthsPaymentDate : modalDetails[month]?.date || '')}
                            onChange={(v) => setMonthDates((prev) => ({ ...prev, [month]: v }))}
                            className="w-full text-[11px]"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setSelectedStudentForMonths(null)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Annuler
              </button>

              <button
                type="button"
                onClick={handleSaveMonthlyPayments}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-md shadow-emerald-600/30 transition-all cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>Enregistrer le tarif</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODALE 2 : REÇU OFFICIEL DE TRANSPORT & ENVOI WHATSAPP (AVEC RÉDUCTION) ================= */}
      {selectedStudentForReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-xl w-full p-5 sm:p-7 space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center font-bold">
                  <ReceiptText className="w-5 h-5 text-emerald-700" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-black text-slate-950 font-heading">
                    Reçu de Transport Scolaire
                  </h3>
                  <p className="text-xs text-slate-500 font-mono">
                    Document officiel d&apos;encaissement • {currentSchool.name}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedStudentForReceipt(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* DOCUMENT OFFICIEL DU REÇU DANS UN CADRE ÉLÉGANT */}
            <div
              id="official-receipt-printable"
              ref={receiptCardRef}
              className="border-2 border-slate-900 rounded-2xl p-4 sm:p-5 bg-white space-y-4 shadow-sm"
            >
              {/* 1. En-tête officiel dans un cadre */}
              <div className="border border-slate-300 rounded-xl p-3 bg-slate-50/70 flex items-center justify-between gap-3">
                <div className="w-14 h-14 shrink-0 flex items-center justify-center">
                  {currentSchool.logoUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={currentSchool.logoUrl} alt="Logo" className="max-h-full max-w-full object-contain" />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-emerald-50 border border-emerald-300 flex items-center justify-center text-[8px] font-black text-emerald-800">
                      LOGO
                    </div>
                  )}
                </div>

                <div className="text-center flex-1 space-y-0.5 min-w-0">
                  <h2 className="text-xs sm:text-sm font-black text-slate-950 uppercase tracking-tight font-heading leading-tight">
                    {currentSchool.name}
                  </h2>
                  {currentSchool.shortName && (
                    <div>
                      <span className="inline-block px-2.5 py-0.5 rounded-md bg-slate-900 text-white font-mono font-black text-[9.5px] tracking-wider shadow-2xs">
                        {currentSchool.shortName.toUpperCase()}
                      </span>
                    </div>
                  )}
                  {currentSchool.motto ? (
                    <p className="text-[9.5px] italic text-emerald-900 font-semibold leading-tight">« {currentSchool.motto} »</p>
                  ) : null}
                  {currentSchool.slogan && (
                    <p className="text-[9px] font-medium text-amber-700 italic leading-tight">
                      ✦ {currentSchool.slogan}
                    </p>
                  )}
                  {schoolPhonesText(currentSchool) ? (
                    <p className="text-[8.5px] text-slate-600 leading-tight">Tél : {schoolPhonesText(currentSchool)}</p>
                  ) : null}
                  {currentSchool.district || currentSchool.city ? (
                    <p className="text-[8.5px] text-slate-600 leading-tight">{currentSchool.district || currentSchool.city}</p>
                  ) : null}
                  {currentSchool.ministryCode ? (
                    <p className="text-[8.5px] text-slate-600 font-mono leading-tight">Code établissement : {currentSchool.ministryCode}</p>
                  ) : null}
                </div>

                <div className="w-14 h-14 shrink-0 flex items-center justify-center">
                  {currentSchool.countryEmblemUrl && currentSchool.countryEmblemUrl.startsWith('data:image') ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={currentSchool.countryEmblemUrl} alt="Armoiries" className="max-h-full max-w-full object-contain" />
                  ) : (
                    <div className="w-12 h-12 rounded-xl bg-amber-50 border border-amber-300 flex items-center justify-center text-[7px] font-black text-amber-900">
                      ARMOIRIES
                    </div>
                  )}
                </div>
              </div>

              {/* Titre Quittance */}
              <div className="bg-slate-900 text-white p-2.5 rounded-xl flex items-center justify-between text-xs">
                <div>
                  <span className="text-[9px] uppercase tracking-wider text-emerald-400 font-bold block">
                    Service Transport Scolaire
                  </span>
                  <span className="font-extrabold font-heading text-xs sm:text-sm">
                    REÇU OFFICIEL DE TRANSPORT SCOLAIRE
                  </span>
                </div>
                <div className="text-right">
                  <span className="text-amber-400 font-bold text-xs">{currentSchool.academicYear || currentAcademicYear()}</span>
                </div>
              </div>

              {/* Détails Bénéficiaire */}
              <div className="grid grid-cols-2 gap-2 text-xs border border-slate-200 rounded-xl p-3 bg-slate-50/70">
                <div>
                  <span className="text-[10px] text-slate-400 font-bold block">Élève Titulaire :</span>
                  <strong className="text-slate-950 font-heading text-xs sm:text-sm">{selectedStudentForReceipt.fullName}</strong>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 font-bold block">{selectedStudentForReceipt.matricule ? 'ID / Matr. & Classe :' : 'ID & Classe :'}</span>
                  <span className="font-mono font-bold text-slate-900">{selectedStudentForReceipt.studentNumber}{selectedStudentForReceipt.matricule ? ` (${selectedStudentForReceipt.matricule})` : ''} • {selectedStudentForReceipt.grade}</span>
                </div>
                <div className="col-span-2">
                  <span className="text-[10px] text-slate-400 font-bold block">Arrêt de Ramassage :</span>
                  <span className="font-semibold text-emerald-900">{selectedStudentForReceipt.pickupStop}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 font-bold block">Contact WhatsApp Parent :</span>
                  <span className="font-mono font-bold text-slate-800">{selectedStudentForReceipt.whatsappPhone || selectedStudentForReceipt.guardianPhone}</span>
                </div>
              </div>

              {/* Décompte Financier avec Réduction */}
              <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
                <table className="w-full text-left">
                  <thead className="bg-slate-100 text-slate-700 font-bold text-[11px]">
                    <tr>
                      <th className="py-2 px-3">Désignation</th>
                      <th className="py-2 px-3 text-center whitespace-nowrap">Mois Réglés</th>
                      <th className="py-2 px-3 text-right whitespace-nowrap">Montant</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-800">
                    <tr>
                      <td className="py-2 px-3">
                        <div className="font-bold text-slate-900">Transport Scolaire Mensuel</div>
                        <div className="text-[10px] text-slate-400">
                          Tarif : {formatFCFA(selectedStudentForReceipt.monthlyRate)} / mois
                        </div>
                      </td>
                      <td className="py-2 px-3 text-center whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-800 font-bold border border-emerald-200 text-xs">
                          {selectedStudentForReceipt.paidMonthsCount} / 9 mois
                        </span>
                        {selectedStudentForReceipt.paidMonths.length > 0 && (
                          <span className="block text-[9.5px] text-emerald-950 font-extrabold mt-0.5 max-w-[200px] truncate">
                            {selectedStudentForReceipt.paidMonths.join(', ')}
                          </span>
                        )}
                      </td>
                      <td className="py-2 px-3 text-right font-extrabold text-slate-950 font-heading">
                        {formatFCFA(selectedStudentForReceipt.grossAmount || selectedStudentForReceipt.paidMonthsCount * selectedStudentForReceipt.monthlyRate)}
                      </td>
                    </tr>

                    {/* Ligne Réduction si applicable */}
                    {selectedStudentForReceipt.discountAmount > 0 && (
                      <tr className="bg-emerald-50/50">
                        <td colSpan={2} className="py-2 px-3 text-emerald-900 font-bold">
                          🎁 Réduction Spéciale / Remise Parentale Accordée :
                        </td>
                        <td className="py-2 px-3 text-right font-black text-emerald-700 font-heading">
                          -{formatFCFA(selectedStudentForReceipt.discountAmount)}
                        </td>
                      </tr>
                    )}
                  </tbody>
                  <tfoot className="bg-slate-900 text-white font-bold text-xs sm:text-sm">
                    <tr>
                      <td colSpan={2} className="py-2.5 px-3 uppercase font-heading">
                        TOTAL NET ENCAISSÉ :
                      </td>
                      <td className="py-2.5 px-3 text-right text-amber-300 font-black font-heading text-sm sm:text-base whitespace-nowrap">
                        {formatFCFA(selectedStudentForReceipt.totalPaidAmount)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>

              {/* Détail mois par mois : date de versement, mode et montant de chaque mois réglé */}
              {(() => {
                const det = serviceMonthDetails(
                  'transport',
                  [selectedStudentForReceipt.id, selectedStudentForReceipt.studentNumber],
                  getLiveInvoices([], schoolSlug)
                );
                const paidList = MONTHS_LIST.filter((m) => selectedStudentForReceipt.monthsState?.[m]);
                return (
                  <div className="border border-slate-300 rounded-xl overflow-hidden text-xs">
                    <div className="bg-emerald-50 px-3 py-1.5 font-extrabold text-emerald-950 border-b border-emerald-200">
                      Détail des versements par mois
                    </div>
                    <table className="w-full text-left">
                      <thead className="bg-slate-50 text-slate-600 font-bold text-[10px] uppercase">
                        <tr>
                          <th className="py-1.5 px-3">Mois</th>
                          <th className="py-1.5 px-3">Date du versement</th>
                          <th className="py-1.5 px-3">Mode</th>
                          <th className="py-1.5 px-3 text-right">Montant</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 text-slate-900">
                        {paidList.length === 0 && (
                          <tr>
                            <td colSpan={4} className="py-2 px-3 text-center text-slate-500">Aucun mois réglé</td>
                          </tr>
                        )}
                        {paidList.map((m) => {
                          const d = det[m];
                          return (
                            <tr key={m}>
                              <td className="py-1.5 px-3 font-bold">{m}</td>
                              <td className="py-1.5 px-3 font-mono font-semibold">
                                {d?.date ? toIsoPayDate(d.date).split('-').reverse().join('/') : '—'}
                              </td>
                              <td className="py-1.5 px-3">{d?.method || '—'}</td>
                              <td className="py-1.5 px-3 text-right font-mono font-black">
                                {formatFCFA(d?.amount || selectedStudentForReceipt.monthlyRate)}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                );
              })()}

              {/* Suivi Visuel des 9 Mois de l'Année Scolaire */}
              <div className="border border-slate-200 rounded-xl p-3 bg-slate-50/70 space-y-1.5">
                <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                  État des Règlements par Mois (9 Mois Scolaires) :
                </span>
                <div className="grid grid-cols-3 sm:grid-cols-9 gap-1.5 text-center">
                  {MONTHS_LIST.map((m) => {
                    const isPaid = selectedStudentForReceipt.monthsState?.[m];
                    return (
                      <div
                        key={m}
                        className={`py-1 px-1 rounded-lg border text-[9.5px] font-extrabold transition-all ${
                          isPaid
                            ? 'bg-emerald-100 text-emerald-950 border-emerald-300'
                            : 'bg-slate-100 text-slate-400 border-slate-200'
                        }`}
                      >
                        <span className="block truncate">{m.slice(0, 4)}.</span>
                        <span className="text-[8.5px]">{isPaid ? '✓ Réglé' : '—'}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <ReceiptCodesBlock
                items={(selectedStudentForReceipt.paidMonths as string[]).map((m) => ({
                  number: `TRP-${selectedStudentForReceipt.studentNumber || selectedStudentForReceipt.id}-${m}`,
                  part: m,
                  amount: Number(selectedStudentForReceipt.monthlyRate) || 0,
                  date: '',
                  name: selectedStudentForReceipt.fullName,
                  kind: 'Transport',
                }))}
              />

              {/* Cachet Officiel */}
              <div className="pt-2 border-t border-slate-200 flex items-center justify-between text-xs">
                <div className="text-[9px] text-slate-400 italic">
                  Reçu officiel numéroté émis par le service Transport.
                </div>
                {currentSchool.stampUrl ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={currentSchool.stampUrl} alt="Cachet officiel" className="max-h-28 print:max-h-36 max-w-[190px] print:max-w-[240px] object-contain opacity-90 rotate-[-4deg]" />
                ) : (
                <div className="p-2 rounded-xl border border-dashed border-emerald-400 bg-emerald-50 flex items-center gap-1.5 text-xs font-bold text-emerald-900">
                  <ShieldCheck className="w-4 h-4 text-emerald-600" />
                  <span>Cachet Électronique Certifié</span>
                </div>
                )}
              </div>
            </div>

            {/* Actions Reçu */}
            <div className="pt-2 flex items-center justify-between gap-3 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  document.body.classList.add('print-receipt-only');
                  window.print();
                  setTimeout(() => document.body.classList.remove('print-receipt-only'), 1200);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 cursor-pointer shadow-2xs"
              >
                <Printer className="w-4 h-4 text-emerald-600" />
                <span>Imprimer le Reçu</span>
              </button>

              <button
                type="button"
                onClick={() => handleSendReceiptWhatsApp(selectedStudentForReceipt)}
                disabled={isGeneratingImage}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold text-emerald-950 bg-emerald-50 border border-emerald-400 hover:bg-emerald-100 transition-all shadow-2xs cursor-pointer disabled:opacity-50"
              >
                {isGeneratingImage ? <Loader2 className="w-4 h-4 animate-spin text-emerald-600" /> : <Smartphone className="w-4 h-4 text-emerald-600" />}
                <span>Partager sur WhatsApp</span>
              </button>

              <button
                type="button"
                onClick={() => setShowDeleteTransportModal(true)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 hover:border-rose-300 transition-all shadow-2xs cursor-pointer"
                title="Supprimer ce reçu ou cet abonnement de transport"
              >
                <Trash2 className="w-4 h-4 text-rose-600" />
                <span>Supprimer ce Reçu</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Aperçu du reçu envoyé à WhatsApp (téléchargé + copié automatiquement) */}
      {receiptShare && <ReceiptShareModal data={receiptShare} onClose={() => setReceiptShare(null)} />}

      {/* Modale de Confirmation de Suppression de Reçu / Abonnement Transport */}
      {showDeleteTransportModal && selectedStudentForReceipt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/80 backdrop-blur-sm animate-in fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-lg w-full p-6 sm:p-7 space-y-5 animate-in zoom-in-95">
            <div className="flex items-start gap-4">
              <div className="w-12 h-12 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                <Trash2 className="w-6 h-6" />
              </div>
              <div className="flex-1 min-w-0">
                <h3 className="text-base sm:text-lg font-black text-slate-950 font-heading">
                  Supprimer ce Reçu / Abonnement de Transport ?
                </h3>
                <p className="text-xs text-slate-500 mt-1">
                  Choisissez le mode de suppression pour ce reçu de transport scolaire.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDeleteTransportModal(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Récapitulatif de l'élève */}
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200/80 text-xs space-y-2">
              <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/70">
                <span className="text-slate-500 font-medium">Élève :</span>
                <span className="font-extrabold text-slate-950 truncate max-w-[220px]">
                  {selectedStudentForReceipt.fullName}
                </span>
              </div>
              <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/70">
                <span className="text-slate-500 font-medium">Matricule / ID :</span>
                <span className="font-mono font-bold text-slate-800">
                  {selectedStudentForReceipt.studentNumber} {selectedStudentForReceipt.matricule ? `(${selectedStudentForReceipt.matricule})` : ''} • {selectedStudentForReceipt.grade}
                </span>
              </div>
              <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/70">
                <span className="text-slate-500 font-medium">Arrêt de ramassage :</span>
                <span className="font-bold text-emerald-800">
                  {selectedStudentForReceipt.pickupStop}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-500 font-medium">Total Réglé :</span>
                <span className="font-mono font-black text-emerald-700">
                  {formatFCFA(selectedStudentForReceipt.totalPaidAmount || 0)} ({selectedStudentForReceipt.paidMonthsCount}/9 mois)
                </span>
              </div>
            </div>

            {/* Options de suppression */}
            <div className="space-y-2.5">
              <button
                type="button"
                disabled={isDeletingTransport}
                onClick={handleRemoveFromTransportOnly}
                className="w-full p-3.5 rounded-2xl bg-amber-50 hover:bg-amber-100 border border-amber-300 text-left transition-all cursor-pointer flex items-start gap-3 group"
              >
                <RotateCcw className="w-5 h-5 text-amber-700 shrink-0 mt-0.5 group-hover:rotate-[-45deg] transition-transform" />
                <div className="flex-1">
                  <span className="text-xs font-bold text-amber-950 block">
                    1. Retirer uniquement du transport (Recommandé)
                  </span>
                  <span className="text-[11px] text-amber-800 mt-0.5 block">
                    L&apos;élève reste scolarisé dans l&apos;école. Seuls son abonnement de car, son reçu et ses mensualités de transport sont supprimés.
                  </span>
                </div>
              </button>

              <button
                type="button"
                disabled={isDeletingTransport}
                onClick={handleDeleteEntireTransportStudent}
                className="w-full p-3.5 rounded-2xl bg-rose-50 hover:bg-rose-100 border border-rose-300 text-left transition-all cursor-pointer flex items-start gap-3 group"
              >
                <Trash2 className="w-5 h-5 text-rose-600 shrink-0 mt-0.5 group-hover:scale-110 transition-transform" />
                <div className="flex-1">
                  <span className="text-xs font-bold text-rose-950 block">
                    2. Supprimer définitivement le reçu et le dossier complet
                  </span>
                  <span className="text-[11px] text-rose-800 mt-0.5 block">
                    Idéal si ce reçu est un doublon accidentel. L&apos;élève et tous ses reçus disparaîtront immédiatement de toute la base de données.
                  </span>
                </div>
              </button>
            </div>

            <div className="pt-2 flex justify-end">
              <button
                type="button"
                disabled={isDeletingTransport}
                onClick={() => setShowDeleteTransportModal(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
              >
                Annuler
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODALE 3 : GESTION DES LIGNES & ITINÉRAIRES DE TRANSPORT ================= */}
      {isItinerairesModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-xl w-full p-6 sm:p-7 space-y-5 animate-in zoom-in-95 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between pb-4 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center font-bold shrink-0">
                  <Bus className="w-6 h-6 text-amber-700" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-black text-slate-950 font-heading">
                    Personnaliser les Lignes de Transport
                  </h3>
                  <p className="text-xs text-slate-500">
                    Définissez vous-mêmes les circuits et lignes actives de votre établissement
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsItinerairesModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Formulaire d'ajout d'une nouvelle ligne */}
            <form onSubmit={handleAddCustomLine} className="p-4 rounded-2xl bg-amber-50/50 border border-amber-200 space-y-3">
              <label className="text-xs font-bold text-amber-950 block">
                Ajouter une nouvelle ligne de transport :
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  required
                  value={newLineName}
                  onChange={(e) => setNewLineName(e.target.value)}
                  placeholder="Ex: Ligne 1 : Abobo Gare - Carrefour Diallo - Établissement"
                  className="flex-1 px-3.5 py-2.5 rounded-xl bg-white border border-amber-300 text-xs text-slate-900 font-semibold focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-md shadow-amber-600/30 transition-all cursor-pointer whitespace-nowrap"
                >
                  <PlusCircle className="w-4 h-4" />
                  <span>Enregistrer</span>
                </button>
              </div>
            </form>

            {/* Liste des lignes actives personnalisées */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-600">
                  Lignes Actives Enregistrées ({customLines.length})
                </span>
                <span className="text-[10px] text-slate-400">Modifiables à tout moment</span>
              </div>

              {customLines.length === 0 ? (
                <div className="p-6 text-center rounded-2xl bg-slate-50 border border-slate-200 text-slate-400 text-xs italic">
                  Aucune ligne active n&apos;est encore enregistrée. Saisissez le nom d&apos;un circuit ci-dessus et cliquez sur Enregistrer.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 border border-slate-200 rounded-2xl overflow-hidden max-h-60 overflow-y-auto">
                  {customLines.map((line, idx) => (
                    <div key={idx} className="p-3 bg-white hover:bg-slate-50 flex items-center justify-between gap-3 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="w-6 h-6 rounded-lg bg-amber-100 text-amber-800 font-bold flex items-center justify-center shrink-0 text-[10px]">
                          {idx + 1}
                        </span>
                        <span className="font-bold text-slate-800 truncate">{line}</span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleDeleteCustomLine(idx)}
                        title="Supprimer cette ligne"
                        className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-all cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-end">
              <button
                type="button"
                onClick={() => setIsItinerairesModalOpen(false)}
                className="px-5 py-2.5 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-all cursor-pointer"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODALE 4 : NOUVELLE SOUSCRIPTION TRANSPORT ================= */}
      {isNewSubModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs animate-in fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-lg w-full p-6 sm:p-7 space-y-4 animate-in zoom-in-95">
            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-800 flex items-center justify-center">
                  <PlusCircle className="w-5 h-5 text-emerald-700" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-950 font-heading">
                    Nouvelle Souscription Transport
                  </h3>
                  <p className="text-xs text-slate-500">
                    Inscrire un élève aux circuits de navettes
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsNewSubModalOpen(false)}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateNewSubscription} className="space-y-3.5 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Sélectionner l&apos;Élève *</label>
                <input
                  type="search"
                  autoComplete="off"
                  value={newSubSearchQuery}
                  onChange={(e) => setNewSubSearchQuery(e.target.value)}
                  placeholder="Rechercher par nom, numéro ou matricule…"
                  className="w-full px-3 py-2 rounded-xl bg-white border border-emerald-300 font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                />
                <p className="text-[11px] text-slate-500">
                  {filteredStudentsForNewSub.length} élève(s) trouvé(s) parmi les élèves déjà inscrits.
                </p>
                <select
                  required
                  value={newSubStudentId}
                  onChange={(e) => setNewSubStudentId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 font-bold text-slate-900"
                >
                  <option value="">-- Choisir un élève --</option>
                  {filteredStudentsForNewSub.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.fullName} ({s.studentNumber} • {s.grade})
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Tarif Mensuel Navette (FCFA)</label>
                  <input
                    type="number"
                    required
                    value={newSubRate}
                    onChange={(e) => setNewSubRate(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 font-mono font-bold text-slate-900"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700 block">Réduction Parent (FCFA)</label>
                  <input
                    type="number"
                    value={newSubDiscount}
                    onChange={(e) => setNewSubDiscount(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-emerald-300 font-mono font-bold text-emerald-800 bg-emerald-50/50"
                    placeholder="0"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Arrêt de Ramassage</label>
                <input
                  type="text"
                  required
                  value={newSubStop}
                  onChange={(e) => setNewSubStop(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 font-medium text-slate-900"
                  placeholder="Ex: Riviera Bonoumin ou Carrefour Jacques Prévert"
                />
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setIsNewSubModalOpen(false)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-slate-600 hover:bg-slate-100"
                >
                  Annuler
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-md shadow-emerald-600/30"
                >
                  Valider l&apos;Inscription
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
