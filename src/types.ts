export interface OutgoingAttachment {
  filename: string;
  mime_type: string;
  data_base64: string;
  size?: number;
}

// patched by patch_fe_a
export type DefaultMailCategory = 'Aura Studio' | 'Urgent' | 'Factures' | 'Newsletters' | 'Dev' | 'Personnel';
export type MailCategory = DefaultMailCategory | (string & {});

export type GmailUndoAction = 'trash' | 'restore' | 'archive' | 'unarchive' | 'untrash';

export type GmailAttachment = {
  messageId: string;
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
};

export type GmailMessage = {
  id: string;
  threadId: string;
  sender: string;
  email: string;
  to: string;
  cc?: string;
  subject: string;
  preview: string;
  body: string;
  bodyHtml?: string | null;
  internalDate: string;
  labelIds: string[];
  unread: boolean;
  starred: boolean;
  attachments: GmailAttachment[];
  accountId?: string;
  folder?: string;
  triageTag?: string | null;
  deadline?: string | null;
};

export type GmailThread = {
  id: string;
  sender: string;
  email: string;
  to: string;
  cc?: string;
  subject: string;
  preview: string;
  body: string;
  bodyHtml?: string | null;
  internalDate: string;
  labelIds: string[];
  unread: boolean;
  starred: boolean;
  conversation: GmailMessage[];
  accountId?: string;
  folder?: string;
  triageTag?: string | null;
  deadline?: string | null;
};

export type GmailThreadPage = {
  threads: GmailThread[];
  nextPageToken: string | null;
  resultSizeEstimate: number;
};

export type GmailLabel = {
  id: string;
  name: string;
  labelType: string;
};

export type ImapFolder = GmailLabel;

export type GmailDraft = {
  id: string;
  to: string;
  cc?: string;
  bcc?: string;
  subject: string;
  body: string;
  bodyHtml?: string;
  attachments?: OutgoingAttachment[];
  updatedAt: string;
};

export type Mail = {
  id: number;
  sender: string;
  email: string;
  to?: string;
  cc?: string;
  bcc?: string;
  subject: string;
  preview: string;
  body: string;
  bodyHtml?: string | null;
  imapFolder?: string;
  undoAction?: GmailUndoAction;
  category: MailCategory;
  time: string;
  initials: string;
  color: string;
  unread?: boolean;
  starred?: boolean;
  amount?: number;
  status?: 'inbox' | 'archive' | 'trash' | 'sent' | 'draft' | 'spam' | 'later';
  threadId?: string;
  messageId?: string;
  draftId?: string;
  accountId?: string;
  internalDate?: string;
  labelIds?: string[];
  hasAttachments?: boolean;
  attachments?: GmailAttachment[];
  conversation?: GmailMessage[];
  triageTag?: string | null;
  deadline?: string | null;
};

export type MailViewMode = 'bento' | 'list';
export type View = 'home' | 'inbox' | 'deadlines' | 'calendar' | 'swipe' | 'starred' | 'snoozed' | 'sent' | 'drafts' | 'trash' | 'dashboard' | 'copilot' | 'contacts' | 'settings' | 'onboarding';

export interface Contact {
  id: string;
  accountId?: string;
  name: string;
  email: string;
  phone?: string;
  company?: string;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface SyncSettings {
  syncIntervalMinutes: number; // 0 = désactivé, 2, 5, 10, 15, 30
  notificationsEnabled: boolean;
  notifyOnlyUrgent: boolean;
  notificationSound: boolean;
}

export const DEFAULT_SYNC_SETTINGS: SyncSettings = {
  syncIntervalMinutes: 5,
  notificationsEnabled: true,
  notifyOnlyUrgent: false,
  notificationSound: true,
};
export type MailProvider = 'google' | 'microsoft' | 'custom';

export type ConnectedMailbox = {
  id: string;
  provider: MailProvider;
  email: string;
  displayName: string;
  addedAt: string;
  signature?: string;
  picture?: string;
};

export type GoogleAuthCompletion = {
  ok: boolean;
  mailbox: ConnectedMailbox | null;
  error: string | null;
};

export type MailboxDraft = {
  provider: MailProvider;
  email: string;
  displayName: string;
  imapHost: string;
  imapPort: string;
  smtpHost: string;
  smtpPort: string;
  username: string;
  security: 'ssl' | 'starttls';
  password?: string;
};

export type TriageCategory = {
  id: string;
  name: string;
  color: string;
  description: string;
  strictSenders: string;
  strictKeywords: string;
  priority: number;
  suggestedAction: string;
  isSystem: boolean;
};

export type AiSettings = {
  id: string;
  provider: string;
  endpointUrl: string;
  modelName: string;
  triageModel?: string;
  language: string;
  apiKey: string;
  enabled: boolean;
  backgroundDaemon: boolean;
};

export type TriageDecision = {
  category: string;
  priority: number;
  suggestedAction: string;
  summary: string;
  confidence: number;
};

export type TriageFeedback = {
  id?: string;
  emailId: string;
  sender: string;
  subject: string;
  snippet: string;
  predictedCategory: string;
  correctedCategory: string;
  userAction: string;
};

export type HarnessDatasetItem = {
  instruction: string;
  input: string;
  output: string;
};

export type SmartSearchFilter = {
  rawQuery: string;
  explanation: string;
  keywords: string[];
  category?: string;
  sender?: string;
  unreadOnly?: boolean;
  hasAttachments?: boolean;
  dateAfter?: string;
  dateBefore?: string;
  folder?: string;
};

export type SmartSearchResult = {
  id: string;
  threadId: string;
  sender: string;
  fromAddress: string;
  subject: string;
  snippet: string;
  date: string;
  isRead: boolean;
  hasAttachments: boolean;
  folder: string;
  category: string;
  relevanceScore: number;
  matchedReasons: string[];
};

export type ThreadSummaryResult = {
  summary: string;
  keyPoints: string[];
  nextAction?: string | null;
  sentiment: string;
};

export type DraftReplyResult = {
  subject: string;
  body: string;
  intent: string;
};

export type ActionItem = {
  task: string;
  assignee?: string | null;
  priority: string;
};

export type ExtractedDeadline = {
  title: string;
  dateStr: string;
  isApproaching: boolean;
};

export type ExtractedContact = {
  name: string;
  email?: string | null;
  role?: string | null;
};

export type ExtractionResult = {
  tasks: ActionItem[];
  deadlines: ExtractedDeadline[];
  contacts: ExtractedContact[];
  keyFigures: string[];
};

export type CopilotChatMessage = {
  role: 'user' | 'assistant' | 'system';
  content: string;
};

export type EmailCitation = {
  emailId: string;
  threadId: string;
  subject: string;
  sender: string;
  date: string;
  snippet: string;
};

export type CopilotChatResponse = {
  reply: string;
  citations: EmailCitation[];
  suggestedActions: string[];
};

export type AiConnectionStatus = {
  ok: boolean;
  provider: string;
  endpointUrl: string;
  modelName: string;
  latencyMs: number;
  message: string;
  availableModels: string[];
};

export type LearnedRule = {
  sender: string;
  category: MailCategory;
  confidence: number;
};

export const DEFAULT_TRIAGE_CATEGORIES: TriageCategory[] = [
  { id: 'cat-aura-studio', name: 'Aura Studio', color: '#6366F1', description: 'Projets, briefs et échanges studio Aura', strictSenders: 'aurastudio.fr', strictKeywords: 'aura,studio,brief,design,maquette', priority: 6, suggestedAction: 'inbox', isSystem: true },
  { id: 'cat-urgent', name: 'Urgent', color: '#ef4444', description: 'Courriels nécessitant une attention ou réponse immédiate', strictSenders: '', strictKeywords: 'urgent,asap,immédiat,action requise', priority: 5, suggestedAction: 'pin', isSystem: true },
  { id: 'cat-factures', name: 'Factures', color: '#10b981', description: 'Factures, reçus, quittances et avis de paiement', strictSenders: '', strictKeywords: 'facture,invoice,reçu,receipt,paiement,prestation,prélèvement', priority: 4, suggestedAction: 'archive', isSystem: true },
  { id: 'cat-newsletters', name: 'Newsletters', color: '#10b981', description: 'Infolettres, communications marketing et résumés périodiques', strictSenders: '', strictKeywords: 'newsletter,désabonner,unsubscribe,digest,hebdomadaire', priority: 1, suggestedAction: 'archive', isSystem: true },
  { id: 'cat-dev', name: 'Dev', color: '#6366F1', description: 'Notifications de développement, dépôts de code, pull requests et CI/CD', strictSenders: 'github.com,gitlab.com', strictKeywords: 'github,gitlab,pull request,build failed,pipeline,commit', priority: 3, suggestedAction: 'inbox', isSystem: true },
  { id: 'cat-personnel', name: 'Personnel', color: '#F59E0B', description: 'Messages personnels, familiaux ou correspondances directes', strictSenders: '', strictKeywords: '', priority: 2, suggestedAction: 'inbox', isSystem: true },
];

export function readCustomCategories(): TriageCategory[] {
  try {
    const raw = localStorage.getItem('auramail-custom-categories');
    if (!raw) return DEFAULT_TRIAGE_CATEGORIES;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : DEFAULT_TRIAGE_CATEGORIES;
  } catch {
    return DEFAULT_TRIAGE_CATEGORIES;
  }
}

export function saveCustomCategories(cats: TriageCategory[]): void {
  try {
    localStorage.setItem('auramail-custom-categories', JSON.stringify(cats));
  } catch (e) {
    console.error('Failed to save categories', e);
  }
}

export const DEFAULT_AI_SETTINGS: AiSettings = {
  id: 'default',
  provider: 'ollama',
  endpointUrl: 'http://localhost:11434',
  modelName: 'auramate-v1',
  triageModel: 'auradecision-v3',
  language: 'fr',
  apiKey: '',
  enabled: true,
  backgroundDaemon: false,
};

export function readAiSettings(): AiSettings {
  try {
    const raw = localStorage.getItem('auramail-ai-settings');
    if (!raw) return DEFAULT_AI_SETTINGS;
    return { ...DEFAULT_AI_SETTINGS, ...JSON.parse(raw) };
  } catch {
    return DEFAULT_AI_SETTINGS;
  }
}

export function saveAiSettings(settings: AiSettings): void {
  try {
    localStorage.setItem('auramail-ai-settings', JSON.stringify(settings));
  } catch (e) {
    console.error('Failed to save AI settings', e);
  }
}

export function getCategoryColor(cat: string): string {
  const cats = readCustomCategories();
  const match = cats.find(c => c.name.toLowerCase() === cat.toLowerCase());
  if (match) return match.color;
  return (categoryColors as Record<string, string>)[cat] || '#64748b';
}

export function getCategoryName(cat: string): string {
  const cats = readCustomCategories();
  const match = cats.find(c => c.name.toLowerCase() === cat.toLowerCase());
  if (match) return match.name;
  return (categoryNames as Record<string, string>)[cat] || cat;
}

export const categoryColors: Record<MailCategory, string> = {
  'Aura Studio': '#6366F1',
  Urgent: '#ef4444',
  Factures: '#10b981',
  Newsletters: '#10b981',
  Dev: '#6366F1',
  Personnel: '#F59E0B',
};

export const categoryColorFor = (category: MailCategory): string =>
  categoryColors[category] ?? getCategoryColor(category);

export const categoryNames: Record<MailCategory, string> = {
  'Aura Studio': 'Aura Studio',
  Urgent: 'Urgent',
  Factures: 'Factures',
  Newsletters: 'Newsletters',
  Dev: 'Dev',
  Personnel: 'Personnel',
};

export const bentoCategories: MailCategory[] = ['Aura Studio', 'Urgent', 'Factures', 'Newsletters', 'Dev', 'Personnel'];

export const V2_REFERENCE_TAGS = {
  aura_studio: { id: 'aura_studio', label: 'Aura Studio', color: '#6366F1' },
  personnel: { id: 'personnel', label: 'Personnel', color: '#F59E0B' },
  newsletters: { id: 'newsletters', label: 'Newsletters', color: '#10B981' },
} as const;

export const firstEmailAddress = (value: string) =>
  value.match(/<([^<>]+)>/)?.[1]?.trim() ??
  value.match(/[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i)?.[0] ??
  '';

export const formatDraftUpdatedAt = (value: string) => {
  const timestamp = /^\d+$/.test(value) ? Number(value) : Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toLocaleString('fr-FR') : '';
};

export const mailIdFromThread = (threadId: string) =>
  [...threadId].reduce((hash, character) => (hash * 31 + character.charCodeAt(0)) >>> 0, 0) || 1;

export const categoryForMessage = (message: GmailMessage): MailCategory => {
  const senderStr = `${message.sender} ${message.email}`.toLowerCase();
  const content = `${message.sender} ${message.email} ${message.subject} ${message.preview}`.toLocaleLowerCase('fr');

  const categories = readCustomCategories().slice().sort((a, b) => b.priority - a.priority);
  for (const cat of categories) {
    if (cat.strictSenders && cat.strictSenders.trim() !== '') {
      const senders = cat.strictSenders.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
      if (senders.some(s => senderStr.includes(s))) {
        return cat.name;
      }
    }
    if (cat.strictKeywords && cat.strictKeywords.trim() !== '') {
      const keywords = cat.strictKeywords.split(',').map(k => k.trim().toLowerCase()).filter(Boolean);
      if (keywords.some(k => content.includes(k))) {
        return cat.name;
      }
    }
  }

  if (/facture|reçu|relevé|paiement|invoice|receipt|€|eur/.test(content)) return 'Factures';
  if (/newsletter|désabonn|unsubscribe|weekly|digest/.test(content)) return 'Newsletters';
  if (/github|gitlab|pull request|build failed|ci\/|deploy|commit/.test(content)) return 'Dev';
  if (/urgent|asap|action requise|à traiter aujourd'hui/.test(content)) return 'Urgent';
  return 'Personnel';
};

export const toMail = (thread: GmailThread, accountId: string): Mail => {
  const latestMessage = thread.conversation.at(-1);
  const attachments = thread.conversation.flatMap(message => message.attachments || []);
  const triagedCategory = latestMessage?.labelIds?.find(l => l.startsWith('CATEGORY:'))?.slice('CATEGORY:'.length)
    || thread.labelIds?.find(l => l.startsWith('CATEGORY:'))?.slice('CATEGORY:'.length);
  return {
    id: mailIdFromThread(thread.id),
    threadId: thread.id,
    messageId: latestMessage?.id,
    sender: thread.sender,
    email: thread.email,
    to: latestMessage?.to ?? thread.to,
    cc: latestMessage?.cc ?? thread.cc,
    subject: thread.subject,
    preview: thread.preview,
    body: thread.body,
    bodyHtml: thread.bodyHtml ?? latestMessage?.bodyHtml,
    category: (triagedCategory || categoryForMessage(latestMessage ?? ({ sender: thread.sender, email: thread.email, subject: thread.subject, preview: thread.preview } as GmailMessage))) as MailCategory,
    time: thread.internalDate ? new Date(Number(thread.internalDate)).toLocaleString('fr-FR') : '',
    initials: thread.sender.slice(0, 2).toUpperCase(),
    color: '#d9d2ed',
    unread: thread.unread,
    starred: thread.starred,
    status: thread.labelIds.includes('TRASH')
      ? 'trash'
      : thread.labelIds.includes('SPAM')
      ? 'spam'
      : thread.labelIds.includes('DRAFT')
      ? 'draft'
      : thread.labelIds.includes('SENT')
      ? 'sent'
      : thread.labelIds.includes('ARCHIVED')
      ? 'archive'
      : 'inbox',
    accountId: thread.accountId || accountId,
    imapFolder: (() => {
      if (thread.folder) return thread.folder;
      if (latestMessage?.folder) return latestMessage.folder;
      const encodedFolder = thread.conversation.at(-1)?.id.split(':').slice(1, -1).join(':');
      if (!encodedFolder) return undefined;
      try {
        return decodeURIComponent(encodedFolder);
      } catch {
        return encodedFolder;
      }
    })(),
    internalDate: thread.internalDate,
    labelIds: thread.labelIds,
    hasAttachments: attachments.length > 0,
    attachments,
    conversation: thread.conversation,
  };
};

export function readLearnedRules(): LearnedRule[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem('auramail-learned-rules') ?? '[]');
    const categories: MailCategory[] = ['Urgent', 'Factures', 'Newsletters', 'Dev', 'Personnel'];
    return Array.isArray(stored)
      ? stored.filter(
          (rule): rule is LearnedRule =>
            typeof rule === 'object' &&
            rule !== null &&
            typeof (rule as LearnedRule).sender === 'string' &&
            categories.includes((rule as LearnedRule).category) &&
            typeof (rule as LearnedRule).confidence === 'number'
        )
      : [];
  } catch {
    return [];
  }
}

export const readMailViewMode = (): MailViewMode => {
  try {
    return localStorage.getItem('auramail-view-mode') === 'list' ? 'list' : 'bento';
  } catch {
    return 'bento';
  }
};

export type ContactSuggestion = {
  name: string;
  address: string;
  count: number;
};

export interface CalendarInvite {
  method?: string;
  uid: string;
  summary: string;
  description?: string;
  location?: string;
  startTime?: string;
  endTime?: string;
  organizer?: string;
  status?: string;
  sequence?: number;
  rawIcs: string;
}

export interface PgpInspectionResult {
  isPgp: boolean;
  isSigned: boolean;
  isEncrypted: boolean;
  hasPublicKey: boolean;
  message?: string;
}

export interface LayaScoreInput {
  id?: string;
  messageId?: string | null;
  threadId?: string | null;
  sender: string;
  fromAddress?: string | null;
  subject: string;
  snippet: string;
  body?: string | null;
}

export interface LayaScoreResult {
  messageId?: string | null;
  category: string;
  action: string;
  confidence: number;
  isAmbiguous: boolean;
  topCategory: string;
  secondCategory?: string | null;
  margin: number;
  reason: string;
  suggestedAction?: string;
  matchedRules?: string[];
  priority?: number;
}

export interface DeepTriageStats {
  totalEmails: number;
  triagedCount: number;
  remainingCount: number;
  folders: { folder: string; count: number }[];
  totalEmailsInMailbox: number;
  totalFolders: number;
}

export interface DeepClearResult {
  clearedRecords: number;
  totalEmailsInMailbox: number;
  totalFolders: number;
}

export interface DeepTriageEmail {
  id: number;
  rawId: string;
  accountId: string;
  messageId: string;
  threadId?: string | null;
  folder: string;
  sender: string;
  email: string;
  subject: string;
  preview: string;
  body?: string | null;
  date: string;
  unread: boolean;
  category: string;
  initials: string;
  color: string;
}

export interface DeepBatchTriageResult {
  triagedCount: number;
  remainingCount: number;
  ambiguousCount: number;
  durationMs: number;
  categoriesBreakdown: Record<string, number>;
  totalEmails?: number;
}

export interface ReclassifyInput {
  accountId: string;
  messageId: string;
  threadId?: string | null;
  sender: string;
  emailAddress?: string | null;
  subject?: string | null;
  snippet?: string | null;
  oldCategory?: string | null;
  newCategory: string;
  learnRule?: boolean;
  ruleType?: 'domain' | 'sender' | 'keyword';
  customKeyword?: string | null;
}

export interface ReclassifyResult {
  success: boolean;
  messageId: string;
  newCategory: string;
  learnedRule?: string | null;
}


