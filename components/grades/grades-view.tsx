'use client';
import { serverNow, startServerClock } from '@/lib/client/server-clock';
import { askConfirm } from '@/components/ui/confirm-dialog';

import React, { useState, useMemo, useEffect, useRef } from 'react';
import { sortStudentsAlpha } from '@/lib/utils/alpha';
import { Student, School } from '@/lib/data/types';
import { canNotifyParents } from '@/lib/auth/roles';
import { useActiveTerm, TermChangeNotice } from '@/components/grades/use-active-term';
import { RESTRICTED_TERM_ROLES, TermLockNotice, TermUnlockRequests, isTermClosed, useTermUnlock } from '@/components/grades/term-lock';
import {
  getLiveStudents,
  getLiveSchool,
  getGradesPortalStatus,
  saveGradesPortalStatus,
  GradesPortalStatus,
  isAveragesOpen,
  isBulletinValidationOpen,
  isEntryOpen,
  DATA_UPDATED_EVENT,
} from '@/lib/data/live-store';
import { GenderBadge } from '@/components/ui/badge';
import { secondaryOverrideFor } from '@/lib/data/curriculum';
import { WindowControl } from '@/components/grades/window-control';
import { TeacherMessagesPanel } from '@/components/grades/teacher-messages';
import { downloadCsv } from '@/lib/utils/csv-download';
import { getTeacherScope, classAllowed, subjectAllowedIn, isConduite, onlyActiveClasses } from '@/lib/data/teacher-scope';
import { classesOfCycle, refreshExtraClasses } from '@/lib/data/school-structure';
import { getGradesSubmission, setGradesSubmission, type GradesSubmission } from '@/lib/data/grades-submissions';
import {
  getGradesConfig,
  saveGradesConfig,
  gradesConfigKey,
  noteValues,
  highestFilledIndex,
  GradesConfig,
  MAX_INTERROS,
  MAX_DEVOIRS,
  INTERROS_VISIBLE,
} from '@/lib/data/grades-config';
import {
  Settings2,
  Plus,
  Minus,
  BookOpen,
  Layers,
  Building2,  Printer,  Search,
  FileText,
  X,
  RotateCcw,
  Download,
  ExternalLink,
  FolderOpen,
  GraduationCap,
  Sparkles,
  Check,
  Lock,
  Unlock,
  ShieldAlert,
  ShieldCheck,
  AlertTriangle,
} from 'lucide-react';

// int1…intN (interrogations) et dev1…devN (devoirs) : leur nombre est fixé par l'école dans
// « Paramètres des notes » (lib/data/grades-config.ts).
interface GradeEntry {
  comp: string;
  customAppreciation?: string;
  [field: string]: string | undefined;
}

// Matières et coefficients normalisés pour chaque classe du Secondaire (Collège & Lycée)
export function getSubjectsForClass(grade: string): { name: string; coeff: number }[] {
  // Matières / coefficients personnalisés par la Direction (page « Matières & barème »).
  const custom = secondaryOverrideFor(grade);
  if (custom && custom.length) return custom.map((s) => ({ ...s }));
  return defaultSubjectsForClass(grade);
}

export function defaultSubjectsForClass(grade: string): { name: string; coeff: number }[] {
  const g = grade.toLowerCase();
  // 6ème et 5ème (Mêmes matières et coefficients)
  if (g.includes('6') || g.includes('5')) {
    return [
      { name: 'Français', coeff: 3 },
      { name: 'Mathématiques', coeff: 3 },
      { name: 'Anglais', coeff: 2 },
      { name: 'Arabe', coeff: 1 },
      { name: 'Physique-Chimie', coeff: 2 },
      { name: 'Sciences de la Vie et de la Terre (SVT)', coeff: 2 },
      { name: 'Histoire-Géographie', coeff: 2 },
      { name: 'Éducation aux Droits de l’Homme (EDHC)', coeff: 1 },
      { name: 'Éducation Physique et Sportive (EPS)', coeff: 1 },
      { name: 'Conduite', coeff: 1 },
      { name: 'Arts Plastiques / Éducation Musicale', coeff: 1 },
    ];
  }

  // 4ème et 3ème (Mêmes matières et coefficients)
  if (g.includes('4') || g.includes('3')) {
    return [
      { name: 'Français', coeff: 4 },
      { name: 'Mathématiques', coeff: 3 },
      { name: 'Anglais', coeff: 2 },
      { name: 'Arabe', coeff: 1 },
      { name: 'Histoire-Géographie', coeff: 2 },
      { name: 'Physique-Chimie', coeff: 2 },
      { name: 'Sciences de la Vie et de la Terre (SVT)', coeff: 2 },
      { name: 'Langues Vivantes (Espagnol / Allemand)', coeff: 1 },
      { name: 'Éducation aux Droits de l’Homme (EDHC)', coeff: 1 },
      { name: 'Arts Plastiques / Éducation Musicale', coeff: 1 },
      { name: 'Éducation Physique et Sportive (EPS)', coeff: 1 },
      { name: 'Conduite', coeff: 1 },
    ];
  }

  // Lycée (2nde, 1ère, Terminale)
  return [
    { name: 'Français', coeff: g.includes('a') ? 4 : 3 },
    { name: 'Philosophie', coeff: g.includes('tle') ? 4 : 3 },
    { name: 'Mathématiques', coeff: g.includes('c') || g.includes('d') ? 5 : 4 },
    { name: 'Physique-Chimie', coeff: 4 },
    { name: 'Sciences de la Vie et de la Terre (SVT)', coeff: 4 },
    { name: 'Histoire-Géographie', coeff: 2 },
    { name: 'Anglais', coeff: 3 },
      { name: 'Arabe', coeff: 1 },
    { name: 'Langues Vivantes (Espagnol / Allemand)', coeff: 2 },
    { name: 'Éducation Physique et Sportive (EPS)', coeff: 1 },
    { name: 'Conduite', coeff: 1 },
  ];
}

// Base de fiches de cours pédagogiques conformes aux programmes officiels MENA
interface LessonSheet {
  id: string;
  grade: string;
  subject: string;
  term: string;
  chapterNumber: number;
  title: string;
  duration: string;
  prerequisites: string;
  objectives: string[];
  materials: string;
  summaryContent: string;
  activities: { step: string; teacherRole: string; studentRole: string; duration: string }[];
  evaluation: string;
}

const mockLessonSheets: LessonSheet[] = [
  // Mathématiques Collège
  {
    id: 'math-6e-01',
    grade: '6ème',
    subject: 'Mathématiques',
    term: 'Trimestre 1',
    chapterNumber: 1,
    title: 'Nombres entiers naturels et décimaux : Écriture et Comparaison',
    duration: '4 heures (2 séances de 2h)',
    prerequisites: 'Numération du primaire (CP1 à CM2), tables de multiplication.',
    objectives: [
      'Lire et écrire les nombres entiers et décimaux sous forme chiffrée et en lettres.',
      'Identifier la valeur de position de chaque chiffre (unités, dixièmes, centièmes).',
      'Comparer, ranger par ordre croissant/décroissant et encadrer des décimaux.',
    ],
    materials: 'Tableau, règle graduée, fiches d’exercices élèves, calculatrice basique.',
    summaryContent: 'Un nombre décimal est composé d’une partie entière et d’une partie décimale séparées par une virgule. La comparaison s’effectue d’abord sur la partie entière, puis rang par rang sur la partie décimale.',
    activities: [
      { step: '1. Phase d’accroche / Situation problème', teacherRole: 'Pose un problème de pesée de denrées au marché.', studentRole: 'Émettent des hypothèses et comparent les valeurs.', duration: '15 min' },
      { step: '2. Découverte & Structuration', teacherRole: 'Guide l’institutionnalisation de la règle de comparaison.', studentRole: 'Rédigent la trace écrite dans le cahier de cours.', duration: '40 min' },
      { step: '3. Application & Entraînement', teacherRole: 'Distribue les exercices d’application gradués.', studentRole: 'Résolvent individuellement puis en binômes.', duration: '45 min' },
      { step: '4. Évaluation formative', teacherRole: 'Contrôle rapide sur ardoise et correction immédiate.', studentRole: 'Auto-évaluation et remédiation.', duration: '20 min' },
    ],
    evaluation: 'Exercices d’encadrement au dixième près et problème d’achat avec monnaie.',
  },
  {
    id: 'fr-6e-01',
    grade: '6ème',
    subject: 'Français & Expression Écrite',
    term: 'Trimestre 1',
    chapterNumber: 1,
    title: 'Le schéma narratif du conte africain traditionnel',
    duration: '3 heures',
    prerequisites: 'Lecture courante, identification des personnages principaux.',
    objectives: [
      'Identifier les 5 étapes du schéma narratif (Situation initiale, Élément perturbateur, Péripéties, Dénouement, Situation finale).',
      'Repérer les formules d’ouverture et de clôture des contes traditionnels ivoiriens.',
      'Produire un court récit structuré respectant les étapes.',
    ],
    materials: 'Extrait de contes de Bernard Dadié ou Amadou Hampâté Bâ.',
    summaryContent: 'Le conte commence par une situation d’équilibre ("Il était une fois..."), rompue par un événement déclencheur. Le héros surmonte des épreuves grâce à des adjuvants avant de rétablir l’harmonie.',
    activities: [
      { step: '1. Lecture magistrale du conte', teacherRole: 'Lit expressivement le texte support.', studentRole: 'Écoute active et repérage des protagonistes.', duration: '20 min' },
      { step: '2. Analyse textuelle', teacherRole: 'Questionne sur l’évolution de l’intrigue.', studentRole: 'Découpent le texte en séquences narratives.', duration: '35 min' },
      { step: '3. Production écrite guidée', teacherRole: 'Donne une amorce et guide l’écriture de la péripétie.', studentRole: 'Rédigent un paragraphe narratif.', duration: '45 min' },
    ],
    evaluation: 'QCM de repérage des étapes et rédaction du dénouement.',
  },
  {
    id: 'pc-3e-01',
    grade: '3ème',
    subject: 'Physique-Chimie',
    term: 'Trimestre 1',
    chapterNumber: 1,
    title: 'Les solutions aqueuses acides, basiques et neutres : Mesure du pH',
    duration: '3 heures (TP inclus)',
    prerequisites: 'Notion de mélange, ions en solution.',
    objectives: [
      'Définir le pH d’une solution aqueuse (échelle de 0 à 14).',
      'Mesurer le pH à l’aide du papier pH et d’un pH-mètre.',
      'Classer les solutions du quotidien (jus de citron, eau savonneuse, eau pure).',
      'Appliquer les règles de sécurité en chimie.',
    ],
    materials: 'Tubes à essais, papier indicateur de pH, jus de citron, vinaigre, soude diluée, eau distillée.',
    summaryContent: 'Une solution est acide si pH < 7, neutre si pH = 7, basique si pH > 7. L’acidité est due à la présence d’ions H+ et la basicité aux ions OH-.',
    activities: [
      { step: '1. Expérience de laboratoire', teacherRole: 'Présente les échantillons et les consignes de sécurité.', studentRole: 'Réalisent les tests au papier pH en petits groupes.', duration: '40 min' },
      { step: '2. Interprétation des mesures', teacherRole: 'Centralise les résultats au tableau.', studentRole: 'Classent les solutions sur l’échelle de pH.', duration: '30 min' },
      { step: '3. Synthèse de cours', teacherRole: 'Formalise les définitions et équations ioniques.', studentRole: 'Notent le cours et les pictogrammes de sécurité.', duration: '30 min' },
    ],
    evaluation: 'Interprétation d’un test de pH inconnu et identification des ions majoritaires.',
  },
  {
    id: 'svt-3e-01',
    grade: '3ème',
    subject: 'Sciences de la Vie et de la Terre (SVT)',
    term: 'Trimestre 1',
    chapterNumber: 1,
    title: 'La transmission de l’information génétique : Chromosomes et Caryotype',
    duration: '4 heures',
    prerequisites: 'Structure de la cellule (noyau, cytoplasme, membrane).',
    objectives: [
      'Identifier les chromosomes comme support de l’information génétique.',
      'Analyser un caryotype humain (23 paires dont les chromosomes sexuels XX / XY).',
      'Expliquer l’origine des anomalies chromosomiques (ex: Trisomie 21).',
    ],
    materials: 'Microscope, photographies de caryotypes, schémas de mitose.',
    summaryContent: 'Chaque cellule humaine possède 46 chromosomes répartis en 23 paires. La 23ème paire détermine le sexe chromosomique (XX chez la femme, XY chez l’homme).',
    activities: [
      { step: '1. Observation microscopique', teacherRole: 'Guide la mise au point sur des cellules de racine d’oignon.', studentRole: 'Observent les filaments chromosomiques.', duration: '30 min' },
      { step: '2. Atelier Caryotype', teacherRole: 'Distribue les paires de chromosomes à apparier.', studentRole: 'Classent par ordre de taille et identifient la formule.', duration: '45 min' },
    ],
    evaluation: 'Détermination du sexe et dépistage d’anomalie sur un caryotype donné.',
  },
  {
    id: 'math-tle-01',
    grade: 'Terminale C',
    subject: 'Mathématiques',
    term: 'Trimestre 1',
    chapterNumber: 1,
    title: 'Continuité, Limites et Dérivabilité des fonctions numériques',
    duration: '6 heures',
    prerequisites: 'Dérivation en 1ère, calcul algébrique.',
    objectives: [
      'Calculer des limites indéterminées par factorisation, quantité conjuguée et taux d’accroissement.',
      'Appliquer le Théorème des Valeurs Intermédiaires (TVI) et son corollaire (Bijection).',
      'Étudier la dérivabilité d’une fonction et interpréter géométriquement.',
    ],
    materials: 'Calculatrice graphique, fiches d’annales BAC MENA.',
    summaryContent: 'Une fonction f est continue en x0 si lim f(x) = f(x0). Le TVI garantit l’existence de solutions pour l’équation f(x)=k sur un intervalle fermé borné.',
    activities: [
      { step: '1. Démonstration du TVI', teacherRole: 'Expose la démonstration rigoureuse.', studentRole: 'Analysent les hypothèses de continuité et de stricte monotonie.', duration: '45 min' },
      { step: '2. Résolution d’annales BAC', teacherRole: 'Sélectionne des sujets type BAC Côte d’Ivoire.', studentRole: 'Rédigent la preuve d’unicité de solution.', duration: '60 min' },
    ],
    evaluation: 'Problème de synthèse type BAC avec étude complète de fonction et TVI.',
  },
  {
    id: 'philo-tle-01',
    grade: 'Terminale A',
    subject: 'Philosophie',
    term: 'Trimestre 1',
    chapterNumber: 1,
    title: 'La Conscience, l’Inconscient et le Sujet : Liberté ou Déterminisme ?',
    duration: '4 heures',
    prerequisites: 'Méthodologie de la dissertation philosophique.',
    objectives: [
      'Définir la conscience (réflexive, morale, psychologique) selon Descartes et Kant.',
      'Analyser l’hypothèse freudienne de l’inconscient (Ça, Moi, Surmoi).',
      'Débattre de la portée de la liberté humaine face aux pulsions inconscientes.',
    ],
    materials: 'Textes de René Descartes (Méditations) et Sigmund Freud (Introduction à la psychanalyse).',
    summaryContent: 'Alors que Descartes pose le Cogito comme fondement de la certitude et de la liberté du sujet, Freud démontre que "le Moi n’est pas maître dans sa propre maison", introduisant la notion de déterminisme psychique.',
    activities: [
      { step: '1. Explication de texte guidée', teacherRole: 'Présente le problème philosophique.', studentRole: 'Dégagent la thèse, le thème et les enjeux du texte.', duration: '45 min' },
      { step: '2. Débat philosophique structuré', teacherRole: 'Anime la controverse Descartes vs Freud.', studentRole: 'Argumentent avec rigueur conceptuelle.', duration: '40 min' },
    ],
    evaluation: 'Plan détaillé de dissertation : "L’inconscient est-il un obstacle à la liberté ?"',
  },
];

interface GradesViewProps {
  initialStudents: Student[];
  school: School;
  schoolSlug: string;
}

export function GradesView({
  initialStudents,
  school,
  schoolSlug,
}: GradesViewProps) {
  const [students, setStudents] = useState<Student[]>(initialStudents);
  const [currentSchool, setCurrentSchool] = useState<School>(school);

  // 2 Blocs : 'secondaire' (collège + lycée fusionnés) | 'pedagogie'
  const [activeTab, setActiveTab] = useState<'secondaire' | 'pedagogie'>('secondaire');
  const [selectedClass, setSelectedClass] = useState<string>('6ème');
  const [selectedSubject, setSelectedSubject] = useState<string>('Français');
  const [selectedTerm, setSelectedTerm] = useState<'Trimestre 1' | 'Trimestre 2' | 'Trimestre 3'>('Trimestre 1');
  const [searchQuery, setSearchQuery] = useState('');

  // Le trimestre suit les dates de fin saisies dans Paramètres : passage automatique + message.
  const { notice: termNotice, dismiss: dismissTermNotice } = useActiveTerm(schoolSlug, currentSchool.currentTerm);
  useEffect(() => {
    const t = currentSchool.currentTerm;
    if (t === 'Trimestre 1' || t === 'Trimestre 2' || t === 'Trimestre 3') setSelectedTerm(t);
  }, [currentSchool.currentTerm]);

  // État d'ouverture / fermeture des portails de saisie des notes (Contrôle Administrateur)
  const [portalStatus, setPortalStatus] = useState<GradesPortalStatus>(() => {
    return getGradesPortalStatus(schoolSlug);
  });

  useEffect(() => {
    const loadPortal = () => {
      setPortalStatus(getGradesPortalStatus(schoolSlug));
    };
    loadPortal();
    window.addEventListener(DATA_UPDATED_EVENT, loadPortal);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, loadPortal);
  }, [schoolSlug]);

  // Les moyennes s'ouvrent/se ferment (ou à heure programmée) pour les enseignants : on
  // réévalue toutes les 20 s pour que l'ouverture automatique se fasse à l'heure dite.
  const [nowTick, setNowTick] = useState(() => {
    startServerClock();
    return serverNow();
  });
  useEffect(() => {
    const t = window.setInterval(() => setNowTick(serverNow()), 5000);
    return () => window.clearInterval(t);
  }, []);
  const entryOpen = isEntryOpen(portalStatus, nowTick);
  const averagesOpenNow = isAveragesOpen(portalStatus, nowTick);
  // La clôture des notes par l'enseignant n'est possible que lorsque la Direction a OUVERT la validation
  // des bulletins (page Bulletins Secondaires). La Direction elle-même n'est pas concernée.
  const closureWindowOpen = isBulletinValidationOpen(portalStatus, nowTick);
  const updateAverages = (patch: Partial<GradesPortalStatus>) => {
    const updated: GradesPortalStatus = {
      ...portalStatus,
      ...patch,
      updatedBy: currentSchool.directorName || currentSchool.founderName || 'Direction des Études',
      updatedAt: new Date().toLocaleDateString('fr-FR'),
    };
    setPortalStatus(updated);
    saveGradesPortalStatus(schoolSlug, updated);
  };

  const handleTogglePortal = () => {
    if (!canEditGradesConfig) return;
    const nextOpen = !portalStatus.isOpen;
    const updated: GradesPortalStatus = {
      ...portalStatus,
      isOpen: nextOpen,
      entryMode: nextOpen ? 'open' : 'closed',
      closedMessage: 'Les portails de saisie des notes sont actuellement fermés par la Direction des Études. Veuillez contacter l’administrateur pour ouvrir l’accès.',
      updatedBy: currentSchool.directorName || currentSchool.founderName || 'Direction des Études',
      updatedAt: new Date().toLocaleDateString('fr-FR'),
    };
    setPortalStatus(updated);
    saveGradesPortalStatus(schoolSlug, updated);
  };

  // Modale pour voir une fiche de cours détaillée
  const [selectedLessonModal, setSelectedLessonModal] = useState<LessonSheet | null>(null);

  // Synchronisation des élèves et de l'école
  useEffect(() => {
    setStudents(getLiveStudents(initialStudents, schoolSlug));
    setCurrentSchool(getLiveSchool(schoolSlug, school));

    const handleUpdate = () => {
      setStudents(getLiveStudents(initialStudents, schoolSlug));
      setCurrentSchool(getLiveSchool(schoolSlug, school));
    };
    window.addEventListener(DATA_UPDATED_EVENT, handleUpdate);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, handleUpdate);
  }, [initialStudents, schoolSlug, school]);

  // Config des cycles
  const [scopeTick, setScopeTick] = useState(0);
  useEffect(() => {
    const on = () => {
      refreshExtraClasses(schoolSlug);
      setScopeTick((t) => t + 1);
    };
    on();
    window.addEventListener(DATA_UPDATED_EVENT, on);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, on);
  }, [schoolSlug]);
  // Un enseignant ne voit que ses classes, ses matières ; la Conduite revient au professeur principal.
  const teacherScope = useMemo(() => getTeacherScope(schoolSlug), [schoolSlug, scopeTick]);
  const cyclesConfig = useMemo(() => {
    return {
      secondaire: {
        label: 'Secondaire (6ème à Terminale)',
        sub: 'Saisie & gestion des notes trimestrielles',
        icon: GraduationCap,
        classes: onlyActiveClasses(schoolSlug, classesOfCycle(currentSchool, 'secondaire')).filter(
          (c) => classAllowed(teacherScope, c) && getSubjectsForClass(c).some((sub) => subjectAllowedIn(teacherScope, c, sub.name))
        ),
      },
      pedagogie: {
        label: 'Pédagogie & Fiches de Cours',
        sub: 'Fiches de préparation, leçons & ressources MENA',
        icon: BookOpen,
        classes: ['6ème', '5ème', '4ème', '3ème', '2nde A', '1ère D', 'Tle D'],
      },
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentSchool, teacherScope, scopeTick]);

  const currentSubjects = useMemo(() => {
    const all = getSubjectsForClass(selectedClass);
    if (!teacherScope) return all;
    return all.filter((sub) => subjectAllowedIn(teacherScope, selectedClass, sub.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedClass, teacherScope, scopeTick]);

  // Si la matière sélectionnée n'est pas dans la liste de la classe, sélectionner la 1ère
  useEffect(() => {
    if (activeTab === 'pedagogie') return;
    const exists = currentSubjects.some((s) => s.name === selectedSubject);
    if (!exists && currentSubjects.length > 0) {
      setSelectedSubject(currentSubjects[0].name);
    }
  }, [selectedClass, currentSubjects, selectedSubject, activeTab]);

  // La classe choisie reste toujours parmi celles autorisées (enseignant : seulement les siennes).
  useEffect(() => {
    if (activeTab === 'pedagogie') return;
    const list = cyclesConfig.secondaire.classes;
    if (list.length > 0 && !list.includes(selectedClass)) setSelectedClass(list[0]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cyclesConfig, selectedClass, activeTab]);

  const handleTabChange = (tab: 'secondaire' | 'pedagogie') => {
    setActiveTab(tab);
    if (tab === 'secondaire') {
      setSelectedClass('6ème');
      setSelectedSubject(getSubjectsForClass('6ème')[0].name);
    } else {
      setSelectedClass('6ème');
      setSelectedSubject('Toutes les matières');
    }
  };

  // Liste des élèves de la classe sélectionnée (pour les notes)
  const classStudents = useMemo(() => {
    return sortStudentsAlpha(students.filter((s) => s.grade === selectedClass));
  }, [students, selectedClass]);

  // Clé de stockage pour les notes
  const storageKey = `schoolflow_grades_${schoolSlug}_${selectedClass}_${selectedSubject.replace(/\s+/g, '_')}_${selectedTerm.replace(/\s+/g, '_')}`;

  // État local des notes (Initialisé à vide)
  const [gradesMap, setGradesMap] = useState<Record<string, GradeEntry>>({});

  // Cases réellement modifiées à l'écran depuis le dernier chargement. À l'enregistrement, seules
  // elles sont appliquées sur la version la plus fraîche (base) : un écran resté ouvert ne peut
  // plus effacer, avec ses cases vides, les notes saisies entre-temps sur un autre appareil.
  const editedRef = useRef<Record<string, Partial<GradeEntry>>>({});

  // Paramètres des notes : nombre d'interrogations et de devoirs fixé par l'école.
  const [gradesConfig, setGradesConfig] = useState<GradesConfig>(() => getGradesConfig(schoolSlug));
  const [showGradesSettings, setShowGradesSettings] = useState(false);
  const [canEditGradesConfig, setCanEditGradesConfig] = useState(false);
  // Envoi des notes aux parents : Direction seulement (Directeur, Secrétaire, Fondateurs, Informaticien…).
  const [canSendToParents, setCanSendToParents] = useState(false);
  // La Direction voit toujours les moyennes ; les enseignants seulement quand elles sont ouvertes.
  const averagesVisible = canEditGradesConfig || averagesOpenNow;
  useEffect(() => {
    setGradesConfig(getGradesConfig(schoolSlug));
    try {
      const session = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || 'null');
      setCanEditGradesConfig(session?.roleId === 'fondateur' || session?.roleId === 'fondateur_adjoint' || session?.roleId === 'directeur');
      setCanSendToParents(canNotifyParents(session?.roleId));
    } catch (e) {
      setCanEditGradesConfig(false);
      setCanSendToParents(false);
    }
    // Le nombre d'interrogations / devoirs est fixé par la Direction pour TOUS les enseignants.
    // On relit la valeur à chaque synchronisation (et toutes les 20 s), sans dépendre de la liste
    // des clés de l'événement : un enseignant qui ouvrait la page avant l'arrivée des paramètres
    // gardait sinon les valeurs par défaut (5 interrogations, 2 devoirs).
    const handleCfg = () => {
      const next = getGradesConfig(schoolSlug);
      setGradesConfig((prev) => (prev.interros === next.interros && prev.devoirs === next.devoirs ? prev : next));
    };
    window.addEventListener(DATA_UPDATED_EVENT, handleCfg);
    const cfgTimer = window.setInterval(handleCfg, 20000);
    return () => {
      window.removeEventListener(DATA_UPDATED_EVENT, handleCfg);
      window.clearInterval(cfgTimer);
    };
  }, [schoolSlug]);

  // Circuit de validation : l'enseignant clôture sa matière ; clôturée, elle est verrouillée pour
  // lui (la Direction peut toujours corriger ou rouvrir).
  const [submission, setSubmission] = useState<GradesSubmission | null>(null);
  useEffect(() => {
    const load = () => setSubmission(getGradesSubmission(schoolSlug, selectedClass, selectedSubject, selectedTerm));
    load();
    window.addEventListener(DATA_UPDATED_EVENT, load);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, load);
  }, [schoolSlug, selectedClass, selectedSubject, selectedTerm]);
  const submittedLocked = !!submission && !canEditGradesConfig;
  // Trimestre terminé (date de fin dépassée) : l'enseignant demande l'autorisation de la Direction.
  const [sessionRole, setSessionRole] = useState('');
  useEffect(() => {
    try {
      setSessionRole(String(JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || '{}').roleId || ''));
    } catch {}
  }, []);
  const termClosedNow = isTermClosed(currentSchool.termEnds, selectedTerm, new Date(nowTick));
  const termUnlock = useTermUnlock(RESTRICTED_TERM_ROLES.includes(sessionRole), selectedTerm, termClosedNow);
  const inputsLocked = (!entryOpen && !canEditGradesConfig) || submittedLocked || termUnlock.locked;
  const actorName = () => {
    try {
      const s = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || 'null');
      return s?.name || s?.fullName || s?.username || 'Enseignant';
    } catch {
      return 'Enseignant';
    }
  };
  const handleSubmitSubject = async () => {
    if (!entryOpen) return;
    if (!canEditGradesConfig && !closureWindowOpen) {
      alert('La clôture des notes est fermée.\n\nLa Direction doit d’abord ouvrir la validation des bulletins (page Bulletins Secondaires). Vous pourrez alors clôturer vos notes.');
      return;
    }
    const filled = Object.values(gradesMap).some(
      (e) => noteValues(e as any, 'int').length > 0 || noteValues(e as any, 'dev').length > 0 || String((e as any)?.comp ?? '').trim() !== ''
    );
    if (!filled) {
      alert('Aucune note saisie : saisissez au moins une note avant de clôturer cette matière.');
      return;
    }
    // Un élève ne peut pas avoir une moyenne de zéro faute de notes : tous doivent avoir au moins une note.
    const hasNotes = (e: any) => !!e && (noteValues(e, 'int').length > 0 || noteValues(e, 'dev').length > 0 || String(e?.comp ?? '').trim() !== '');
    const missing = classStudents.filter((s) => !hasNotes((gradesMap as any)[s.id]));
    if (missing.length > 0) {
      alert(
        `Clôture impossible : ${missing.length} élève(s) n’ont encore aucune note en ${selectedSubject} (${selectedTerm}) :\n` +
          missing.slice(0, 8).map((s) => `• ${s.fullName}`).join('\n') +
          (missing.length > 8 ? `\n… et ${missing.length - 8} autre(s)` : '') +
          '\n\nSaisissez les notes de tous les élèves avant de clôturer.'
      );
      return;
    }
    if (
      !(await askConfirm(
        `Clôturer les notes de ${selectedSubject} (${selectedClass}, ${selectedTerm}) ? Vous ne pourrez plus les modifier ; seule la Direction pourra les rouvrir.`,
        { confirmLabel: 'Clôturer' }
      ))
    )
      return;
    persistEditedGrades(storageKey);
    setGradesSubmission(schoolSlug, selectedClass, selectedSubject, selectedTerm, actorName());
    setSubmission(getGradesSubmission(schoolSlug, selectedClass, selectedSubject, selectedTerm));
  };
  const handleReopenSubject = async () => {
    if (!canEditGradesConfig) return;
    if (!(await askConfirm(`Rouvrir les notes de ${selectedSubject} (${selectedClass}, ${selectedTerm}) pour correction ?`, { confirmLabel: 'Rouvrir' }))) return;
    setGradesSubmission(schoolSlug, selectedClass, selectedSubject, selectedTerm, null);
    setSubmission(null);
  };

  const updateGradesConfig = (patch: Partial<GradesConfig>) => {
    setGradesConfig((prev) => saveGradesConfig(schoolSlug, { ...prev, ...patch }));
  };

  // Notes arrivées d'un autre appareil (base, via cloud-kv) : on les affiche en gardant les
  // cases en cours de saisie sur cet écran.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleCloud = (e: Event) => {
      const keys: string[] = (e as CustomEvent)?.detail?.keys || [];
      if (!keys.includes(storageKey)) return;
      try {
        const raw = localStorage.getItem(storageKey);
        const fresh: Record<string, GradeEntry> = raw ? JSON.parse(raw) : {};
        setGradesMap((prev) => {
          const next: Record<string, GradeEntry> = { ...prev, ...fresh };
          for (const [id, fields] of Object.entries(editedRef.current)) {
            next[id] = { ...(next[id] || prev[id]), ...fields } as GradeEntry;
          }
          return next;
        });
      } catch (err) {}
    };
    window.addEventListener(DATA_UPDATED_EVENT, handleCloud);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, handleCloud);
  }, [storageKey]);

  // SAUVEGARDE AUTOMATIQUE (cause de « les notes disparaissent ») : avant, la saisie n'était
  // écrite qu'au clic sur « Enregistrer » ; un enseignant qui oubliait ce clic, ou dont l'écran
  // rechargeait la liste des élèves en arrière-plan, perdait tout. Désormais chaque note tapée est
  // écrite (puis envoyée en base) moins d'une seconde plus tard, et aussi avant tout changement de
  // classe / matière / trimestre.
  const gradesMapRef = useRef<Record<string, GradeEntry>>({});
  gradesMapRef.current = gradesMap;
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const persistEditedGrades = (key: string): boolean => {
    if (typeof window === 'undefined') return false;
    if (Object.keys(editedRef.current).length === 0) return true;
    try {
      const raw = localStorage.getItem(key);
      const fresh: Record<string, GradeEntry> = raw ? JSON.parse(raw) : {};
      const merged: Record<string, GradeEntry> = { ...gradesMapRef.current, ...fresh };
      for (const [id, fields] of Object.entries(editedRef.current)) {
        merged[id] = { ...(merged[id] || gradesMapRef.current[id]), ...fields } as GradeEntry;
      }
      localStorage.setItem(key, JSON.stringify(merged));
      editedRef.current = {};
      setGradesMap(merged);
      return true;
    } catch (e) {
      return false;
    }
  };

  // Page fermée ou mise en arrière-plan juste après la frappe : on écrit sans attendre le délai.
  useEffect(() => {
    const flush = () => {
      persistEditedGrades(storageKey);
    };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, [storageKey]);

  // Charger les notes depuis localStorage ou laisser complètement vide
  useEffect(() => {
    if (activeTab === 'pedagogie') return;
    const keyAtLoad = storageKey;
    const flushBeforeReload = () => {
      // Avant de recharger (autre classe, élèves rechargés…), on écrit ce qui était en cours de saisie.
      if (autosaveTimer.current) {
        clearTimeout(autosaveTimer.current);
        autosaveTimer.current = null;
      }
      persistEditedGrades(keyAtLoad);
    };
    if (typeof window !== 'undefined') {
      try {
        const saved = localStorage.getItem(storageKey);
        if (saved) {
          setGradesMap(JSON.parse(saved));
          return flushBeforeReload;
        }
      } catch (e) {
        // ignore
      }
    }

    // Par défaut : champs de notes strictement vides
    const emptyMap: Record<string, GradeEntry> = {};
    classStudents.forEach((stu) => {
      emptyMap[stu.id] = {
        int1: '',
        int2: '',
        int3: '',
        int4: '',
        int5: '',
        dev1: '',
        dev2: '',
        comp: '',
        customAppreciation: '',
      };
    });
    setGradesMap(emptyMap);
    return flushBeforeReload;
  }, [selectedClass, selectedSubject, selectedTerm, classStudents.length, storageKey, activeTab]);

  // Modification d'une note
  const handleNoteChange = (studentId: string, field: keyof GradeEntry, rawVal: string) => {
    // Notes (pas l'appréciation) : virgule acceptée (« 12,5 » → 12.5), chiffres seulement, de 0
    // à 20. Avant, un téléphone au clavier français pouvait refuser « 12,5 » dans un champ
    // numérique et la note disparaissait sans message.
    if (inputsLocked) return;
    let val = rawVal;
    if (field !== 'customAppreciation') {
      val = rawVal.replace(',', '.').replace(/[^0-9.]/g, '');
      const firstDot = val.indexOf('.');
      if (firstDot >= 0) val = val.slice(0, firstDot + 1) + val.slice(firstDot + 1).replace(/\./g, '');
      if (val !== '' && Number(val) > 20) return;
    }
    // Conduite : une seule note ; d'anciennes notes d'interrogation ou de devoir sont vidées.
    const extra: Partial<GradeEntry> = {};
    if (isConduite(selectedSubject)) Object.keys(gradesMap[studentId] || {}).filter((k) => /^(int|dev)\d+$/.test(k)).forEach((k) => (extra[k] = ''));
    editedRef.current = {
      ...editedRef.current,
      [studentId]: { ...(editedRef.current[studentId] || {}), ...extra, [field]: val },
    };
    setGradesMap((prev) => ({
      ...prev,
      [studentId]: {
        ...(prev[studentId] || {
          int1: '',
          int2: '',
          int3: '',
          int4: '',
          int5: '',
          dev1: '',
          dev2: '',
          comp: '',
          customAppreciation: '',
        }),
        ...extra,
        [field]: val,
      },
    }));
    // Sauvegarde automatique (voir persistEditedGrades) : 0,8 s après la dernière frappe.
    if (entryOpen || canEditGradesConfig) {
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
      const keyAtTyping = storageKey;
      autosaveTimer.current = setTimeout(() => {
        autosaveTimer.current = null;
        persistEditedGrades(keyAtTyping);
      }, 800);
    }
  };

  // Vider toutes les notes de la classe
  const handleResetAllGrades = async () => {
    if (await askConfirm(`Voulez-vous réinitialiser et effacer toutes les notes de la classe de ${selectedClass} en ${selectedSubject} (${selectedTerm}) ?`)) {
      const emptyMap: Record<string, GradeEntry> = {};
      classStudents.forEach((stu) => {
        emptyMap[stu.id] = {
          int1: '',
          int2: '',
          int3: '',
          int4: '',
          int5: '',
          dev1: '',
          dev2: '',
          comp: '',
          customAppreciation: '',
        };
      });
      setGradesMap(emptyMap);
      editedRef.current = {};
      if (typeof window !== 'undefined') {
        // Écrit une feuille vide (et non un effacement) pour que la remise à zéro parte en base.
        localStorage.setItem(storageKey, JSON.stringify(emptyMap));
      }
    }
  };

  // Colonnes affichées : le nombre fixé par l'école, jamais moins que la dernière colonne déjà
  // remplie (une note saisie ne disparaît jamais de l'écran).
  const interroCols = Math.max(gradesConfig.interros, highestFilledIndex(Object.values(gradesMap), 'int'));
  const devoirCols = Math.max(gradesConfig.devoirs, highestFilledIndex(Object.values(gradesMap), 'dev'));
  const interroFields = Array.from({ length: interroCols }, (_, i) => `int${i + 1}`);
  const devoirFields = Array.from({ length: devoirCols }, (_, i) => `dev${i + 1}`);
  // Envoi aux parents : un choix PAR élève (interrogation 1, 2…, devoir 1, 2…, composition ou
  // moyenne), puis WhatsApp ou SMS. Le message est déjà rédigé avec la note choisie.
  const [sendChoice, setSendChoice] = useState<Record<string, string>>({});
  const notesMessage = (
    studentId: string,
    grades: GradeEntry,
    fullName: string,
    grade: string,
    sendWhat: string,
    moyenne: number | null
  ): { phone: string; text: string } | null => {
    if (!sendWhat) return null;
    const stu = classStudents.find((s) => s.id === studentId);
    const digits = String(stu?.whatsappPhone || stu?.guardianPhone || '').replace(/\D/g, '');
    if (digits.length < 8) return null;
    const phone = digits.startsWith('225') ? digits : `225${digits}`;
    const num = (v: number) => String(v).replace('.', ',');
    let body: string;
    if (sendWhat === 'moy') {
      if (moyenne === null) return null;
      body = `📊 Moyenne : *${num(moyenne)}/20*`;
    } else if (sendWhat === 'comp') {
      const v = parseFloat(String(grades.comp ?? ''));
      if (isNaN(v)) return null;
      body = `🎯 Composition : *${num(v)}/20*`;
    } else {
      const isInt = sendWhat.startsWith('int');
      const n = sendWhat.replace(/\D/g, '');
      const v = parseFloat(String((grades as any)[sendWhat] ?? ''));
      if (isNaN(v)) return null; // pas de note pour cet élève : rien à envoyer
      body = `${isInt ? '📝' : '📚'} ${isInt ? `Interrogation ${n}` : `Devoir ${n}`} : *${num(v)}/20*`;
    }
    const text =
      `*${String(currentSchool.name || '').toUpperCase()}*\n\n` +
      `Chers parents,\n\n` +
      `Votre enfant *${fullName}* (classe de *${grade}*) a obtenu en *${selectedSubject}* (${selectedTerm}) :\n\n` +
      `${body}\n\n` +
      `Merci de regarder la feuille d’interrogation, de la *signer* et de la faire revenir à l’école avec votre enfant.\n\n` +
      `_Direction des Études — ${currentSchool.shortName || currentSchool.name}_`;
    return { phone, text };
  };

  // Affichage : 5 interrogations d'emblée, le reste sur demande (les notes comptent toutes).
  const [showAllInterros, setShowAllInterros] = useState(false);
  // Replié : au moins 5 colonnes, sinon jusqu'à la dernière interrogation saisie. La largeur ne
  // diminue pas pendant qu'on corrige une note de la même feuille.
  const keptCols = useRef({ key: '', n: 0 });
  if (keptCols.current.key !== storageKey) keptCols.current = { key: storageKey, n: 0 };
  keptCols.current.n = Math.max(keptCols.current.n, highestFilledIndex(Object.values(gradesMap), 'int'));
  const collapsedCols = Math.min(interroCols, Math.max(INTERROS_VISIBLE, keptCols.current.n));
  const interroShown = showAllInterros ? interroFields : interroFields.slice(0, collapsedCols);
  const hiddenInterros = interroCols - interroShown.length;
  const canToggleInterros = interroCols > collapsedCols;

  const conduite = isConduite(selectedSubject);

  // Notes saisies dans la mauvaise matière : on les déplace vers une autre matière de la même classe.
  const [moveTo, setMoveTo] = useState('');
  const [moveMsg, setMoveMsg] = useState('');
  const keyFor = (subject: string) => `schoolflow_grades_${schoolSlug}_${selectedClass}_${subject.replace(/\s+/g, '_')}_${selectedTerm.replace(/\s+/g, '_')}`;
  const hasValue = (e: GradeEntry | undefined) => !!e && Object.values(e).some((v) => String(v ?? '').trim() !== '');
  const moveTargets = currentSubjects.filter((s) => s.name !== selectedSubject && !isConduite(s.name));
  const handleMoveNotes = async () => {
    if (!moveTo || inputsLocked) return;
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    persistEditedGrades(storageKey);
    const read = (k: string): Record<string, GradeEntry> => {
      try {
        return JSON.parse(localStorage.getItem(k) || '{}') || {};
      } catch {
        return {};
      }
    };
    const source = read(storageKey);
    const moved = classStudents.filter((s) => hasValue(source[s.id]));
    if (moved.length === 0) return setMoveMsg('Aucune note à déplacer.');
    if (!canEditGradesConfig && getGradesSubmission(schoolSlug, selectedClass, moveTo, selectedTerm)) return setMoveMsg(`Les notes de ${moveTo} sont clôturées.`);
    const target = read(keyFor(moveTo));
    if (moved.some((s) => hasValue(target[s.id]))) return setMoveMsg(`Impossible : il y a déjà des notes en ${moveTo}. Effacez-les d’abord pour ne rien écraser.`);
    if (!(await askConfirm(`Déplacer les notes de ${moved.length} élève(s) de ${selectedSubject} vers ${moveTo} (${selectedClass}, ${selectedTerm}) ?`, { confirmLabel: 'Déplacer' }))) return;
    const nextSource = { ...source };
    for (const s of moved) {
      target[s.id] = { ...source[s.id] };
      nextSource[s.id] = Object.fromEntries(Object.keys(source[s.id]).map((k) => [k, ''])) as GradeEntry;
    }
    localStorage.setItem(keyFor(moveTo), JSON.stringify(target));
    localStorage.setItem(storageKey, JSON.stringify(nextSource));
    setGradesMap(nextSource);
    setSelectedSubject(moveTo);
    setMoveTo('');
    setMoveMsg(`✓ Notes déplacées vers ${moveTo}.`);
    window.setTimeout(() => setMoveMsg(''), 5000);
  };

  // Deux matières dont les notes ont été saisies à l'envers : on échange simplement leurs notes (mêmes élèves).
  const handleSwapNotes = async () => {
    if (!moveTo || inputsLocked) return;
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    persistEditedGrades(storageKey);
    const read = (k: string): Record<string, GradeEntry> => {
      try {
        return JSON.parse(localStorage.getItem(k) || '{}') || {};
      } catch {
        return {};
      }
    };
    const source = read(storageKey);
    const target = read(keyFor(moveTo));
    const anySource = classStudents.some((s) => hasValue(source[s.id]));
    const anyTarget = classStudents.some((s) => hasValue(target[s.id]));
    if (!anySource && !anyTarget) return setMoveMsg('Aucune note à échanger.');
    if (!canEditGradesConfig && (getGradesSubmission(schoolSlug, selectedClass, moveTo, selectedTerm) || getGradesSubmission(schoolSlug, selectedClass, selectedSubject, selectedTerm)))
      return setMoveMsg('Les notes de l’une des deux matières sont clôturées.');
    if (!(await askConfirm(`Échanger toutes les notes et moyennes de ${selectedSubject} avec celles de ${moveTo} (${selectedClass}, ${selectedTerm}) ?`, { confirmLabel: 'Échanger' }))) return;
    const nextSource = { ...source };
    const nextTarget = { ...target };
    for (const s of classStudents) {
      if (source[s.id] !== undefined) nextTarget[s.id] = { ...source[s.id] };
      else delete nextTarget[s.id];
      if (target[s.id] !== undefined) nextSource[s.id] = { ...target[s.id] };
      else delete nextSource[s.id];
    }
    localStorage.setItem(keyFor(moveTo), JSON.stringify(nextTarget));
    localStorage.setItem(storageKey, JSON.stringify(nextSource));
    setGradesMap(nextSource);
    setMoveTo('');
    setMoveMsg(`✓ Notes échangées entre ${selectedSubject} et ${moveTo}.`);
    window.setTimeout(() => setMoveMsg(''), 5000);
  };

  // Traitement et calcul des moyennes
  const processedGrades = useMemo(() => {
    const list = classStudents.map((stu) => {
      const g = gradesMap[stu.id] || {
        int1: '',
        int2: '',
        int3: '',
        int4: '',
        int5: '',
        dev1: '',
        dev2: '',
        comp: '',
        customAppreciation: '',
      };

      // Toutes les interrogations et tous les devoirs saisis, quel que soit leur nombre.
      const interros = noteValues(g, 'int');
      const devoirs = noteValues(g, 'dev');

      const compVal = g.comp && g.comp !== '' && !isNaN(parseFloat(g.comp)) ? parseFloat(g.comp) : null;

      const hasAnyNote = interros.length > 0 || devoirs.length > 0 || compVal !== null;

      let calculatedMoyenne: number | null = null;
      let appreciation = '';

      if (hasAnyNote) {
        const avgInt = interros.length > 0 ? interros.reduce((a, b) => a + b, 0) / interros.length : null;
        const avgDev = devoirs.length > 0 ? devoirs.reduce((a, b) => a + b, 0) / devoirs.length : null;

        if (avgInt !== null && avgDev !== null && compVal !== null) {
          const controlAvg = (avgInt + avgDev) / 2;
          calculatedMoyenne = Math.round(((controlAvg + compVal * 2) / 3) * 100) / 100;
        } else {
          const allNotes = [...interros, ...devoirs, ...(compVal !== null ? [compVal, compVal] : [])];
          calculatedMoyenne = Math.round((allNotes.reduce((a, b) => a + b, 0) / allNotes.length) * 100) / 100;
        }

        if (g.customAppreciation && g.customAppreciation.trim() !== '') {
          appreciation = g.customAppreciation.trim();
        } else if (calculatedMoyenne >= 16) {
          appreciation = 'Très Bien (Tableau d’Honneur)';
        } else if (calculatedMoyenne >= 14) {
          appreciation = 'Bien (Encouragements)';
        } else if (calculatedMoyenne >= 12) {
          appreciation = 'Assez Bien';
        } else if (calculatedMoyenne >= 10) {
          appreciation = 'Passable / Doit persévérer';
        } else {
          appreciation = 'Insuffisant / Effort soutenu requis';
        }
      }

      return {
        studentId: stu.id,
        studentNumber: stu.studentNumber,
        matricule: stu.matricule,
        fullName: stu.fullName,
        gender: stu.gender,
        grade: stu.grade,
        grades: g,
        hasNotes: hasAnyNote,
        moyenne: calculatedMoyenne,
        appreciation,
      };
    });

    const withMoy = list.filter((item) => item.moyenne !== null) as Array<(typeof list)[0] & { moyenne: number }>;
    withMoy.sort((a, b) => b.moyenne - a.moyenne);

    // Rang partagé en cas d'ex-aequo (même moyenne = même rang), comme dans bulletins-view.tsx —
    // sans ça, deux élèves à moyenne strictement identique recevaient des rangs différents ici
    // alors que le bulletin officiel les affiche à égalité.
    const rankMap = new Map<string, number>();
    let currentRank = 1;
    withMoy.forEach((item, index) => {
      if (index > 0 && item.moyenne < withMoy[index - 1].moyenne) {
        currentRank = index + 1;
      }
      rankMap.set(item.studentId, currentRank);
    });

    return list.map((item) => ({
      ...item,
      rank: rankMap.get(item.studentId) || null,
    }));
  }, [classStudents, gradesMap]);

  // Téléchargement Excel : rang, matricule, nom, interrogations, devoirs, composition, moyenne.
  // Le rang et la moyenne n'y figurent que si la personne a le droit de les voir.
  const exportNotesCsv = () => {
    const devoirFields = Array.from({ length: devoirCols }, (_, i) => `dev${i + 1}`);
    const head = [
      ...(averagesVisible ? ['Rang'] : []),
      'Matricule',
      'Nom et prénoms',
      ...interroFields.map((_, i) => `Interrogation ${i + 1}`),
      ...devoirFields.map((_, i) => `Devoir ${i + 1}`),
      'Composition',
      ...(averagesVisible ? ['Moyenne', 'Appréciation'] : []),
    ];
    const body = [...processedGrades]
      .sort((a, b) => (a.rank ?? 9999) - (b.rank ?? 9999) || a.fullName.localeCompare(b.fullName, 'fr'))
      .map((g) => [
        ...(averagesVisible ? [g.rank ?? ''] : []),
        g.matricule || g.studentNumber,
        g.fullName,
        ...interroFields.map((f) => g.grades[f] ?? ''),
        ...devoirFields.map((f) => g.grades[f] ?? ''),
        g.grades.comp ?? '',
        ...(averagesVisible ? [g.moyenne === null ? '' : g.moyenne.toFixed(2).replace('.', ','), g.appreciation] : []),
      ]);
    downloadCsv(`notes-${selectedClass}-${selectedSubject}-${selectedTerm}.csv`, [
      [`Notes — ${selectedClass} — ${selectedSubject} — ${selectedTerm}`],
      head,
      ...body,
    ]);
  };

  // Filtrage par recherche
  const filteredGrades = useMemo(() => {
    return processedGrades.filter((g) => {
      const q = searchQuery.toLowerCase().trim();
      return (
        q === '' ||
        g.fullName.toLowerCase().includes(q) ||
        g.matricule.toLowerCase().includes(q) ||
        g.studentNumber.toLowerCase().includes(q)
      );
    });
  }, [processedGrades, searchQuery]);

  // Statistiques calculées
  const classStats = useMemo(() => {
    const graded = processedGrades.filter((g) => g.moyenne !== null) as Array<(typeof processedGrades)[0] & { moyenne: number }>;
    if (graded.length === 0) {
      return {
        classAvg: '—',
        maxNote: '—',
        minNote: '—',
        successRate: '0',
        countGraded: 0,
      };
    }
    const sum = graded.reduce((acc, g) => acc + g.moyenne, 0);
    const avg = (sum / graded.length).toFixed(2);
    const max = Math.max(...graded.map((g) => g.moyenne)).toFixed(2);
    const min = Math.min(...graded.map((g) => g.moyenne)).toFixed(2);
    const successCount = graded.filter((g) => g.moyenne >= 10).length;
    const rate = ((successCount / graded.length) * 100).toFixed(0);

    return {
      classAvg: `${avg} / 20`,
      maxNote: `${max} / 20`,
      minNote: `${min} / 20`,
      successRate: rate,
      countGraded: graded.length,
    };
  }, [processedGrades]);

  // Filtrage des fiches de cours pédagogiques
  const filteredLessonSheets = useMemo(() => {
    return mockLessonSheets.filter((sheet) => {
      const matchesClass = selectedClass === 'all' || sheet.grade.toLowerCase() === selectedClass.toLowerCase();
      const matchesSubject = selectedSubject === 'Toutes les matières' || sheet.subject.toLowerCase().includes(selectedSubject.toLowerCase());
      if (teacherScope && !(classAllowed(teacherScope, sheet.grade) && subjectAllowedIn(teacherScope, sheet.grade, sheet.subject))) return false;
      const q = searchQuery.toLowerCase().trim();
      const matchesSearch =
        q === '' ||
        sheet.title.toLowerCase().includes(q) ||
        sheet.subject.toLowerCase().includes(q) ||
        sheet.grade.toLowerCase().includes(q);

      return matchesClass && matchesSubject && matchesSearch;
    });
  }, [selectedClass, selectedSubject, searchQuery, teacherScope]);

  // Rappel « notes non clôturées » : on arrive directement sur la classe et la matière concernées.
  useEffect(() => {
    try {
      const g = JSON.parse(sessionStorage.getItem('sf_goto_notes') || 'null');
      if (!g || g.page !== 'notes') return;
      sessionStorage.removeItem('sf_goto_notes');
      setSelectedClass(g.cls);
      setSelectedSubject(g.subject);
      setSelectedTerm(g.term);
    } catch {}
  }, []);

  // Enseignant sans aucune matière dans une classe du secondaire : aucune note n'est affichée.
  if (teacherScope && cyclesConfig.secondaire.classes.length === 0) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-center space-y-1">
        <p className="text-sm font-extrabold text-amber-900">Aucune classe du secondaire à votre nom</p>
        <p className="text-xs text-amber-800">La Direction règle vos classes et vos matières dans « Administration &amp; Codes ».</p>
      </div>
    );
  }

  return (
    <div className="space-y-6 pb-12">
      {/* 1. Header principal */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 print:hidden">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl sm:text-2xl lg:text-2xl font-extrabold text-slate-900 tracking-tight font-heading">
              {activeTab === 'pedagogie'
                ? 'Espace Pédagogie & Fiches de Cours'
                : 'Pédagogie, Saisie des Notes & Évaluations'}
            </h1>
            <span className="inline-flex px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-800 border border-emerald-200 shadow-2xs">
              {currentSchool.academicYear}
            </span>
          </div>
          <p className="text-xs sm:text-sm text-slate-500 mt-1 font-sans">
            {activeTab === 'pedagogie'
              ? 'Fiches de préparation, plans de cours et ressources pédagogiques officielles MENA pour toutes les classes'
              : `Saisie des 5 interrogations, 2 devoirs et compositions du Secondaire (6ème à Terminale)`}
          </p>
        </div>

        {/* Actions Rapides (si dans saisie des notes) */}
        {activeTab !== 'pedagogie' ? (
          <div className="flex items-center gap-2 flex-nowrap shrink-0 w-full sm:w-auto">
            <button
              type="button"
              onClick={handleResetAllGrades}
              disabled={inputsLocked}
              className={`inline-flex flex-1 sm:flex-none whitespace-nowrap items-center justify-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold transition-all shadow-2xs ${
                entryOpen
                  ? 'text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 cursor-pointer'
                  : 'text-slate-400 bg-slate-100 border border-slate-200 cursor-not-allowed opacity-60'
              }`}
              title={entryOpen ? 'Vider toutes les colonnes' : 'Portail fermé'}
            >
              <RotateCcw className="w-3.5 h-3.5 text-slate-500" />
              <span>Effacer / Réinitialiser</span>
            </button>

          </div>
        ) : (
          <div className="flex items-center gap-2 flex-wrap">
            <a
              href="https://pedagogie.men-drena.ci"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded-xl text-xs font-bold text-white bg-gradient-to-r from-purple-600 to-indigo-600 hover:from-purple-700 hover:to-indigo-700 shadow-sm shadow-purple-600/30 transition-all cursor-pointer"
            >
              <ExternalLink className="w-4 h-4" />
              <span>Portail Pédagogique MENA</span>
            </a>
          </div>
        )}
      </div>

      <TermChangeNotice term={termNotice} onClose={dismissTermNotice} />

      {/* BANDEAU DE GESTION DU PORTAIL DE SAISIE DES NOTES (CONTRÔLE ADMINISTRATEUR) */}
      <div className="bg-white rounded-xl border border-slate-200/90 px-3 py-2 shadow-xs">
        <div className="flex flex-row items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                entryOpen
                  ? 'bg-emerald-50 text-emerald-600 border border-emerald-200'
                  : 'bg-rose-50 text-rose-600 border border-rose-200'
              }`}
            >
              {entryOpen ? (
                <ShieldCheck className="w-4 h-4 text-emerald-600" />
              ) : (
                <Lock className="w-4 h-4 text-rose-600" />
              )}
            </div>

            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[11px] font-extrabold text-slate-800 font-heading">
                  Saisie des notes :
                </span>
                <span
                  title={entryOpen ? 'Les enseignants peuvent renseigner et modifier les notes.' : `Verrouillé par la Direction (${portalStatus.updatedBy}).`}
                  className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    entryOpen
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-rose-50 text-rose-700 border-rose-200'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      entryOpen ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'
                    }`}
                  />
                  {entryOpen ? 'OUVERT' : 'FERMÉ'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {canEditGradesConfig && (
            <button
              type="button"
              onClick={handleTogglePortal}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                entryOpen
                  ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-rose-600/20'
                  : 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-600/20'
              }`}
            >
              {entryOpen ? (
                <>
                  <Lock className="w-3 h-3" />
                  <span>Fermer</span>
                </>
              ) : (
                <>
                  <Unlock className="w-3 h-3" />
                  <span>Ouvrir</span>
                </>
              )}
            </button>
            )}
          </div>
        </div>

        {canEditGradesConfig && (
          <div className="mt-2 pt-2 border-t border-slate-100 text-xs">
            <TeacherMessagesPanel schoolSlug={schoolSlug} />
          </div>
        )}
        {/* Saisie des notes : programmable par dates (Direction seulement) */}
        {canEditGradesConfig && (
          <div className="mt-2 pt-2 border-t border-slate-100">
            <WindowControl
              label="Programmation de la saisie"
              mode={portalStatus.entryMode || (portalStatus.isOpen ? 'open' : 'closed')}
              start={portalStatus.entryStart}
              end={portalStatus.entryEnd}
              isOpen={entryOpen}
              canEdit
              openLabel="OUVERTE"
              closedLabel="FERMÉE"
              onChange={(p) =>
                updateAverages({
                  ...(p.mode ? { entryMode: p.mode, ...(p.mode === 'open' ? { isOpen: true } : p.mode === 'closed' ? { isOpen: false } : {}) } : {}),
                  ...(p.start !== undefined ? { entryStart: p.start } : {}),
                  ...(p.end !== undefined ? { entryEnd: p.end } : {}),
                })
              }
            />
          </div>
        )}

        {/* Moyennes : réglées par la Direction seulement (ouvert / fermé / dates programmées) */}
        <div className="mt-2 pt-2 border-t border-slate-100 flex flex-wrap items-center gap-2">
          <span className="text-[11px] font-extrabold text-slate-800 font-heading">Moyennes (enseignants) :</span>
          <span
            className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
              averagesOpenNow ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'
            }`}
          >
            <span className={`w-2 h-2 rounded-full ${averagesOpenNow ? 'bg-emerald-500 animate-pulse' : 'bg-rose-500'}`} />
            {averagesOpenNow ? 'OUVERTES' : 'FERMÉES'}
            {(portalStatus.averagesMode || 'closed') === 'scheduled' ? ' · programmées' : ''}
          </span>
          {canEditGradesConfig && (
            <>
              <select
                value={portalStatus.averagesMode || 'closed'}
                onChange={(e) => updateAverages({ averagesMode: e.target.value as 'open' | 'closed' | 'scheduled' })}
                className="px-2 py-1 rounded-lg border border-slate-300 text-[11px] font-bold text-slate-800 cursor-pointer"
                aria-label="Mode des moyennes"
              >
                <option value="open">Ouvertes</option>
                <option value="closed">Fermées</option>
                <option value="scheduled">Programmées (dates)</option>
              </select>
              {(portalStatus.averagesMode || 'closed') === 'scheduled' && (
                <>
                  <label className="text-[10px] font-bold text-slate-500 flex items-center gap-1">
                    Début
                    <input
                      type="datetime-local"
                      value={portalStatus.averagesStart || ''}
                      onChange={(e) => updateAverages({ averagesStart: e.target.value })}
                      className="px-2 py-1 rounded-lg border border-slate-300 text-[11px] font-semibold text-slate-800"
                    />
                  </label>
                  <label className="text-[10px] font-bold text-slate-500 flex items-center gap-1">
                    Fin
                    <input
                      type="datetime-local"
                      value={portalStatus.averagesEnd || ''}
                      onChange={(e) => updateAverages({ averagesEnd: e.target.value })}
                      className="px-2 py-1 rounded-lg border border-slate-300 text-[11px] font-semibold text-slate-800"
                    />
                  </label>
                </>
              )}
            </>
          )}
          {!canEditGradesConfig && (
            <span className="text-[10px] text-slate-500">Réglé par la Direction. Vous pouvez saisir vos notes et devoirs à tout moment.</span>
          )}
        </div>
      </div>

      {/* Circuit de validation : clôture des notes de la matière par l'enseignant */}
      {activeTab !== 'pedagogie' && (
        <div
          className={`rounded-xl border px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 ${
            submission ? 'bg-emerald-50 border-emerald-200' : 'bg-amber-50 border-amber-200'
          }`}
        >
          <div className="min-w-0">
            <p className={`text-[12px] font-extrabold font-heading ${submission ? 'text-emerald-900' : 'text-amber-900'}`}>
              {submission ? '✓ Notes clôturées' : 'Notes en cours de saisie'} — {selectedSubject}, {selectedClass}, {selectedTerm}
            </p>
            <p className={`text-[11px] mt-0.5 ${submission ? 'text-emerald-800' : 'text-amber-800'}`}>
              {submission
                ? `Clôturées par ${submission.by} le ${new Date(submission.at).toLocaleDateString('fr-FR')} à ${new Date(submission.at).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}. ${
                    canEditGradesConfig ? 'Vous pouvez les corriger ou les rouvrir.' : 'Elles sont verrouillées ; seule la Direction peut les rouvrir.'
                  }`
                : !canEditGradesConfig && !closureWindowOpen
                ? "La clôture est fermée : la Direction doit ouvrir la validation des bulletins pour que vous puissiez clôturer vos notes."
                : "Quand toutes vos notes sont saisies, clôturez la matière : la validation des bulletins n'est possible qu'une fois toutes les matières clôturées."}
            </p>
          </div>
          {!submission && entryOpen && (canEditGradesConfig || closureWindowOpen) && (
            <button
              type="button"
              onClick={handleSubmitSubject}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold text-white bg-amber-600 hover:bg-amber-700 cursor-pointer"
            >
              <Lock className="w-3.5 h-3.5" /> Clôturer mes notes
            </button>
          )}
          {submission && canEditGradesConfig && (
            <button
              type="button"
              onClick={handleReopenSubject}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold text-emerald-900 bg-white border border-emerald-300 hover:bg-emerald-100 cursor-pointer"
            >
              <Unlock className="w-3.5 h-3.5" /> Rouvrir pour correction
            </button>
          )}
        </div>
      )}

      {activeTab !== 'pedagogie' && <TermLockNotice term={selectedTerm} unlock={termUnlock} />}
      {activeTab !== 'pedagogie' && <TermUnlockRequests enabled={['fondateur', 'fondateur_adjoint', 'directeur'].includes(sessionRole)} />}

      {/* Alerte si le portail est fermé */}
      {!entryOpen && !canEditGradesConfig && activeTab !== 'pedagogie' && (
        <div className="bg-rose-50 border-2 border-rose-300 text-rose-950 p-4 rounded-2xl flex items-start sm:items-center justify-between gap-3 shadow-xs">
          <div className="flex items-start sm:items-center gap-3">
            <ShieldAlert className="w-6 h-6 text-rose-600 shrink-0 mt-0.5 sm:mt-0" />
            <div>
              <h4 className="font-extrabold text-xs sm:text-sm text-rose-950 font-heading">
                Saisie des Notes Temporairement Verrouillée
              </h4>
              <p className="text-xs text-rose-800 mt-0.5 font-medium">
                {portalStatus.closedMessage} Vous pouvez consulter les notes existantes, mais aucune modification ne peut être enregistrée tant que l’administrateur n’a pas ouvert le portail.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* 2. LES 3 BLOCS DU HAUT (Collège, Lycée & Pédagogie Fiches de Cours) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        {(Object.keys(cyclesConfig) as Array<keyof typeof cyclesConfig>).map((tabKey) => {
          const cfg = cyclesConfig[tabKey];
          const Icon = cfg.icon;
          const isActive = activeTab === tabKey;
          const isPedago = tabKey === 'pedagogie';

          return (
            <button
              key={tabKey}
              type="button"
              onClick={() => handleTabChange(tabKey)}
              className={`p-4 sm:p-5 rounded-2xl border text-left transition-all cursor-pointer flex items-center gap-3.5 ${
                isActive
                  ? isPedago
                    ? 'bg-gradient-to-r from-purple-700 to-indigo-700 text-white border-purple-600 shadow-md shadow-purple-600/20'
                    : 'bg-emerald-600 text-white border-emerald-600 shadow-md shadow-emerald-600/20'
                  : 'bg-white text-slate-700 border-slate-200/80 hover:bg-slate-50'
              }`}
            >
              <div
                className={`w-11 h-11 rounded-xl flex items-center justify-center font-bold shrink-0 ${
                  isActive
                    ? 'bg-white/20 text-white'
                    : isPedago
                    ? 'bg-purple-50 text-purple-700'
                    : 'bg-slate-100 text-slate-700'
                }`}
              >
                <Icon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <span className="text-xs sm:text-sm font-bold block truncate font-heading">{cfg.label}</span>
                <span className={`text-[11px] block truncate ${isActive ? 'text-white/80' : 'text-slate-400'}`}>
                  {cfg.sub}
                </span>
              </div>
            </button>
          );
        })}
      </div>

      {/* ================= CONDITIONNEL : ESPACE PÉDAGOGIE & FICHES DE COURS ================= */}
      {activeTab === 'pedagogie' ? (
        <div className="space-y-6 animate-in fade-in duration-200">
          {/* Barre de filtrage par Classe & Matière pour les fiches */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 font-heading flex items-center gap-2">
                  <FolderOpen className="w-4 h-4 text-purple-600" />
                  <span>Répertoire des Fiches Pédagogiques & Guides de Cours</span>
                </h3>
                <p className="text-xs text-slate-500">
                  Sélectionnez une classe ou une discipline pour accéder aux leçons complètes prêtes à enseigner
                </p>
              </div>

              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Rechercher une leçon, chapitre..."
                  className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl bg-slate-50 border border-slate-200 focus:outline-none focus:ring-2 focus:ring-purple-500/20 font-medium"
                />
              </div>
            </div>

            {/* Sélecteur de Classes */}
            <div>
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-2">
                1. Filtrer par Niveau / Classe :
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {['all', '6ème', '5ème', '4ème', '3ème'].map((cls) => (
                  <button
                    key={cls}
                    type="button"
                    onClick={() => setSelectedClass(cls)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                      selectedClass === cls
                        ? 'bg-purple-600 text-white shadow-2xs'
                        : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                    }`}
                  >
                    {cls === 'all' ? 'Toutes les Classes' : cls}
                  </button>
                ))}
              </div>
            </div>

            {/* Sélecteur de Matières */}
            <div>
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-2">
                2. Filtrer par Discipline :
              </span>
              <div className="flex items-center gap-1.5 flex-wrap">
                {[
                  'Toutes les matières',
                  'Mathématiques',
                  'Français',
                  'Physique-Chimie',
                  'SVT',
                  'Philosophie',
                  'Anglais',
                  'Histoire-Géographie',
                ].map((subj) => (
                  <button
                    key={subj}
                    type="button"
                    onClick={() => setSelectedSubject(subj)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer ${
                      selectedSubject === subj
                        ? 'bg-slate-900 text-white shadow-2xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {subj}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Grille des Fiches de Cours Disponibles */}
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 sm:gap-5">
            {filteredLessonSheets.length === 0 ? (
              <div className="col-span-full py-12 text-center text-slate-400 bg-white rounded-3xl border border-slate-200 p-8">
                <BookOpen className="w-12 h-12 text-slate-300 mx-auto mb-3" />
                <p className="font-bold text-slate-700">Aucune fiche de cours ne correspond à ces critères.</p>
                <p className="text-xs text-slate-400 mt-1">Modifiez vos filtres de classe ou de matière ci-dessus.</p>
              </div>
            ) : (
              filteredLessonSheets.map((sheet) => (
                <div
                  key={sheet.id}
                  className="bg-white rounded-3xl border border-slate-200/80 p-5 shadow-xs hover:shadow-md transition-all flex flex-col justify-between space-y-4 relative overflow-hidden group"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="px-2.5 py-0.5 rounded-lg text-[10.5px] font-bold bg-purple-100 text-purple-900 border border-purple-200">
                        {sheet.grade} • {sheet.subject}
                      </span>
                      <span className="text-[10px] font-semibold text-slate-400">
                        {sheet.term}
                      </span>
                    </div>

                    <h4 className="text-sm font-extrabold text-slate-950 font-heading group-hover:text-purple-700 transition-colors leading-snug">
                      Chapitre {sheet.chapterNumber} : {sheet.title}
                    </h4>

                    <p className="text-xs text-slate-600 line-clamp-2 leading-relaxed">
                      {sheet.summaryContent}
                    </p>

                    <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-100 text-[11px] space-y-1">
                      <div className="flex items-center gap-1.5 text-slate-700">
                        <strong className="font-semibold">Durée :</strong> {sheet.duration}
                      </div>
                      <div className="flex items-center gap-1.5 text-slate-700">
                        <strong className="font-semibold">Objectifs :</strong> {sheet.objectives.length} compétences visées
                      </div>
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-100 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setSelectedLessonModal(sheet)}
                      className="flex-1 py-2 px-3 rounded-xl text-xs font-bold text-white bg-purple-600 hover:bg-purple-700 transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-xs"
                    >
                      <BookOpen className="w-3.5 h-3.5" />
                      <span>Consulter la Fiche</span>
                    </button>

                    <a
                      href="https://pedagogie.men-drena.ci"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 rounded-xl text-slate-600 hover:text-purple-700 bg-slate-100 hover:bg-purple-50 transition-all cursor-pointer"
                      title="Télécharger sur le portail officiel"
                    >
                      <Download className="w-4 h-4" />
                    </a>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : (
        /* ================= VUE SAISIE DES NOTES (COLLÈGE & LYCÉE) ================= */
        <div className="space-y-6 animate-in fade-in duration-200">
          {/* 3. Sélecteur de Classes, Matières & Trimestre */}
          <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-5 shadow-xs space-y-4">
            {/* Classes */}
            <div>
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-2">
                1. Classe ({cyclesConfig[activeTab]?.label || 'Classe'}) :
              </span>
              <div className="flex items-center gap-2 flex-wrap">
                {(cyclesConfig[activeTab]?.classes || []).map((cls: string) => {
                  const isSelected = selectedClass === cls;
                  return (
                    <button
                      key={cls}
                      type="button"
                      onClick={() => setSelectedClass(cls)}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                        isSelected
                          ? 'bg-slate-900 text-white shadow-2xs'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      {cls}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Matières */}
            <div>
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-2">
                2. Matière / Discipline :
              </span>
              {teacherScope && currentSubjects.length === 0 && (
                <p className="text-xs font-semibold text-amber-800 bg-amber-50 border border-amber-200 rounded-xl p-2.5 mb-2">
                  Aucune de vos matières n’est enseignée dans {selectedClass}. Vos matières et vos classes sont celles que la Direction a enregistrées dans « Administration & Codes ».
                </p>
              )}
              <div className="flex items-center gap-2 flex-wrap">
                {currentSubjects.map((sub) => {
                  const isSelected = selectedSubject === sub.name;
                  return (
                    <button
                      key={sub.name}
                      type="button"
                      onClick={() => setSelectedSubject(sub.name)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer flex items-center gap-1.5 ${
                        isSelected
                          ? 'bg-emerald-600 text-white shadow-2xs font-bold'
                          : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                      }`}
                    >
                      <span>{sub.name}</span>
                      <span className={`text-[10px] px-1.5 py-0.2 rounded-md ${isSelected ? 'bg-emerald-800 text-emerald-100' : 'bg-slate-200 text-slate-600'}`}>
                        Coeff {sub.coeff}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Trimestre */}
            <div>
              <span className="text-xs font-bold text-slate-700 uppercase tracking-wider block mb-2">
                3. Période d&apos;Évaluation :
              </span>
              <div className="flex items-center gap-2">
                {(['Trimestre 1', 'Trimestre 2', 'Trimestre 3'] as const).map((t) => (
                  <button
                    key={t}
                    type="button"
                    // Les trimestres basculent seuls selon les dates des Paramètres : un enseignant ne peut
                    // pas ouvrir un autre trimestre que le trimestre en cours.
                    disabled={!canEditGradesConfig && !!currentSchool.currentTerm && t !== currentSchool.currentTerm}
                    onClick={() => setSelectedTerm(t)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed ${
                      selectedTerm === t
                        ? 'bg-slate-900 text-white shadow-2xs'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 4. KPI Résumé de la Classe */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3.5">
            <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
              <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">Élèves Notés</span>
              <span className="text-xl font-black text-slate-900 font-heading">
                {classStats.countGraded} / {processedGrades.length}
              </span>
              <span className="text-[10px] text-slate-500 block">{selectedClass} • {selectedSubject}</span>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-emerald-200/80 shadow-xs bg-emerald-50/20">
              <span className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider block">Moyenne de Classe</span>
              <span className="text-xl font-black text-emerald-900 font-heading">{averagesVisible ? classStats.classAvg : '🔒'}</span>
              <span className="text-[10px] text-emerald-700 block">Sur les notes saisies</span>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-slate-200/80 shadow-xs">
              <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block">Note Max / Min</span>
              <span className="text-xl font-black text-slate-900 font-heading">
                {averagesVisible ? `${classStats.maxNote} / ${classStats.minNote}` : '🔒'}
              </span>
              <span className="text-[10px] text-slate-500 block">Extrêmes calculés</span>
            </div>

            <div className="bg-white rounded-2xl p-4 border border-blue-200/80 shadow-xs bg-blue-50/20">
              <span className="text-[11px] font-bold text-blue-800 uppercase tracking-wider block">Taux de Réussite</span>
              <span className="text-xl font-black text-blue-900 font-heading">{averagesVisible ? `${classStats.successRate}%` : '🔒'}</span>
              <span className="text-[10px] text-blue-700 block">Moyenne &ge; 10 / 20</span>
            </div>
          </div>

          {/* 5. Grille de Saisie Complète des Notes */}
          <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs overflow-hidden">
            {/* Toolbar */}
            <div className="p-4 bg-slate-50/80 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm sm:text-base font-bold text-slate-900 font-heading">
                  Saisie des Évaluations — Classe de {selectedClass} • {selectedSubject} ({selectedTerm})
                </h2>
                <p className="text-xs text-slate-500">
                  Saisissez les notes dictées (sur 20) dans les colonnes d&apos;interrogations et devoirs ci-dessous
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setShowGradesSettings((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-100 cursor-pointer"
                >
                  <Settings2 className="w-4 h-4" />
                  Paramètres des notes
                </button>
                <div className="relative w-full sm:w-64">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Rechercher un élève..."
                    className="w-full pl-9 pr-3 py-1.5 text-xs rounded-xl bg-white border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 font-medium"
                  />
                </div>
              </div>
            </div>

            {!conduite && !inputsLocked && moveTargets.length > 0 && (
              <div className="px-4 py-2.5 border-b border-slate-100 bg-white flex flex-wrap items-center gap-2 text-xs">
                <span className="font-bold text-slate-600">Mauvaise matière ? Déplacer ou échanger ces notes avec</span>
                <select value={moveTo} onChange={(e) => setMoveTo(e.target.value)} aria-label="Matière de destination" className="px-2 py-1.5 rounded-lg border border-slate-300 font-semibold text-slate-800 bg-white max-w-full">
                  <option value="">Choisir la matière…</option>
                  {moveTargets.map((s) => <option key={s.name} value={s.name}>{s.name}</option>)}
                </select>
                <button type="button" onClick={handleMoveNotes} disabled={!moveTo} className="px-3 py-1.5 rounded-lg font-bold text-white bg-slate-900 disabled:opacity-40 cursor-pointer">Déplacer</button>
                <button type="button" onClick={handleSwapNotes} disabled={!moveTo} title="Les deux matières ont déjà des notes : on les échange (notes et moyennes)" className="px-3 py-1.5 rounded-lg font-bold text-emerald-800 bg-emerald-50 border border-emerald-300 disabled:opacity-40 cursor-pointer">⇄ Échanger les deux matières</button>
                {moveMsg && <span className={`font-bold ${moveMsg.startsWith('✓') ? 'text-emerald-800' : 'text-rose-700'}`}>{moveMsg}</span>}
              </div>
            )}

            <div className="px-4 py-2 border-b border-slate-100 bg-white flex items-center justify-end">
              <button
                type="button"
                onClick={exportNotesCsv}
                disabled={processedGrades.length === 0}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold text-emerald-800 bg-emerald-50 border border-emerald-300 hover:bg-emerald-100 disabled:opacity-40 cursor-pointer"
                title="Télécharger les notes de cette classe et de cette matière (ouvrable dans Excel)"
              >
                <Download className="w-3.5 h-3.5" /> Télécharger en Excel
              </button>
            </div>

            {showGradesSettings && (
              <div className="p-4 border-b border-slate-100 bg-white flex flex-col sm:flex-row sm:items-center gap-4">
                {([
                  { field: 'interros' as const, label: "Nombre d'interrogations", max: MAX_INTERROS, color: 'text-blue-900 bg-blue-50 border-blue-200' },
                  { field: 'devoirs' as const, label: 'Nombre de devoirs', max: MAX_DEVOIRS, color: 'text-amber-900 bg-amber-50 border-amber-200' },
                ]).map((item) => (
                  <div key={item.field} className={`flex items-center justify-between gap-3 px-3 py-2 rounded-2xl border ${item.color}`}>
                    <span className="text-xs font-bold">{item.label}</span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={!canEditGradesConfig || gradesConfig[item.field] <= 1}
                        onClick={() => updateGradesConfig({ [item.field]: gradesConfig[item.field] - 1 })}
                        className="w-7 h-7 rounded-lg bg-white border border-slate-200 flex items-center justify-center disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                        aria-label="Retirer une colonne"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-6 text-center font-mono font-black text-sm">{gradesConfig[item.field]}</span>
                      <button
                        type="button"
                        disabled={gradesConfig[item.field] >= item.max}
                        onClick={() => updateGradesConfig({ [item.field]: gradesConfig[item.field] + 1 })}
                        className="w-7 h-7 rounded-lg bg-white border border-slate-200 flex items-center justify-center disabled:opacity-40 cursor-pointer disabled:cursor-not-allowed"
                        aria-label="Ajouter une colonne"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
                <p className="text-[11px] text-slate-500 leading-relaxed sm:max-w-sm">
                  {canEditGradesConfig
                    ? "Fixé pour toute l'école (toutes classes et matières). Les moyennes comptent toutes les notes saisies."
                    : `Vous pouvez ajouter des colonnes (jusqu'à ${MAX_INTERROS} interrogations et ${MAX_DEVOIRS} devoirs) : elles s'appliquent à toute l'école. Seule la Direction peut en retirer.`}
                </p>
              </div>
            )}


            {/* Téléphone : une fiche par élève, sans défilement horizontal */}
            <ul className="md:hidden divide-y divide-slate-100">
              {filteredGrades.length === 0 && <li className="py-10 text-center text-xs text-slate-400">Aucun élève trouvé dans la classe {selectedClass}.</li>}
              {filteredGrades.map((g) => {
                const entry = g.grades;
                const cell = (field: string, label: string) => (
                  <label key={field} className="flex flex-col gap-0.5 min-w-0">
                    <span className="text-[11px] font-bold text-slate-500 whitespace-nowrap">{label}</span>
                    <input
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      maxLength={5}
                      value={entry[field] ?? ''}
                      placeholder="—"
                      disabled={inputsLocked}
                      onChange={(e) => handleNoteChange(g.studentId, field, e.target.value)}
                      className="w-full min-w-0 px-1 py-2 rounded-lg border border-slate-300 bg-white text-center text-base font-mono font-bold text-slate-900 disabled:bg-slate-100 disabled:text-slate-400"
                    />
                  </label>
                );
                const choice = sendChoice[g.studentId] || '';
                const msg = canSendToParents && !conduite ? notesMessage(g.studentId, g.grades, g.fullName, g.grade, choice, averagesVisible ? g.moyenne : null) : null;
                return (
                  <li key={g.studentId} className="p-3 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <p className="min-w-0 font-extrabold uppercase text-[13px] text-slate-900 leading-tight">{g.fullName}</p>
                      {!conduite && averagesVisible && g.moyenne !== null && (
                        <span className="shrink-0 px-2 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-black text-emerald-900 whitespace-nowrap">
                          {g.moyenne.toFixed(2)}{g.rank ? ` · ${g.rank}${g.rank === 1 ? 'er' : 'e'}` : ''}
                        </span>
                      )}
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      {!conduite && interroShown.map((f, i) => cell(f, `Int. ${i + 1}`))}
                      {!conduite && devoirFields.map((f, i) => cell(f, `Devoir ${i + 1}`))}
                      {cell('comp', conduite ? 'Conduite /20' : 'Compo.')}
                    </div>
                    {!conduite && (
                      <input
                        type="text"
                        value={entry.customAppreciation || (averagesVisible ? g.appreciation : '')}
                        placeholder="Appréciation…"
                        disabled={inputsLocked}
                        onChange={(e) => handleNoteChange(g.studentId, 'customAppreciation', e.target.value)}
                        className="w-full px-2.5 py-2 rounded-lg border border-slate-200 bg-white text-xs text-slate-800 disabled:bg-slate-100"
                      />
                    )}
                    {!conduite && canSendToParents && (
                      <div className="flex items-center gap-1.5" data-no-sms>
                        <select
                          value={choice}
                          onChange={(e) => setSendChoice((prev) => ({ ...prev, [g.studentId]: e.target.value }))}
                          aria-label={`Que envoyer aux parents de ${g.fullName}`}
                          className="flex-1 min-w-0 px-2 py-2 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-800"
                        >
                          <option value="">Envoyer aux parents…</option>
                          {interroFields.map((f, i) => <option key={f} value={f}>Interrogation {i + 1}</option>)}
                          {devoirFields.map((f, i) => <option key={f} value={f}>Devoir {i + 1}</option>)}
                          <option value="comp">Composition</option>
                          {averagesVisible && <option value="moy">Moyenne</option>}
                        </select>
                        {msg && (
                          <a href={`https://wa.me/${msg.phone}?text=${encodeURIComponent(msg.text)}`} target="_blank" rel="noopener noreferrer" data-no-sms className="px-3 py-2 rounded-lg bg-emerald-600 text-white text-[11px] font-bold">
                            WhatsApp
                          </a>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
              {!conduite && canToggleInterros && (
                <li className="p-3">
                  <button type="button" onClick={() => setShowAllInterros((v) => !v)} className="w-full py-2 rounded-lg border border-blue-200 text-xs font-bold text-blue-900 cursor-pointer">
                    {showAllInterros ? 'Réduire les interrogations' : `Afficher ${hiddenInterros} autres interrogations`}
                  </button>
                </li>
              )}
            </ul>

            {/* Tableau (tablette et ordinateur) */}
            <div className="hidden md:block overflow-x-auto scrollbar-top">
              <table className={`w-full text-left border-collapse ${conduite ? '' : 'min-w-[1050px]'}`}>
                <thead>
                  <tr className="bg-slate-100/90 border-b border-slate-200 text-[10.5px] font-bold uppercase tracking-wider text-slate-500">
                    <th className="py-3 pl-4 pr-2 text-center w-12">Rang</th>
                    <th className="py-3 px-3 min-w-[180px]">Matricule & Élève</th>
                    <th className="py-3 px-2 text-center w-12">Genre</th>
                    {!conduite && interroShown.map((f, i) => (
                      <th key={f} className="py-3 px-1.5 text-center bg-blue-50/40 text-blue-900 w-16">Int. {i + 1}</th>
                    ))}
                    {!conduite && canToggleInterros && (
                      <th className="py-2 px-1.5 text-center bg-blue-50/40">
                        <button
                          type="button"
                          onClick={() => setShowAllInterros((v) => !v)}
                          className="px-2 py-1 rounded-lg bg-white border border-blue-200 text-[10px] font-bold text-blue-900 hover:bg-blue-50 cursor-pointer whitespace-nowrap"
                        >
                          {showAllInterros ? 'Réduire' : `+ ${hiddenInterros} autres`}
                        </button>
                      </th>
                    )}
                    {!conduite && devoirFields.map((f, i) => (
                      <th key={f} className="py-3 px-2 text-center bg-amber-50/50 text-amber-900 whitespace-nowrap min-w-[75px]">Devoir {i + 1}</th>
                    ))}
                    <th className="py-3 px-1.5 text-center bg-emerald-50/60 text-emerald-950 w-20">{conduite ? 'Conduite /20' : 'Composition'}</th>
                    {!conduite && <th className="py-3 px-2 text-center bg-emerald-100/80 text-emerald-950 font-black w-24">Moyenne Finale</th>}
                    {!conduite && <th className="py-3 px-3 min-w-[220px]">Appréciation du Professeur</th>}
                    {!conduite && canSendToParents && <th className="py-3 pr-4 px-3 min-w-[250px] bg-emerald-50/60 text-emerald-900">Envoi aux parents</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredGrades.length === 0 ? (
                    <tr>
                      <td colSpan={6 + interroShown.length + (canToggleInterros ? 1 : 0) + devoirCols} className="py-12 text-center text-slate-400">
                        Aucun élève trouvé dans la classe {selectedClass}.
                      </td>
                    </tr>
                  ) : (
                    filteredGrades.map((g, idx) => {
                      const entry = g.grades;

                      return (
                        <tr key={g.studentId} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-2.5 pl-4 pr-2 text-center">
                            <span
                              className={`inline-flex items-center justify-center w-6 h-6 rounded-lg font-mono font-bold text-[11px] ${
                                !averagesVisible
                                  ? 'text-slate-400 bg-slate-100'
                                  : g.rank === 1
                                  ? 'bg-amber-100 text-amber-900 border border-amber-300 shadow-2xs'
                                  : g.rank === 2
                                  ? 'bg-slate-200 text-slate-800'
                                  : g.rank === 3
                                  ? 'bg-amber-50 text-amber-800'
                                  : g.rank !== null
                                  ? 'text-slate-600 bg-slate-100'
                                  : 'text-slate-300'
                              }`}
                            >
                              {averagesVisible && g.rank ? `${g.rank}${g.rank === 1 ? 'er' : 'e'}` : (idx + 1).toString().padStart(2, '0')}
                            </span>
                          </td>

                          <td className="py-2.5 px-3">
                            <span className="font-extrabold text-slate-900 block font-heading uppercase text-xs truncate max-w-[180px]">
                              {g.fullName}
                            </span>
                            <span className="font-mono text-[10px] text-slate-400 font-medium">
                              {g.matricule}
                            </span>
                          </td>

                          <td className="py-2.5 px-2 text-center">
                            <GenderBadge gender={g.gender} />
                          </td>

                          {!conduite && interroShown.map((f) => (
                            <td key={f} className="py-2 px-1 text-center bg-blue-50/20">
                              <input
                                type="text"
                                inputMode="decimal"
                                autoComplete="off"
                                maxLength={5}
                                value={entry[f] ?? ''}
                                placeholder="—"
                                disabled={inputsLocked}
                                onChange={(e) => handleNoteChange(g.studentId, f, e.target.value)}
                                className="w-14 px-1.5 py-1 text-xs text-center font-mono font-bold text-slate-900 bg-white border rounded-lg disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed border-slate-200 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                              />
                            </td>
                          ))}
                          {!conduite && canToggleInterros && <td className="bg-blue-50/20" />}

                          {!conduite && devoirFields.map((f) => (
                            <td key={f} className="py-2 px-1 text-center bg-amber-50/30">
                              <input
                                type="text"
                                inputMode="decimal"
                                autoComplete="off"
                                maxLength={5}
                                value={entry[f] ?? ''}
                                placeholder="—"
                                disabled={inputsLocked}
                                onChange={(e) => handleNoteChange(g.studentId, f, e.target.value)}
                                className="w-14 px-1.5 py-1 text-xs text-center font-mono font-bold text-slate-900 bg-white border rounded-lg disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed border-amber-200 focus:ring-2 focus:ring-amber-500/20 focus:border-amber-500"
                              />
                            </td>
                          ))}

                          <td className="py-2 px-1.5 text-center bg-emerald-50/40">
                            <input
                              type="text"
                              inputMode="decimal"
                              autoComplete="off"
                              maxLength={5}
                              value={entry.comp}
                              placeholder="—"
                              disabled={inputsLocked}
                              onChange={(e) => handleNoteChange(g.studentId, 'comp', e.target.value)}
                              className="w-16 px-1.5 py-1 text-xs text-center font-mono font-black text-emerald-950 bg-white border border-emerald-300 rounded-lg focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                            />
                          </td>

                          {!conduite && <td className="py-2.5 px-2 text-center bg-emerald-50/50 font-mono font-black text-xs">
                            {!averagesVisible ? (
                              <span className="text-slate-400 text-[10px] font-semibold" title="Moyennes fermées par la Direction">🔒</span>
                            ) : g.moyenne !== null ? (
                              <span
                                className={`px-2 py-0.5 rounded-md inline-block font-mono ${
                                  g.moyenne >= 14
                                    ? 'bg-emerald-100 text-emerald-950 border border-emerald-200'
                                    : g.moyenne >= 10
                                    ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                                    : 'bg-rose-50 text-rose-800 border border-rose-200'
                                }`}
                              >
                                {g.moyenne.toFixed(2)}
                              </span>
                            ) : (
                              <span className="text-slate-300 font-mono font-normal">—</span>
                            )}
                          </td>}

                          {!conduite && <td className="py-2 px-3">
                            <input
                              type="text"
                              value={entry.customAppreciation || (averagesVisible ? g.appreciation : '')}
                              placeholder="Appréciation du professeur..."
                              disabled={inputsLocked}
                              onChange={(e) => handleNoteChange(g.studentId, 'customAppreciation', e.target.value)}
                              className="w-full px-2.5 py-1 text-xs text-slate-800 bg-white border border-slate-200 rounded-lg focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 font-medium disabled:bg-slate-100 disabled:text-slate-400 disabled:cursor-not-allowed"
                            />
                          </td>}

                          {!conduite && canSendToParents && (() => {
                            const choice = sendChoice[g.studentId] || '';
                            const msg = notesMessage(g.studentId, g.grades, g.fullName, g.grade, choice, averagesVisible ? g.moyenne : null);
                            const smsUrl = msg ? `sms:+${msg.phone}?&body=${encodeURIComponent(msg.text)}` : '';
                            const waUrl = msg ? `https://wa.me/${msg.phone}?text=${encodeURIComponent(msg.text)}` : '';
                            const btn = 'inline-flex items-center justify-center px-2.5 py-1 rounded-lg text-[11px] font-bold text-white';
                            return (
                              <td className="py-2 pr-4 px-3 bg-emerald-50/30" data-no-sms>
                                <div className="flex items-center gap-1.5">
                                  <select
                                    value={choice}
                                    onChange={(e) => setSendChoice((prev) => ({ ...prev, [g.studentId]: e.target.value }))}
                                    className="flex-1 min-w-0 px-2 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-semibold text-slate-800 cursor-pointer"
                                    aria-label={`Que envoyer aux parents de ${g.fullName}`}
                                  >
                                    <option value="">Que envoyer ?</option>
                                    {interroFields.map((f, i) => (
                                      <option key={f} value={f}>Interrogation {i + 1}</option>
                                    ))}
                                    {devoirFields.map((f, i) => (
                                      <option key={f} value={f}>Devoir {i + 1}</option>
                                    ))}
                                    <option value="comp">Composition</option>
                                    {averagesVisible && <option value="moy">Moyenne</option>}
                                  </select>
                                  {msg ? (
                                    <>
                                      <a href={waUrl} target="_blank" rel="noopener noreferrer" data-no-sms className={`${btn} bg-emerald-600 hover:bg-emerald-700`} title="Envoyer par WhatsApp">
                                        WhatsApp
                                      </a>
                                      <a href={smsUrl} data-no-sms className={`${btn} bg-sky-500 hover:bg-sky-600`} title="Envoyer par SMS">
                                        SMS
                                      </a>
                                    </>
                                  ) : (
                                    <span className="text-[10px] text-slate-400 whitespace-nowrap">{choice ? 'Pas de note / numéro' : 'Choisir d’abord'}</span>
                                  )}
                                </div>
                              </td>
                            );
                          })()}
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ================= MODALE VISUALISATION DE LA FICHE DE COURS PÉDAGOGIQUE ================= */}
      {selectedLessonModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/70 backdrop-blur-xs overflow-y-auto animate-in fade-in">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-3xl w-full p-6 sm:p-8 space-y-6 my-8 max-h-[90vh] overflow-y-auto">
            <div className="flex items-start justify-between pb-4 border-b border-slate-200">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-2xl bg-purple-100 text-purple-800 flex items-center justify-center font-bold shrink-0">
                  <BookOpen className="w-6 h-6" />
                </div>
                <div>
                  <span className="text-[10.5px] uppercase font-bold text-purple-700 block">
                    Fiche Pédagogique MENA • {selectedLessonModal.grade} ({selectedLessonModal.subject})
                  </span>
                  <h3 className="text-base sm:text-lg font-black text-slate-950 font-heading">
                    Chapitre {selectedLessonModal.chapterNumber} : {selectedLessonModal.title}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedLessonModal(null)}
                className="p-1.5 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Détails de la Fiche */}
            <div className="space-y-4 text-xs font-sans">
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 p-3.5 rounded-2xl bg-purple-50/60 border border-purple-200/80">
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Durée prévue</span>
                  <strong className="text-slate-900 font-bold">{selectedLessonModal.duration}</strong>
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Période</span>
                  <strong className="text-slate-900 font-bold">{selectedLessonModal.term}</strong>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Matériel</span>
                  <strong className="text-slate-900 font-bold">{selectedLessonModal.materials}</strong>
                </div>
              </div>

              <div>
                <h4 className="font-bold text-slate-900 uppercase text-[11px] mb-1.5">1. Prérequis des Élèves</h4>
                <p className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 leading-relaxed">
                  {selectedLessonModal.prerequisites}
                </p>
              </div>

              <div>
                <h4 className="font-bold text-slate-900 uppercase text-[11px] mb-1.5">2. Objectifs Pédagogiques & Compétences</h4>
                <ul className="space-y-1.5 p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700">
                  {selectedLessonModal.objectives.map((obj, i) => (
                    <li key={i} className="flex items-start gap-2">
                      <Check className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                      <span>{obj}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div>
                <h4 className="font-bold text-slate-900 uppercase text-[11px] mb-1.5">3. Déroulement de la Séance</h4>
                <div className="border border-slate-200 rounded-xl overflow-hidden">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-slate-100 text-[10px] uppercase font-bold text-slate-600 border-b border-slate-200">
                      <tr>
                        <th className="p-2">Étape</th>
                        <th className="p-2">Activité Enseignant</th>
                        <th className="p-2">Activité Élève</th>
                        <th className="p-2 text-right">Durée</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {selectedLessonModal.activities.map((act, i) => (
                        <tr key={i} className="hover:bg-slate-50">
                          <td className="p-2 font-bold text-purple-900">{act.step}</td>
                          <td className="p-2 text-slate-700">{act.teacherRole}</td>
                          <td className="p-2 text-slate-700">{act.studentRole}</td>
                          <td className="p-2 text-right font-mono text-slate-500">{act.duration}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <h4 className="font-bold text-slate-900 uppercase text-[11px] mb-1.5">4. Évaluation Formative & Devoirs</h4>
                <p className="p-3 rounded-xl bg-emerald-50/50 border border-emerald-200 text-emerald-900">
                  {selectedLessonModal.evaluation}
                </p>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
              <a
                href="https://pedagogie.men-drena.ci"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl text-xs font-bold text-purple-900 bg-purple-100 hover:bg-purple-200 transition-all cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span>Télécharger Fiche Officielle (PDF / Word)</span>
              </a>

              <button
                type="button"
                onClick={() => setSelectedLessonModal(null)}
                className="px-5 py-2.5 rounded-xl text-xs font-bold text-white bg-slate-900 hover:bg-slate-800 transition-all cursor-pointer"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
