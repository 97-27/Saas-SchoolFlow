/**
 * POLITIQUE DE CONFIDENTIALITÉ de SchoolFlow Africa : texte unique affiché à l'inscription (fenêtre), sur la page
 * publique /confidentialite et enregistré avec la version acceptée par chaque école.
 * À faire relire par un juriste avant diffusion commerciale ; changer PRIVACY_VERSION à chaque modification.
 */
import { SUPPORT_PHONE_DISPLAY } from '@/lib/data/support-contact';
export const PRIVACY_VERSION = '2026-12-01';
export const PRIVACY_UPDATED = '1er décembre 2026';
export const SUPPORT_PHONE = SUPPORT_PHONE_DISPLAY;

export type PrivacySection = { title: string; paragraphs?: string[]; bullets?: string[] };

export const PRIVACY_SECTIONS: PrivacySection[] = [
  {
    title: '1. Qui sommes-nous ?',
    paragraphs: [
      'SchoolFlow Africa (« SchoolFlow ») est une plateforme de gestion scolaire en ligne : inscriptions, scolarité, notes, bulletins, présences, communication avec les parents, comptabilité, personnel, documents.',
      'Pour les données propres à votre compte (établissement, responsables, abonnement), SchoolFlow est responsable du traitement. Pour les données des élèves, des parents et du personnel que votre établissement saisit, c’est votre établissement qui est responsable du traitement ; SchoolFlow agit comme sous-traitant et ne les utilise que pour fournir le service.',
    ],
  },
  {
    title: '2. Quelles données sont traitées ?',
    bullets: [
      'Établissement : nom, sigle, adresse, téléphone, adresse e-mail, logo, cachets, année scolaire.',
      'Responsables et personnel : nom, fonction, téléphone, e-mail, codes d’accès (conservés de manière protégée), horaires de pointage et position GPS au moment du pointage.',
      'Élèves : identité, date et lieu de naissance, classe, photo, matricule, situation de scolarité (versements, réductions), notes, présences, informations de santé saisies par l’établissement.',
      'Parents et tuteurs : nom, numéros d’appel et WhatsApp, adresse e-mail, messages échangés avec l’établissement.',
      'Documents : pièces téléversées dans le coffre-fort de l’établissement.',
      'Données techniques : journal des actions, appareil et navigateur utilisés, adresse IP (sécurité et prévention des abus).',
    ],
  },
  {
    title: '3. Pourquoi ces données ?',
    bullets: [
      'Créer et faire fonctionner l’espace de votre établissement et ses abonnements.',
      'Permettre à l’établissement de gérer la scolarité, d’éditer les bulletins et reçus, et de joindre les familles (appel, WhatsApp, SMS, e-mail, notifications).',
      'Assurer la sécurité du service : authentification, journal des modifications, détection des abus.',
      'Respecter nos obligations légales et répondre aux demandes des autorités compétentes.',
    ],
    paragraphs: ['Nous ne vendons jamais vos données et ne les utilisons pas à des fins publicitaires.'],
  },
  {
    title: '4. Base légale et consentement',
    paragraphs: [
      'Le traitement repose sur l’exécution du contrat d’abonnement et, pour la création du compte, sur votre consentement : en cochant la case d’acceptation, vous confirmez avoir lu cette politique. Vous vous engagez aussi à informer les parents et le personnel de votre établissement que leurs données sont traitées dans SchoolFlow, et à ne saisir que des données nécessaires et exactes.',
      'Ces traitements sont réalisés conformément à la loi ivoirienne n° 2013-450 du 19 juin 2013 relative à la protection des données à caractère personnel et aux règles de l’ARTCI.',
    ],
  },
  {
    title: '5. Hébergement et sécurité',
    bullets: [
      'Les données sont hébergées chez des prestataires spécialisés (base de données Supabase, hébergement de l’application Vercel), dont les serveurs peuvent se situer hors de Côte d’Ivoire, avec des garanties contractuelles de protection.',
      'Toutes les communications sont chiffrées (HTTPS). Les accès sont contrôlés par poste : chacun ne voit que ce que sa fonction autorise.',
      'Les documents du coffre-fort sont stockés de façon privée : aucun lien public, ouverture par lien temporaire de 60 secondes, réservé à la Direction.',
      'Les codes d’accès et les sessions sont protégés ; les modifications importantes sont tracées dans un journal consultable par le Fondateur et le DGA.',
      'Aucun système n’étant infaillible, nous nous engageons à vous informer sans délai en cas d’incident affectant vos données.',
    ],
  },
  {
    title: '6. Partage des données',
    paragraphs: [
      'Vos données ne sont communiquées qu’aux personnes autorisées de votre établissement, à nos prestataires techniques strictement nécessaires au fonctionnement du service (hébergement, envoi d’e-mails et de notifications), et aux autorités lorsque la loi l’exige. Les paiements d’abonnement sont traités par les opérateurs de paiement choisis ; SchoolFlow ne conserve jamais de numéro de carte bancaire.',
    ],
  },
  {
    title: '7. Durée de conservation',
    paragraphs: [
      'Les données sont conservées pendant la durée de votre abonnement. À la fin de l’année scolaire, l’établissement peut les archiver. Si votre espace est supprimé, toutes ses données sont effacées définitivement, sous réserve des sauvegardes techniques qui disparaissent dans un délai maximal de 90 jours et des obligations légales de conservation.',
    ],
  },
  {
    title: '8. Données des élèves mineurs',
    paragraphs: [
      'Les données des élèves, mineurs pour la plupart, sont utilisées uniquement pour la scolarité et la relation avec leur famille. Elles ne sont jamais utilisées pour de la publicité ni partagées avec d’autres établissements. Les parents peuvent exercer leurs droits auprès de l’établissement de leur enfant.',
    ],
  },
  {
    title: '9. Vos droits',
    paragraphs: ['Vous pouvez à tout moment demander l’accès à vos données, leur rectification, leur suppression, ou vous opposer à un traitement, ainsi que retirer votre consentement. Pour les données d’un élève ou d’un parent, adressez-vous d’abord à la Direction de l’établissement, qui dispose des outils pour corriger ou supprimer une fiche. Pour les données de compte ou en cas de difficulté, contactez SchoolFlow Africa. Vous pouvez aussi saisir l’ARTCI.'],
  },
  {
    title: '10. Stockage sur votre appareil et notifications',
    paragraphs: [
      'L’application enregistre sur votre appareil des informations techniques (session, préférences, copie temporaire des données consultées) pour fonctionner, y compris hors connexion. Si vous l’autorisez, elle envoie des notifications (messages, versements, pointages). Vous pouvez les désactiver dans les réglages de votre appareil.',
    ],
  },
  {
    title: '11. Modifications et contact',
    paragraphs: [
      `Cette politique peut évoluer ; la version en vigueur est indiquée en haut de page (mise à jour du ${PRIVACY_UPDATED}). En cas de changement important, une nouvelle acceptation vous sera demandée.`,
      `Contact SchoolFlow Africa : ${SUPPORT_PHONE} (appel ou WhatsApp).`,
    ],
  },
];
