'use client';
import { ParentContact } from '@/components/ui/parent-contact';
import { currentAcademicYear } from '@/lib/data/school-calendar';

import { schoolPhonesText } from '@/lib/data/school-phones';
import React, { useState, useMemo, useEffect, useRef } from 'react';
import Link from 'next/link';
import { Student, School } from '@/lib/data/types';
import { defaultSchool, availableClasses } from '@/lib/data/mock-data';
import { getLiveSchool, getLiveStudents, DATA_UPDATED_EVENT } from '@/lib/data/live-store';
import {
  MessageSquare,
  Send,
  Search,
  Filter,
  CheckCircle2,
  Clock,
  AlertCircle,
  Phone,
  Share2,
  Users,
  Smartphone,
  Mail,
  PlusCircle,
  X,
  FileText,
  Calendar,
  Building2,
  CheckCheck,
  RotateCcw,
  Sparkles,
  Layers,
  GraduationCap,
  UserCheck,
  ExternalLink,
  ChevronRight,
  Check,
} from 'lucide-react';
import { GenderBadge } from '@/components/ui/badge';
import { formatDate, formatFCFA } from '@/lib/utils/formatters';
import { addAnnouncement, deleteAnnouncement } from '@/lib/data/announcements';
import { BulletinSheet, primaryBulletinFor } from '@/components/grades/primary-notes-view';
import { cycleOfGrade } from '@/lib/data/school-structure';

interface CommunicationViewProps {
  initialStudents: Student[];
  school: School;
  schoolSlug: string;
}

interface ParentMessage {
  id: string;
  parentName: string;
  studentName: string;
  studentGrade: string;
  parentPhone: string;
  subject: string;
  message: string;
  category: 'absence' | 'finance' | 'document' | 'info';
  timestamp: string;
  status: 'new' | 'in_progress' | 'resolved';
  directorReply?: string;
  directorReplyAt?: string;
  /** Masqué dans l'espace du parent (supprimé par la Direction) ; le parent ne peut jamais supprimer lui-même. */
  hideParent?: boolean;
  /** Masqué chez la Direction (conserve la trace côté parent). */
  hideDirection?: boolean;
}

interface BroadcastRecord {
  annId?: string;
  id: string;
  date: string;
  targetType: string;
  targetLabel: string;
  recipientCount: number;
  channel: 'whatsapp' | 'sms' | 'app';
  subject: string;
  body: string;
}

const INITIAL_PARENT_MESSAGES: ParentMessage[] = [];

const INITIAL_BROADCASTS: BroadcastRecord[] = [];

const PARENT_MESSAGES_KEY = 'schoolflow_parent_messages_v1';
const BROADCAST_RECORDS_KEY = 'schoolflow_broadcast_records_v1';

export function CommunicationView({
  initialStudents,
  school,
  schoolSlug,
}: CommunicationViewProps) {
  const [currentSchool, setCurrentSchool] = useState<School>(school || defaultSchool);
  const [students, setStudents] = useState<Student[]>(() => getLiveStudents(initialStudents, schoolSlug));

  // L'école pilote (epc-manoi) garde les clés historiques non suffixées (données réelles déjà
  // stockées ainsi) ; toute autre école reçoit une clé dédiée. Le repli précédent vers la clé
  // globale non suffixée dès que la clé propre à l'école était vide faisait qu'une école neuve
  // voyait les messages parents réels (et réponses de Direction) d'une autre école sur le même
  // navigateur — et chaque écriture polluait ensuite cette même clé partagée pour tout le monde.
  const isPilotSchool = !schoolSlug || schoolSlug === 'epc-manoi';
  const scopedMessagesKey = isPilotSchool ? PARENT_MESSAGES_KEY : `${PARENT_MESSAGES_KEY}_${schoolSlug}`;
  const scopedBroadcastKey = isPilotSchool ? BROADCAST_RECORDS_KEY : `${BROADCAST_RECORDS_KEY}_${schoolSlug}`;

  const sanitizeMessages = (list: ParentMessage[]): ParentMessage[] => {
    return (list || []).filter(
      (m) =>
        m &&
        !m.parentName?.includes('Mme Touré (Mère de Cheick)') &&
        !m.parentName?.includes('M. Koffi (Père de Marie)') &&
        !m.parentName?.includes('Mme Bamba (Mère de Seydou)') &&
        !m.parentName?.includes('M. Diabaté (Père d’Awa)') &&
        !m.parentName?.includes('Mme Koné (Mère de Jean)')
    );
  };

  const sanitizeBroadcasts = (list: BroadcastRecord[]): BroadcastRecord[] => {
    return (list || []).filter(
      (b) =>
        b &&
        !b.subject?.includes('Rentrée Scolaire 2026-2027') &&
        !b.subject?.includes('Fermeture Exceptionnelle') &&
        !b.subject?.includes('Réunion Parents-Professeurs')
    );
  };

  const [messages, setMessages] = useState<ParentMessage[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem(scopedMessagesKey);
        if (saved) {
          const parsed = JSON.parse(saved);
          return sanitizeMessages(parsed);
        }
      } catch (e) {}
    }
    return [];
  });

  const [broadcasts, setBroadcasts] = useState<BroadcastRecord[]>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem(scopedBroadcastKey);
        if (saved) {
          const parsed = JSON.parse(saved);
          return sanitizeBroadcasts(parsed);
        }
      } catch (e) {}
    }
    return [];
  });

  useEffect(() => {
    setCurrentSchool(getLiveSchool(schoolSlug, school || defaultSchool));
    const liveStus = getLiveStudents(initialStudents, schoolSlug);
    setStudents(liveStus);

    const handleUpdate = () => {
      setCurrentSchool(getLiveSchool(schoolSlug, school || defaultSchool));
      const upStus = getLiveStudents(initialStudents, schoolSlug);
      setStudents(upStus);
      if (typeof window !== 'undefined') {
        try {
          const savedMsgs = localStorage.getItem(scopedMessagesKey);
          if (savedMsgs) {
            const parsed = JSON.parse(savedMsgs);
            const cleaned = sanitizeMessages(parsed);
            if (cleaned.length !== parsed.length) {
              localStorage.setItem(scopedMessagesKey, JSON.stringify(cleaned));
            }
            setMessages(cleaned);
          } else {
            setMessages([]);
          }

          const savedBcs = localStorage.getItem(scopedBroadcastKey);
          if (savedBcs) {
            const parsedB = JSON.parse(savedBcs);
            const cleanedB = sanitizeBroadcasts(parsedB);
            if (cleanedB.length !== parsedB.length) {
              localStorage.setItem(scopedBroadcastKey, JSON.stringify(cleanedB));
            }
            setBroadcasts(cleanedB);
          } else {
            setBroadcasts([]);
          }
        } catch (e) {}
      }
    };
    handleUpdate();
    window.addEventListener(DATA_UPDATED_EVENT, handleUpdate);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, handleUpdate);
  }, [schoolSlug, school, initialStudents]);

  // Tirer les messages envoyés par les parents depuis le cloud : sans ça, un message envoyé
  // depuis le téléphone d'un parent n'atteignait jamais l'écran de la Direction sur un autre
  // appareil (le stockage précédent était strictement local au navigateur de l'expéditeur).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const pull = () => {
      fetch(`/api/sync?slug=${encodeURIComponent(schoolSlug)}&t=${Date.now()}`)
        .then((res) => res.json())
        .then((result) => {
          const cloudAll: ParentMessage[] = result?.data?.parentMessages;
          if (!Array.isArray(cloudAll)) return;
          const cleaned = sanitizeMessages(cloudAll);
          setMessages((prevLocal) => {
            // Le cloud est la source de vérité pour tout message déjà synchronisé (statut ou
            // réponse mis à jour par la Direction sur un autre appareil) : il doit l'emporter.
            // Seuls les messages purement locaux (envoyés par ce navigateur mais pas encore
            // remontés au cloud) doivent être conservés depuis prevLocal.
            const merged = new Map<string, ParentMessage>();
            prevLocal.forEach((m) => merged.set(m.id, m));
            cleaned.forEach((m) => merged.set(m.id, m));
            const list = Array.from(merged.values());
            try {
              localStorage.setItem(scopedMessagesKey, JSON.stringify(list));
            } catch (e) {}
            return list;
          });
        })
        .catch(() => {});
    };
    pull();
    const interval = setInterval(pull, 60000);
    return () => clearInterval(interval);
  }, [schoolSlug]);

  const [activeTab, setActiveTab] = useState<'inbox' | 'compose' | 'history' | 'parents_directory'>('inbox');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | 'absence' | 'finance' | 'document' | 'info'>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'new' | 'in_progress' | 'resolved'>('all');

  // Répertoire des parents & consultation des bulletins par l'Admin
  const [parentSearchQuery, setParentSearchQuery] = useState('');
  const [selectedParentChild, setSelectedParentChild] = useState<Student | null>(null);
  const [selectedParentTerm, setSelectedParentTerm] = useState<'Trimestre 1' | 'Trimestre 2' | 'Trimestre 3'>('Trimestre 1');

  // Formulaire d'envoi de message
  const [composeRecipientType, setComposeRecipientType] = useState<'all' | 'cycle' | 'class' | 'individual'>('all');
  const [composeTargetCycle, setComposeTargetCycle] = useState<'maternelle' | 'primaire' | 'college' | 'lycee'>('college');
  const [composeTargetClass, setComposeTargetClass] = useState('6ème');
  const [composeStudentSearch, setComposeStudentSearch] = useState('');
  const [selectedStudent, setSelectedStudent] = useState<Student | null>(null);

  const [composeChannel, setComposeChannel] = useState<'whatsapp' | 'sms' | 'app'>('app');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  // Modale de confirmation et de diffusion WhatsApp
  const [showBroadcastModal, setShowBroadcastModal] = useState(false);
  const [broadcastProgress, setBroadcastProgress] = useState<number>(0);
  const [isBroadcasting, setIsBroadcasting] = useState(false);
  // WhatsApp "click-to-chat" n'ouvre qu'UNE conversation à la fois : on ne peut pas envoyer
  // réellement à tout un groupe en un clic. sentPhones suit qui a VRAIMENT été contacté
  // (fenêtre WhatsApp ouverte pour ce numéro) pendant cette session de diffusion.
  const [sentPhones, setSentPhones] = useState<Set<string>>(new Set());

  const composeFormRef = useRef<HTMLDivElement>(null);

  // Modèles types de messages pré-remplis
  const templates = [
    {
      title: 'Rappel Échéance Scolarité',
      subject: 'Rappel de versement — 2ème Tranche de Scolarité',
      body: 'Chers Parents d\'élèves, nous vous rappelons que l\'échéance pour le règlement de la 2ème tranche de scolarité est fixée au 15 du mois en cours. Merci de régulariser auprès de la comptabilité.',
    },
    {
      title: 'Avis de Réunion Parents-Enseignants',
      subject: 'Invitation à la Réunion Bilan Trimestriel',
      body: 'Chers Parents, la Direction de l\'école vous convie à la rencontre bilan trimestrielle ce samedi à 09h00 au sein de l\'établissement pour la remise des bulletins.',
    },
    {
      title: 'Avis de Congés Scolaires',
      subject: 'Départ en Congés Trimestriels',
      body: 'Chers Parents, nous vous informons que les cours seront suspendus ce vendredi après-midi pour les congés officiels. La reprise des cours est fixée au lundi suivant à 07h30.',
    },
  ];

  const applyTemplate = (tpl: typeof templates[0]) => {
    setComposeSubject(tpl.subject);
    setComposeBody(tpl.body);
  };

  // Liste filtrée des élèves pour le mode "Un Parent"
  const studentSearchList = useMemo(() => {
    if (!composeStudentSearch) return students.slice(0, 15);
    const q = composeStudentSearch.toLowerCase().trim();
    return students.filter(
      (s) =>
        s.firstName.toLowerCase().includes(q) ||
        s.lastName.toLowerCase().includes(q) ||
        s.grade.toLowerCase().includes(q) ||
        (s.guardianName && s.guardianName.toLowerCase().includes(q)) ||
        (s.whatsappPhone && s.whatsappPhone.includes(q))
    ).slice(0, 20);
  }, [students, composeStudentSearch]);

  // Calcul dynamique et exact du nombre de parents ciblés selon les effectifs réels
  // Construit la liste dédupliquée (par téléphone) des parents réellement joignables pour un
  // groupe d'élèves — nécessaire pour envoyer un VRAI message à chacun (WhatsApp "click-to-chat"
  // ne permet d'ouvrir qu'UNE conversation à la fois, il n'existe aucun envoi groupé automatique
  // sans une intégration WhatsApp Business API, absente de ce projet).
  const buildRecipientsList = (list: Student[]) => {
    const seen = new Set<string>();
    const out: { name: string; phone: string }[] = [];
    list.forEach((s) => {
      const phone = (s.whatsappPhone || s.guardianPhone || '').trim();
      if (!phone || seen.has(phone)) return;
      seen.add(phone);
      out.push({ name: s.guardianName || `Parent de ${s.firstName} ${s.lastName}`, phone });
    });
    return out;
  };

  const targetedRecipients = useMemo(() => {
    const allUniquePhones = new Set(
      students.map((s) => s.whatsappPhone || s.guardianPhone || '').filter(Boolean)
    );
    const totalSchoolParents = allUniquePhones.size > 0 ? allUniquePhones.size : students.length;

    if (composeRecipientType === 'all') {
      const recipientsList = buildRecipientsList(students);
      return {
        label: 'Toute l\'École (Tous les niveaux)',
        count: recipientsList.length || totalSchoolParents,
        samplePhone: students[0]?.whatsappPhone || '+225 07 08 12 34 56',
        sampleParent: 'Tous les Parents d\'Élèves',
        recipientsList,
      };
    }
    if (composeRecipientType === 'cycle') {
      const cycleClasses: Record<string, string[]> = {
        maternelle: ['Maternelle (P.S.)', 'Maternelle (M.S.)', 'Maternelle (G.S.)', 'P.S.', 'M.S.', 'G.S.'],
        primaire: ['CP1', 'CP2', 'CE1', 'CE2', 'CM1', 'CM2'],
        college: ['6ème', '5ème', '4ème', '3ème'],
        lycee: ['2nde', '1ère', 'Tle'],
      };
      const cycleNames: Record<string, string> = {
        maternelle: 'Cycle Maternelle (P.S., M.S., G.S.)',
        primaire: 'Cycle Primaire (CP1 à CM2)',
        college: 'Cycle Collège (6ème à 3ème)',
        lycee: 'Cycle Lycée (2nde à Tle)',
      };
      const classesForCycle = cycleClasses[composeTargetCycle] || [];
      const cycleStudents = students.filter((s) => classesForCycle.includes(s.grade));
      const cyclePhones = new Set(
        cycleStudents.map((s) => s.whatsappPhone || s.guardianPhone || '').filter(Boolean)
      );
      const cycleCount = cyclePhones.size > 0 ? cyclePhones.size : cycleStudents.length;

      const cycleRecipients = buildRecipientsList(cycleStudents);
      return {
        label: cycleNames[composeTargetCycle] || 'Cycle Scolaire',
        count: cycleRecipients.length || cycleCount,
        samplePhone: cycleStudents[0]?.whatsappPhone || '+225 07 08 12 34 56',
        sampleParent: `Parents du ${cycleNames[composeTargetCycle] || 'cycle'}`,
        recipientsList: cycleRecipients,
      };
    }
    if (composeRecipientType === 'class') {
      const inClass = students.filter((s) => s.grade === composeTargetClass);
      const classPhones = new Set(
        inClass.map((s) => s.whatsappPhone || s.guardianPhone || '').filter(Boolean)
      );
      const classCount = classPhones.size > 0 ? classPhones.size : inClass.length;
      const classRecipients = buildRecipientsList(inClass);

      return {
        label: `Classe de ${composeTargetClass}`,
        count: classRecipients.length || classCount,
        samplePhone: inClass[0]?.whatsappPhone || '+225 07 08 12 34 56',
        sampleParent: inClass[0]?.guardianName || `Parents d'élèves de ${composeTargetClass}`,
        recipientsList: classRecipients,
      };
    }
    if (composeRecipientType === 'individual') {
      if (selectedStudent) {
        return {
          label: `Parent de ${selectedStudent.firstName} ${selectedStudent.lastName} (${selectedStudent.grade})`,
          count: 1,
          samplePhone: selectedStudent.whatsappPhone || '+225 07 08 12 34 56',
          sampleParent: selectedStudent.guardianName || `Parent de ${selectedStudent.firstName}`,
          recipientsList: buildRecipientsList([selectedStudent]),
        };
      }
      return {
        label: 'Un Parent individuel (Non sélectionné)',
        count: 1,
        samplePhone: '+225 07 08 12 34 56',
        sampleParent: 'Parent d\'élève',
        recipientsList: [] as { name: string; phone: string }[],
      };
    }
    return { label: 'Destinataires', count: 0, samplePhone: '', sampleParent: '', recipientsList: [] as { name: string; phone: string }[] };
  }, [composeRecipientType, composeTargetCycle, composeTargetClass, selectedStudent, students]);

  // Répertoire complet de toutes les familles / parents de l'école
  const parentDirectory = useMemo(() => {
    const map = new Map<string, { guardianName: string; phone: string; whatsapp: string; children: Student[] }>();

    students.forEach((stu) => {
      const key = (stu.guardianName || 'Parent Inconnu').trim().toLowerCase();
      if (!map.has(key)) {
        map.set(key, {
          guardianName: stu.guardianName || `${stu.lastName} Parent`,
          phone: stu.guardianPhone || stu.whatsappPhone || '',
          whatsapp: stu.whatsappPhone || stu.guardianPhone || '',
          children: [],
        });
      }
      map.get(key)!.children.push(stu);
    });

    const list = Array.from(map.values());
    if (!parentSearchQuery) return list;
    const q = parentSearchQuery.toLowerCase().trim();
    return list.filter(
      (p) =>
        p.guardianName.toLowerCase().includes(q) ||
        p.phone.includes(q) ||
        p.whatsapp.includes(q) ||
        p.children.some(
          (c) =>
            c.firstName.toLowerCase().includes(q) ||
            c.lastName.toLowerCase().includes(q) ||
            c.grade.toLowerCase().includes(q) ||
            c.matricule.toLowerCase().includes(q)
        )
    );
  }, [students, parentSearchQuery]);

  // Filtrage des messages reçus
  const filteredMessages = useMemo(() => {
    return messages.filter((m) => {
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        q === '' ||
        m.parentName.toLowerCase().includes(q) ||
        m.studentName.toLowerCase().includes(q) ||
        m.subject.toLowerCase().includes(q) ||
        m.message.toLowerCase().includes(q);

      if (m.hideDirection) return false;
      const matchesCat = categoryFilter === 'all' || m.category === categoryFilter;
      const matchesStat = statusFilter === 'all' || m.status === statusFilter;

      return matchesSearch && matchesCat && matchesStat;
    });
  }, [messages, searchQuery, categoryFilter, statusFilter]);

  // Changer le statut d'un message, et éventuellement écrire une réponse visible par le parent.
  // Avant ce correctif, le statut n'était jamais persisté (ni localStorage, ni cloud) : il
  // disparaissait au premier rechargement de page et n'atteignait jamais l'appareil du parent,
  // qui ne voyait donc jamais que la Direction avait traité sa demande.
  const updateMessageStatus = (id: string, newStatus: 'new' | 'in_progress' | 'resolved', reply?: string) => {
    setMessages((prev) => {
      const updated = prev.map((m) =>
        m.id === id
          ? {
              ...m,
              status: newStatus,
              ...(reply && reply.trim() ? { directorReply: reply.trim(), directorReplyAt: new Date().toISOString() } : {}),
            }
          : m
      );

      try {
        localStorage.setItem(scopedMessagesKey, JSON.stringify(updated));
      } catch (e) {}

      const touched = updated.find((m) => m.id === id);
      fetch(`/api/sync?slug=${encodeURIComponent(schoolSlug)}&t=${Date.now()}`)
        .then((res) => res.json())
        .then((result) => {
          const cloudAll: ParentMessage[] = Array.isArray(result?.data?.parentMessages) ? result.data.parentMessages : [];
          const byId = new Map<string, ParentMessage>();
          cloudAll.forEach((m) => byId.set(m.id, m));
          if (touched) byId.set(id, touched);
          const merged = Array.from(byId.values());
          return fetch('/api/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ slug: schoolSlug, parentMessages: merged }),
          });
        })
        .catch(() => {});

      return updated;
    });

    setReplyDrafts((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    setToastMessage(reply && reply.trim() ? '✓ Réponse envoyée au parent !' : '✓ Statut de la demande parent mis à jour !');
    setTimeout(() => setToastMessage(null), 4000);
  };

  // Suppression d'une conversation par la Direction : des deux côtés, chez le parent seulement, ou chez elle seulement.
  const [deleteTarget, setDeleteTarget] = useState<ParentMessage | null>(null);
  const applyDelete = (mode: 'both' | 'parent' | 'direction') => {
    const target = deleteTarget;
    if (!target) return;
    const patch: Partial<ParentMessage> = {
      ...(mode === 'both' || mode === 'parent' ? { hideParent: true } : {}),
      ...(mode === 'both' || mode === 'direction' ? { hideDirection: true } : {}),
    };
    setMessages((prev) => {
      const updated = prev.map((m) => (m.id === target.id ? { ...m, ...patch } : m));
      try {
        localStorage.setItem(scopedMessagesKey, JSON.stringify(updated));
      } catch (e) {}
      const touched = updated.find((m) => m.id === target.id);
      fetch(`/api/sync?slug=${encodeURIComponent(schoolSlug)}&t=${Date.now()}`)
        .then((res) => res.json())
        .then((result) => {
          const cloudAll: ParentMessage[] = Array.isArray(result?.data?.parentMessages) ? result.data.parentMessages : [];
          const byId = new Map<string, ParentMessage>();
          cloudAll.forEach((m) => byId.set(m.id, m));
          if (touched) byId.set(touched.id, touched);
          return fetch('/api/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ slug: schoolSlug, parentMessages: Array.from(byId.values()) }),
          });
        })
        .catch(() => {});
      return updated;
    });
    setDeleteTarget(null);
    setToastMessage(mode === 'both' ? '✓ Conversation supprimée des deux côtés.' : mode === 'parent' ? '✓ Supprimée chez le parent ; elle reste chez vous.' : '✓ Supprimée chez vous ; le parent la conserve.');
    setTimeout(() => setToastMessage(null), 4000);
  };

  // Brouillons de réponse en cours de saisie, par message
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  // « Vu » par la direction : chaque message reçoit la date où la direction l'a vu pour la première
  // fois. Le champ est enregistré avec le message (base), donc visible sur tous les appareils, et le
  // parent voit « Vu par la direction ». Ce n'est pas le statut de traitement (Nouveau / Traité).
  useEffect(() => {
    if (!messages.some((m) => !(m as any).seenByDirectorAt)) return;
    const nowIso = new Date().toISOString();
    setMessages((prev) => {
      // Dès qu'un message est vu par la Direction et qu'il n'a pas de réponse : « En cours » automatiquement.
      const updated = prev.map((m) =>
        (m as any).seenByDirectorAt
          ? m
          : ({ ...m, seenByDirectorAt: nowIso, status: m.status === 'new' && !m.directorReply ? 'in_progress' : m.status } as ParentMessage)
      );
      try {
        localStorage.setItem(scopedMessagesKey, JSON.stringify(updated));
      } catch (e) {}
      fetch(`/api/sync?slug=${encodeURIComponent(schoolSlug)}&t=${Date.now()}`)
        .then((res) => res.json())
        .then((result) => {
          const cloudAll: ParentMessage[] = Array.isArray(result?.data?.parentMessages) ? result.data.parentMessages : [];
          const byId = new Map<string, ParentMessage>();
          cloudAll.forEach((m) => byId.set(m.id, m));
          updated.forEach((m) => {
            const cur = byId.get(m.id);
            if (cur && !(cur as any).seenByDirectorAt && (m as any).seenByDirectorAt)
              byId.set(m.id, { ...cur, seenByDirectorAt: (m as any).seenByDirectorAt, status: cur.status === 'new' && !cur.directorReply ? 'in_progress' : cur.status } as ParentMessage);
            else if (!cur) byId.set(m.id, m);
          });
          return fetch('/api/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ slug: schoolSlug, parentMessages: Array.from(byId.values()) }),
          });
        })
        .catch(() => {});
      return updated;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [messages]);

  // Répondre directement par WhatsApp
  const handleReplyWhatsApp = (msg: ParentMessage) => {
    const cleanPhone = msg.parentPhone.replace(/\D/g, '') || '22507000000';
    const text = encodeURIComponent(
      `*RÉPONSE DIRECTION — ${currentSchool.name}*\n` +
      `Bonjour ${msg.parentName},\n` +
      `Nous faisons suite à votre message concernant : "${msg.subject}".\n\n` +
      `Nous accusons bonne réception de votre demande pour l'élève ${msg.studentName} (${msg.studentGrade}) et vous confirmons qu'elle a été prise en compte.\n\n` +
      `Bien cordialement,\nLa Direction de l'Établissement.`
    );
    window.open(`https://wa.me/${cleanPhone}?text=${text}`, '_blank');
    updateMessageStatus(msg.id, 'resolved');
  };

  // Clic sur "Diffuser une Annonce aux Parents" en haut
  const handleOpenCompose = () => {
    setActiveTab('compose');
    setTimeout(() => {
      composeFormRef.current?.scrollIntoView({ behavior: 'smooth' });
    }, 100);
  };

  // Soumission de message composé -> Ouvre la modale de diffusion
  const handlePrepareBroadcast = (e: React.FormEvent) => {
    e.preventDefault();
    if (!composeSubject || !composeBody) {
      alert('Veuillez renseigner l\'objet et le contenu du message.');
      return;
    }
    if (composeRecipientType === 'individual' && !selectedStudent) {
      alert('Veuillez sélectionner un élève et son parent destinataire.');
      return;
    }
    // Canal « Application » : publié dans l'espace des parents (+ alerte sur leur téléphone).
    if (composeChannel === 'app') {
      if (composeRecipientType === 'individual') {
        alert('Pour un seul parent, utilisez WhatsApp ou SMS (ou répondez dans sa messagerie). Le canal Application sert aux annonces de groupe.');
        return;
      }
      const list = targetedRecipients.recipientsList;
      const phones = new Set(list.map((r) => r.phone));
      const grades =
        composeRecipientType === 'all'
          ? ['*']
          : Array.from(new Set(students.filter((s) => phones.has((s.whatsappPhone || s.guardianPhone || '').trim())).map((s) => s.grade)));
      if (grades.length === 0) {
        alert('Aucun élève dans ce groupe : rien à publier.');
        return;
      }
      const nowIso = new Date().toISOString();
      const annId = `ann-${Date.now()}`;
      addAnnouncement(schoolSlug, {
        id: annId,
        at: nowIso,
        subject: composeSubject.trim(),
        body: composeBody.trim(),
        label: targetedRecipients.label,
        grades,
      });
      fetch('/api/announce', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject: composeSubject.trim(), phones: composeRecipientType === 'all' ? [] : list.map((r) => r.phone) }),
      }).catch(() => {});
      setBroadcasts((prev) => [
        {
          id: `bc-${Date.now()}`,
          date: new Date().toLocaleDateString('fr-FR') + ' ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
          targetType: composeRecipientType,
          targetLabel: targetedRecipients.label,
          recipientCount: list.length,
          channel: 'app',
          annId,
          subject: composeSubject.trim(),
          body: composeBody.trim(),
        },
        ...prev,
      ]);
      setToastMessage(`✓ Annonce publiée dans l’application pour ${targetedRecipients.label} (${list.length} parent(s)).`);
      setTimeout(() => setToastMessage(null), 5000);
      setComposeSubject('');
      setComposeBody('');
      setActiveTab('history');
      return;
    }
    setShowBroadcastModal(true);
    setBroadcastProgress(0);
    setIsBroadcasting(false);
  };

  // Construit le texte WhatsApp officiel une seule fois, réutilisé pour chaque destinataire
  const buildBroadcastMessage = () => {
    const targetInfoText =
      composeRecipientType === 'individual' && selectedStudent
        ? `Élève concerné(e) : *${selectedStudent.lastName} ${selectedStudent.firstName}* (Classe : ${selectedStudent.grade})\n`
        : `Destinataires : *${targetedRecipients.label}*\n`;

    return (
      `*COMMUNICATION OFFICIELLE — ${currentSchool.name.toUpperCase()}*\n` +
      `📅 Date : ${new Date().toLocaleDateString('fr-FR')}\n` +
      `🏫 Année Scolaire : ${currentSchool.academicYear}\n` +
      `${targetInfoText}` +
      `─────────────────────────\n` +
      `📌 *OBJET : ${composeSubject.toUpperCase()}*\n\n` +
      `${composeBody}\n\n` +
      `─────────────────────────\n` +
      `✍️ *La Direction de l'Établissement*\n` +
      `📞 Contact : ${schoolPhonesText(currentSchool)}`
    );
  };

  // Ouvre la conversation WhatsApp d'UN destinataire précis et le marque comme réellement
  // contacté. WhatsApp ne fournit aucun moyen d'envoyer automatiquement à plusieurs numéros à
  // la fois (pas d'intégration WhatsApp Business API dans ce projet) — chaque envoi nécessite
  // encore un clic sur "Envoyer" dans la fenêtre WhatsApp qui s'ouvre.
  const handleSendToOne = (phone: string) => {
    const cleanPhone = phone.replace(/\D/g, '');
    const withCountry = cleanPhone.startsWith('225') ? cleanPhone : `225${cleanPhone}`;
    const whatsappUrl = `https://wa.me/${withCountry}?text=${encodeURIComponent(buildBroadcastMessage())}`;
    window.open(whatsappUrl, '_blank');
    setSentPhones((prev) => new Set(prev).add(phone));
  };

  // Démarre une session de diffusion : ouvre directement le premier destinataire, puis laisse
  // la liste des suivants visible dans le modal pour un envoi assisté un par un.
  const handleExecuteBroadcast = () => {
    setIsBroadcasting(true);
    setBroadcastProgress(50);
    setSentPhones(new Set());

    const list = targetedRecipients.recipientsList;

    setTimeout(() => {
      setBroadcastProgress(100);
      setIsBroadcasting(false);

      if (list.length > 0) {
        handleSendToOne(list[0].phone);
      }

      // N'enregistrer dans l'historique que si un seul destinataire existe (cas individuel) —
      // pour un groupe, l'historique n'est mis à jour qu'à la fermeture du modal, avec le
      // NOMBRE RÉEL de fenêtres WhatsApp effectivement ouvertes, jamais la cible théorique.
      if (list.length <= 1) {
        const newRecord: BroadcastRecord = {
          id: `bc-${Date.now()}`,
          date: new Date().toLocaleDateString('fr-FR') + ' ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
          targetType: composeRecipientType,
          targetLabel: targetedRecipients.label,
          recipientCount: list.length,
          channel: composeChannel,
          subject: composeSubject,
          body: composeBody,
        };
        setBroadcasts((prev) => [newRecord, ...prev]);
        setToastMessage(`✓ Message WhatsApp ouvert pour ${targetedRecipients.sampleParent} !`);
        setShowBroadcastModal(false);
        setComposeSubject('');
        setComposeBody('');
        setActiveTab('history');
      }
    }, 500);
  };

  // Fermer le modal de diffusion groupée : enregistre le nombre RÉEL de parents contactés
  // (jamais la cible théorique) dans l'historique, pour rester honnête sur ce qui a été fait.
  const handleCloseBroadcastModal = () => {
    if (targetedRecipients.recipientsList.length > 1 && sentPhones.size > 0) {
      const newRecord: BroadcastRecord = {
        id: `bc-${Date.now()}`,
        date: new Date().toLocaleDateString('fr-FR') + ' ' + new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }),
        targetType: composeRecipientType,
        targetLabel: targetedRecipients.label,
        recipientCount: sentPhones.size,
        channel: composeChannel,
        subject: composeSubject,
        body: composeBody,
      };
      setBroadcasts((prev) => [newRecord, ...prev]);
      setToastMessage(
        `✓ ${sentPhones.size} sur ${targetedRecipients.recipientsList.length} parent(s) réellement contacté(s) via WhatsApp.`
      );
      setComposeSubject('');
      setComposeBody('');
      setActiveTab('history');
    }
    setShowBroadcastModal(false);
    setSentPhones(new Set());
  };

  return (
    <div className="space-y-6 pb-12">
      {/* 1. Header principal */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl lg:text-2xl font-extrabold text-slate-900 tracking-tight font-heading">
              Communication & Messagerie Parents
            </h1>
            <span className="inline-flex px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200 shadow-2xs">
              {currentSchool.academicYear}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1 font-sans">
            Échanges directs WhatsApp & SMS avec les familles
          </p>
        </div>

        {/* Bouton d'action principal qui active immédiatement la diffusion */}
        <div className="flex items-center gap-2 sm:gap-2.5 flex-wrap">
          <button
            type="button"
            onClick={handleOpenCompose}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 shadow-md shadow-emerald-600/30 transition-all transform hover:-translate-y-0.5 cursor-pointer"
          >
            <Send className="w-4 h-4" />
            <span>Diffuser une Annonce aux Parents</span>
          </button>
        </div>
      </div>

      {/* Toast de confirmation */}
      {toastMessage && (
        <div className="fixed bottom-4 right-4 left-4 sm:left-auto sm:max-w-sm z-[100] shadow-2xl bg-emerald-50 border border-emerald-200 text-emerald-900 p-4 rounded-2xl flex items-center justify-between text-xs font-semibold animate-in fade-in">
          <div className="flex items-center gap-2.5">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            <span>{toastMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setToastMessage(null)}
            className="text-emerald-700 hover:text-emerald-950 font-bold ml-4 p-1 cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* 2. Cartes KPI */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-5">
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/70 shadow-xs flex flex-col justify-between">
          <div className="flex items-center gap-2.5 mb-2">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
              <MessageSquare className="w-5 h-5" />
            </div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 font-sans">
              Messages Reçus
            </h3>
          </div>
          <span className="text-2xl font-extrabold text-slate-900 font-heading">
            {messages.length} messages
          </span>
          <p className="text-[11px] text-slate-400 mt-1">
            Demandes et justifications reçues
          </p>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-amber-200/80 shadow-xs flex flex-col justify-between bg-amber-50/15">
          <div className="flex items-center gap-2.5 mb-2">
            <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-800 flex items-center justify-center font-bold">
              <Clock className="w-5 h-5" />
            </div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-amber-900 font-sans">
              En Attente
            </h3>
          </div>
          <span className="text-2xl font-extrabold text-amber-900 font-heading">
            {messages.filter((m) => m.status === 'new').length} non traités
          </span>
          <p className="text-[11px] text-slate-500 mt-1">À traiter par la direction</p>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-blue-200/80 shadow-xs flex flex-col justify-between bg-blue-50/15">
          <div className="flex items-center gap-2.5 mb-2">
            <div className="w-9 h-9 rounded-xl bg-blue-100 text-blue-800 flex items-center justify-center font-bold">
              <Smartphone className="w-5 h-5" />
            </div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-blue-900 font-sans">
              Diffusions WhatsApp
            </h3>
          </div>
          <span className="text-2xl font-extrabold text-blue-900 font-heading">
            {broadcasts.length} {broadcasts.length > 1 ? 'envois' : 'envoi'}
          </span>
          <p className="text-[11px] text-slate-500 mt-1">
            {broadcasts.length > 0 ? 'Circulaires et avis d’échéances' : 'Aucune diffusion envoyée'}
          </p>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/70 shadow-xs flex flex-col justify-between">
          <div className="flex items-center gap-2.5 mb-2">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
              <CheckCheck className="w-5 h-5" />
            </div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500 font-sans">
              Taux de Réponse
            </h3>
          </div>
          <span className="text-2xl font-extrabold text-emerald-700 font-heading">
            {messages.length > 0
              ? `${Math.round((messages.filter((m) => m.status === 'resolved').length / messages.length) * 100)}%`
              : '0%'}
          </span>
          <p className="text-[11px] text-slate-500 mt-1">
            {messages.length > 0 ? 'Délai moyen < 2 heures' : 'Aucun message actif'}
          </p>
        </div>
      </div>

      {/* Bannière Accès Rapide Espace Parents - Notes & Bulletins */}
      <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-emerald-800 via-emerald-700 to-slate-900 text-white flex flex-col sm:flex-row items-center justify-between gap-4 shadow-md border border-emerald-600/30">
        <div className="flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-amber-400 text-slate-950 flex items-center justify-center font-bold shrink-0 shadow-sm">
            <Sparkles className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-sm font-extrabold font-heading text-white">
              Espace Famille : Consultation des Bulletins & Moyennes des Enfants
            </h4>
            <p className="text-xs text-emerald-100/90 mt-0.5">
              Accédez aux relevés de notes trimestriels, moyennes générales et bulletins officiels A4 certifiés.
            </p>
          </div>
        </div>
        <Link
          href={`/${schoolSlug}/admin/bulletins-parents`}
          className="shrink-0 inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-extrabold bg-amber-400 text-slate-950 hover:bg-amber-300 shadow-md transition-all cursor-pointer"
        >
          <span>Accéder aux Bulletins des Enfants</span>
          <ChevronRight className="w-4 h-4" />
        </Link>
      </div>

      {/* 3. Onglets Principaux */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-3 flex-wrap">
        <button
          type="button"
          onClick={() => setActiveTab('inbox')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'inbox'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          📥 Boîte de Réception Parents ({messages.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('compose')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'compose'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          ✍️ Composer & Diffuser une Annonce
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('history')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
            activeTab === 'history'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
          }`}
        >
          📜 Historique des Diffusions ({broadcasts.length})
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('parents_directory')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
            activeTab === 'parents_directory'
              ? 'bg-emerald-600 text-white shadow-xs'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          <Users className="w-3.5 h-3.5" />
          <span>👨‍👩‍👧 Répertoire & Bulletins par Parent ({parentDirectory.length})</span>
        </button>

        <Link
          href={`/${schoolSlug}/admin/bulletins-parents`}
          className="px-4 py-2 rounded-xl text-xs font-bold bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-300/80 transition-all cursor-pointer flex items-center gap-1.5 shadow-2xs"
        >
          <span>⭐ Espace Parents Dédié</span>
          <ExternalLink className="w-3.5 h-3.5 text-amber-700" />
        </Link>
      </div>

      {/* ================= ONGLET 1 : BOÎTE DE RÉCEPTION PARENTS ================= */}
      {activeTab === 'inbox' && (
        <div className="bg-white rounded-2xl border border-slate-200/70 shadow-xs overflow-hidden">
          {/* Toolbar de filtrage */}
          <div className="p-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 flex-1 min-w-[280px]">
              {/* Recherche */}
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Rechercher par parent, élève ou mot-clé..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-9 pr-4 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 font-medium"
                />
              </div>

              {/* Catégorie */}
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as any)}
                className="px-3 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 font-bold text-slate-800 cursor-pointer"
              >
                <option value="all">Toutes les catégories</option>
                <option value="absence">Absences & Retards</option>
                <option value="finance">Comptabilité & Scolarité</option>
                <option value="document">Demandes de Documents</option>
                <option value="info">Informations & Services</option>
              </select>

              {/* Statut */}
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="px-3 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 font-bold text-slate-800 cursor-pointer"
              >
                <option value="all">Tous statuts</option>
                <option value="new">Nouveaux</option>
                <option value="in_progress">En cours</option>
                <option value="resolved">Traités</option>
              </select>
            </div>
          </div>

          {/* Liste des Messages */}
          <div className="divide-y divide-slate-100">
            {filteredMessages.length === 0 ? (
              <div className="py-12 text-center text-slate-400 text-xs">
                Aucun message parent ne correspond aux critères sélectionnés.
              </div>
            ) : (
              filteredMessages.map((msg) => (
                <div
                  key={msg.id}
                  className={`p-4 sm:p-5 hover:bg-emerald-50/20 transition-colors space-y-3 ${
                    msg.status === 'new' ? 'bg-emerald-50/10' : ''
                  }`}
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-2xl bg-slate-100 flex items-center justify-center font-bold text-slate-800 text-xs">
                        {msg.parentName.split(' ')[1] ? msg.parentName.split(' ')[1][0] : 'P'}
                      </div>
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 font-heading">
                            {msg.parentName}
                          </h4>
                          <span className="text-[11px] font-semibold text-slate-500">
                            (Parent d&apos;élève : <strong className="text-slate-800">{msg.studentName}</strong> • {msg.studentGrade})
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-400 flex items-center gap-1 font-mono">
                          <Phone className="w-3 h-3 text-slate-400" />
                          {msg.parentPhone} • Reçu le {msg.timestamp}
                        </p>
                      </div>
                    </div>

                    {/* Badge Statut */}
                    <div className="flex items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                          msg.status === 'new'
                            ? 'bg-amber-50 text-amber-900 border border-amber-300'
                            : msg.status === 'in_progress'
                            ? 'bg-blue-50 text-blue-900 border border-blue-300'
                            : 'bg-emerald-50 text-emerald-900 border border-emerald-300'
                        }`}
                      >
                        {msg.status === 'new' && <AlertCircle className="w-3 h-3 text-amber-600" />}
                        {msg.status === 'in_progress' && <Clock className="w-3 h-3 text-blue-600" />}
                        {msg.status === 'resolved' && <CheckCircle2 className="w-3 h-3 text-emerald-600" />}
                        <span>
                          {msg.status === 'new' ? 'Nouveau' : msg.status === 'in_progress' ? 'En cours' : 'Traité'}
                        </span>
                      </span>
                    </div>
                  </div>

                  {/* Objet & Corps du message */}
                  <div className="bg-slate-50/80 p-3.5 rounded-xl border border-slate-200/70 space-y-1">
                    <p className="text-xs font-black text-slate-900 uppercase">
                      Objet : {msg.subject}
                    </p>
                    <p className="text-xs text-slate-700 leading-relaxed">
                      {msg.message}
                    </p>
                  </div>

                  {/* Réponse écrite de la Direction, visible par le parent dans son espace */}
                  {msg.directorReply ? (
                    <div className="bg-emerald-50/60 p-3.5 rounded-xl border border-emerald-200 space-y-1">
                      <p className="text-[11px] font-black text-emerald-800 uppercase flex items-center gap-1.5">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        Réponse envoyée au parent
                      </p>
                      <p className="text-xs text-emerald-900 leading-relaxed">{msg.directorReply}</p>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2">
                      <textarea
                        value={replyDrafts[msg.id] || ''}
                        onChange={(e) => setReplyDrafts((prev) => ({ ...prev, [msg.id]: e.target.value }))}
                        rows={2}
                        placeholder="Écrire une réponse visible par le parent dans son espace..."
                        className="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 transition-all text-slate-800 resize-none"
                      />
                      <button
                        type="button"
                        disabled={!(replyDrafts[msg.id] || '').trim()}
                        onClick={() => updateMessageStatus(msg.id, 'resolved', replyDrafts[msg.id])}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-[11px] font-bold text-white bg-emerald-600 hover:bg-emerald-700 transition-all shadow-xs cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                      >
                        <Send className="w-3.5 h-3.5" />
                        <span>Envoyer</span>
                      </button>
                    </div>
                  )}

                  {/* Actions Rapides */}
                  <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                    <p className="text-[11px] font-semibold text-slate-500 flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                      {(msg as any).seenByDirectorAt
                        ? `Vu par la Direction le ${new Date((msg as any).seenByDirectorAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`
                        : 'Pas encore vu'}
                      {msg.directorReply && msg.directorReplyAt
                        ? ` · Traité le ${new Date(msg.directorReplyAt).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}`
                        : ''}
                    </p>

                    <button
                      type="button"
                      onClick={() => setDeleteTarget(msg)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold text-rose-700 bg-rose-50 border border-rose-200 hover:bg-rose-100 cursor-pointer"
                    >
                      <span>🗑 Supprimer</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleReplyWhatsApp(msg)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 transition-all shadow-xs cursor-pointer"
                    >
                      <Share2 className="w-3.5 h-3.5" />
                      <span>Répondre par WhatsApp ou SMS</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* ================= ONGLET 2 : COMPOSER ET DIFFUSER UNE ANNONCE ================= */}
      {activeTab === 'compose' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6" ref={composeFormRef}>
          {/* Formulaire Principal */}
          <div className="lg:col-span-2 bg-white rounded-2xl border border-slate-200/70 shadow-xs p-5 sm:p-6 space-y-5">
            <div className="pb-3 border-b border-slate-100 flex items-center justify-between">
              <div>
                <h3 className="text-base font-bold text-slate-900 font-heading flex items-center gap-2">
                  <Send className="w-4 h-4 text-emerald-600" />
                  <span>Diffuser une Annonce / Avis aux Parents</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Envoi direct certifié par WhatsApp Professionnel ou SMS
                </p>
              </div>
              <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                🚀 Diffusion Active
              </span>
            </div>

            <form onSubmit={handlePrepareBroadcast} className="space-y-4 text-xs">
              {/* Cible des Destinataires */}
              <div className="space-y-1.5">
                <label className="font-bold text-slate-700 block">
                  Sélectionner les Destinataires de l&apos;Annonce *
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {[
                    { id: 'all', label: 'Toute l\'École', icon: Building2, desc: 'Tous les niveaux' },
                    { id: 'cycle', label: 'Par Cycle', icon: Layers, desc: 'Mat / Prim / Collège' },
                    { id: 'class', label: 'Par Classe', icon: GraduationCap, desc: 'Une seule classe' },
                    { id: 'individual', label: 'Un Parent', icon: UserCheck, desc: 'Élève & Tuteur' },
                  ].map((r) => {
                    const Icon = r.icon;
                    return (
                      <button
                        key={r.id}
                        type="button"
                        onClick={() => {
                          setComposeRecipientType(r.id as any);
                          if (r.id === 'individual' && !selectedStudent && students.length > 0) {
                            setSelectedStudent(students[0]);
                          }
                        }}
                        className={`p-3 rounded-xl text-left border transition-all cursor-pointer ${
                          composeRecipientType === r.id
                            ? 'bg-emerald-50 border-emerald-500 text-emerald-950 shadow-2xs ring-2 ring-emerald-500/20'
                            : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                        }`}
                      >
                        <div className="flex items-center gap-1.5 mb-1">
                          <Icon className={`w-3.5 h-3.5 ${composeRecipientType === r.id ? 'text-emerald-700' : 'text-slate-400'}`} />
                          <span className="font-bold text-xs">{r.label}</span>
                        </div>
                        <span className="text-[10px] text-slate-400 block">{r.desc}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* DÉTAILS SELON LA CIBLE */}

              {/* 1. PAR CYCLE */}
              {composeRecipientType === 'cycle' && (
                <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                  <label className="font-bold text-slate-800 block">
                    Choisir le Cycle Scolaire concerné :
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {[
                      { id: 'maternelle', label: '🧸 Maternelle', sub: 'P.S., M.S., G.S.' },
                      { id: 'primaire', label: '✏️ Primaire', sub: 'CP1 à CM2' },
                      { id: 'college', label: '📚 Collège', sub: '6ème à 3ème' },
                    ].map((cyc) => (
                      <button
                        key={cyc.id}
                        type="button"
                        onClick={() => setComposeTargetCycle(cyc.id as any)}
                        className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                          composeTargetCycle === cyc.id
                            ? 'bg-white border-emerald-500 text-emerald-900 ring-2 ring-emerald-500/20 font-bold'
                            : 'bg-white/60 border-slate-200 text-slate-700 hover:bg-white'
                        }`}
                      >
                        <p className="text-xs font-bold">{cyc.label}</p>
                        <p className="text-[10.5px] text-slate-400 font-normal">{cyc.sub}</p>
                      </button>
                    ))}
                  </div>
                  <div className="pt-1 text-[11px] text-emerald-800 font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Le message sera transmis à tous les parents du {targetedRecipients.label} (~{targetedRecipients.count} familles).</span>
                  </div>
                </div>
              )}

              {/* 2. PAR CLASSE */}
              {composeRecipientType === 'class' && (
                <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-2">
                  <label className="font-bold text-slate-800 block">
                    Sélectionner la classe exacte :
                  </label>
                  <select
                    value={composeTargetClass}
                    onChange={(e) => setComposeTargetClass(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-white border border-slate-200 font-bold text-slate-900 cursor-pointer focus:ring-2 focus:ring-emerald-500/20 text-xs"
                  >
                    {availableClasses
                      .filter((c) => c !== 'Toutes les classes')
                      .map((cls) => (
                        <option key={cls} value={cls}>
                          Classe : {cls}
                        </option>
                      ))}
                  </select>
                  <div className="pt-1 text-[11px] text-emerald-800 font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>Le message sera diffusé aux parents de la classe de <strong>{composeTargetClass}</strong>.</span>
                  </div>
                </div>
              )}

              {/* 3. UN PARENT INDIVIDUEL (Précise l'Élève, sa Classe et le Parent) */}
              {composeRecipientType === 'individual' && (
                <div className="p-3.5 bg-slate-50 rounded-xl border border-slate-200 space-y-2.5">
                  <label className="font-bold text-slate-800 block">
                    Rechercher et sélectionner l&apos;élève & le parent destinataire :
                  </label>
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      placeholder="Taper le nom de l'élève, de la classe ou du parent..."
                      value={composeStudentSearch}
                      onChange={(e) => setComposeStudentSearch(e.target.value)}
                      className="w-full pl-8 pr-3 py-2 text-xs rounded-xl bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 font-medium"
                    />
                  </div>

                  {/* Liste déroulante des résultats de recherche */}
                  <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 bg-white rounded-xl border border-slate-200 shadow-2xs">
                    {studentSearchList.map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setSelectedStudent(st)}
                        className={`w-full p-2.5 text-left flex items-center justify-between hover:bg-emerald-50/50 transition-colors cursor-pointer ${
                          selectedStudent?.id === st.id ? 'bg-emerald-50 font-bold' : ''
                        }`}
                      >
                        <div>
                          <p className="text-xs font-bold text-slate-900">
                            {st.lastName} {st.firstName}
                          </p>
                          <p className="text-[10px] text-slate-500">
                            Parent : <strong className="text-slate-700">{st.guardianName || 'Non renseigné'}</strong> • WhatsApp : {st.whatsappPhone || 'N/A'}
                          </p>
                        </div>
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-800 font-bold text-[10px] border border-slate-200">
                          {st.grade}
                        </span>
                      </button>
                    ))}
                  </div>

                  {/* Fiche récapitulative de l'élève sélectionné */}
                  {selectedStudent && (
                    <div className="p-3 bg-emerald-50/80 rounded-xl border border-emerald-200 space-y-1">
                      <div className="flex items-center justify-between text-xs font-bold text-emerald-950">
                        <span>Élève : {selectedStudent.lastName} {selectedStudent.firstName}</span>
                        <span className="bg-emerald-200/80 px-2 py-0.5 rounded text-[10px]">
                          Classe : {selectedStudent.grade}
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[11px] text-emerald-800">
                        <span>Tuteur / Parent : <strong>{selectedStudent.guardianName || 'Parent d\'élève'}</strong></span>
                        <span className="font-mono font-bold">📱 {selectedStudent.whatsappPhone}</span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* 4. TOUTE L'ÉCOLE */}
              {composeRecipientType === 'all' && (
                <div className="p-3 bg-emerald-50/60 rounded-xl border border-emerald-200 text-[11px] text-emerald-900 flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Building2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Diffusion globale à tous les parents d&apos;élèves inscrits (Maternelle, Primaire, Collège).</span>
                  </div>
                  <span className="font-extrabold bg-emerald-100 text-emerald-900 px-2 py-0.5 rounded-md border border-emerald-300 shrink-0">
                    {targetedRecipients.count} Parents
                  </span>
                </div>
              )}

              {/* Canal de diffusion */}
              <div className="space-y-1.5 pt-1">
                <label className="font-bold text-slate-700 block">Canal Officiel d&apos;envoi *</label>
                <div className="grid grid-cols-3 gap-2">
                  <label className="flex items-center justify-center gap-2 px-2 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800 cursor-pointer hover:bg-slate-100">
                    <input
                      type="radio"
                      name="channel"
                      checked={composeChannel === 'app'}
                      onChange={() => setComposeChannel('app')}
                      className="text-emerald-600"
                    />
                    <span>Application</span>
                  </label>
                  <label className="flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800 cursor-pointer hover:bg-slate-100">
                    <input
                      type="radio"
                      name="channel"
                      checked={composeChannel === 'whatsapp'}
                      onChange={() => setComposeChannel('whatsapp')}
                      className="text-emerald-600"
                    />
                    <span>WhatsApp</span>
                  </label>

                  <label className="flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-800 cursor-pointer hover:bg-slate-100">
                    <input
                      type="radio"
                      name="channel"
                      checked={composeChannel === 'sms'}
                      onChange={() => setComposeChannel('sms')}
                      className="text-emerald-600"
                    />
                    <span>SMS</span>
                  </label>
                </div>
              </div>

              {/* Objet */}
              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Objet du Message *</label>
                <input
                  type="text"
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  placeholder="Ex: Avis de réunion bilan trimestriel"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:ring-2 focus:ring-emerald-500/20 font-semibold text-slate-900 text-xs"
                  required
                />
              </div>

              {/* Corps du message */}
              <div className="space-y-1">
                <label className="font-bold text-slate-700 block">Contenu du Message *</label>
                <textarea
                  rows={6}
                  value={composeBody}
                  onChange={(e) => setComposeBody(e.target.value)}
                  placeholder="Rédigez ici votre message à destination des parents d'élèves..."
                  className="w-full px-3 py-2.5 rounded-xl bg-slate-50 border border-slate-200 focus:bg-white focus:ring-2 focus:ring-emerald-500/20 font-sans text-slate-900 leading-relaxed"
                  required
                />
              </div>

              {/* Bouton d'envoi principal */}
              <div className="pt-2">
                <button
                  type="submit"
                  className="w-full py-3.5 px-4 rounded-xl text-xs sm:text-sm font-bold text-white bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 shadow-md shadow-emerald-600/30 transition-all cursor-pointer text-center flex items-center justify-center gap-2 transform hover:-translate-y-0.5"
                >
                  <Send className="w-4 h-4" />
                  <span>Diffuser le Message aux Parents ({targetedRecipients.count} Destinataires)</span>
                </button>
              </div>
            </form>
          </div>

          {/* Modèles Prédéfinis (Templates en 1 clic) */}
          <div className="space-y-4">
            <div className="bg-white rounded-2xl border border-slate-200/70 shadow-xs p-5 space-y-3">
              <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
                <Sparkles className="w-4 h-4 text-amber-500" />
                <h4 className="text-xs font-bold text-slate-900 uppercase font-heading">
                  Modèles Rapides (1 Clic)
                </h4>
              </div>
              <p className="text-[11px] text-slate-500">
                Insérez des messages pré-formatés pour gagner du temps :
              </p>

              <div className="space-y-2 pt-1">
                {templates.map((tpl) => (
                  <button
                    key={tpl.title}
                    type="button"
                    onClick={() => applyTemplate(tpl)}
                    className="w-full text-left p-3 rounded-xl bg-slate-50 hover:bg-emerald-50/60 border border-slate-200 hover:border-emerald-300 transition-all cursor-pointer group"
                  >
                    <p className="text-xs font-bold text-slate-800 group-hover:text-emerald-900">
                      {tpl.title}
                    </p>
                    <p className="text-[10.5px] text-slate-500 line-clamp-2 mt-0.5">
                      {tpl.body}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            {/* Aide & Assistance */}
            <div className="p-4 bg-emerald-50 rounded-2xl border border-emerald-200 text-xs text-emerald-900 space-y-2">
              <div className="flex items-center gap-2 font-bold">
                <Smartphone className="w-4 h-4 text-emerald-700" />
                <span>Certification WhatsApp Direct</span>
              </div>
              <p className="text-[11px] text-emerald-800 leading-relaxed">
                Les diffusions utilisent les numéros WhatsApp certifiés des parents enregistrés lors de l&apos;inscription.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* ================= ONGLET 3 : HISTORIQUE DES DIFFUSIONS ================= */}
      {activeTab === 'history' && (
        <div className="bg-white rounded-2xl border border-slate-200/70 shadow-xs overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <h3 className="text-xs font-bold text-slate-900 uppercase font-heading">
              Historique des Annonces et Circulaires Envoyées
            </h3>
            <span className="text-xs text-slate-400">
              Total : {broadcasts.length} diffusions
            </span>
          </div>

          <div className="divide-y divide-slate-100">
            {broadcasts.map((bc) => (
              <div key={bc.id} className="p-4 sm:p-5 hover:bg-slate-50/80 transition-colors space-y-2">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1">
                  <div className="flex items-center gap-2">
                    <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-100 text-emerald-900 border border-emerald-200">
                      {bc.channel === 'app' ? '📢 Application' : bc.channel === 'sms' ? '💬 SMS' : '📲 WhatsApp'}
                    </span>
                    <h4 className="text-xs sm:text-sm font-bold text-slate-900 font-heading">
                      {bc.subject}
                    </h4>
                  </div>
                  <span className="text-[10px] text-slate-400 font-mono">
                    Envoyé le {bc.date}
                  </span>
                </div>

                <p className="text-xs text-slate-700 leading-relaxed bg-slate-50 p-3 rounded-xl border border-slate-100 font-sans">
                  {bc.body}
                </p>

                <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
                  <span>Cible : <strong className="text-slate-800">{bc.targetLabel}</strong></span>
                  <span className="flex items-center gap-3">
                    <span className="font-bold text-emerald-700">{bc.recipientCount} parents touchés</span>
                    {bc.annId && (
                      <button
                        type="button"
                        onClick={() => {
                          deleteAnnouncement(schoolSlug, bc.annId as string);
                          setBroadcasts((prev) => prev.filter((x) => x.id !== bc.id));
                          setToastMessage('✓ Annonce supprimée : elle disparaît de l’espace des parents.');
                          setTimeout(() => setToastMessage(null), 4000);
                        }}
                        className="text-rose-600 hover:text-rose-800 font-bold cursor-pointer"
                      >
                        🗑 Retirer des parents
                      </button>
                    )}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ================= ONGLET 4 : RÉPERTOIRE & BULLETINS PAR PARENT ================= */}
      {activeTab === 'parents_directory' && (
        <div className="space-y-4 animate-fadeIn">
          {/* Toolbar de Recherche Parent */}
          <div className="p-4 bg-white rounded-2xl border border-slate-200/70 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-3">
            <div className="relative w-full sm:w-96">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Rechercher par nom de parent, élève, matricule, classe..."
                value={parentSearchQuery}
                onChange={(e) => setParentSearchQuery(e.target.value)}
                className="w-full pl-9 pr-4 py-2 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 font-medium"
              />
            </div>

            <div className="flex items-center gap-2 text-xs text-slate-500 w-full sm:w-auto justify-between sm:justify-end">
              <span className="px-3 py-1 rounded-xl bg-emerald-50 text-emerald-800 border border-emerald-200/80 font-bold">
                {parentDirectory.length} Familles répertoriées
              </span>
              <span className="px-3 py-1 rounded-xl bg-slate-100 text-slate-700 font-bold">
                {students.filter(s => ['6ème', '5ème', '4ème', '3ème'].includes(s.grade)).length} Élèves au Collège
              </span>
            </div>
          </div>

          {/* Grille des Familles / Parents */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {parentDirectory.map((parent, idx) => (
              <div
                key={idx}
                className="bg-white rounded-2xl border border-slate-200/80 hover:border-emerald-300 p-5 shadow-xs hover:shadow-md transition-all flex flex-col justify-between space-y-4"
              >
                {/* En-tête de la carte parent */}
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center font-black text-sm shrink-0 border border-emerald-200/60 shadow-2xs">
                        {parent.guardianName.charAt(0).toUpperCase()}
                      </div>
                      <div>
                        <h4 className="text-xs sm:text-sm font-extrabold text-slate-900 font-heading">
                          {parent.guardianName}
                        </h4>
                        <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-mono">
                          <Phone className="w-3 h-3 text-slate-400" />
                          <span>{parent.phone || 'Non renseigné'}</span>
                        </div>
                      </div>
                    </div>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-slate-100 text-slate-700 border border-slate-200 shrink-0">
                      {parent.children.length} {parent.children.length > 1 ? 'Enfants' : 'Enfant'}
                    </span>
                  </div>

                  {/* Les quatre moyens de joindre le parent : Appeler, WhatsApp, SMS, Gmail */}
                  <div className="pt-1">
                    <ParentContact full phone={parent.phone} whatsapp={parent.whatsapp} email={parent.children.find((c) => c.guardianEmail)?.guardianEmail} name={parent.guardianName} showNumber={false} size="xs" />
                  </div>
                  <div className="pt-1">
                    <a
                      href={`https://wa.me/${parent.whatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(`Bonjour ${parent.guardianName}, la Direction de ${currentSchool.name} vous transmet les informations scolaires de votre enfant.`)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200/70 transition-colors"
                    >
                      <Share2 className="w-3 h-3" />
                      <span>Échanger sur WhatsApp</span>
                    </a>
                  </div>
                </div>

                {/* Liste des enfants du parent */}
                <div className="space-y-2 pt-2 border-t border-slate-100">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-400 block">
                    Enfants inscrits :
                  </span>
                  <div className="space-y-2">
                    {parent.children.map((child) => {
                      const isCollege = ['6ème', '5ème', '4ème', '3ème'].includes(child.grade);
                      return (
                        <div
                          key={child.id}
                          className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70 flex items-center justify-between gap-2"
                        >
                          <div className="space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              <span className="font-bold text-xs text-slate-900">
                                {child.firstName} {child.lastName}
                              </span>
                              <GenderBadge gender={child.gender} />
                            </div>
                            <div className="flex items-center gap-2 text-[10px] text-slate-500">
                              <span className="font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.2 rounded border border-emerald-200/60">
                                {child.grade}
                              </span>
                              <span className="font-mono text-slate-400">{child.matricule}</span>
                            </div>
                          </div>

                          {/* Bouton Consulter le Bulletin (Accessible pour le Collège et Primaire) */}
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedParentChild(child);
                              setSelectedParentTerm('Trimestre 1');
                            }}
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-black transition-all cursor-pointer flex items-center gap-1 shrink-0 ${
                              isCollege
                                ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-2xs'
                                : 'bg-slate-200 hover:bg-slate-300 text-slate-800'
                            }`}
                          >
                            <FileText className="w-3 h-3" />
                            <span>Bulletin</span>
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/60 backdrop-blur-sm p-4 print:hidden" onClick={() => setDeleteTarget(null)}>
          <div className="w-full max-w-sm rounded-3xl border-t-4 border-rose-500 bg-white p-5 shadow-2xl space-y-3" onClick={(e) => e.stopPropagation()}>
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 font-heading">Supprimer cette conversation ?</h3>
              <p className="text-[11px] text-slate-500 mt-0.5">{deleteTarget.parentName} — « {deleteTarget.subject} ». Un parent ne peut jamais supprimer lui-même ses messages.</p>
            </div>
            <button type="button" onClick={() => applyDelete('both')} className="w-full text-left p-3 rounded-2xl border border-rose-200 bg-rose-50 hover:bg-rose-100 cursor-pointer">
              <span className="block text-xs font-extrabold text-rose-800">Des deux côtés</span>
              <span className="block text-[11px] text-rose-700">Disparaît chez vous et chez le parent.</span>
            </button>
            <button type="button" onClick={() => applyDelete('parent')} className="w-full text-left p-3 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer">
              <span className="block text-xs font-extrabold text-slate-800">Seulement chez le parent</span>
              <span className="block text-[11px] text-slate-500">Vous la gardez, le parent ne la voit plus.</span>
            </button>
            <button type="button" onClick={() => applyDelete('direction')} className="w-full text-left p-3 rounded-2xl border border-slate-200 bg-white hover:bg-slate-50 cursor-pointer">
              <span className="block text-xs font-extrabold text-slate-800">Seulement chez moi</span>
              <span className="block text-[11px] text-slate-500">Le parent la conserve dans son espace.</span>
            </button>
            <button type="button" onClick={() => setDeleteTarget(null)} className="w-full py-2 text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer">Annuler</button>
          </div>
        </div>
      )}

      {/* ================= BULLETIN DE L'ÉLÈVE (données réelles, A4 portrait) ================= */}
      {selectedParentChild && (() => {
        const isPrimary = cycleOfGrade(selectedParentChild.grade) === 'primaire';
        const data = isPrimary ? primaryBulletinFor(schoolSlug, selectedParentChild, students, selectedParentTerm, true) : null;
        const printSheet = () => {
          const body = document.body;
          body.classList.add('print-receipt-only');
          const done = () => {
            body.classList.remove('print-receipt-only');
            window.removeEventListener('afterprint', done);
          };
          window.addEventListener('afterprint', done);
          window.setTimeout(() => window.print(), 60);
        };
        return (
          <div className="fixed inset-0 z-50 flex items-start sm:items-center justify-center p-2 sm:p-4 bg-slate-950/80 backdrop-blur-xs overflow-y-auto">
            <div className="bg-white rounded-2xl border border-slate-300 shadow-2xl w-full max-w-[210mm] my-auto max-h-[94vh] overflow-y-auto">
              <div className="sticky top-0 z-10 bg-white flex flex-wrap items-center justify-between gap-2 p-3 border-b border-slate-200">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span className="text-[11px] font-bold text-slate-500 uppercase">Période :</span>
                  {(['Trimestre 1', 'Trimestre 2', 'Trimestre 3'] as const).map((term) => (
                    <button
                      key={term}
                      type="button"
                      onClick={() => setSelectedParentTerm(term)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-bold cursor-pointer ${selectedParentTerm === term ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
                    >
                      {term}
                    </button>
                  ))}
                </div>
                <div className="flex items-center gap-2">
                  {data && (
                    <button type="button" onClick={printSheet} className="px-3 py-1.5 rounded-lg text-xs font-bold bg-slate-900 hover:bg-slate-800 text-white flex items-center gap-1.5 cursor-pointer">
                      <FileText className="w-3.5 h-3.5" />
                      <span>Imprimer A4</span>
                    </button>
                  )}
                  <button type="button" onClick={() => setSelectedParentChild(null)} className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer" aria-label="Fermer">
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {data ? (
                <div id="official-receipt-printable">
                  <BulletinSheet {...data} />
                </div>
              ) : isPrimary ? (
                <div className="p-8 text-center space-y-2">
                  <p className="text-sm font-extrabold text-slate-900">Aucune note enregistrée pour {selectedParentChild.firstName} {selectedParentChild.lastName} ({selectedParentChild.grade}).</p>
                  <p className="text-xs text-slate-500">Saisissez les notes dans « Notes & Bulletins Primaire ».</p>
                  <Link href={`/${schoolSlug}/admin/primaire`} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700">
                    Ouvrir Notes & Bulletins Primaire
                  </Link>
                </div>
              ) : (
                <div className="p-8 text-center space-y-2">
                  <p className="text-sm font-extrabold text-slate-900">Bulletin de {selectedParentChild.firstName} {selectedParentChild.lastName} ({selectedParentChild.grade})</p>
                  <p className="text-xs text-slate-500">Le bulletin officiel du secondaire (notes, coefficients, rang) se consulte et s’imprime dans « Bulletins Secondaires ».</p>
                  <Link href={`/${schoolSlug}/admin/bulletins`} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700">
                    Ouvrir Bulletins Secondaires
                  </Link>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* ================= MODALE DE DIFFUSION WHATSAPP DIRECT ================= */}
      {showBroadcastModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-lg w-full p-6 sm:p-7 space-y-5 animate-in zoom-in-95 duration-200">
            <div className="flex items-start justify-between pb-3 border-b border-slate-100">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center font-bold">
                  <Send className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 font-heading">
                    Centre de Diffusion WhatsApp
                  </h3>
                  <p className="text-xs text-slate-400">
                    Confirmation avant envoi massif
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleCloseBroadcastModal}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl transition-colors cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Récapitulatif de la diffusion */}
            <div className="p-4 rounded-2xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
              <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/70">
                <span className="text-slate-500">Destinataires ciblés :</span>
                <span className="font-bold text-slate-900">{targetedRecipients.label}</span>
              </div>
              <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/70">
                <span className="text-slate-500">Nombre de parents :</span>
                <span className="font-extrabold text-emerald-700 font-mono text-sm">
                  {targetedRecipients.count} Parents
                </span>
              </div>
              <div className="flex items-center justify-between pb-1.5 border-b border-slate-200/70">
                <span className="text-slate-500">Canal :</span>
                <span className="font-bold text-slate-800">📲 WhatsApp Professionnel Direct</span>
              </div>
              <div className="space-y-1 pt-1">
                <span className="text-slate-500">Aperçu de l&apos;Objet :</span>
                <p className="font-bold text-slate-900">{composeSubject}</p>
              </div>
            </div>

            {/* Cas d'un groupe (plusieurs destinataires) : WhatsApp n'offre aucun envoi groupé
                automatique — chaque parent doit être ouvert et envoyé individuellement. On le dit
                clairement plutôt que de prétendre à une diffusion en un clic. */}
            {targetedRecipients.recipientsList.length > 1 ? (
              <>
                <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-[11px] text-amber-900 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <span>
                    WhatsApp ne permet pas d&apos;envoi groupé automatique : cliquez sur <strong>« Envoyer »</strong> pour
                    chaque parent ci-dessous — une fenêtre WhatsApp s&apos;ouvre déjà remplie, il ne reste qu&apos;à
                    confirmer l&apos;envoi dans WhatsApp.
                  </span>
                </div>

                <div className="flex items-center justify-between text-xs font-bold text-emerald-800 px-1">
                  <span>Progression réelle</span>
                  <span>{sentPhones.size} / {targetedRecipients.recipientsList.length} contacté(s)</span>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-emerald-600 transition-all duration-300 rounded-full"
                    style={{ width: `${(sentPhones.size / targetedRecipients.recipientsList.length) * 100}%` }}
                  />
                </div>

                <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                  {targetedRecipients.recipientsList.map((r) => {
                    const isSent = sentPhones.has(r.phone);
                    return (
                      <div
                        key={r.phone}
                        className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border text-xs ${isSent ? 'bg-emerald-50/60 border-emerald-200' : 'bg-slate-50 border-slate-200'}`}
                      >
                        <div className="min-w-0">
                          <p className="font-bold text-slate-900 truncate">{r.name}</p>
                          <p className="text-[10.5px] text-slate-500 font-mono">{r.phone}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleSendToOne(r.phone)}
                          className={`shrink-0 flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold transition-colors cursor-pointer ${
                            isSent
                              ? 'bg-emerald-100 text-emerald-700'
                              : 'bg-emerald-600 text-white hover:bg-emerald-700'
                          }`}
                        >
                          {isSent ? <><Check className="w-3 h-3" /> Envoyé</> : <><Send className="w-3 h-3" /> Envoyer</>}
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="pt-1">
                  <button
                    type="button"
                    onClick={handleCloseBroadcastModal}
                    className="w-full py-3 px-4 rounded-xl text-xs font-bold text-white bg-slate-800 hover:bg-slate-900 transition-all text-center cursor-pointer"
                  >
                    Terminer ({sentPhones.size} contacté{sentPhones.size > 1 ? 's' : ''})
                  </button>
                </div>
              </>
            ) : (
              <>
                {/* Barre de progression pendant l'envoi (cas d'un destinataire unique) */}
                {isBroadcasting && (
                  <div className="space-y-1.5 py-1">
                    <div className="flex items-center justify-between text-xs font-bold text-emerald-800">
                      <span>Ouverture de WhatsApp...</span>
                      <span>{broadcastProgress}%</span>
                    </div>
                    <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-emerald-600 transition-all duration-300 rounded-full"
                        style={{ width: `${broadcastProgress}%` }}
                      />
                    </div>
                  </div>
                )}

                {/* Actions */}
                <div className="flex items-center gap-3 pt-2">
                  <button
                    type="button"
                    disabled={isBroadcasting}
                    onClick={handleCloseBroadcastModal}
                    className="flex-1 py-3 px-4 rounded-xl text-xs font-semibold text-slate-700 bg-white border border-slate-200 hover:bg-slate-100 transition-all text-center cursor-pointer"
                  >
                    Annuler
                  </button>
                  <button
                    type="button"
                    disabled={isBroadcasting}
                    onClick={handleExecuteBroadcast}
                    className="flex-1 py-3 px-4 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-emerald-600 to-emerald-500 hover:from-emerald-700 hover:to-emerald-600 shadow-md shadow-emerald-600/30 transition-all text-center cursor-pointer flex items-center justify-center gap-2"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>Confirmer & Envoyer</span>
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
