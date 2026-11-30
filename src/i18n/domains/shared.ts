export const SHARED_FR = {
  "shared.bytes.zero": "0 Mo",
  "shared.bytes.kb": "Ko",
  "shared.bytes.mb": "Mo",
  "shared.bytes.gb": "Go",

  "shared.dateFormat.shortLabel": "JJ/MM/AAAA",
  "shared.dateFormat.mediumLabel": "5 nov. 2026",
  "shared.dateFormat.longLabel": "Jeudi 5 novembre 2026",
  "shared.dateFormat.isoLabel": "AAAA-MM-JJ",

  "shared.time.yesterday": "Hier",

  "shared.tag.urgent": "Urgent",
  "shared.tag.phishing": "Phishing",
  "shared.tag.newsletter": "Newsletter",
  "shared.tag.perso": "Perso",
  "shared.tag.invoices": "Factures",
  "shared.tag.personal": "Personnel",
  "shared.tag.inbox": "Boîte de réception",

  "shared.defaultTag.urgent.name": "Urgent",
  "shared.defaultTag.urgent.desc": "Courriels nécessitant une attention ou réponse immédiate",
  "shared.defaultTag.invoices.name": "Factures",
  "shared.defaultTag.invoices.desc": "Factures, reçus, quittances et avis de paiement",
  "shared.defaultTag.dev.name": "Dev",
  "shared.defaultTag.dev.desc": "Notifications de développement, dépôts et CI/CD",
  "shared.defaultTag.personal.name": "Personnel",
  "shared.defaultTag.personal.desc": "Messages personnels, familiaux ou correspondances directes",
  "shared.defaultTag.newsletters.name": "Newsletters",
  "shared.defaultTag.newsletters.desc": "Infolettres, communications marketing et résumés périodiques",

  "shared.tagPicker.placeholder": "Choisir un tag…",
  "shared.tagPicker.none": "Aucun tag",

  "shared.triage.deadlineSuffix": " · Échéance : {deadline}",
  "shared.triage.reason.urgent": "Classé urgent par auradecision-v3 — action ou réponse rapide recommandée",
  "shared.triage.reason.phishing": "Suspecté de phishing par auradecision-v3 — vérifiez l’expéditeur avant d’agir",
  "shared.triage.reason.newsletter": "Newsletter identifiée par auradecision-v3 — archivage rapide possible",
  "shared.triage.reason.perso": "Message personnel identifié par auradecision-v3",
  "shared.triage.reason.default": "En cours d’analyse par auradecision-v3",

  "shared.urgency.today": "AUJOURD’HUI",
  "shared.urgency.tomorrow": "DEMAIN",
  "shared.urgency.inDays": "DANS {days} JOURS",
  "shared.urgency.past": "PASSÉE",

  "shared.thread.unknownSender": "Expéditeur inconnu",
  "shared.thread.noSubject": "(Sans objet)",
  "shared.thread.deadlineExtracted": "Échéance extraite par auradecision-v3 : {deadline}",

  "shared.brandAvatarAlt": "Avatar AuraMail",
  "shared.localAiModel": "Modèle IA local",
} as const;

export const SHARED_EN: Record<keyof typeof SHARED_FR, string> = {
  "shared.bytes.zero": "0 MB",
  "shared.bytes.kb": "KB",
  "shared.bytes.mb": "MB",
  "shared.bytes.gb": "GB",

  "shared.dateFormat.shortLabel": "DD/MM/YYYY",
  "shared.dateFormat.mediumLabel": "Nov 5, 2026",
  "shared.dateFormat.longLabel": "Thursday, November 5, 2026",
  "shared.dateFormat.isoLabel": "YYYY-MM-DD",

  "shared.time.yesterday": "Yesterday",

  "shared.tag.urgent": "Urgent",
  "shared.tag.phishing": "Phishing",
  "shared.tag.newsletter": "Newsletter",
  "shared.tag.perso": "Personal",
  "shared.tag.invoices": "Invoices",
  "shared.tag.personal": "Personal",
  "shared.tag.inbox": "Inbox",

  "shared.defaultTag.urgent.name": "Urgent",
  "shared.defaultTag.urgent.desc": "Emails requiring immediate attention or reply",
  "shared.defaultTag.invoices.name": "Invoices",
  "shared.defaultTag.invoices.desc": "Invoices, receipts, and payment notices",
  "shared.defaultTag.dev.name": "Dev",
  "shared.defaultTag.dev.desc": "Development notifications, repositories, and CI/CD",
  "shared.defaultTag.personal.name": "Personal",
  "shared.defaultTag.personal.desc": "Personal, family, or direct correspondence",
  "shared.defaultTag.newsletters.name": "Newsletters",
  "shared.defaultTag.newsletters.desc": "Newsletters, marketing updates, and periodic digests",

  "shared.tagPicker.placeholder": "Choose a tag…",
  "shared.tagPicker.none": "No tag",

  "shared.triage.deadlineSuffix": " · Deadline: {deadline}",
  "shared.triage.reason.urgent": "Marked urgent by auradecision-v3 — quick action or reply recommended",
  "shared.triage.reason.phishing": "Suspected phishing by auradecision-v3 — verify the sender before acting",
  "shared.triage.reason.newsletter": "Newsletter detected by auradecision-v3 — quick archiving possible",
  "shared.triage.reason.perso": "Personal message detected by auradecision-v3",
  "shared.triage.reason.default": "Analyzing with auradecision-v3",

  "shared.urgency.today": "TODAY",
  "shared.urgency.tomorrow": "TOMORROW",
  "shared.urgency.inDays": "IN {days} DAYS",
  "shared.urgency.past": "OVERDUE",

  "shared.thread.unknownSender": "Unknown sender",
  "shared.thread.noSubject": "(No subject)",
  "shared.thread.deadlineExtracted": "Deadline extracted by auradecision-v3: {deadline}",

  "shared.brandAvatarAlt": "AuraMail Avatar",
  "shared.localAiModel": "Local AI model",
};
