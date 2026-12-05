/**
 * COORDONNÉES OFFICIELLES de SchoolFlow Africa : source unique, utilisée partout (page d'accueil, connexion,
 * messages, politique de confidentialité…). Pour changer le numéro ou ajouter l'adresse e-mail, il suffit de
 * modifier ce fichier.
 */
export const SUPPORT_PHONE_DISPLAY = '+225 01 70 36 36 56';
export const SUPPORT_PHONE_E164 = '2250170363656';
/** Adresse e-mail professionnelle : à renseigner quand elle sera créée (vide = non affichée). */
export const SUPPORT_EMAIL = 'schoolflowafrica@gmail.com';

const HELLO = 'Bonjour SchoolFlow Africa, j’aimerais avoir des informations sur votre application.';
/** Ouvre directement la conversation WhatsApp avec SchoolFlow Africa. */
export const SUPPORT_WHATSAPP_URL = `https://wa.me/${SUPPORT_PHONE_E164}`;
export const supportWhatsAppUrl = (text: string = HELLO) => `https://wa.me/${SUPPORT_PHONE_E164}?text=${encodeURIComponent(text)}`;
export const SUPPORT_TEL_URL = `tel:+${SUPPORT_PHONE_E164}`;
export const SUPPORT_MAIL_URL = SUPPORT_EMAIL ? `mailto:${SUPPORT_EMAIL}` : '';
