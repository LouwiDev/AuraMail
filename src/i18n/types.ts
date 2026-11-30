import { APP_FR } from "./domains/app";
import { SETTINGS_FR } from "./domains/settings";
import { SHARED_FR } from "./domains/shared";
import { VIEWS_FR } from "./domains/views";

export type LocaleCode =
  | "en"
  | "zh-CN"
  | "hi"
  | "es"
  | "fr"
  | "ar"
  | "bn"
  | "pt"
  | "ru"
  | "ur";

export type LocalePreference = "auto" | LocaleCode;

export type TextDirection = "ltr" | "rtl";

export interface LocaleMeta {
  code: LocaleCode;
  nativeName: string;
  englishName: string;
  dir: TextDirection;
  regionHint: string;
}

export const SUPPORTED_LOCALES: readonly LocaleMeta[] = [
  { code: "en", nativeName: "English", englishName: "English", dir: "ltr", regionHint: "US / UK" },
  { code: "zh-CN", nativeName: "简体中文", englishName: "Mandarin (Simplified)", dir: "ltr", regionHint: "CN" },
  { code: "hi", nativeName: "हिन्दी", englishName: "Hindi", dir: "ltr", regionHint: "IN" },
  { code: "es", nativeName: "Español", englishName: "Spanish", dir: "ltr", regionHint: "ES / LATAM" },
  { code: "fr", nativeName: "Français", englishName: "French", dir: "ltr", regionHint: "FR" },
  { code: "ar", nativeName: "العربية", englishName: "Arabic", dir: "rtl", regionHint: "MENA" },
  { code: "bn", nativeName: "বাংলা", englishName: "Bengali", dir: "ltr", regionHint: "BD / IN" },
  { code: "pt", nativeName: "Português", englishName: "Portuguese", dir: "ltr", regionHint: "PT / BR" },
  { code: "ru", nativeName: "Русский", englishName: "Russian", dir: "ltr", regionHint: "RU" },
  { code: "ur", nativeName: "اردو", englishName: "Urdu", dir: "rtl", regionHint: "PK / IN" },
] as const;

export const FR_MESSAGES = {
  // Navigation & sections
  "nav.home": "Accueil",
  "nav.inbox": "Boîte de réception",
  "nav.deadlines": "Échéances",
  "nav.calendar": "Calendrier",
  "nav.triage": "Triage IA",
  "nav.starred": "Favoris",
  "nav.snoozed": "En attente",
  "nav.sent": "Envoyés",
  "nav.drafts": "Brouillons",
  "nav.archive": "Archives",
  "nav.spam": "Spam",
  "nav.trash": "Corbeille",
  "nav.settings": "Paramètres",
  "nav.contacts": "Contacts",

  // Sidebar & account
  "sidebar.noAccount": "Aucun compte",
  "sidebar.connectMailbox": "Connecter une boîte mail",
  "sidebar.newMessage": "Nouveau message",
  "sidebar.tags": "Tags",
  "sidebar.manageTagRules": "Gérer les règles de tags",
  "sidebar.createTag": "+ Créer un tag",
  "sidebar.openMenu": "Ouvrir le menu",
  "storage.quotaLabel": "Quota {source}",
  "storage.quotaBox": "boîte",
  "storage.syncedMessages": "Messages synchronisés",
  "storage.quotaUsed": "{used} / {limit} utilisés",
  "storage.mailsAndSize": "{count} mails · {size}",
  "storage.localCache": "{count} mails en cache local ({size})",
  "storage.quotaUnavailable": "Quota serveur indisponible · cache local affiché",
  "storage.localCacheDisk": "{count} mails en cache local sur disque",

  // Topbar
  "topbar.searchPlaceholder": "Rechercher dans vos messages",
  "topbar.advancedSearch": "Recherche avancée",
  "topbar.auraAi": "Aura IA",

  // Mail list & empty states
  "mail.selectMessage": "Sélectionner {subject}",
  "mail.favorite": "Favori",
  "mail.emptySectionTitle": "Aucun message dans « {section} »",
  "mail.emptyNoAccountTitle": "Aucun compte connecté",
  "mail.emptySectionDesc": "Ce dossier est vide ou aucun message ne correspond à votre filtre.",
  "mail.emptyNoAccountDesc": "Connectez votre boîte mail pour afficher et synchroniser vos messages.",
  "mail.connectMailboxBtn": "Connecter une boîte mail",

  // Bulk actions
  "bulk.regionLabel": "Actions groupées",
  "bulk.selectedCount": "{count} sélectionné(s)",
  "bulk.markRead": "Lu",
  "bulk.markUnread": "Non lu",
  "bulk.archive": "Archiver",
  "bulk.spam": "Spam",
  "bulk.trash": "Corbeille",
  "bulk.clearSelection": "Effacer la sélection",

  // Reader actions
  "reader.back": "Retour",
  "reader.backTitle": "Retour à la boîte de réception",
  "reader.unarchive": "Désarchiver",
  "reader.unarchiveTitle": "Remettre dans la boîte de réception",
  "reader.restore": "Restaurer",
  "reader.restoreTitle": "Restaurer dans la boîte de réception",
  "reader.deleteForever": "Supprimer définitivement",
  "reader.notSpam": "Pas du spam",
  "reader.notSpamTitle": "Retirer des spams et remettre dans la boîte de réception",
  "reader.delete": "Supprimer",
  "reader.moveToTrash": "Mettre à la corbeille",
  "reader.moveToTrashShortcut": "Mettre à la corbeille (Suppr)",
  "reader.archive": "Archiver",
  "reader.archiveShortcut": "Archiver ce message (E)",
  "reader.reportSpam": "Signaler comme spam",
  "reader.tagPlaceholder": "Taguer…",
  "reader.tagAria": "Taguer ce message",
  "reader.snooze": "Mettre en attente",
  "reader.markRead": "Marquer comme lu",
  "reader.markUnread": "Marquer comme non lu",
  "reader.toRecipient": "à {recipient}",

  // Context menu
  "ctx.ariaLabel": "Actions sur le message",
  "ctx.removeStar": "Retirer des favoris",
  "ctx.addStar": "Ajouter aux favoris",
  "ctx.reply": "Répondre",
  "ctx.forward": "Transférer",
  "ctx.changeTag": "Changer le tag / jugement IA",

  // Composer modal
  "compose.resumeDraft": "Reprendre le brouillon",
  "compose.newMessage": "Nouveau message",
  "compose.saveDraft": "Enregistrer comme brouillon",
  "compose.to": "À",
  "compose.toPlaceholder": "Nom ou adresse e-mail",
  "compose.hideCcBcc": "Masquer Cc/Cci",
  "compose.showCcBcc": "Cc / Cci",
  "compose.cc": "Cc",
  "compose.ccPlaceholder": "Copie carbone (séparés par virgule)",
  "compose.bcc": "Cci",
  "compose.bccPlaceholder": "Copie cachée (séparés par virgule)",
  "compose.subject": "Objet",
  "compose.subjectPlaceholder": "Objet du message",
  "compose.bodyPlaceholder": "Écrivez votre message… (glissez-déposez des fichiers ici pour les joindre)",
  "compose.attachmentsOverLimit": "La taille totale des pièces jointes dépasse 25 Mo ({size} Mo).",
  "compose.removeAttachment": "Retirer {filename}",
  "compose.attachFile": "Joindre un fichier",
  "compose.auraAssistant": "Assistant Aura",
  "compose.send": "Envoyer",

  // Dashboard / Home
  "dashboard.welcome": "Bonjour {name}",
  "dashboard.welcomeFallback": "Bienvenue sur AuraMail",
  "dashboard.openInbox": "Ouvrir la boîte de réception",
  "dashboard.openDeadlines": "Voir les échéances",
  "dashboard.startRecap": "Lancer le récapitulatif",

  // Settings general & tabs
  "settings.title": "Paramètres",
  "settings.subtitle": "Personnalisez AuraMail selon votre façon de travailler.",
  "settings.save": "Enregistrer",
  "settings.savedToast": "Paramètres enregistrés",
  "settings.tab.account": "Compte",
  "settings.tab.ai": "Aura IA",
  "settings.tab.tags": "Tags & règles",
  "settings.tab.appearance": "Apparence",
  "settings.tab.notifications": "Notifications",
  "settings.tab.privacy": "Confidentialité",

  // Settings sections
  "settings.account.title": "Compte",
  "settings.account.desc": "Vos informations et comptes connectés.",
  "settings.account.none": "Aucun compte connecté",
  "settings.account.connectManual": "Connectez manuellement votre boîte mail",
  "settings.account.avatarHint": "Le logo AuraMail est utilisé comme avatar par défaut.",
  "settings.ai.title": "Aura IA",
  "settings.ai.desc": "Choisissez comment l’intelligence artificielle vous assiste.",
  "settings.ai.active": "Actif",
  "settings.ai.notConfigured": "Non configuré",
  "settings.notifications.title": "Notifications",
  "settings.notifications.desc": "Décidez quand AuraMail peut attirer votre attention.",

  // Appearance & Language selector
  "settings.appearance.title": "Apparence",
  "settings.appearance.desc": "Adaptez l’interface à votre environnement.",
  "settings.language.title": "Langue de l’interface",
  "settings.language.desc": "Choisissez la langue d’AuraMail. Détection automatique par défaut selon votre système.",
  "settings.language.auto": "Automatique (Système)",
  "settings.language.autoHint": "Détectée : {language}",
  "settings.language.rtlBadge": "RTL",
  "settings.language.changedToast": "Langue mise à jour : {language}",
  "settings.layout.title": "Disposition des messages",
  "settings.layout.desc": "Choisissez comment vos messages sont présentés. Ce réglage s’applique à l’ensemble de vos dossiers et vues de courrier.",
  "settings.layout.list": "Liste + lecture",
  "settings.layout.listDesc": "Vue classique en trois colonnes",
  "settings.layout.bento": "Grille Bento",
  "settings.layout.bentoDesc": "Cartes visuelles et aperçu rapide",
  "settings.theme.title": "Thème",
  "settings.theme.light": "Clair",
  "settings.theme.dark": "Sombre",
  "settings.theme.system": "Système",
  "settings.dateFormat.title": "Format des dates",
  "settings.dateFormat.desc": "Choisissez l’affichage des dates dans les listes, échéances et le calendrier.",
  "settings.dateFormat.preview": "Aperçu :",
  "settings.density.title": "Densité de l’interface",
  "settings.density.compact": "Compacte",
  "settings.density.comfortable": "Confortable",
  "settings.density.spacious": "Spacieuse",
  "settings.animations.label": "Animations d’interface",
  "settings.animations.desc": "Transitions, carte neuronale et triage par swipe.",
  "settings.preview.label": "Aperçu des messages",
  "settings.preview.desc": "Affiche une ligne de contenu dans la liste.",
  "settings.quota.label": "Afficher le quota de stockage du fournisseur (ex. 15 Go Google)",
  "settings.quota.desc": "Affiche l’espace utilisé sur votre serveur mail dans la barre latérale.",
  ...APP_FR,
  ...SETTINGS_FR,
  ...VIEWS_FR,
  ...SHARED_FR,
} as const;

export type TranslationKey = keyof typeof FR_MESSAGES;
export type TranslationDict = Record<TranslationKey, string>;
export type PartialTranslationDict = Partial<Record<TranslationKey, string>>;
