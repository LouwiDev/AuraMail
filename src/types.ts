export type MailCategory = 'Urgent' | 'Factures' | 'Newsletters' | 'Dev' | 'Personnel';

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
  subject: string;
  preview: string;
  body: string;
  internalDate: string;
  labelIds: string[];
  unread: boolean;
  starred: boolean;
  attachments: GmailAttachment[];
};

export type GmailThread = {
  id: string;
  sender: string;
  email: string;
  to: string;
  subject: string;
  preview: string;
  body: string;
  internalDate: string;
  labelIds: string[];
  unread: boolean;
  starred: boolean;
  conversation: GmailMessage[];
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

export type GmailDraft = {
  id: string;
  to: string;
  subject: string;
  body: string;
  updatedAt: string;
};

export type Mail = {
  id: number;
  sender: string;
  email: string;
  to?: string;
  subject: string;
  preview: string;
  body: string;
  undoAction?: GmailUndoAction;
  category: MailCategory;
  time: string;
  initials: string;
  color: string;
  unread?: boolean;
  starred?: boolean;
  amount?: number;
  status?: 'inbox' | 'archive' | 'trash' | 'sent';
  threadId?: string;
  messageId?: string;
  accountId?: string;
  internalDate?: string;
  labelIds?: string[];
  attachments?: GmailAttachment[];
  conversation?: GmailMessage[];
};

export type MailViewMode = 'bento' | 'list';
export type View = 'inbox' | 'dashboard' | 'swipe' | 'copilot' | 'settings' | 'onboarding';
export type MailProvider = 'google' | 'microsoft' | 'custom';

export type ConnectedMailbox = {
  id: string;
  provider: MailProvider;
  email: string;
  displayName: string;
  addedAt: string;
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

export type LearnedRule = {
  sender: string;
  category: MailCategory;
  confidence: number;
};

export const categoryColors: Record<MailCategory, string> = {
  Urgent: '#f43f5e',
  Factures: '#10a981',
  Newsletters: '#a855f7',
  Dev: '#3b82f6',
  Personnel: '#f59e0b',
};

export const categoryNames: Record<MailCategory, string> = {
  Urgent: 'Urgent',
  Factures: 'Factures',
  Newsletters: 'Newsletters',
  Dev: 'Dev & GitHub',
  Personnel: 'Personnel',
};

export const bentoCategories: MailCategory[] = ['Urgent', 'Factures', 'Newsletters', 'Dev', 'Personnel'];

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
  const content = `${message.sender} ${message.email} ${message.subject} ${message.preview}`.toLocaleLowerCase('fr');
  if (/facture|reçu|relevé|paiement|invoice|receipt|€|eur/.test(content)) return 'Factures';
  if (/newsletter|désabonn|unsubscribe|weekly|digest/.test(content)) return 'Newsletters';
  if (/github|gitlab|pull request|build failed|ci\/|deploy|commit/.test(content)) return 'Dev';
  if (/urgent|asap|action requise|à traiter aujourd'hui/.test(content)) return 'Urgent';
  return 'Personnel';
};

export const toMail = (thread: GmailThread, accountId: string): Mail => {
  const latestMessage = thread.conversation.at(-1);
  return {
    id: mailIdFromThread(thread.id),
    threadId: thread.id,
    messageId: latestMessage?.id,
    sender: thread.sender,
    email: thread.email,
    to: latestMessage?.to ?? thread.to,
    subject: thread.subject,
    preview: thread.preview,
    body: thread.body,
    category: categoryForMessage(latestMessage ?? ({ sender: thread.sender, email: thread.email, subject: thread.subject, preview: thread.preview } as GmailMessage)),
    time: thread.internalDate ? new Date(Number(thread.internalDate)).toLocaleString('fr-FR') : '',
    initials: thread.sender.slice(0, 2).toUpperCase(),
    color: '#d9d2ed',
    unread: thread.unread,
    starred: thread.starred,
    accountId,
    internalDate: thread.internalDate,
    labelIds: thread.labelIds,
    attachments: thread.conversation.flatMap(message => message.attachments),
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
