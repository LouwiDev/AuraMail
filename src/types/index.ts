export type PriorityScore = 1 | 2 | 3 | 4 | 5;

export type EmailCategory =
  | "urgent"
  | "action_required"
  | "newsletter"
  | "receipt"
  | "low_priority";

export type AIConfidence = "reliable" | "needs_review";

export interface AITriage {
  category?: EmailCategory;
  categoryConfidence: AIConfidence;
  priorityScore?: PriorityScore;
  priorityConfidence: AIConfidence;
  summary: string;
  reasoning: string;
  evidence: string[];
  suggestedQuickReplies: string[];
  assignedWorkspaceId?: string;
  workspaceConfidence: AIConfidence;
}

export interface EmailTag {
  id: number;
  name: string;
}

export interface Email {
  id: string;
  accountId: string;
  folder: string;
  workspaceId?: string;
  fromName: string;
  fromAddress: string;
  toAddresses?: string[];
  subject: string;
  date: string;
  snippet: string;
  bodyPlain: string;
  bodyHtml?: string;
  isRead: boolean;
  isStarred: boolean;
  hasAttachments: boolean;
  tags: EmailTag[];
  triage?: AITriage;
}

export interface Workspace {
  id: string;
  name: string;
  icon: string;
  color: string;
  unreadCount: number;
}

export type AIProviderType = "ollama" | "claude" | "gemini" | "openai_compatible";

export interface AISettings {
  providerType: AIProviderType;
  baseUrl: string;
  apiKey: string;
  model: string;
  autoTriage: boolean;
}

export interface LearnedRule {
  id: number;
  workspaceId: string;
  ruleText: string;
  confidence: number;
  sampleCount: number;
}

export interface CorrectionEntry {
  emailId: string;
  sender: string;
  subjectKeywords: string;
  originalCategory: EmailCategory;
  correctedCategory: EmailCategory;
  originalPriority: PriorityScore;
  correctedPriority: PriorityScore;
  userNote?: string;
}

export interface Account {
  id: string;
  name: string;
  email: string;
  provider: "google" | "microsoft" | "imap";
  workspaceId: string;
}

export interface DiscoveredMailConfig {
  display_name?: string;
  imap_host: string;
  imap_port: number;
  imap_use_ssl: boolean;
  imap_auth: string;
  smtp_host: string;
  smtp_port: number;
  smtp_use_ssl: boolean;
  smtp_auth: string;
}

export interface AccountItem {
  id: string;
  name: string;
  email: string;
  provider: string;
  imap_host: string;
  imap_port: number;
  smtp_host: string;
  smtp_port: number;
  auth_type: string;
}

export interface FolderItem {
  id: string;
  account_id: string;
  name: string;
  path: string;
  unread_count: number;
  total_count: number;
  role: string;
}

export interface NewMailPayload {
  account_id: string;
  folder: string;
  new_count: number;
}



