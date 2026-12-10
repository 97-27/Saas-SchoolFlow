'use client';
import { currentAcademicYear } from '@/lib/data/school-calendar';
import { DirectionContactsCard } from './direction-contacts-card';

import React, { useState, useEffect } from 'react';
import { School } from '@/lib/data/types';
import {
  CYCLE_LABELS,
  MAX_SECTIONS,
  SECONDAIRE_LEVELS,
  activeCycles,
  classesOfCycle,
  cycleActive,
  sectionCount,
  type CycleId,
} from '@/lib/data/school-structure';
import {
  getLiveSchool,
  saveLiveSchool,
  registerSchoolWithSubscription,
  deleteSchoolAccount,
  resetSchoolData,
  getSchoolSubscription,
  SchoolSubscriptionStatus,
  ResetScopeOptions,
  DATA_UPDATED_EVENT,
} from '@/lib/data/live-store';
import { getSchoolSubscriptionInfo, SchoolSubscriptionInfo } from '@/lib/supabase/remote';
import { FrenchDateInput } from '@/components/ui/french-date-input';
import { OtpInput } from '@/components/auth/otp-input';
import { SchoolLocationCard } from '@/components/staff/school-location-card';
import { formatDate } from '@/lib/utils/formatters';
import {
  Building2,
  MapPin,
  Calendar,
  GraduationCap,
  Award,
  Upload,
  Check,
  Save,
  RotateCcw,
  Sparkles,
  Phone,
  Mail,
  Globe,
  MessageCircle,
  AlertCircle,
  Home,
  Utensils,
  Bus,
  Clock,
  Trash2,
  FileCheck,
  FileText,
  ShieldAlert,
  AlertTriangle,
  RefreshCw,
  X,
  CreditCard,
  CheckCircle2,
  PlayCircle,
} from 'lucide-react';
import { TrainingTab } from '@/components/settings/training-tab';

interface SettingsFormProps {
  initialSchool: School;
}

export function SettingsForm({ initialSchool }: SettingsFormProps) {
  const [school, setSchoolRaw] = useState<School>(initialSchool);
  // Modifications non enregistrées : tant qu'il y en a, les rafraîchissements automatiques des
  // données ne doivent PAS remplacer le formulaire (sinon les sommes saisies disparaissaient).
  const dirtyRef = React.useRef(false);
  const setSchool: typeof setSchoolRaw = (v) => {
    dirtyRef.current = true;
    setSchoolRaw(v);
  };
  const [activeTab, setActiveTab] = useState<
    'identity' | 'location' | 'calendar' | 'services' | 'direction' | 'subscription' | 'training'
  >('identity');
  const [isSaved, setIsSaved] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [subscriptionStatus, setSubscriptionStatus] = useState<SchoolSubscriptionStatus>(() =>
    getSchoolSubscription(initialSchool.slug || 'epc-manoi')
  );

  // Échéance réelle calculée côté serveur (date d'inscription réelle + durée du forfait), la
  // même que celle qui bloque effectivement l'accès à la connexion — sans ça, cet onglet
  // affichait des dates fictives codées en dur (ex: "30/06/2027" pour toute école, quelle que
  // soit sa vraie date de souscription).
  const [realSubInfo, setRealSubInfo] = useState<SchoolSubscriptionInfo | null>(null);
  useEffect(() => {
    const slug = initialSchool.slug || 'epc-manoi';
    if (slug === 'epc-manoi') return;
    getSchoolSubscriptionInfo(slug).then((info) => {
      if (info) setRealSubInfo(info);
    });
  }, [initialSchool.slug]);

  // Modales de sécurité & Sélection granulaire des portées de réinitialisation
  const [isResetModalOpen, setIsResetModalOpen] = useState(false);
  const [resetScopes, setResetScopes] = useState<ResetScopeOptions>({
    // Modules
    students: true,
    invoices: true,
    salaries: true,
    grades: true,
    attendance: true,
    documents: true,
    specialDiscounts: true,
    messages: true,
    staff: true,
    personnel: true,
    // Interfaces Membres & Collaborateurs (hors Direction)
    secretaireInterface: true,
    comptableInterface: true,
    enseignantInterface: true,
    parentInterface: true,
    // Services
    boarding: true,
    canteen: true,
    transport: true,
  });
  const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
  const [deleteConfirmationText, setDeleteConfirmationText] = useState('');
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  const [logoPreview, setLogoPreview] = useState<string>(school.logoUrl || '');
  const [stampPreview, setStampPreview] = useState<string>(school.stampUrl || '');
  const [emblemPreview, setEmblemPreview] = useState<string>(school.countryEmblemUrl || '');

  // Fonction de compression d'image client via Canvas pour éviter les dépassements de quota et accélérer la synchro
  const compressImageFile = (file: File, maxDim = 512, quality = 0.85): Promise<string> => {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onerror = () => resolve('');
      reader.onload = (e) => {
        const img = new Image();
        img.onerror = () => resolve((e.target?.result as string) || '');
        img.onload = () => {
          let width = img.width;
          let height = img.height;
          if (width > height) {
            if (width > maxDim) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            }
          } else {
            if (height > maxDim) {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve((e.target?.result as string) || '');
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);
          const mime = file.type === 'image/png' ? 'image/png' : 'image/jpeg';
          const compressed = canvas.toDataURL(mime, quality);
          resolve(compressed);
        };
        img.src = (e.target?.result as string) || '';
      };
      reader.readAsDataURL(file);
    });
  };

  useEffect(() => {
    const syncWithLive = () => {
      const live = getLiveSchool(initialSchool.slug, initialSchool);
      setSubscriptionStatus(getSchoolSubscription(initialSchool.slug || 'epc-manoi'));
      if (dirtyRef.current) return;
      setSchoolRaw((prev) => ({
        ...live,
        logoUrl: prev.logoUrl || live.logoUrl || '',
        countryEmblemUrl: prev.countryEmblemUrl || live.countryEmblemUrl || '',
        stampUrl: prev.stampUrl || live.stampUrl || '',
      }));
      setSubscriptionStatus(getSchoolSubscription(initialSchool.slug || 'epc-manoi'));
      if (live.logoUrl) setLogoPreview((prev) => prev || live.logoUrl || '');
      if (live.countryEmblemUrl) setEmblemPreview((prev) => prev || live.countryEmblemUrl || '');
      if (live.stampUrl) setStampPreview((prev) => prev || live.stampUrl || '');
    };

    syncWithLive();
    window.addEventListener(DATA_UPDATED_EVENT, syncWithLive);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, syncWithLive);
  }, [initialSchool]);

  const handleInputChange = (field: keyof School, value: unknown) => {
    setSchool((prev) => ({
      ...prev,
      [field]: value,
    }));
    setIsSaved(false);
  };

  // Active / désactive un cycle (le secondaire remplace Collège + Lycée ; les anciens champs restent alignés).
  const setCycleActive = (id: CycleId, on: boolean) => {
    setSchool((prev) => ({
      ...prev,
      ...(id === 'maternelle'
        ? { hasMaternelle: on }
        : id === 'primaire'
        ? { hasPrimaire: on }
        : { hasSecondaire: on, hasCollege: on, hasLycee: on }),
    }));
    setIsSaved(false);
  };

  // Modifie une valeur d'un tableau de tarifs (frais par cycle, scolarité par classe, nombre de classes).
  const setMapValue = (field: 'registrationFeeByCycle' | 'tuitionByClass' | 'sectionCounts', key: string, value: number) => {
    setSchool((prev) => ({
      ...prev,
      [field]: { ...((prev[field] as Record<string, number> | undefined) || {}), [key]: value },
    }));
    setIsSaved(false);
  };

  // Échéancier d'une classe : montant de chaque versement (5 maximum, comme les cases de la fiche élève).
  const MAX_TRANCHES = 5;
  const setPlan = (cls: string, next: number[]) => {
    setSchool((prev) => {
      const plans = { ...(prev.installmentPlanByClass || {}) };
      if (next.length === 0) delete plans[cls];
      else plans[cls] = next.slice(0, MAX_TRANCHES);
      return { ...prev, installmentPlanByClass: plans };
    });
    setIsSaved(false);
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    // Sauvegarde persistance globale dans le live-store
    const finalSchool: School = {
      ...school,
      logoUrl: logoPreview || school.logoUrl || '',
      countryEmblemUrl: emblemPreview || school.countryEmblemUrl || '',
      stampUrl: stampPreview || school.stampUrl || '',
    };
    saveLiveSchool(finalSchool);
    dirtyRef.current = false;
    setTimeout(() => {
      setIsSubmitting(false);
      setIsSaved(true);
      setTimeout(() => setIsSaved(false), 5000);
    }, 400);
  };

  // Codes de sécurité par email pour la suppression définitive du compte
  const [enteredDeleteEmailCode, setEnteredDeleteEmailCode] = useState('');
  const [isEmailCodeSent, setIsEmailCodeSent] = useState(false);

  // 1. Logo avec compression Canvas et sauvegarde automatique instantanée
  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      try {
        const compressed = await compressImageFile(file, 512, 0.85);
        if (!compressed) return;
        setLogoPreview(compressed);
        setSchool((prev) => {
          const updated = { ...prev, logoUrl: compressed };
          saveLiveSchool(updated);
          return updated;
        });
        setActionFeedback('✓ Nouveau logo optimisé, enregistré et synchronisé avec succès.');
        setTimeout(() => setActionFeedback(null), 4000);
      } catch (err) {
        console.warn('Erreur chargement logo:', err);
      }
    }
  };

  const handleLogoErase = () => {
    setLogoPreview('');
    setSchool((prev) => {
      const updated = { ...prev, logoUrl: '' };
      saveLiveSchool(updated);
      return updated;
    });
    setActionFeedback('✓ Logo réinitialisé.');
    setTimeout(() => setActionFeedback(null), 4000);
  };

  // 2. Emblème avec compression Canvas et sauvegarde automatique instantanée
  const handleEmblemUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      try {
        const compressed = await compressImageFile(file, 512, 0.85);
        if (!compressed) return;
        setEmblemPreview(compressed);
        setSchool((prev) => {
          const updated = { ...prev, countryEmblemUrl: compressed };
          saveLiveSchool(updated);
          return updated;
        });
        setActionFeedback('✓ Emblème national optimisé, enregistré et synchronisé avec succès.');
        setTimeout(() => setActionFeedback(null), 4000);
      } catch (err) {
        console.warn('Erreur chargement emblème:', err);
      }
    }
  };

  const handleEmblemErase = () => {
    setEmblemPreview('');
    setSchool((prev) => {
      const updated = { ...prev, countryEmblemUrl: '' };
      saveLiveSchool(updated);
      return updated;
    });
    setActionFeedback('✓ Emblème réinitialisé.');
    setTimeout(() => setActionFeedback(null), 4000);
  };

  // 3. Cachet officiel avec compression Canvas et sauvegarde automatique instantanée
  const handleStampUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      try {
        const compressed = await compressImageFile(file, 512, 0.85);
        if (!compressed) return;
        setStampPreview(compressed);
        setSchool((prev) => {
          const updated = { ...prev, stampUrl: compressed };
          saveLiveSchool(updated);
          return updated;
        });
        setActionFeedback('✓ Cachet officiel scanné optimisé et enregistré avec succès.');
        setTimeout(() => setActionFeedback(null), 4000);
      } catch (err) {
        console.warn('Erreur chargement cachet:', err);
      }
    }
  };

  // Cachets du Directeur et du Fondateur (apparaissent sur les bulletins, à côté de leur signature).
  const handleExtraStamp = async (field: 'directorStampUrl' | 'founderStampUrl', label: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file, 512, 0.85);
      if (!compressed) return;
      setSchool((prev) => {
        const updated = { ...prev, [field]: compressed };
        saveLiveSchool(updated);
        return updated;
      });
      setActionFeedback(`✓ ${label} enregistré.`);
      setTimeout(() => setActionFeedback(null), 4000);
    } catch (err) {
      console.warn('Erreur chargement cachet:', err);
    }
  };
  const eraseExtraStamp = (field: 'directorStampUrl' | 'founderStampUrl', label: string) => {
    setSchool((prev) => {
      const updated = { ...prev, [field]: '' };
      saveLiveSchool(updated);
      return updated;
    });
    setActionFeedback(`✓ ${label} retiré.`);
    setTimeout(() => setActionFeedback(null), 4000);
  };

  const handleStampErase = () => {
    setStampPreview('');
    setSchool((prev) => {
      const updated = { ...prev, stampUrl: '' };
      saveLiveSchool(updated);
      return updated;
    });
    setActionFeedback('✓ Cachet officiel réinitialisé.');
    setTimeout(() => setActionFeedback(null), 4000);
  };

  const handleSwitchSubscriptionPlan = (newPlan: 'mensuel' | 'annuel' | 'triennal') => {
    const price = newPlan === 'mensuel' ? 30000 : newPlan === 'annuel' ? 250000 : 750000;
    const endDate = newPlan === 'mensuel' ? '2026-10-01' : newPlan === 'annuel' ? '2027-06-30' : '2029-06-30';
    const updated: School = {
      ...school,
      subscriptionPlan: newPlan,
      subscriptionPrice: price,
      subscriptionActive: true,
      subscriptionStartDate: school.subscriptionStartDate || '2026-09-01',
      subscriptionEndDate: endDate,
    };
    setSchoolRaw(updated);
    dirtyRef.current = false;
    saveLiveSchool(updated);
    registerSchoolWithSubscription(updated);
    setActionFeedback(`✓ Formule d'abonnement ${newPlan === 'mensuel' ? 'Mensuelle (30 000 FCFA)' : newPlan === 'annuel' ? 'Annuelle (250 000 FCFA)' : 'Triennale (750 000 FCFA)'} activée avec succès !`);
    setTimeout(() => setActionFeedback(null), 5000);
  };

  const [resetModalTab, setResetModalTab] = useState<'modules' | 'interfaces'>('modules');

  const handleConfirmReset = (target?: 'modules' | 'interfaces' | 'all') => {
    let scopesToApply: ResetScopeOptions;
    if (target === 'modules') {
      scopesToApply = {
        students: !!resetScopes.students,
        invoices: !!resetScopes.invoices,
        grades: !!resetScopes.grades,
        attendance: !!resetScopes.attendance,
        documents: !!resetScopes.documents,
        salaries: !!resetScopes.salaries,
        specialDiscounts: !!resetScopes.specialDiscounts,
        messages: !!resetScopes.messages,
        staff: !!resetScopes.staff,
        secretaireInterface: false,
        comptableInterface: false,
        enseignantInterface: false,
        parentInterface: false,
        boarding: false,
        canteen: false,
        transport: false,
      };
    } else if (target === 'interfaces') {
      scopesToApply = {
        students: false,
        invoices: false,
        grades: false,
        attendance: false,
        documents: false,
        salaries: false,
        specialDiscounts: false,
        messages: false,
        staff: false,
        secretaireInterface: !!resetScopes.secretaireInterface,
        comptableInterface: !!resetScopes.comptableInterface,
        enseignantInterface: !!resetScopes.enseignantInterface,
        parentInterface: !!resetScopes.parentInterface,
        boarding: false,
        canteen: false,
        transport: false,
      };
    } else {
      scopesToApply = resetScopes;
    }

    resetSchoolData(school.slug || 'epc-manoi', scopesToApply);
    setIsResetModalOpen(false);
    setActionFeedback('✓ Les données sélectionnées ont été réinitialisées à zéro avec succès.');
    setTimeout(() => {
      window.location.reload();
    }, 1000);
  };

  // Suppression du compte : le serveur envoie réellement un code à 6 chiffres à l'e-mail de l'école.
  const [deleteChallenge, setDeleteChallenge] = useState('');
  const [deleteMaskedEmail, setDeleteMaskedEmail] = useState('');
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  const handleInitiateDelete = async () => {
    setDeleteBusy(true);
    setDeleteError('');
    setEnteredDeleteEmailCode('');
    try {
      const res = await fetch('/api/school/delete-account', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'request' }) });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        alert(json?.error || 'Impossible d’envoyer le code pour le moment.');
        return;
      }
      setDeleteChallenge(json.challenge);
      setDeleteMaskedEmail(json.email || '');
      setIsEmailCodeSent(true);
      setIsDeleteModalOpen(true);
    } catch (e) {
      alert('Serveur injoignable. Réessayez.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    setDeleteBusy(true);
    setDeleteError('');
    try {
      const res = await fetch('/api/school/delete-account', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'confirm', challenge: deleteChallenge, code: enteredDeleteEmailCode }) });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setDeleteError(json?.error || 'Suppression impossible.');
        return;
      }
      try {
        deleteSchoolAccount(school.slug || 'epc-manoi');
      } catch (e) {}
      setIsDeleteModalOpen(false);
      window.location.href = '/login?mode=signup&deleted=true';
    } catch (e) {
      setDeleteError('Serveur injoignable. Réessayez.');
    } finally {
      setDeleteBusy(false);
    }
  };

  const tabs = [
    { id: 'identity', label: 'Identité', icon: Building2 },
    { id: 'location', label: 'Localisation', icon: MapPin },
    { id: 'calendar', label: 'Année', icon: Calendar },
    { id: 'services', label: 'Cycles', icon: GraduationCap },
    { id: 'direction', label: 'Direction', icon: Award },
    { id: 'subscription', label: 'Abonnement', icon: ShieldAlert },
    { id: 'training', label: 'Formation', icon: PlayCircle },
  ] as const;

  return (
    <div className="space-y-6">
      {/* Toast Notification upon Save */}
      {isSaved && (
        <div
          role="status"
          className="fixed z-[100] bottom-4 right-4 left-4 sm:left-auto sm:w-[380px] p-4 rounded-2xl bg-emerald-700 text-white flex items-start gap-3 shadow-2xl shadow-emerald-900/30 border border-emerald-500 animate-fadeIn"
        >
          <span className="w-8 h-8 rounded-full bg-white/20 flex items-center justify-center shrink-0">
            <Check className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <p className="font-extrabold text-sm leading-tight">Paramètres enregistrés</p>
            <p className="text-xs text-emerald-50 mt-0.5 leading-snug">
              Les modifications sont prises en compte sur toute la plateforme.
            </p>
          </div>
        </div>
      )}

      {/* Main Settings Card */}
      <form
        onSubmit={handleSave}
        className="bg-white rounded-3xl border border-slate-200/80 shadow-xs overflow-hidden"
      >
        {/* Navigation Tabs Bar */}
        <div className="border-b border-slate-100 bg-slate-50/60 p-2 sm:p-3 overflow-x-auto scrollbar-none">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-max">
            {tabs.map((tab) => {
              const Icon = tab.icon;
              const isActive = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all ${
                    isActive
                      ? 'bg-white text-emerald-800 shadow-xs border border-slate-200/80 font-bold'
                      : 'text-slate-500 hover:text-slate-800 hover:bg-slate-100/70'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 ${
                      isActive ? 'text-emerald-600' : 'text-slate-400'
                    }`}
                  />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Tab Contents */}
        <div className="p-4 sm:p-6 lg:p-8 space-y-6">
          {/* TAB 1: IDENTITÉ & LOGO & EMBLÈME */}
          {activeTab === 'identity' && (
            <div className="space-y-6 animate-fadeIn">
              <div className="flex items-center justify-between pb-4 border-b border-slate-100">
                <div>
                  <h3 className="text-base font-bold text-slate-900 font-heading">
                    Identité Officielle & Image de Marque
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Informations légales figurant sur les en-têtes officiels, bulletins et reçus automatiques
                  </p>
                </div>
                <span className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200/80">
                  <Sparkles className="w-3 h-3 text-emerald-600" />
                  Espace Établissement
                </span>
              </div>

              {/* Grand Bandeau Explicatif pour le Reçu Automatique */}
              <div className="p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200/90 flex items-start gap-3 shadow-2xs">
                <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0 mt-0.5 shadow-xs">
                  <FileText className="w-4 h-4" />
                </div>
                <div className="space-y-0.5">
                  <h4 className="text-xs sm:text-sm font-bold text-emerald-950 font-heading">
                    Configuration des Logos pour le Reçu Automatique SchoolFlow
                  </h4>
                  <p className="text-[11px] text-emerald-800 leading-relaxed">
                    Sur le reçu officiel généré automatiquement lors de chaque inscription et encaissement : le <strong>Logo de votre école</strong> apparaîtra à gauche, et l&apos;<strong>Emblème officiel de votre pays</strong> apparaîtra à droite. Téléchargez ou modifiez ci-dessous les deux visuels officiels.
                  </p>
                </div>
              </div>

              {/* Logo École (Gauche) & Emblème Pays (Droite) */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 sm:gap-5">
                {/* 1. Logo de l'école (Affiché à gauche) */}
                <div className="p-4 sm:p-5 rounded-2xl bg-slate-50/70 border border-slate-200/60 flex flex-col sm:flex-row items-center gap-4">
                  <div className="relative group shrink-0">
                    {logoPreview ? (
                      <div className="relative">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={logoPreview}
                          alt="Logo de l'école"
                          className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl object-contain border-2 border-emerald-500/40 shadow-md bg-white p-1"
                        />
                        <div className="absolute inset-0 rounded-2xl bg-slate-900/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                          <label
                            htmlFor="logo-upload"
                            className="cursor-pointer p-2 rounded-xl bg-white/20 hover:bg-white/30 backdrop-blur-xs transition-colors"
                            title="Modifier le logo"
                          >
                            <Upload className="w-5 h-5 text-white" />
                          </label>
                        </div>
                      </div>
                    ) : (
                      <div className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-2xl border-2 border-dashed border-emerald-300 bg-gradient-to-br from-emerald-50 via-teal-50 to-white flex flex-col items-center justify-center shadow-xs p-2 text-center group-hover:border-emerald-500 transition-all">
                        <Building2 className="w-7 h-7 text-emerald-600 mb-1" />
                        <span className="text-[8px] font-black text-emerald-900 uppercase leading-tight font-heading">
                          Exemple Logo
                        </span>
                        <span className="text-[7.5px] text-emerald-700 font-bold">
                          (Gauche Reçu)
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex-1 text-center sm:text-left space-y-1.5">
                    <div className="flex items-center justify-between gap-1 flex-wrap">
                      <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5 justify-center sm:justify-start">
                        <Building2 className="w-3.5 h-3.5 text-emerald-600" />
                        <span>Logo Officiel de l&apos;Établissement</span>
                      </h4>
                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200/80">
                        Gauche du Reçu
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {logoPreview ? '✓ Logo personnalisé actif sur reçus et bulletins.' : 'Exemple recommandé : blason ou logo carré (500x500 PNG transparent).'}
                    </p>

                    <div className="flex items-center justify-center sm:justify-start gap-2 pt-1 flex-wrap">
                      <label
                        htmlFor="logo-upload"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer shadow-xs transition-all"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>{logoPreview ? 'Changer le logo' : 'Télécharger votre logo'}</span>
                      </label>
                      <input
                        id="logo-upload"
                        type="file"
                        accept="image/*"
                        onChange={handleLogoUpload}
                        className="hidden"
                      />
                      {logoPreview && (
                        <button
                          type="button"
                          onClick={handleLogoErase}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Effacer</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* 2. Emblème du pays (Affiché à droite) */}
                <div className="p-4 sm:p-5 rounded-2xl bg-slate-50/70 border border-slate-200/60 flex flex-col sm:flex-row items-center gap-4">
                  <div className="relative group shrink-0">
                    {emblemPreview ? (
                      <div className="relative">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={emblemPreview}
                          alt="Emblème officiel du pays"
                          className="w-20 h-20 sm:w-24 sm:h-24 rounded-2xl object-contain p-1 border-2 border-amber-500/40 shadow-md bg-white"
                        />
                        <div className="absolute inset-0 rounded-2xl bg-slate-900/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center text-white">
                          <label
                            htmlFor="emblem-upload"
                            className="cursor-pointer p-2 rounded-xl bg-white/20 hover:bg-white/30 backdrop-blur-xs transition-colors"
                            title="Modifier l'emblème"
                          >
                            <Upload className="w-5 h-5 text-white" />
                          </label>
                        </div>
                      </div>
                    ) : (
                      <div className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-2xl border-2 border-dashed border-amber-300 bg-gradient-to-br from-amber-50 via-orange-50/40 to-white flex flex-col items-center justify-center shadow-xs p-2 text-center group-hover:border-amber-500 transition-all">
                        <Award className="w-7 h-7 text-amber-600 mb-1" />
                        <span className="text-[8px] font-black text-amber-900 uppercase leading-tight font-heading">
                          Exemple Armoiries
                        </span>
                        <span className="text-[7.5px] text-amber-700 font-bold">
                          (Droite Reçu)
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="flex-1 text-center sm:text-left space-y-1.5">
                    <div className="flex items-center justify-between gap-1 flex-wrap">
                      <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5 justify-center sm:justify-start">
                        <Award className="w-3.5 h-3.5 text-amber-600" />
                        <span>Armoiries & Emblème National</span>
                      </h4>
                      <span className="text-[10px] font-bold text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200/80">
                        Droite du Reçu
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {emblemPreview ? '✓ Armoiries nationales configurées.' : 'Armoiries officielles de la République ou Sceau National.'}
                    </p>

                    <div className="flex items-center justify-center sm:justify-start gap-2 pt-1 flex-wrap">
                      <label
                        htmlFor="emblem-upload"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 cursor-pointer shadow-2xs transition-all"
                      >
                        <Upload className="w-3.5 h-3.5 text-slate-500" />
                        <span>{emblemPreview ? 'Changer l’emblème' : 'Télécharger armoiries'}</span>
                      </label>
                      <input
                        id="emblem-upload"
                        type="file"
                        accept="image/*"
                        onChange={handleEmblemUpload}
                        className="hidden"
                      />
                      {emblemPreview && (
                        <button
                          type="button"
                          onClick={handleEmblemErase}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Effacer</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              </div>

              {/* Form Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                <div className="space-y-1.5 sm:col-span-2">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1">
                    <span>Nom complet de l&apos;école</span>
                    <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={school.name}
                    onChange={(e) => handleInputChange('name', e.target.value)}
                    placeholder="Ex: Groupe Scolaire Moderne de l'Excellence"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-semibold"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    Nom abrégé / Sigle officiel
                  </label>
                  <input
                    type="text"
                    value={school.shortName}
                    onChange={(e) => handleInputChange('shortName', e.target.value)}
                    placeholder="Ex: Excellence Abidjan ou GSME"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    Devise de l&apos;établissement
                  </label>
                  <input
                    type="text"
                    value={school.motto || ''}
                    onChange={(e) => handleInputChange('motto', e.target.value)}
                    placeholder="Ex: Discipline • Rigueur • Réussite"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all italic text-slate-600"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center justify-between">
                    <span>Slogan de l&apos;établissement</span>
                    <span className="text-[10px] text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded font-semibold border border-emerald-200">Personnalisé</span>
                  </label>
                  <input
                    type="text"
                    value={school.slogan || ''}
                    onChange={(e) => handleInputChange('slogan', e.target.value)}
                    placeholder="Ex: L'excellence au service de l'avenir • Bâtir l'élite de demain"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-medium text-slate-700"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center justify-between">
                    <span>Code Établissement (Ministère / MENA)</span>
                    <span className="text-[10px] text-slate-400 font-mono">Officiel</span>
                  </label>
                  <input
                    type="text"
                    value={school.ministryCode || ''}
                    onChange={(e) => handleInputChange('ministryCode', e.target.value)}
                    placeholder="Ex: MENA-04829-CI"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-mono font-bold uppercase"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    N° d&apos;Agrément / Arrêté d&apos;ouverture
                  </label>
                  <input
                    type="text"
                    value={school.approvalNumber || ''}
                    onChange={(e) => handleInputChange('approvalNumber', e.target.value)}
                    placeholder="Ex: Arrêté N° 0452/MENA/DES du 12/06/2018"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all"
                  />
                </div>
              </div>

              {/* Configuration Spéciale : Type d'Établissement & Formule de Salutation Reçus WhatsApp */}
              <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-emerald-50/70 via-slate-50 to-white border border-emerald-200/80 space-y-3.5 shadow-2xs">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="flex items-center gap-2">
                    <MessageCircle className="w-4 h-4 text-emerald-600 shrink-0" />
                    <div>
                      <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 font-heading">
                        Orientation de l&apos;Établissement & Salutations Reçus WhatsApp
                      </h4>
                      <p className="text-[11px] text-slate-500">
                        SchoolFlow adapte automatiquement le message des reçus transmis aux parents selon la confession de votre école.
                      </p>
                    </div>
                  </div>
                  <span className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-900 border border-emerald-300">
                    Multi-Écoles & Abonnements
                  </span>
                </div>

                {/* Sélecteur de type d'établissement en 3 cartes */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                  {/* Option 1 : Confessionnelle Islamique */}
                  <label
                    onClick={() => handleInputChange('schoolType', 'islamique')}
                    className={`p-3.5 rounded-xl border-2 cursor-pointer transition-all flex flex-col justify-between gap-2 ${
                      (school.schoolType || 'islamique') === 'islamique'
                        ? 'bg-emerald-50/90 border-emerald-600 shadow-sm shadow-emerald-600/10 ring-2 ring-emerald-500/20'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-slate-900 flex items-center gap-1.5 font-heading">
                        <span>🌙</span> Confessionnelle Islamique
                      </span>
                      <input
                        type="radio"
                        name="schoolType"
                        checked={(school.schoolType || 'islamique') === 'islamique'}
                        onChange={() => handleInputChange('schoolType', 'islamique')}
                        className="text-emerald-600 focus:ring-emerald-500 h-4 w-4"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="text-[11px] font-bold text-emerald-800">
                        Salutation : « Salam anlaekoum »
                      </div>
                      <p className="text-[10px] text-slate-500 leading-snug">
                        Parfait pour les médersas, écoles franco-arabes et établissements islamiques.
                      </p>
                    </div>
                  </label>

                  {/* Option 2 : Non-confessionnelle / Standard */}
                  <label
                    onClick={() => handleInputChange('schoolType', 'catholique')}
                    className={`p-3.5 rounded-xl border-2 cursor-pointer transition-all flex flex-col justify-between gap-2 ${
                      school.schoolType === 'catholique'
                        ? 'bg-emerald-50/90 border-emerald-600 shadow-sm shadow-emerald-600/10 ring-2 ring-emerald-500/20'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-slate-900 flex items-center gap-1.5 font-heading">
                        <span>✝️</span> Confessionnelle Catholique
                      </span>
                      <input
                        type="radio"
                        name="schoolType"
                        checked={school.schoolType === 'catholique'}
                        onChange={() => handleInputChange('schoolType', 'catholique')}
                        className="text-emerald-600 focus:ring-emerald-500 h-4 w-4"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="text-[11px] font-bold text-slate-800">
                        Salutation : « Bonjour »
                      </div>
                      <p className="text-[10px] text-slate-500 leading-snug">
                        Pour les écoles confessionnelles catholiques : formule courtoise et professionnelle.
                      </p>
                    </div>
                  </label>

                  {/* Option 3 : École Laïque */}
                  <label
                    onClick={() => handleInputChange('schoolType', 'laique')}
                    className={`p-3.5 rounded-xl border-2 cursor-pointer transition-all flex flex-col justify-between gap-2 ${
                      (school.schoolType === 'laique' || school.schoolType === 'non_confessionnelle')
                        ? 'bg-emerald-50/90 border-emerald-600 shadow-sm shadow-emerald-600/10 ring-2 ring-emerald-500/20'
                        : 'bg-white border-slate-200 hover:border-slate-300'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black text-slate-900 flex items-center gap-1.5 font-heading">
                        <span>🎓</span> École Laïque (non confessionnelle)
                      </span>
                      <input
                        type="radio"
                        name="schoolType"
                        checked={school.schoolType === 'laique' || school.schoolType === 'non_confessionnelle'}
                        onChange={() => handleInputChange('schoolType', 'laique')}
                        className="text-emerald-600 focus:ring-emerald-500 h-4 w-4"
                      />
                    </div>
                    <div className="space-y-1">
                      <div className="text-[11px] font-bold text-slate-800">
                        Salutation : « Salut »
                      </div>
                      <p className="text-[10px] text-slate-500 leading-snug">
                        Formule moderne et directe recommandée pour les structures laïques et privées.
                      </p>
                    </div>
                  </label>
                </div>

                {/* Aperçu en direct du message WhatsApp */}
                <div className="p-3 bg-white rounded-xl border border-slate-200 flex items-start gap-2.5">
                  <div className="w-6 h-6 rounded-lg bg-emerald-500 text-white flex items-center justify-center text-xs shrink-0 mt-0.5 shadow-2xs">
                    💬
                  </div>
                  <div className="text-[11px] leading-relaxed">
                    <span className="text-slate-400 font-bold block text-[10px] uppercase">
                      Aperçu du message WhatsApp reçu par le parent :
                    </span>
                    <strong className="text-emerald-950 font-medium">
                      {((school.schoolType || 'islamique') === 'laique' || school.schoolType === 'non_confessionnelle')
                        ? 'Salut'
                        : ((school.schoolType || 'islamique') === 'catholique')
                        ? 'Bonjour'
                        : 'Salam anlaekoum'}
                      , voici le reçu officiel de paiement (ID-001) pour KONATE MOHAMED — {school.name || 'Votre Établissement'}.
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* TAB 2: LOCALISATION & COORDONNÉES */}
          {activeTab === 'location' && (
            <div className="space-y-6 animate-fadeIn">
              <div className="pb-4 border-b border-slate-100">
                <h3 className="text-base font-bold text-slate-900 font-heading">
                  Localisation & Coordonnées Officielles
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Adresse géographique et contacts directs pour les familles et l&apos;administration
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    Pays
                  </label>
                  <select
                    value={school.country}
                    onChange={(e) => handleInputChange('country', e.target.value)}
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-semibold"
                  >
                    <option value="Côte d'Ivoire">Côte d&apos;Ivoire</option>
                    <option value="Sénégal">Sénégal</option>
                    <option value="Cameroun">Cameroun</option>
                    <option value="Mali">Mali</option>
                    <option value="Burkina Faso">Burkina Faso</option>
                    <option value="Togo">Togo</option>
                    <option value="Bénin">Bénin</option>
                    <option value="Guinée">Guinée</option>
                    <option value="Gabon">Gabon</option>
                    <option value="Congo">Congo</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1">
                    <span>Ville</span>
                    <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={school.city}
                    onChange={(e) => handleInputChange('city', e.target.value)}
                    placeholder="Ex: Abidjan"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-semibold"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label className="text-xs font-bold text-slate-700">
                    Quartier / Commune / Adresse physique
                  </label>
                  <input
                    type="text"
                    value={school.district || ''}
                    onChange={(e) => handleInputChange('district', e.target.value)}
                    placeholder="Ex: Cocody Riviera 3, Boulevard François Mitterrand"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    Boîte Postale (B.P.)
                  </label>
                  <input
                    type="text"
                    value={school.postalBox || ''}
                    onChange={(e) => handleInputChange('postalBox', e.target.value)}
                    placeholder="Ex: 25 BP 1420 Abidjan 25"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-slate-400" />
                    <span>Numéro 1 — principal (Secrétariat / Accueil)</span>
                  </label>
                  <input
                    type="tel"
                    value={school.phone || ''}
                    onChange={(e) => handleInputChange('phone', e.target.value)}
                    placeholder="Ex: +225 27 22 44 11 00"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-mono"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-slate-400" />
                    <span>Numéro 2</span>
                  </label>
                  <input
                    type="tel"
                    value={school.phone2 || ''}
                    onChange={(e) => handleInputChange('phone2', e.target.value)}
                    placeholder="Ex: +225 05 00 00 00 00"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-mono"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <Phone className="w-3.5 h-3.5 text-slate-400" />
                    <span>Numéro 3</span>
                  </label>
                  <input
                    type="tel"
                    value={school.phone3 || ''}
                    onChange={(e) => handleInputChange('phone3', e.target.value)}
                    placeholder="Ex: +225 01 00 00 00 00"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-mono"
                  />
                  {[school.phone, school.phone2, school.phone3].filter((p) => String(p || '').trim()).length < 3 && (
                    <p className="text-[11px] text-amber-600 font-semibold">
                      Renseignez au moins 3 numéros : ils s’affichent sur les reçus et sur la carte scolaire. Le numéro 1 est le numéro principal.
                    </p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <MessageCircle className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Numéro WhatsApp officiel (Alertes Parents)</span>
                  </label>
                  <input
                    type="tel"
                    value={school.whatsappPhone || ''}
                    onChange={(e) => handleInputChange('whatsappPhone', e.target.value)}
                    placeholder="Ex: +225 07 48 92 11 00"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-mono"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <Mail className="w-3.5 h-3.5 text-slate-400" />
                    <span>Email officiel de l&apos;école</span>
                  </label>
                  <input
                    type="email"
                    value={school.email || ''}
                    onChange={(e) => handleInputChange('email', e.target.value)}
                    placeholder="Ex: direction@excellence-abidjan.ci"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all"
                  />
                </div>

                <div className="space-y-1.5 sm:col-span-2">
                  <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5 text-slate-400" />
                    <span>Site Web de l&apos;établissement</span>
                  </label>
                  <input
                    type="url"
                    value={school.website || ''}
                    onChange={(e) => handleInputChange('website', e.target.value)}
                    placeholder="Ex: https://excellence-abidjan.ci"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all text-emerald-700"
                  />
                </div>
              </div>

              {/* Position exacte (Google Maps) utilisée par le pointage du personnel */}
              <div className="pt-5 border-t border-slate-100">
                <SchoolLocationCard embedded />
              </div>
            </div>
          )}

          {/* TAB 3: ANNÉE & CALENDRIER PÉDAGOGIQUE */}
          {activeTab === 'calendar' && (
            <div className="space-y-6 animate-fadeIn">
              <div className="pb-4 border-b border-slate-100">
                <h3 className="text-base font-bold text-slate-900 font-heading">
                  Année Scolaire & Découpage Pédagogique
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Gestion de l&apos;année scolaire active, des trimestres et des horaires
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center justify-between">
                    <span>Année Scolaire en cours</span>
                    <span className="text-[11px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded border border-emerald-200">
                      Active
                    </span>
                  </label>
                  <input
                    type="text"
                    required
                    value={school.academicYear}
                    onChange={(e) => handleInputChange('academicYear', e.target.value)}
                    placeholder="Ex: 2026-2027"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-bold font-mono"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700">
                    Période / Trimestre Actif
                  </label>
                  <select
                    value={school.currentTerm}
                    onChange={(e) => handleInputChange('currentTerm', e.target.value)}
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-semibold"
                  >
                    <option value="Trimestre 1">Trimestre 1</option>
                    <option value="Trimestre 2">Trimestre 2</option>
                    <option value="Trimestre 3">Trimestre 3</option>
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center justify-between">
                    <span>Date de rentrée des classes</span>
                    <span className="text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                      {formatDate(school.openingDate || '2026-09-07')}
                    </span>
                  </label>
                  <FrenchDateInput
                    value={school.openingDate || '2026-09-07'}
                    onChange={(val) => handleInputChange('openingDate', val)}
                    align="left"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-700 flex items-center justify-between">
                    <span>Date de clôture de l&apos;année</span>
                    <span className="text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                      {formatDate(school.closingDate || '2027-06-30')}
                    </span>
                  </label>
                  <FrenchDateInput
                    value={school.closingDate || '2027-06-30'}
                    onChange={(val) => handleInputChange('closingDate', val)}
                    align="right"
                  />
                </div>
              </div>

              {/* Dates de fin des trimestres : le trimestre actif change automatiquement */}
              <div className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
                <div>
                  <h4 className="text-sm font-bold text-slate-900">Dates de fin des trimestres</h4>
                  <p className="text-[11px] text-slate-500">
                    Le logiciel passe tout seul au trimestre suivant dès que la date est dépassée. Pour prolonger un trimestre, repoussez sa date de fin.
                    Un rappel s’affiche 3 jours avant.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {(['t1', 't2', 't3'] as const).map((k, i) => (
                    <div key={k} className="space-y-1.5">
                      <label className="text-xs font-bold text-slate-700">Fin du trimestre {i + 1}</label>
                      <FrenchDateInput
                        value={school.termEnds?.[k] || ''}
                        onChange={(val) => handleInputChange('termEnds', { ...(school.termEnds || {}), [k]: val })}
                        align={i === 2 ? 'right' : 'left'}
                      />
                    </div>
                  ))}
                </div>
                {school.termEnds && (school.termEnds.t1 || school.termEnds.t2 || school.termEnds.t3) && (
                  <button type="button" onClick={() => handleInputChange('termEnds', undefined)} className="text-[11px] font-bold text-slate-500 underline cursor-pointer">
                    Revenir au choix manuel du trimestre
                  </button>
                )}
              </div>

              {/* Notice sur le recalcul automatique */}
              <div className="p-3.5 rounded-xl bg-amber-50/70 border border-amber-200/80 flex items-start gap-2.5 text-xs text-amber-900">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <p>
                  <strong>Prise d&apos;effet immédiate :</strong> La modification de l&apos;année scolaire active ({school.academicYear || currentAcademicYear()}) actualise instantanément les tableaux de bord, les grilles de scolarité FCFA et les fiches d&apos;inscription.
                </p>
              </div>
            </div>
          )}

          {/* TAB 4: CYCLES & SERVICES ANNEXES */}
          {activeTab === 'services' && (
            <div className="space-y-6 animate-fadeIn">
              <div className="pb-4 border-b border-slate-100">
                <h3 className="text-base font-bold text-slate-900 font-heading">
                  Cycles d&apos;Enseignement & Services de l&apos;Établissement
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Activez les cycles accueillis (de la Maternelle à la Terminale) et les prestations annexes
                </p>
              </div>

              {/* Cycles d'enseignement */}
              <div className="space-y-3">
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                  Cycles Scolaires Accueillis
                </h4>
                <p className="text-[11px] text-slate-500">
                  Seuls les cycles activés apparaissent dans les classes, les inscriptions, les reçus, les notes et les bulletins.
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {(
                    [
                      { id: 'maternelle', title: 'Cycle Maternelle', sub: 'P.S., M.S., G.S.' },
                      { id: 'primaire', title: 'Cycle Primaire', sub: 'Du CP1 au CM2' },
                      { id: 'secondaire', title: 'Cycle Secondaire', sub: 'De la 6ème à la Terminale' },
                    ] as const
                  ).map((c) => {
                    const on = cycleActive(school, c.id);
                    return (
                      <label
                        key={c.id}
                        className={`p-3.5 rounded-xl border flex items-center justify-between cursor-pointer ${
                          on ? 'border-emerald-200 bg-emerald-50/40' : 'border-slate-200 bg-slate-50/60'
                        }`}
                      >
                        <div className="flex items-center gap-2.5">
                          <input
                            type="checkbox"
                            checked={on}
                            onChange={(e) => setCycleActive(c.id, e.target.checked)}
                            className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 h-4 w-4 cursor-pointer"
                          />
                          <div>
                            <p className="text-xs font-bold text-slate-900">{c.title}</p>
                            <p className="text-[11px] text-slate-500">{c.sub}</p>
                          </div>
                        </div>
                        <span
                          className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                            on ? 'text-emerald-700 bg-white border-emerald-200' : 'text-slate-500 bg-slate-100 border-slate-200'
                          }`}
                        >
                          {on ? 'Actif' : 'Non actif'}
                        </span>
                      </label>
                    );
                  })}
                </div>

                {cycleActive(school, 'secondaire') && (
                  <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-2.5">
                    <p className="text-xs font-bold text-slate-900">Nombre de classes par niveau du secondaire</p>
                    <p className="text-[11px] text-slate-500">
                      Ex : 3 classes en 6ème donne « 6ème 1 », « 6ème 2 », « 6ème 3 » (jusqu’à {MAX_SECTIONS}). Le second cycle compte 2nde A et C, 1ère A, C et D, Terminale A, C et D.
                    </p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      {SECONDAIRE_LEVELS.map((lv) => (
                        <label key={lv} className="space-y-1 block">
                          <span className="text-[11px] font-bold text-slate-700">{lv}</span>
                          <input
                            type="number"
                            min={1}
                            max={MAX_SECTIONS}
                            value={sectionCount(school, lv)}
                            onChange={(e) =>
                              setMapValue('sectionCounts', lv, Math.min(MAX_SECTIONS, Math.max(1, parseInt(e.target.value, 10) || 1)))
                            }
                            className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 font-bold font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                          />
                        </label>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Services & Prestations (Cantine, Transport, Internat) */}
              <div className="space-y-3 pt-2">
                <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                  Services & Prestations Disponibles
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                  {/* Internat */}
                  <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <div className="w-8 h-8 rounded-lg bg-purple-50 text-purple-600 flex items-center justify-center">
                          <Home className="w-4 h-4" />
                        </div>
                        <div>
                          <p className="text-xs font-bold text-slate-900">Internat / Pensionnat</p>
                          <p className="text-[11px] text-slate-400">Hébergement des élèves</p>
                        </div>
                      </div>
                      <input
                        type="checkbox"
                        checked={school.hasBoarding ?? true}
                        onChange={(e) => handleInputChange('hasBoarding', e.target.checked)}
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 h-4 w-4 cursor-pointer"
                      />
                    </div>
                    {school.hasBoarding && (
                      <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-xs">
                        <span className="text-slate-600">Capacité :</span>
                        <div className="flex items-center gap-1.5">
                          <input
                            type="number"
                            value={school.boardingCapacity || 220}
                            onChange={(e) => handleInputChange('boardingCapacity', parseInt(e.target.value) || 0)}
                            className="w-16 px-2 py-1 text-xs rounded-lg border border-slate-200 text-right font-bold text-purple-700"
                          />
                          <span className="text-slate-400">lits</span>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Cantine */}
                  <div className="p-4 rounded-xl border border-slate-200 bg-white flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-lg bg-amber-50 text-amber-600 flex items-center justify-center">
                        <Utensils className="w-4 h-4" />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-900">Cantine & Restauration</p>
                        <p className="text-[11px] text-slate-400">Repas chauds le midi</p>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={school.hasCanteen ?? true}
                      onChange={(e) => handleInputChange('hasCanteen', e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 h-4 w-4 cursor-pointer"
                    />
                  </div>

                  {/* Transport */}
                  <div className="p-4 rounded-xl border border-slate-200 bg-white flex items-center justify-between">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-lg bg-blue-50 text-blue-600 flex items-center justify-center">
                        <Bus className="w-4 h-4" />
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-900">Transport Scolaire</p>
                        <p className="text-[11px] text-slate-400">Circuits de ramassage</p>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={school.hasTransport ?? true}
                      onChange={(e) => handleInputChange('hasTransport', e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 h-4 w-4 cursor-pointer"
                    />
                  </div>
                </div>
              </div>

              {/* Tarifs & Frais Scolaires Standard de l'Établissement */}
              <div className="space-y-3 pt-4 border-t border-slate-100">
                <div>
                  <h4 className="text-xs font-bold text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                    <CreditCard className="w-4 h-4 text-emerald-600" />
                    <span>Grille Tarifaire de l&apos;Établissement (FCFA)</span>
                  </h4>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Les frais d&apos;inscription (par cycle) et la scolarité (par classe) se remplissent automatiquement à l&apos;inscription d&apos;un élève.
                  </p>
                </div>

                <div className="p-4 rounded-xl border border-emerald-200 bg-emerald-50/30 space-y-3">
                  <label className="text-xs font-bold text-slate-900 block">Frais d&apos;inscription par cycle (FCFA)</label>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    {activeCycles(school).map((cy) => (
                      <label key={cy} className="space-y-1 block">
                        <span className="text-[11px] font-bold text-slate-700">{CYCLE_LABELS[cy]}</span>
                        <input
                          type="number"
                          min="0"
                          step="1"
                          value={school.registrationFeeByCycle?.[cy] || ''}
                          onChange={(e) => setMapValue('registrationFeeByCycle', cy, Math.max(0, parseInt(e.target.value, 10) || 0))}
                          placeholder="Ex: 25000"
                          className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-white border border-emerald-300 text-emerald-950 font-bold font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                        />
                      </label>
                    ))}
                  </div>
                </div>

                <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-4">
                  <label className="text-xs font-bold text-slate-900 block">Scolarité annuelle par classe (FCFA)</label>
                  {activeCycles(school).map((cy) => (
                    <div key={cy} className="space-y-2">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">{CYCLE_LABELS[cy]}</p>
                      {cy === 'secondaire' &&
                        SECONDAIRE_LEVELS.filter((lv) => sectionCount(school, lv) > 1).length > 0 && (
                          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                            {SECONDAIRE_LEVELS.filter((lv) => sectionCount(school, lv) > 1).map((lv) => (
                              <label key={lv} className="space-y-1 block">
                                <span className="text-[10px] font-bold text-amber-700">Toutes les {lv}</span>
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={school.tuitionByClass?.[lv] || ''}
                                  onChange={(e) => setMapValue('tuitionByClass', lv, Math.max(0, parseInt(e.target.value, 10) || 0))}
                                  placeholder="Tarif du niveau"
                                  className="w-full px-3 py-2 text-xs rounded-xl bg-amber-50/50 border border-amber-200 text-slate-900 font-bold font-mono focus:outline-none focus:ring-2 focus:ring-amber-500/20"
                                />
                              </label>
                            ))}
                          </div>
                        )}
                      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-2.5">
                        {classesOfCycle(school, cy).map((cls) => (
                          <label key={cls} className="space-y-1 block">
                            <span className="text-[11px] font-bold text-slate-700">{cls}</span>
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={school.tuitionByClass?.[cls] || ''}
                              onChange={(e) => setMapValue('tuitionByClass', cls, Math.max(0, parseInt(e.target.value, 10) || 0))}
                              placeholder="Ex: 250000"
                              className="w-full px-3 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 font-bold font-mono focus:outline-none focus:ring-2 focus:ring-emerald-500/20"
                            />
                          </label>
                        ))}
                      </div>
                    </div>
                  ))}
                  {activeCycles(school).length === 0 && <p className="text-xs text-slate-500">Activez au moins un cycle ci-dessus.</p>}
                </div>

                <div className="p-4 rounded-xl border border-slate-200 bg-white space-y-4">
                  <div>
                    <label className="text-xs font-bold text-slate-900 block">Échéancier des versements par classe (FCFA)</label>
                    <p className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                      Définissez le montant de chaque versement ({MAX_TRANCHES} au maximum). À l&apos;inscription, le versement suivant ne s&apos;ouvre que
                      lorsque le précédent est entièrement soldé. Un parent peut payer un versement en plusieurs fois : les sommes s&apos;additionnent.
                      Sans échéancier, aucun blocage n&apos;est appliqué.
                    </p>
                  </div>
                  {activeCycles(school).map((cy) => (
                    <div key={cy} className="space-y-2">
                      <p className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-700">{CYCLE_LABELS[cy]}</p>
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                        {classesOfCycle(school, cy).map((cls) => {
                          const plan = school.installmentPlanByClass?.[cls] || [];
                          const tuition = Number(school.tuitionByClass?.[cls] ?? 0);
                          const sum = plan.reduce((s, n) => s + (Number(n) || 0), 0);
                          const mismatch = plan.length > 0 && tuition > 0 && sum !== tuition;
                          return (
                            <div key={cls} className="rounded-xl border border-slate-200 bg-slate-50/60 p-2.5 space-y-2 min-w-0">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-bold text-slate-800 truncate">{cls}</span>
                                {plan.length > 0 && (
                                  <span className={`text-[10px] font-bold shrink-0 ${mismatch ? 'text-amber-700' : 'text-emerald-700'}`}>
                                    Total {sum.toLocaleString('fr-FR')} F{tuition > 0 ? ` / ${tuition.toLocaleString('fr-FR')} F` : ''}
                                  </span>
                                )}
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {plan.map((amt, i) => (
                                  <label key={i} className="flex items-center gap-1 bg-white border border-slate-200 rounded-lg pl-2 pr-1 py-1">
                                    <span className="text-[10px] font-bold text-slate-500">V{i + 1}</span>
                                    <input
                                      type="number"
                                      min="0"
                                      step="1"
                                      value={amt || ''}
                                      onChange={(e) => {
                                        const next = [...plan];
                                        next[i] = Math.max(0, parseInt(e.target.value, 10) || 0);
                                        setPlan(cls, next);
                                      }}
                                      className="w-20 sm:w-24 px-1.5 py-1 text-xs rounded-md bg-slate-50 border border-slate-200 font-mono font-bold text-slate-900 focus:outline-none focus:ring-1 focus:ring-emerald-500"
                                    />
                                    <button
                                      type="button"
                                      onClick={() => setPlan(cls, plan.filter((_, k) => k !== i))}
                                      className="text-rose-500 hover:text-rose-700 text-xs font-bold px-1"
                                      title="Retirer ce versement"
                                    >
                                      ×
                                    </button>
                                  </label>
                                ))}
                                {plan.length < MAX_TRANCHES && (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const remaining = tuition > 0 ? Math.max(0, tuition - sum) : 0;
                                      setPlan(cls, [...plan, remaining]);
                                    }}
                                    className="px-2.5 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-extrabold hover:bg-emerald-700"
                                  >
                                    + Versement
                                  </button>
                                )}
                              </div>
                              {mismatch && (
                                <p className="text-[10px] text-amber-700 font-semibold">La somme des versements diffère de la scolarité annuelle de cette classe.</p>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* TAB 5: DIRECTION & DOCUMENTS OFFICIELS */}
          {activeTab === 'direction' && (
            <div className="space-y-6 animate-fadeIn">
              <div className="pb-4 border-b border-slate-100">
                <h3 className="text-base font-bold text-slate-900 font-heading">
                  Direction & Documents Administratifs
                </h3>
                <p className="text-xs text-slate-400 mt-0.5">
                  Signataires officiels et mentions légales imprimées sur les reçus en espèces
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-5">
                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-amber-500" />
                    <span>Nom du Fondateur / Promoteur de l&apos;Établissement *</span>
                  </label>
                  <input
                    type="text"
                    value={school.founderName || ''}
                    onChange={(e) => handleInputChange('founderName', e.target.value)}
                    placeholder="Ex: LAWANI MOUSSA"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500 transition-all font-bold"
                  />
                  <p className="text-[10px] text-slate-500">
                    🏛️ <strong>Fondateur / Promoteur :</strong> Affiché au bas de la barre latérale et sur les registres officiels.
                  </p>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    <span>Nom du Directeur de l&apos;Établissement (Signataire) *</span>
                  </label>
                  <input
                    type="text"
                    value={school.directorName || school.studiesDirectorName || ''}
                    onChange={(e) => {
                      handleInputChange('directorName', e.target.value);
                      handleInputChange('studiesDirectorName', e.target.value);
                    }}
                    placeholder="Ex: LAWANI MOUHAMED (Direction Pédagogique)"
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-bold"
                  />
                  <p className="text-[10px] text-slate-500">
                    👨‍🏫 <strong>Directeur / Direction des Études :</strong> Signataire des bulletins scolaires et certificats de scolarité.
                  </p>
                </div>

                <DirectionContactsCard slug={school.slug || 'epc-manoi'} founderName={school.founderName} directorName={school.directorName || school.studiesDirectorName} />

                {/* Digital Stamp Upload avec Visuel d'Exemple Réaliste */}
                <div className="sm:col-span-2 p-4 sm:p-5 rounded-2xl bg-slate-50/70 border border-slate-200/60 flex flex-col sm:flex-row items-center gap-4">
                  <div className="shrink-0">
                    {stampPreview ? (
                      <div className="w-24 h-24 rounded-2xl bg-white border-2 border-emerald-500/40 flex items-center justify-center p-2 shadow-sm">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={stampPreview}
                          alt="Cachet officiel"
                          className="max-h-full max-w-full object-contain opacity-90"
                        />
                      </div>
                    ) : (
                      <div className="w-24 h-24 rounded-2xl border-2 border-dashed border-purple-300 bg-gradient-to-br from-purple-50 via-indigo-50/40 to-white flex flex-col items-center justify-center p-2 text-center shadow-xs">
                        <div className="w-12 h-12 rounded-full border-2 border-purple-400 border-dashed flex items-center justify-center mb-1">
                          <FileCheck className="w-6 h-6 text-purple-600" />
                        </div>
                        <span className="text-[7.5px] font-black text-purple-900 uppercase leading-tight font-heading">
                          Exemple Cachet
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="space-y-1.5 text-center sm:text-left flex-1">
                    <div className="flex items-center justify-between gap-1 flex-wrap">
                      <h4 className="text-xs font-bold text-slate-900 flex items-center gap-1.5 justify-center sm:justify-start">
                        <FileCheck className="w-3.5 h-3.5 text-purple-600" />
                        <span>Tampon & Cachet Officiel de l&apos;Établissement</span>
                      </h4>
                      <span className="text-[10px] font-bold text-purple-800 bg-purple-50 px-1.5 py-0.5 rounded border border-purple-200">
                        {stampPreview ? '✓ Cachet Actif' : 'Modèle Recommandé'}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500">
                      {stampPreview
                        ? '✓ Tampon scanné actif, incrusté automatiquement au bas de vos reçus et certificats.'
                        : 'Exemple recommandé : tampon circulaire scanné (encre bleue ou violette sur fond transparent PNG).'}
                    </p>
                    <div className="flex items-center justify-center sm:justify-start gap-2 pt-1 flex-wrap">
                      <label
                        htmlFor="stamp-upload"
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 cursor-pointer shadow-2xs transition-all"
                      >
                        <Upload className="w-3.5 h-3.5 text-slate-500" />
                        <span>{stampPreview ? 'Changer le cachet' : 'Importer un cachet scanné'}</span>
                      </label>
                      <input
                        id="stamp-upload"
                        type="file"
                        accept="image/*"
                        onChange={handleStampUpload}
                        className="hidden"
                      />
                      {stampPreview && (
                        <button
                          type="button"
                          onClick={handleStampErase}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-xs font-medium text-slate-500 hover:text-rose-600 hover:bg-rose-50 transition-colors cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Effacer</span>
                        </button>
                      )}
                    </div>
                  </div>
                </div>

                {/* Cachets du Directeur et du Fondateur pour les bulletins */}
                {([
                  { field: 'directorStampUrl' as const, label: 'Cachet du Directeur', id: 'stamp-director' },
                  { field: 'founderStampUrl' as const, label: 'Cachet du Fondateur', id: 'stamp-founder' },
                ]).map((s) => {
                  const url = (school as any)[s.field] as string | undefined;
                  return (
                    <div key={s.id} className="p-4 rounded-2xl bg-slate-50/70 border border-slate-200/60 flex items-center gap-3">
                      <div className="w-16 h-16 shrink-0 rounded-xl bg-white border border-slate-200 flex items-center justify-center p-1.5">
                        {url ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={url} alt={s.label} className="max-h-full max-w-full object-contain" />
                        ) : (
                          <FileCheck className="w-6 h-6 text-slate-300" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <h4 className="text-xs font-bold text-slate-900">{s.label}</h4>
                        <p className="text-[11px] text-slate-500">Imprimé sur les bulletins, sous la signature correspondante.</p>
                        <div className="flex items-center gap-2 pt-1.5">
                          <label htmlFor={s.id} className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 cursor-pointer">
                            <Upload className="w-3 h-3 text-slate-500" />
                            <span>{url ? 'Changer' : 'Importer'}</span>
                          </label>
                          <input id={s.id} type="file" accept="image/*" className="hidden" onChange={(e) => handleExtraStamp(s.field, s.label, e)} />
                          {url && (
                            <button type="button" onClick={() => eraseExtraStamp(s.field, s.label)} className="text-[11px] font-medium text-slate-500 hover:text-rose-600 cursor-pointer">
                              Effacer
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {/* Receipt Legal Notice */}
                <div className="space-y-1.5 sm:col-span-2">
                  <label className="text-xs font-bold text-slate-700">
                    Mention légale au bas des reçus de paiement en espèces
                  </label>
                  <textarea
                    rows={2}
                    value={school.receiptFooterNote || ''}
                    onChange={(e) => handleInputChange('receiptFooterNote', e.target.value)}
                    placeholder="Ex: Tout versement en caisse donne droit à un reçu numéroté immédiat. Aucun remboursement après encaissement."
                    className="w-full px-3.5 py-2.5 text-xs rounded-xl bg-slate-50 border border-slate-200 text-slate-900 focus:bg-white focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all font-sans"
                  />
                  <p className="text-[10px] text-slate-400">
                    Ce texte s&apos;imprime automatiquement sur chaque reçu remis aux parents lors des règlements en espèces.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* TAB 6: ABONNEMENT, REMISE À ZÉRO & SUPPRESSION DU COMPTE */}
          {activeTab === 'subscription' && (
            <div className="space-y-6 animate-fadeIn">
              <div className="pb-4 border-b border-slate-100 flex items-center justify-between">
                <div>
                  <h3 className="text-base font-bold text-slate-900 font-heading flex items-center gap-2">
                    <ShieldAlert className="w-5 h-5 text-emerald-600" />
                    <span>Abonnement SaaS & Gestion Sécurisée du Compte</span>
                  </h3>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Formule d&apos;abonnement, réinitialisation complète des effectifs ou suppression définitive du compte école
                  </p>
                </div>
                <span className={`px-2.5 py-1 rounded-full text-xs font-bold border ${realSubInfo?.isExpired ? 'bg-red-100 text-red-800 border-red-300' : 'bg-emerald-100 text-emerald-800 border-emerald-300'}`}>
                  {realSubInfo?.isExpired ? 'Abonnement Expiré ✕' : 'Abonnement Actif ✓'}
                </span>
              </div>

              {/* Action Feedback Toast */}
              {actionFeedback && (
                <div className="fixed bottom-4 right-4 left-4 sm:left-auto sm:max-w-sm z-[100] shadow-2xl p-4 rounded-2xl bg-emerald-50 border border-emerald-300 text-emerald-900 flex items-center justify-between text-xs font-semibold animate-in fade-in">
                  <div className="flex items-center gap-2.5">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                    <span>{actionFeedback}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setActionFeedback(null)}
                    className="text-emerald-800 hover:text-emerald-950 font-bold ml-3"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* 1. Formules d'Abonnement Disponibles & Dates de Validité */}
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-1 border-b border-slate-200">
                  <div>
                    <h4 className="text-xs font-extrabold uppercase tracking-wider text-slate-700 font-heading">
                      1. Formule d&apos;Abonnement & Dates de Validité
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Gérez la formule active de votre établissement et consultez les dates de votre souscription.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-[10px] font-bold text-slate-500">Souscrit le :</span>
                    <span className="font-mono text-[11px] font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
                      {formatDate(school.subscriptionStartDate || school.createdAt || '2026-09-01')}
                    </span>
                    <span className="text-[10px] font-bold text-slate-500">Échéance :</span>
                    <span className={`font-mono text-[11px] font-bold px-2 py-0.5 rounded border ${realSubInfo?.isExpired ? 'text-red-800 bg-red-50 border-red-200' : 'text-emerald-800 bg-emerald-50 border-emerald-200'}`}>
                      {realSubInfo
                        ? formatDate(realSubInfo.endDate)
                        : formatDate(school.subscriptionEndDate || (school.subscriptionPlan === 'mensuel' ? '2026-10-01' : school.subscriptionPlan === 'triennal' ? '2029-06-30' : '2027-06-30'))}
                      {realSubInfo?.isExpired ? ' (expiré)' : ''}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  {/* Mensuel */}
                  {(() => {
                    const isCurrent = school.subscriptionPlan === 'mensuel';
                    return (
                      <div className={`p-4 rounded-2xl border transition-all shadow-xs flex flex-col justify-between relative ${
                        isCurrent
                          ? 'border-2 border-emerald-600 bg-emerald-50/30 shadow-md'
                          : 'border-slate-200 bg-white hover:border-emerald-300'
                      }`}>
                        {isCurrent && (
                          <div className="absolute -top-3 right-3 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-600 text-white shadow-xs">
                            En Cours Actif
                          </div>
                        )}
                        <div>
                          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Formule Mensuelle</span>
                          <h5 className="text-sm font-extrabold text-slate-900 font-heading mt-1">Abonnement 1 Mois</h5>
                          <div className="mt-2 text-xl font-extrabold text-slate-900 font-heading">
                            30 000 <span className="text-xs font-normal text-slate-500">FCFA / mois</span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-1">Idéal pour les paiements mois par mois sans engagement.</p>
                        </div>

                        <div className="pt-3 mt-3 border-t border-slate-100">
                          {isCurrent ? (
                            <span className="text-xs font-bold text-emerald-700 flex items-center gap-1">
                              <Check className="w-3.5 h-3.5" />
                              <span>Formule Active</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleSwitchSubscriptionPlan('mensuel')}
                              className="w-full py-2 px-3 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-emerald-50 hover:text-emerald-800 transition-colors cursor-pointer text-center"
                            >
                              Activer cette formule
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Annuel (Recommandé) */}
                  {(() => {
                    const isCurrent = !school.subscriptionPlan || school.subscriptionPlan === 'annuel';
                    return (
                      <div className={`p-4 rounded-2xl border-2 transition-all shadow-md relative flex flex-col justify-between ${
                        isCurrent
                          ? 'border-emerald-600 bg-emerald-50/30'
                          : 'border-slate-200 bg-white hover:border-emerald-300'
                      }`}>
                        {isCurrent && (
                          <div className="absolute -top-3 right-3 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-600 text-white shadow-xs">
                            En Cours Actif
                          </div>
                        )}
                        <div>
                          <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 block">Formule Annuelle (Recommandée)</span>
                          <h5 className="text-sm font-extrabold text-slate-900 font-heading mt-1">Année Scolaire {school.academicYear || currentAcademicYear()}</h5>
                          <div className="mt-2 text-xl font-extrabold text-emerald-800 font-heading">
                            250 000 <span className="text-xs font-normal text-slate-600">FCFA / an</span>
                          </div>
                          <p className="text-[11px] text-slate-600 mt-1">Accès complet illimité pour tous les membres et parents.</p>
                        </div>

                        <div className="pt-3 mt-3 border-t border-slate-100">
                          {isCurrent ? (
                            <span className="text-xs font-bold text-emerald-700 flex items-center gap-1">
                              <Check className="w-3.5 h-3.5" />
                              <span>Formule Active</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleSwitchSubscriptionPlan('annuel')}
                              className="w-full py-2 px-3 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 transition-colors cursor-pointer text-center shadow-xs"
                            >
                              Activer cette formule
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  {/* Triennal 3 Ans */}
                  {(() => {
                    const isCurrent = school.subscriptionPlan === 'triennal';
                    return (
                      <div className={`p-4 rounded-2xl border transition-all shadow-xs flex flex-col justify-between relative ${
                        isCurrent
                          ? 'border-2 border-emerald-600 bg-emerald-50/30 shadow-md'
                          : 'border-amber-300 bg-amber-50/20 hover:border-amber-400'
                      }`}>
                        {isCurrent && (
                          <div className="absolute -top-3 right-3 px-2.5 py-0.5 rounded-full text-[10px] font-extrabold bg-emerald-600 text-white shadow-xs">
                            En Cours Actif
                          </div>
                        )}
                        <div>
                          <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 block">Formule Triennale (3 Ans)</span>
                          <h5 className="text-sm font-extrabold text-slate-900 font-heading mt-1">Pack 3 Années Scolaires</h5>
                          <div className="mt-2 text-xl font-extrabold text-amber-900 font-heading">
                            750 000 <span className="text-xs font-normal text-slate-600">FCFA</span>
                          </div>
                          <p className="text-[11px] text-slate-600 mt-1">Sérénité totale sur 3 années sans interruption de service.</p>
                        </div>

                        <div className="pt-3 mt-3 border-t border-slate-100">
                          {isCurrent ? (
                            <span className="text-xs font-bold text-emerald-700 flex items-center gap-1">
                              <Check className="w-3.5 h-3.5" />
                              <span>Formule Active</span>
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleSwitchSubscriptionPlan('triennal')}
                              className="w-full py-2 px-3 rounded-xl text-xs font-bold text-slate-800 bg-amber-100 hover:bg-amber-200 transition-colors cursor-pointer text-center"
                            >
                              Activer cette formule
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* 2. Réinitialisation Complète des Données (Remise à Zéro) */}
              <div className="p-5 rounded-2xl bg-slate-50 border border-slate-200 space-y-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center shrink-0">
                    <RefreshCw className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 font-heading">
                      2. Réinitialisation de Toutes les Données Scolaires à Zéro
                    </h4>
                    <p className="text-xs text-slate-500">
                      Purger les élèves inscrits, les reçus de scolarité, les notes et les salaires pour démarrer une nouvelle année scolaire ou un nouveau cycle d&apos;abonnement. L&apos;établissement et son compte restent conservés.
                    </p>
                  </div>
                </div>

                <div className="pt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setIsResetModalOpen(true)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold text-amber-900 bg-amber-100 hover:bg-amber-200 border border-amber-300 transition-all cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>Réinitialiser les données</span>
                  </button>
                </div>
              </div>

              {/* 3. Zone de Danger : Suppression Définitive du Compte */}
              <div className="p-5 rounded-2xl bg-rose-50/70 border-2 border-rose-300 space-y-3">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0 shadow-md">
                    <Trash2 className="w-5 h-5" />
                  </div>
                  <div>
                    <h4 className="text-xs sm:text-sm font-extrabold text-rose-950 font-heading flex items-center gap-2">
                      <span>3. Zone de Danger : Suppression Définitive du Compte Établissement</span>
                      <span className="px-2 py-0.5 rounded text-[10px] font-black bg-rose-600 text-white">Sécurité Email</span>
                    </h4>
                    <p className="text-xs text-rose-900/90 leading-relaxed mt-0.5">
                      La suppression du compte efface l&apos;intégralité des données. Pour protéger l&apos;école, un <strong>code d&apos;autorisation de sécurité à 6 chiffres</strong> sera expédié par email à l&apos;adresse officielle de l&apos;administrateur ({school.email || 'direction@epc-manoi.ci'}) pour valider cette action.
                    </p>
                  </div>
                </div>

                <div className="pt-2 flex justify-end">
                  <button
                    type="button"
                    onClick={handleInitiateDelete}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold text-white bg-rose-600 hover:bg-rose-700 transition-all cursor-pointer"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Supprimer le compte</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>

        {activeTab === 'training' && <TrainingTab />}

        {/* Action Buttons Footer (Masqué sur les onglets Abonnement et Formation) */}
        {activeTab !== 'subscription' && activeTab !== 'training' && (
          <div className="p-4 sm:px-6 bg-slate-50/70 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="text-xs text-slate-500 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-emerald-500" />
              <span>
                Données de l&apos;établissement • Année <strong>{school.academicYear}</strong>
              </span>
            </div>

            <div className="flex items-center gap-2.5 w-full sm:w-auto">
              <button
                type="button"
                onClick={() => {
                  setSchoolRaw(initialSchool);
                  dirtyRef.current = false;
                  setIsSaved(false);
                }}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 transition-all shadow-2xs cursor-pointer"
              >
                <RotateCcw className="w-3.5 h-3.5 text-slate-400" />
                <span>Annuler</span>
              </button>

              <button
                type="submit"
                disabled={isSubmitting}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 shadow-sm shadow-emerald-600/30 transition-all transform hover:-translate-y-0.5 disabled:opacity-50 cursor-pointer"
              >
                <Save className="w-4 h-4" />
                <span>
                  {isSubmitting ? 'Enregistrement...' : 'Enregistrer les modifications'}
                </span>
              </button>
            </div>
          </div>
        )}
      </form>

      {/* ═══════════════ MODALE SÉCURITÉ 1 : RÉINITIALISATION DES DONNÉES & INTERFACES ═══════════════ */}
      {isResetModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-xl w-full p-6 sm:p-7 space-y-5 shadow-2xl border border-slate-200 animate-in fade-in zoom-in-95 max-h-[92vh] overflow-y-auto">
            {/* Entête Modale */}
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-2.5 text-amber-600">
                <AlertTriangle className="w-5 h-5" />
                <h3 className="font-extrabold text-sm sm:text-base text-slate-900 font-heading">
                  Réinitialisation : Modules & Interfaces
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsResetModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer rounded-lg hover:bg-slate-100 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-slate-600 leading-relaxed">
              Sélectionnez les <strong>modules métier</strong> ou les <strong>interfaces</strong> que vous souhaitez remettre à zéro pour l&apos;établissement <strong>{school.name}</strong> :
            </p>

            {/* Sélecteur des 2 Parties : Modules vs Interfaces */}
            <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100/80 rounded-2xl border border-slate-200/80">
              <button
                type="button"
                onClick={() => setResetModalTab('modules')}
                className={`py-2 px-3 rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-2 cursor-pointer ${
                  resetModalTab === 'modules'
                    ? 'bg-white text-slate-900 shadow-xs border border-slate-200/90'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>📦 1. Modules Métier</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-200">
                  {
                    [
                      resetScopes.students,
                      resetScopes.invoices,
                      resetScopes.salaries,
                      resetScopes.grades,
                      resetScopes.attendance,
                      resetScopes.documents,
                      resetScopes.specialDiscounts,
                      resetScopes.messages,
                      resetScopes.staff,
                    ].filter(Boolean).length
                  }
                  /9
                </span>
              </button>

              <button
                type="button"
                onClick={() => setResetModalTab('interfaces')}
                className={`py-2 px-3 rounded-xl text-xs font-extrabold transition-all flex items-center justify-center gap-2 cursor-pointer ${
                  resetModalTab === 'interfaces'
                    ? 'bg-white text-slate-900 shadow-xs border border-slate-200/90'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <span>👥 2. Interfaces Collaborateurs</span>
                <span className="px-1.5 py-0.5 rounded-full text-[10px] font-bold bg-blue-100 text-blue-900 border border-blue-200">
                  {
                    [
                      resetScopes.secretaireInterface,
                      resetScopes.comptableInterface,
                      resetScopes.enseignantInterface,
                      resetScopes.parentInterface,
                    ].filter(Boolean).length
                  }
                  /4
                </span>
              </button>
            </div>

            {/* CONTENU PARTIE 1 : MODULES MÉTIER */}
            {resetModalTab === 'modules' && (
              <div className="space-y-3 animate-in fade-in">
                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs font-bold text-slate-800">
                    Sélection des modules métier à supprimer :
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setResetScopes((prev) => ({
                          ...prev,
                          students: true,
                          invoices: true,
                          salaries: true,
                          grades: true,
                          attendance: true,
                          documents: true,
                          specialDiscounts: true,
                          messages: true,
                          staff: true,
                        }))
                      }
                      className="text-[11px] font-bold text-emerald-700 hover:text-emerald-800 underline cursor-pointer"
                    >
                      Tout cocher
                    </button>
                    <span className="text-slate-300">•</span>
                    <button
                      type="button"
                      onClick={() =>
                        setResetScopes((prev) => ({
                          ...prev,
                          students: false,
                          invoices: false,
                          salaries: false,
                          grades: false,
                          attendance: false,
                          documents: false,
                          specialDiscounts: false,
                          messages: false,
                          staff: false,
                        }))
                      }
                      className="text-[11px] font-bold text-slate-500 hover:text-slate-700 underline cursor-pointer"
                    >
                      Tout décocher
                    </button>
                  </div>
                </div>

                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {[
                    {
                      key: 'students',
                      label: '🎓 Inscriptions & Registre des Élèves',
                      desc: 'Fiches complètes des élèves, matricules et dossiers d’admissions',
                    },
                    {
                      key: 'invoices',
                      label: '💰 Scolarité, Caisse & Règlements FCFA',
                      desc: 'Reçus, encaissements, journal de caisse et dépenses de l’école',
                    },
                    {
                      key: 'salaries',
                      label: '💼 Salaires & Paie du Personnel',
                      desc: 'Bulletins de paie du personnel, primes, acomptes et cotisations',
                    },
                    {
                      key: 'personnel',
                      label: '🏫 Registre du Personnel (Enseignants)',
                      desc: 'Fiches enseignants, pièces et statuts saisis sur la page Personnel',
                    },
                    {
                      key: 'grades',
                      label: '📊 Notes, Évaluations & Bulletins',
                      desc: 'Saisie de notes, moyennes, rangs et validation des bulletins trimestriels',
                    },
                    {
                      key: 'attendance',
                      label: '📋 Présences & Assiduité Quotidienne',
                      desc: 'Registre journalier des présences, retards et absences justifiées',
                    },
                    {
                      key: 'documents',
                      label: '📁 Documents & Fiches Scolaires',
                      desc: 'Extraits de naissance, certificats de scolarité et fiches archivées',
                    },
                    {
                      key: 'specialDiscounts',
                      label: '🏷️ Réductions Spéciales',
                      desc: 'Exonérations, bourses et remises accordées aux familles',
                    },
                    {
                      key: 'messages',
                      label: '💬 Messages WhatsApp & Diffusion',
                      desc: 'Historique des campagnes d’alertes WhatsApp et notifications parents',
                    },
                    {
                      key: 'staff',
                      label: '👥 Personnel Ajouté (Conserve Fondateur & Directeur)',
                      desc: 'Supprime les accès temporaires créés. Fondateur et Directeur restent permanents.',
                    },
                  ].map((item) => {
                    const isChecked = !!(resetScopes as any)[item.key];
                    return (
                      <label
                        key={item.key}
                        className={`flex items-start gap-2.5 p-2.5 rounded-xl border transition-all cursor-pointer ${
                          isChecked
                            ? 'bg-amber-50/70 border-amber-300 text-slate-900'
                            : 'bg-slate-50 border-slate-200/80 text-slate-400 opacity-60'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() =>
                            setResetScopes((prev) => ({
                              ...prev,
                              [item.key]: !prev[item.key as keyof ResetScopeOptions],
                            }))
                          }
                          className="mt-0.5 rounded text-amber-600 focus:ring-amber-500 w-4 h-4 cursor-pointer"
                        />
                        <div className="min-w-0">
                          <span className="text-xs font-bold text-slate-900 block truncate">
                            {item.label}
                          </span>
                          <span className="text-[11px] text-slate-500 block leading-tight mt-0.5">
                            {item.desc}
                          </span>
                        </div>
                      </label>
                    );
                  })}
                </div>

                <div className="pt-2 flex items-center justify-between gap-3">
                  <span className="text-[11px] text-slate-500 font-medium">
                    Action dédiée sur la partie modules
                  </span>
                  <button
                    type="button"
                    onClick={() => handleConfirmReset('modules')}
                    className="py-2 px-4 rounded-xl text-xs font-extrabold text-white bg-amber-600 hover:bg-amber-700 transition-all shadow-sm shadow-amber-600/30 cursor-pointer"
                  >
                    Supprimer les modules sélectionnés
                  </button>
                </div>
              </div>
            )}

            {/* CONTENU PARTIE 2 : INTERFACES DES MEMBRES & COLLABORATEURS (HORS DIRECTION) */}
            {resetModalTab === 'interfaces' && (
              <div className="space-y-3 animate-in fade-in">
                {/* Bandeau de protection permanente de la direction */}
                <div className="p-3 rounded-xl bg-slate-900 text-white flex items-start gap-2.5 text-xs shadow-xs">
                  <ShieldAlert className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-bold text-white">Protection permanente des interfaces de Direction</p>
                    <p className="text-[11px] text-slate-300">
                      Les interfaces du <strong>Directeur des Études</strong> et du <strong>Fondateur</strong> ne sont jamais réinitialisées. Seuls les espaces des collaborateurs ci-dessous peuvent être remis à zéro.
                    </p>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-1">
                  <span className="text-xs font-bold text-slate-800">
                    Sélection des interfaces membres à réinitialiser :
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setResetScopes((prev) => ({
                          ...prev,
                          secretaireInterface: true,
                          comptableInterface: true,
                          enseignantInterface: true,
                          parentInterface: true,
                        }))
                      }
                      className="text-[11px] font-bold text-blue-700 hover:text-blue-800 underline cursor-pointer"
                    >
                      Tout cocher
                    </button>
                    <span className="text-slate-300">•</span>
                    <button
                      type="button"
                      onClick={() =>
                        setResetScopes((prev) => ({
                          ...prev,
                          secretaireInterface: false,
                          comptableInterface: false,
                          enseignantInterface: false,
                          parentInterface: false,
                        }))
                      }
                      className="text-[11px] font-bold text-slate-500 hover:text-slate-700 underline cursor-pointer"
                    >
                      Tout décocher
                    </button>
                  </div>
                </div>

                <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                  {[
                    {
                      key: 'secretaireInterface',
                      label: '👩‍💼 Interface Secrétaire (Espace Secrétariat)',
                      desc: 'Supprime les admissions, dossiers d’inscription, fiches d’élèves et registres de la secrétaire.',
                    },
                    {
                      key: 'comptableInterface',
                      label: '💼 Interface Comptable (Espace Caisse & Comptabilité)',
                      desc: 'Supprime le journal de caisse, les encaissements de scolarité enregistrés, reçus et dépenses du comptable.',
                    },
                    {
                      key: 'enseignantInterface',
                      label: '👨‍🏫 Interface Enseignants (Espace Professeurs)',
                      desc: 'Supprime les saisies de notes par classe, évaluations trimestrielles et registres de présences des enseignants.',
                    },
                    {
                      key: 'parentInterface',
                      label: '👨‍👩‍👧 Interface Espace Parents (Suivi Familles)',
                      desc: 'Supprime les bulletins numériques partagés, alertes WhatsApp et notifications envoyées aux parents.',
                    },
                  ].map((item) => {
                    const isChecked = !!(resetScopes as any)[item.key];
                    return (
                      <label
                        key={item.key}
                        className={`flex items-start gap-2.5 p-2.5 rounded-xl border transition-all cursor-pointer ${
                          isChecked
                            ? 'bg-blue-50/70 border-blue-300 text-slate-900'
                            : 'bg-slate-50 border-slate-200/80 text-slate-400 opacity-60'
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() =>
                            setResetScopes((prev) => ({
                              ...prev,
                              [item.key]: !prev[item.key as keyof ResetScopeOptions],
                            }))
                          }
                          className="mt-0.5 rounded text-blue-600 focus:ring-blue-500 w-4 h-4 cursor-pointer"
                        />
                        <div className="min-w-0">
                          <span className="text-xs font-bold text-slate-900 block truncate">
                            {item.label}
                          </span>
                          <span className="text-[11px] text-slate-500 block leading-tight mt-0.5">
                            {item.desc}
                          </span>
                        </div>
                      </label>
                    );
                  })}
                </div>

                <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setResetScopes((prev) => ({
                        ...prev,
                        secretaireInterface: true,
                        comptableInterface: true,
                        enseignantInterface: true,
                        parentInterface: true,
                      }));
                      handleConfirmReset('interfaces');
                    }}
                    className="w-full sm:w-auto py-2 px-3.5 rounded-xl text-xs font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 border border-slate-300 transition-all cursor-pointer"
                  >
                    Supprimer TOUTES les interfaces membres
                  </button>

                  <button
                    type="button"
                    onClick={() => handleConfirmReset('interfaces')}
                    className="w-full sm:w-auto py-2 px-4 rounded-xl text-xs font-extrabold text-white bg-blue-600 hover:bg-blue-700 transition-all shadow-sm shadow-blue-600/30 cursor-pointer"
                  >
                    Supprimer les interfaces sélectionnées
                  </button>
                </div>
              </div>
            )}

            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
              ⚡ <strong>Prise d&apos;effet immédiate</strong> : les éléments supprimés seront remis à zéro instantanément sur toutes les interfaces ouvertes.
            </div>

            {/* Pied de Modale Général */}
            <div className="flex items-center gap-3 pt-2 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setIsResetModalOpen(false)}
                className="py-2.5 px-4 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-all cursor-pointer"
              >
                Annuler
              </button>

              <button
                type="button"
                onClick={() => handleConfirmReset('all')}
                className="flex-1 py-2.5 px-4 rounded-xl text-xs font-extrabold text-white bg-rose-600 hover:bg-rose-700 transition-all shadow-md shadow-rose-600/30 cursor-pointer"
              >
                Tout réinitialiser (Modules + Interfaces)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ═══════════════ MODALE SÉCURITÉ 2 : SUPPRESSION DÉFINITIVE DU COMPTE PAR EMAIL ═══════════════ */}
      {isDeleteModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-sm w-full p-4 space-y-3 shadow-2xl border-2 border-rose-500 animate-in fade-in zoom-in-95">
            <div className="flex items-center justify-between pb-3 border-b border-rose-100">
              <div className="flex items-center gap-2.5 text-rose-600">
                <ShieldAlert className="w-6 h-6" />
                <h3 className="font-extrabold text-base text-rose-950 font-heading">
                  Confirmation de Suppression par Email
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsDeleteModalOpen(false)}
                className="text-slate-400 hover:text-slate-700 p-1 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-[11px] text-rose-950 leading-relaxed">
              <p className="font-bold flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-rose-600" />
                <span>Code envoyé à {deleteMaskedEmail || 'l’adresse de l’école'}</span>
              </p>
              <p className="mt-1 text-rose-800">Valable 15 minutes. Il valide la suppression définitive de <strong>{school.name}</strong>.</p>
            </div>

            <div className="space-y-2">
              <label className="text-[11px] font-bold text-slate-700 block text-center">Code de confirmation à 6 chiffres</label>
              <OtpInput value={enteredDeleteEmailCode} onChange={(v) => { setEnteredDeleteEmailCode(v); setDeleteError(''); }} autoFocus hasError={!!deleteError} />
              {deleteError && <p className="text-[11px] font-bold text-rose-600 text-center">{deleteError}</p>}
            </div>

            <div className="flex items-center gap-3 pt-3">
              <button
                type="button"
                onClick={() => setIsDeleteModalOpen(false)}
                className="flex-1 py-2.5 rounded-xl text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 transition-all cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={enteredDeleteEmailCode.length !== 6 || deleteBusy}
                onClick={handleConfirmDelete}
                className="flex-1 py-2.5 rounded-xl text-xs font-black text-white bg-rose-600 hover:bg-rose-700 disabled:opacity-40 disabled:cursor-not-allowed shadow-md shadow-rose-600/30 transition-all cursor-pointer"
              >
                Confirmer la suppression
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
