import { type CSSProperties, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { detectSystemLocale, isSupportedLocale, type LocaleCode, translateForLocale, useI18n } from "../i18n";
import type { SHARED_FR } from "../i18n/domains/shared";
import auraMailDark from "../assets/auramail-dark.svg";
import auraMailLight from "../assets/auramail-light.svg";
export { auraMailDark, auraMailLight };
import appleLogo from "../assets/brands/apple.svg";
import claudeLogo from "../assets/brands/claude.svg";
import figmaLogo from "../assets/brands/figma.svg";
import googleCalendarLogo from "../assets/brands/googlecalendar.svg";
import linearLogo from "../assets/brands/linear.svg";
import notionLogo from "../assets/brands/notion.svg";
import openAILogo from "../assets/brands/openai.svg";
import vercelLogo from "../assets/brands/vercel.svg";

export type IconName =
  | "alertTriangle"
  | "archive"
  | "arrowLeft"
  | "at"
  | "bolt"
  | "calendar"
  | "check"
  | "chevronDown"
  | "chevronRight"
  | "clock"
  | "close"
  | "compose"
  | "flag"
  | "inbox"
  | "home"
  | "mail"
  | "mailOpen"
  | "menu"
  | "more"
  | "paperclip"
  | "refresh"
  | "reply"
  | "search"
  | "send"
  | "settings"
  | "sparkles"
  | "star"
  | "trash"
  | "users";

export const paths: Record<IconName, ReactNode> = {
  alertTriangle: (
    <>
      <path d="m10.29 3.86-8.47 14.14A2 2 0 0 0 3.53 21h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
      <path d="M12 9v4M12 17h.01" />
    </>
  ),
  archive: (
    <>
      <rect x="3" y="4" width="18" height="5" rx="1" />
      <path d="M5 9v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M9 13h6" />
    </>
  ),
  arrowLeft: (
    <>
      <path d="m15 18-6-6 6-6" />
    </>
  ),
  at: (
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M16 12v1.5a2.5 2.5 0 0 0 5 0V12a9 9 0 1 0-3.3 7" />
    </>
  ),
  bolt: (
    <>
      <path d="m13 2-9 12h8l-1 8 9-12h-8z" />
    </>
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M16 3v4M8 3v4M3 10h18" />
    </>
  ),
  check: (
    <>
      <path d="m5 12 4 4L19 6" />
    </>
  ),
  chevronDown: (
    <>
      <path d="m6 9 6 6 6-6" />
    </>
  ),
  chevronRight: (
    <>
      <path d="m9 18 6-6-6-6" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  close: (
    <>
      <path d="m6 6 12 12M18 6 6 18" />
    </>
  ),
  compose: (
    <>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4z" />
    </>
  ),
  flag: (
    <>
      <path d="M5 21V4" />
      <path d="M5 5h11l-2 4 2 4H5" />
    </>
  ),
  inbox: (
    <>
      <path d="M4 4h16l2 11v5H2v-5z" />
      <path d="M2 15h5l2 3h6l2-3h5" />
    </>
  ),
  home: (
    <>
      <path d="m3 11 9-8 9 8" />
      <path d="M5 10v10h14V10M9 20v-6h6v6" />
    </>
  ),
  mail: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </>
  ),
  mailOpen: (
    <>
      <path d="M21.2 8.4c.5.38.8.97.8 1.6v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V10a2 2 0 0 1 .8-1.6l8-6a2 2 0 0 1 2.4 0l8 6Z" />
      <path d="m22 10-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 10" />
    </>
  ),
  menu: (
    <>
      <path d="M4 7h16M4 12h16M4 17h16" />
    </>
  ),
  more: (
    <>
      <circle cx="5" cy="12" r="1" />
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
    </>
  ),
  paperclip: (
    <>
      <path d="m20.5 11.5-8.9 8.9a6 6 0 0 1-8.5-8.5l9.4-9.4a4 4 0 0 1 5.7 5.7l-9.5 9.4a2 2 0 0 1-2.8-2.8l8.8-8.8" />
    </>
  ),
  refresh: (
    <>
      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
      <path d="M16 16h5v5" />
    </>
  ),
  reply: (
    <>
      <path d="m9 17-5-5 5-5" />
      <path d="M4 12h10a6 6 0 0 1 6 6v1" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-4-4" />
    </>
  ),
  send: (
    <>
      <path d="m22 2-7 20-4-9-9-4zM22 2 11 13" />
    </>
  ),
  settings: (
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1-2.8 2.8-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6v.2h-4V21a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1L4.2 17l.1-.1a1.7 1.7 0 0 0 .3-1.9A1.7 1.7 0 0 0 3 14H2.8v-4H3a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9L4.2 7 7 4.2l.1.1A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-1.6v-.2h4V3a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1L19.8 7l-.1.1a1.7 1.7 0 0 0-.3 1.9 1.7 1.7 0 0 0 1.6 1h.2v4H21a1.7 1.7 0 0 0-1.6 1Z" />
    </>
  ),
  sparkles: (
    <>
      <path d="m12 3 1.1 3.4L16.5 7.5l-3.4 1.1L12 12l-1.1-3.4-3.4-1.1 3.4-1.1zM19 14l.7 2.3L22 17l-2.3.7L19 20l-.7-2.3L16 17l2.3-.7zM5 13l.7 2.3L8 16l-2.3.7L5 19l-.7-2.3L2 16l2.3-.7z" />
    </>
  ),
  star: (
    <>
      <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2-5.6-2.9-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16M10 11v6M14 11v6M6 7l1 14h10l1-14M9 7V4h6v3" />
    </>
  ),
  users: (
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8" />
    </>
  ),
};

export function Icon({
  name,
  size = 18,
  fill = "none",
  className,
}: {
  name: IconName;
  size?: number;
  fill?: string;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill={fill}
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      {paths[name]}
    </svg>
  );
}

export type EmailAttachment = {
  messageId: string;
  attachmentId: string;
  filename: string;
  mimeType: string;
  size: number;
};

export type OutgoingAttachmentItem = {
  filename: string;
  mimeType: string;
  dataBase64: string;
  size?: number;
};

export type ContactSuggestion = {
  name: string;
  address: string;
  count: number;
};

export type Email = {
  id: number;
  threadId?: string;
  messageId?: string;
  sender: string;
  emailAddress?: string;
  to?: string;
  cc?: string | null;
  bcc?: string | null;
  initials: string;
  color: string;
  subject: string;
  preview: string;
  body?: string;
  bodyHtml?: string | null;
  time: string;
  rawTime?: string;
  unread: boolean;
  tag: string;
  triageTag?: string | null;
  triageReason?: string | null;
  starred: boolean;
  folder?: string | null;
  deadline?: string;
  deadlineDetail?: string;
  urgency?: string;
  brand?: BrandName;
  attachments?: EmailAttachment[];
  attachmentCount?: number;
  detailLoaded?: boolean;
  draftId?: string;
  draftAttachments?: OutgoingAttachmentItem[];
};

export type TriageCard = {
  id: number;
  threadId?: string;
  messageId?: string;
  sender: string;
  initials: string;
  color: string;
  brand?: BrandName;
  subject: string;
  text: string;
  meta: string;
  reason: string;
  tag: string;
  deadline?: string;
};

export type ConnectedAccount = {
  id: string;
  provider: "google" | "microsoft" | "imap";
  email: string;
  displayName: string;
  addedAt?: string;
};

export type BackendGmailMessage = {
  id: string;
  threadId: string;
  sender: string;
  email: string;
  to: string;
  cc?: string | null;
  subject: string;
  preview: string;
  body: string;
  bodyHtml?: string | null;
  internalDate: string;
  unread: boolean;
  starred: boolean;
  attachments?: EmailAttachment[];
  attachmentCount?: number;
  triageTag?: string | null;
  deadline?: string | null;
};

export type BackendGmailThread = {
  id: string;
  sender: string;
  email: string;
  to: string;
  cc?: string | null;
  subject: string;
  preview: string;
  body: string;
  bodyHtml?: string | null;
  internalDate: string;
  unread: boolean;
  starred: boolean;
  conversation?: BackendGmailMessage[];
  attachmentCount?: number;
  accountId?: string | null;
  folder?: string | null;
  triageTag?: string | null;
  deadline?: string | null;
};

export type BackendGmailThreadPage = {
  threads: BackendGmailThread[];
  nextPageToken?: string | null;
  resultSizeEstimate: number;
};

export type ThreadSummaryData = {
  summary: string;
  keyPoints: string[];
  nextAction?: string | null;
  sentiment: string;
};

export type StorageStats = {
  cachedMessagesCount: number;
  cacheBytes: number;
  dbFileBytes: number;
  attachmentsBytes: number;
  quotaUsedBytes?: number | null;
  quotaLimitBytes?: number | null;
  quotaSource?: string | null;
};

export type CopilotCitation = {
  emailId: string;
  threadId: string;
  subject: string;
  sender: string;
  date: string;
  snippet: string;
};

export type CopilotChatResponse = {
  reply: string;
  citations: CopilotCitation[];
  suggestedActions: string[];
};

export type DraftReplyResult = {
  subject: string;
  body: string;
  intent: string;
};

export type SmartSearchFilter = {
  rawQuery: string;
  explanation: string;
  keywords: string[];
  category?: string | null;
  sender?: string | null;
  unreadOnly?: boolean | null;
  hasAttachments?: boolean | null;
};

type SharedKey = keyof typeof SHARED_FR;

function getActiveLocale(locale?: LocaleCode): LocaleCode {
  if (locale && isSupportedLocale(locale)) return locale;
  if (typeof document !== "undefined" && isSupportedLocale(document.documentElement.lang)) {
    return document.documentElement.lang;
  }
  if (typeof window !== "undefined") {
    try {
      const saved = window.localStorage.getItem("auramail-locale");
      if (saved === "auto") return detectSystemLocale();
      if (isSupportedLocale(saved)) return saved;
    } catch {
      // ignore storage access errors
    }
  }
  return "en";
}

const INTL_LOCALE_MAP: Record<LocaleCode, string> = {
  en: "en-US",
  fr: "fr-FR",
  es: "es-ES",
  pt: "pt-PT",
  ru: "ru-RU",
  "zh-CN": "zh-CN",
  hi: "hi-IN",
  ar: "ar-SA",
  bn: "bn-BD",
  ur: "ur-PK",
};

function getIntlLocale(locale: LocaleCode): string {
  return INTL_LOCALE_MAP[locale] ?? locale;
}

function translateShared(
  key: SharedKey,
  locale?: LocaleCode,
  params?: Record<string, string | number>,
): string {
  return translateForLocale(getActiveLocale(locale), key, params);
}

export function formatBytes(bytes: number, locale?: LocaleCode): string {
  const active = getActiveLocale(locale);
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return translateShared("shared.bytes.zero", active);
  }
  const formatDecimal = (value: number) =>
    active === "fr" ? value.toFixed(1).replace(".", ",") : value.toFixed(1);
  const ko = bytes / 1024;
  if (ko < 1024) {
    return `${Math.max(1, Math.round(ko))} ${translateShared("shared.bytes.kb", active)}`;
  }
  const mo = ko / 1024;
  if (mo < 1024) {
    return `${formatDecimal(mo)} ${translateShared("shared.bytes.mb", active)}`;
  }
  const go = mo / 1024;
  return `${formatDecimal(go)} ${translateShared("shared.bytes.gb", active)}`;
}

export type EmailTriagedPayload = {
  accountId: string;
  messageId: string;
  threadId?: string | null;
  tag: string;
  deadline?: string | null;
  triageReason?: string | null;
};

export type LearnedTriageRule = {
  id: string;
  accountId: string;
  ruleType: "sender" | "domain" | "keyword" | string;
  pattern: string;
  targetCategory: string;
  source: "user" | "auto_learned" | "seed" | string;
  hitCount: number;
  confirmations: number;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
};

export type LearnedTriageRulesResponse = {
  rules: LearnedTriageRule[];
  rulesHitsTotal: number;
  ollamaCallsSaved: number;
};

export const AVATAR_PALETTE = [
  "#6c5ce7",
  "#167f69",
  "#ec5d47",
  "#5963d9",
  "#b86d41",
  "#31695b",
  "#935dc4",
  "#4f74b8",
];

export function hashStringId(input: string): number {
  let hash = 0;
  for (let i = 0; i < input.length; i += 1) {
    hash = (hash * 31 + input.charCodeAt(i)) | 0;
  }
  return Math.abs(hash) || 1;
}

export function getInitials(name: string): string {
  const clean = name.replace(/["<>]/g, "").trim();
  if (!clean) return "?";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0] ?? ""}${parts[1][0] ?? ""}`.toUpperCase();
  }
  return clean.slice(0, 2).toUpperCase();
}

export function getAvatarColor(seed: string): string {
  return AVATAR_PALETTE[hashStringId(seed) % AVATAR_PALETTE.length];
}

export type AuraDateFormat = "fr-short" | "fr-medium" | "fr-long" | "iso";

export function getAuraDateFormatOptions(locale?: LocaleCode): Array<{
  id: AuraDateFormat;
  label: string;
  example: string;
}> {
  const active = getActiveLocale(locale);
  return [
    {
      id: "fr-short",
      label: translateShared("shared.dateFormat.shortLabel", active),
      example: formatAuraDate("2026-11-05", "fr-short", active),
    },
    {
      id: "fr-medium",
      label: translateShared("shared.dateFormat.mediumLabel", active),
      example: formatAuraDate("2026-11-05", "fr-medium", active),
    },
    {
      id: "fr-long",
      label: translateShared("shared.dateFormat.longLabel", active),
      example: formatAuraDate("2026-11-05", "fr-long", active),
    },
    {
      id: "iso",
      label: translateShared("shared.dateFormat.isoLabel", active),
      example: "2026-11-05",
    },
  ];
}

export const AURA_DATE_FORMAT_OPTIONS: Array<{
  id: AuraDateFormat;
  label: string;
  example: string;
}> = getAuraDateFormatOptions();

export function parseFlexibleDate(raw?: string | null): Date | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const isoDateOnly = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoDateOnly) {
    const year = Number(isoDateOnly[1]);
    const month = Number(isoDateOnly[2]) - 1;
    const day = Number(isoDateOnly[3]);
    const d = new Date(year, month, day);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const num = Number(trimmed);
  const d = Number.isFinite(num) && num > 0 ? new Date(num) : new Date(trimmed);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function formatAuraDate(
  dateStr?: string | null,
  format: AuraDateFormat = "fr-short",
  locale?: LocaleCode,
): string {
  if (!dateStr) return "";
  const trimmed = dateStr.trim();
  if (!trimmed) return "";
  const date = parseFlexibleDate(trimmed);
  if (!date) return trimmed;
  const intlLocale = getIntlLocale(getActiveLocale(locale));
  switch (format) {
    case "iso": {
      const y = date.getFullYear();
      const m = String(date.getMonth() + 1).padStart(2, "0");
      const d = String(date.getDate()).padStart(2, "0");
      return `${y}-${m}-${d}`;
    }
    case "fr-medium":
      return date.toLocaleDateString(intlLocale, {
        day: "numeric",
        month: "short",
        year: "numeric",
      });
    case "fr-long": {
      const formatted = date.toLocaleDateString(intlLocale, {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
      });
      return formatted.charAt(0).toUpperCase() + formatted.slice(1);
    }
    case "fr-short":
    default: {
      const d = String(date.getDate()).padStart(2, "0");
      const m = String(date.getMonth() + 1).padStart(2, "0");
      const y = date.getFullYear();
      return `${d}/${m}/${y}`;
    }
  }
}

export function formatThreadTime(
  raw: string,
  dateFormat: AuraDateFormat = "fr-short",
  locale?: LocaleCode,
): string {
  if (!raw) return "";
  const date = parseFlexibleDate(raw);
  if (!date) return raw.slice(0, 10);
  const active = getActiveLocale(locale);
  const intlLocale = getIntlLocale(active);
  const now = new Date();
  const isSameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  if (isSameDay) {
    return date.toLocaleTimeString(intlLocale, { hour: "2-digit", minute: "2-digit" });
  }
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (
    date.getFullYear() === yesterday.getFullYear() &&
    date.getMonth() === yesterday.getMonth() &&
    date.getDate() === yesterday.getDate()
  ) {
    return translateShared("shared.time.yesterday", active);
  }
  return formatAuraDate(raw, dateFormat, active);
}

export function formatTriageTag(tag?: string | null, locale?: LocaleCode): string {
  const active = getActiveLocale(locale);
  switch (tag?.toLowerCase()) {
    case "urgent":
      return translateShared("shared.tag.urgent", active);
    case "phishing":
      return translateShared("shared.tag.phishing", active);
    case "newsletter":
      return translateShared("shared.tag.newsletter", active);
    case "perso":
      return translateShared("shared.tag.perso", active);
    case "personnel":
    case "personal":
      return translateShared("shared.tag.personal", active);
    case "factures":
    case "facture":
    case "invoices":
    case "invoice":
      return translateShared("shared.tag.invoices", active);
    default:
      return tag ? tag : translateShared("shared.tag.inbox", active);
  }
}

export type UserTagItem = {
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

export function getDefaultUserTags(locale?: LocaleCode): UserTagItem[] {
  const active = getActiveLocale(locale);
  return [
    {
      id: "cat-urgent",
      name: translateShared("shared.defaultTag.urgent.name", active),
      color: "#ef4444",
      description: translateShared("shared.defaultTag.urgent.desc", active),
      strictSenders: "",
      strictKeywords: "urgent,asap,immédiat,action requise",
      priority: 5,
      suggestedAction: "pin",
      isSystem: true,
    },
    {
      id: "cat-factures",
      name: translateShared("shared.defaultTag.invoices.name", active),
      color: "#10b981",
      description: translateShared("shared.defaultTag.invoices.desc", active),
      strictSenders: "",
      strictKeywords: "facture,invoice,reçu,receipt,paiement",
      priority: 4,
      suggestedAction: "archive",
      isSystem: true,
    },
    {
      id: "cat-dev",
      name: "Dev",
      color: "#06b6d4",
      description: translateShared("shared.defaultTag.dev.desc", active),
      strictSenders: "github.com,gitlab.com",
      strictKeywords: "github,gitlab,pull request,build failed,pipeline,commit",
      priority: 3,
      suggestedAction: "inbox",
      isSystem: true,
    },
    {
      id: "cat-personnel",
      name: translateShared("shared.defaultTag.personal.name", active),
      color: "#3b82f6",
      description: translateShared("shared.defaultTag.personal.desc", active),
      strictSenders: "",
      strictKeywords: "",
      priority: 2,
      suggestedAction: "inbox",
      isSystem: true,
    },
    {
      id: "cat-newsletters",
      name: translateShared("shared.defaultTag.newsletters.name", active),
      color: "#8b5cf6",
      description: translateShared("shared.defaultTag.newsletters.desc", active),
      strictSenders: "",
      strictKeywords: "newsletter,désabonner,unsubscribe,digest,hebdomadaire",
      priority: 1,
      suggestedAction: "archive",
      isSystem: true,
    },
  ];
}

export const DEFAULT_USER_TAGS: UserTagItem[] = getDefaultUserTags();

export function normalizeTagKey(value?: string | null): string {
  const clean = (value || "").trim().toLowerCase();
  if (!clean) return "";
  if (clean === "urgent" || clean === "urgents") return "urgent";
  if (clean === "perso" || clean === "personnel" || clean === "personnels" || clean === "personal") return "perso";
  if (clean === "newsletter" || clean === "newsletters") return "newsletter";
  if (clean === "phishing" || clean === "hameçonnage") return "phishing";
  if (clean === "facture" || clean === "factures" || clean === "invoice" || clean === "invoices") return "factures";
  if (clean === "dev" || clean === "développement") return "dev";
  return clean;
}

export function emailMatchesTag(email: Email, tag: UserTagItem): boolean {
  const tagKey = normalizeTagKey(tag.name);
  const idKey = normalizeTagKey(tag.id.replace(/^cat-/, ""));
  const emailKeys = [normalizeTagKey(email.triageTag), normalizeTagKey(email.tag)].filter(Boolean);
  return emailKeys.some((k) => k === tagKey || (idKey && k === idKey));
}

export function resolveEmailTagColor(email: Email, tags: UserTagItem[]): string | null {
  const matched = tags.find((t) => emailMatchesTag(email, t));
  const color = matched?.color?.trim();
  return color ? color : null;
}

export function tagColorStyle(color?: string | null): CSSProperties | undefined {
  const trimmed = color?.trim();
  if (!trimmed) return undefined;
  return { "--tag-accent": trimmed } as CSSProperties;
}

export function TagPickerDropdown({
  tags,
  value,
  placeholder,
  ariaLabel,
  allowClear = true,
  align = "right",
  openDirection = "down",
  onChange,
}: {
  tags: UserTagItem[];
  value: string;
  placeholder?: string;
  ariaLabel: string;
  allowClear?: boolean;
  align?: "left" | "right";
  openDirection?: "down" | "up";
  onChange: (tagName: string) => void;
}) {
  const { t } = useI18n();
  const resolvedPlaceholder = placeholder ?? t("shared.tagPicker.placeholder");
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  const options = useMemo(() => {
    const items = tags.map((tag) => ({
      id: tag.id,
      value: tag.name,
      label: tag.name,
      color: tag.color?.trim() || null,
      isClear: false,
    }));
    if (allowClear) {
      items.push({
        id: "__clear__",
        value: "",
        label: t("shared.tagPicker.none"),
        color: null,
        isClear: true,
      });
    }
    return items;
  }, [allowClear, t, tags]);

  const activeTag = useMemo(
    () => tags.find((t) => normalizeTagKey(t.name) === normalizeTagKey(value)) ?? null,
    [tags, value],
  );
  const selectedIndex = useMemo(() => {
    if (!value) {
      const clearIdx = options.findIndex((o) => o.isClear);
      return clearIdx >= 0 ? clearIdx : 0;
    }
    const idx = options.findIndex(
      (o) => !o.isClear && normalizeTagKey(o.value) === normalizeTagKey(value),
    );
    return idx >= 0 ? idx : 0;
  }, [options, value]);

  useEffect(() => {
    if (!open) return;
    setActiveIndex(selectedIndex);
  }, [open, selectedIndex]);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    window.addEventListener("mousedown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const commitOption = (optValue: string) => {
    setOpen(false);
    onChange(optValue);
    triggerRef.current?.focus();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!open) {
      if (
        event.key === "ArrowDown" ||
        event.key === "ArrowUp" ||
        event.key === "Enter" ||
        event.key === " "
      ) {
        event.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % Math.max(options.length, 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + options.length) % Math.max(options.length, 1));
    } else if (event.key === "Home") {
      event.preventDefault();
      setActiveIndex(0);
    } else if (event.key === "End") {
      event.preventDefault();
      setActiveIndex(Math.max(options.length - 1, 0));
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const opt = options[activeIndex];
      if (opt) commitOption(opt.value);
    } else if (event.key === "Tab") {
      setOpen(false);
    }
  };

  const activeColor = activeTag?.color?.trim() || null;

  return (
    <div
      ref={containerRef}
      className={`aura-tag-picker ${open ? "is-open" : ""}`}
      onKeyDown={handleKeyDown}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`aura-tag-picker-trigger ${activeColor ? "has-tag-color" : ""}`}
        style={tagColorStyle(activeColor)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={ariaLabel}
        title={ariaLabel}
        onClick={() => setOpen((prev) => !prev)}
      >
        {activeColor && (
          <span
            className="aura-tag-picker-dot"
            style={{ backgroundColor: activeColor }}
            aria-hidden="true"
          />
        )}
        <span className="aura-tag-picker-label">{activeTag?.name || resolvedPlaceholder}</span>
        <svg
          className="aura-tag-picker-chevron"
          width="12"
          height="12"
          viewBox="0 0 12 12"
          fill="none"
          aria-hidden="true"
        >
          <path
            d="M3 4.5L6 7.5L9 4.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </button>

      {open && (
        <div
          className={`aura-tag-picker-menu ${align === "right" ? "align-right" : "align-left"} ${openDirection === "up" ? "open-up" : "open-down"}`}
          role="listbox"
          aria-label={ariaLabel}
        >
          {options.map((opt, idx) => {
            const isSelected = opt.isClear
              ? !activeTag
              : Boolean(activeTag && normalizeTagKey(activeTag.name) === normalizeTagKey(opt.value));
            const isActive = idx === activeIndex;
            return (
              <div key={opt.id}>
                {opt.isClear && <div className="aura-tag-picker-divider" role="separator" />}
                <button
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={`aura-tag-picker-option ${isSelected ? "is-selected" : ""} ${isActive ? "is-active" : ""} ${opt.isClear ? "is-clear" : ""}`}
                  style={opt.color ? tagColorStyle(opt.color) : undefined}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={() => commitOption(opt.value)}
                >
                  <span
                    className={`aura-tag-picker-dot ${opt.isClear ? "is-none" : ""}`}
                    style={opt.color ? { backgroundColor: opt.color } : undefined}
                    aria-hidden="true"
                  />
                  <span className="aura-tag-picker-option-label">{opt.label}</span>
                  {isSelected && (
                    <span className="aura-tag-picker-check" aria-hidden="true">
                      <Icon name="check" size={12} />
                    </span>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function buildTriageReason(
  tag?: string | null,
  deadline?: string | null,
  customReason?: string | null,
  locale?: LocaleCode,
): string {
  const active = getActiveLocale(locale);
  const deadlineSuffix = deadline
    ? translateShared("shared.triage.deadlineSuffix", active, { deadline })
    : "";
  if (customReason && customReason.trim().length > 0) {
    return `${customReason.trim()}${deadlineSuffix}`;
  }
  const base = (() => {
    switch (tag?.toLowerCase()) {
      case "urgent":
        return translateShared("shared.triage.reason.urgent", active);
      case "phishing":
        return translateShared("shared.triage.reason.phishing", active);
      case "newsletter":
        return translateShared("shared.triage.reason.newsletter", active);
      case "perso":
      case "personnel":
      case "personal":
        return translateShared("shared.triage.reason.perso", active);
      default:
        return translateShared("shared.triage.reason.default", active);
    }
  })();
  return `${base}${deadlineSuffix}`;
}

export function detectBrandFromSender(sender: string, email: string): BrandName | undefined {
  const hay = `${sender} ${email}`.toLowerCase();
  if (hay.includes("notion")) return "notion";
  if (hay.includes("figma")) return "figma";
  if (hay.includes("linear")) return "linear";
  if (hay.includes("vercel")) return "vercel";
  if (hay.includes("anthropic") || hay.includes("claude")) return "claude";
  if (hay.includes("openai")) return "openai";
  if (hay.includes("apple")) return "apple";
  if (hay.includes("calendar.google")) return "google-calendar";
  return undefined;
}

export function computeDeadlineUrgency(
  deadline?: string | null,
  locale?: LocaleCode,
): {
  label: string;
  tone: "today" | "tomorrow" | "upcoming" | "past";
  diffDays: number;
} | null {
  if (!deadline) return null;
  const match = deadline.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const now = new Date();
  const todayUtcMs = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
  const targetUtcMs = Date.UTC(year, month - 1, day);
  if (Number.isNaN(targetUtcMs)) return null;
  const active = getActiveLocale(locale);
  const diffDays = Math.round((targetUtcMs - todayUtcMs) / 86_400_000);
  if (diffDays === 0) {
    return { label: translateShared("shared.urgency.today", active), tone: "today", diffDays };
  }
  if (diffDays === 1) {
    return { label: translateShared("shared.urgency.tomorrow", active), tone: "tomorrow", diffDays };
  }
  if (diffDays > 1) {
    return {
      label: translateShared("shared.urgency.inDays", active, { days: diffDays }),
      tone: "upcoming",
      diffDays,
    };
  }
  return { label: translateShared("shared.urgency.past", active), tone: "past", diffDays };
}

export function cleanDisplayText(raw: string, options?: { preserveNewlines?: boolean }): string {
  if (!raw) return "";
  const preserveNewlines = Boolean(options?.preserveNewlines);
  let text = raw
    // Supprimer les caractères invisibles de pré-en-tête et zéro-width
    .replace(/[\u034F\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]+/g, "")
    // Supprimer les jetons de modèles / placeholders techniques bruts
    .replace(/\bTEXT_[A-Z0-9_]+\b/g, " ")
    .replace(/\{\{[^}]+\}\}/g, " ")
    .replace(/\[%[A-Z0-9_]+%\]/gi, " ")
    // Décoder les entités HTML courantes
    .replace(/&nbsp;|&#160;/gi, " ")
    .replace(/&#8203;/gi, "")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    // Nettoyer les liens markdown/email bruts pour les extraits
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1")
    .replace(/\[\s*https?:\/\/[^\s|\]]+\s*\|\s*([^\]]+?)\s*\]/gi, "$1");

  if (!preserveNewlines) {
    text = text
      .replace(/<[^>]+>/g, " ")
      .replace(/https?:\/\/\S+/gi, "")
      .replace(/\s+/g, " ")
      .trim();
  } else {
    text = text
      .replace(/\r\n/g, "\n")
      .replace(/[ \t]+\n/g, "\n")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/[ \t]{2,}/g, " ")
      .trim();
  }

  return text;
}

export function mapThreadToEmail(thread: BackendGmailThread): Email {
  const active = getActiveLocale();
  const senderName = (
    thread.sender ||
    thread.email ||
    translateShared("shared.thread.unknownSender", active)
  ).trim();
  const latestMsg =
    thread.conversation && thread.conversation.length > 0
      ? thread.conversation[thread.conversation.length - 1]
      : undefined;
  const tag = thread.triageTag ?? latestMsg?.triageTag ?? null;
  const deadline = thread.deadline ?? latestMsg?.deadline ?? null;
  const attachmentsMap = new Map<string, EmailAttachment>();
  for (const msg of thread.conversation || []) {
    for (const att of msg.attachments || []) {
      const key = `${att.messageId}:${att.attachmentId}`;
      if (!attachmentsMap.has(key)) {
        attachmentsMap.set(key, att);
      }
    }
  }
  const attachments = Array.from(attachmentsMap.values());
  return {
    id: hashStringId(thread.id),
    threadId: thread.id,
    messageId: latestMsg?.id,
    sender: senderName,
    emailAddress: thread.email,
    to: thread.to || latestMsg?.to || "",
    cc: thread.cc ?? latestMsg?.cc ?? null,
    initials: getInitials(senderName),
    color: getAvatarColor(thread.email || senderName),
    brand: detectBrandFromSender(senderName, thread.email || ""),
    subject: thread.subject || translateShared("shared.thread.noSubject", active),
    preview: cleanDisplayText(thread.preview || "") || cleanDisplayText(thread.body || "").slice(0, 140),
    body: thread.body,
    bodyHtml: thread.bodyHtml,
    time: formatThreadTime(thread.internalDate, "fr-short", active),
    rawTime: thread.internalDate,
    unread: Boolean(thread.unread),
    tag: formatTriageTag(tag, active),
    triageTag: tag,
    starred: Boolean(thread.starred),
    folder: thread.folder ?? null,
    deadline: deadline || undefined,
    deadlineDetail: deadline
      ? translateShared("shared.thread.deadlineExtracted", active, { deadline })
      : undefined,
    urgency: computeDeadlineUrgency(deadline, active)?.label,
    attachments: attachments.length > 0 ? attachments : undefined,
    attachmentCount:
      attachments.length > 0
        ? attachments.length
        : (thread.attachmentCount ?? latestMsg?.attachmentCount ?? 0),
    detailLoaded: Boolean(thread.bodyHtml || thread.body),
  };
}

export type AIProvider = "claude" | "openai" | "local" | "auramate";
export type BrandName =
  | "notion"
  | "figma"
  | "linear"
  | "vercel"
  | "claude"
  | "openai"
  | "apple"
  | "google-calendar";

export function BrandLogo({ brand, label }: { brand: BrandName; label?: string }) {
  const logos: Record<BrandName, string> = {
    notion: notionLogo,
    figma: figmaLogo,
    linear: linearLogo,
    vercel: vercelLogo,
    claude: claudeLogo,
    openai: openAILogo,
    apple: appleLogo,
    "google-calendar": googleCalendarLogo,
  };
  return (
    <span className={`brand-logo brand-${brand}`} aria-label={label || brand}>
      <img src={logos[brand]} alt="" />
    </span>
  );
}

export function Avatar({
  initials,
  color,
  small = false,
  brand,
}: {
  initials: string;
  color: string;
  small?: boolean;
  brand?: BrandName;
}) {
  if (brand) {
    return <BrandLogo brand={brand} label={initials} />;
  }
  return (
    <span className={`avatar ${small ? "avatar-small" : ""}`} style={{ background: color }}>
      {initials}
    </span>
  );
}

export function BrandAvatar({ small = false }: { small?: boolean }) {
  const { t } = useI18n();
  return (
    <img
      className={`brand-avatar ${small ? "brand-avatar-small" : ""}`}
      src={auraMailDark}
      alt={t("shared.brandAvatarAlt")}
    />
  );
}

export function GoogleLogo() {
  return (
    <svg className="provider-official-logo" viewBox="0 0 24 24" aria-label="Google">
      <path
        fill="#4285F4"
        d="M21.6 12.23c0-.71-.06-1.4-.18-2.05H12v3.87h5.38a4.6 4.6 0 0 1-2 3.02v2.51h3.24c1.9-1.75 2.98-4.33 2.98-7.35Z"
      />
      <path
        fill="#34A853"
        d="M12 22c2.7 0 4.97-.9 6.63-2.42l-3.24-2.51c-.9.6-2.05.96-3.39.96-2.61 0-4.82-1.76-5.61-4.13H3.04v2.59A10 10 0 0 0 12 22Z"
      />
      <path
        fill="#FBBC05"
        d="M6.39 13.9A6.02 6.02 0 0 1 6.07 12c0-.66.11-1.3.32-1.9V7.51H3.04A10 10 0 0 0 2 12c0 1.61.39 3.14 1.04 4.49l3.35-2.59Z"
      />
      <path
        fill="#EA4335"
        d="M12 5.97c1.47 0 2.79.5 3.83 1.5L18.7 4.6A9.63 9.63 0 0 0 12 2a10 10 0 0 0-8.96 5.51l3.35 2.59C7.18 7.73 9.39 5.97 12 5.97Z"
      />
    </svg>
  );
}

export function MicrosoftLogo() {
  return (
    <svg className="provider-official-logo" viewBox="0 0 24 24" aria-label="Microsoft">
      <path fill="#F25022" d="M2 2h9.5v9.5H2z" />
      <path fill="#7FBA00" d="M12.5 2H22v9.5h-9.5z" />
      <path fill="#00A4EF" d="M2 12.5h9.5V22H2z" />
      <path fill="#FFB900" d="M12.5 12.5H22V22h-9.5z" />
    </svg>
  );
}

export function LocalMachineLogo() {
  const { t } = useI18n();
  return (
    <svg className="local-machine-logo" viewBox="0 0 24 24" aria-label={t("shared.localAiModel")}>
      <rect x="2.5" y="3.5" width="19" height="15" rx="3" fill="#24312d" />
      <path d="M8 21h8M12 18.5V21" fill="none" stroke="#52665f" strokeWidth="1.5" />
      <path
        d="m7 9 5-2.5L17 9M7 9l5 3 5-3M12 6.5V12"
        fill="none"
        stroke="#d8e6e1"
        strokeWidth="1.15"
        strokeLinecap="round"
      />
      <circle cx="7" cy="9" r="2" fill="#7C67E7" />
      <circle cx="12" cy="6.5" r="2" fill="#55B594" />
      <circle cx="17" cy="9" r="2" fill="#E39A52" />
      <circle cx="12" cy="12" r="2.2" fill="#F2F5F4" />
      <circle cx="12" cy="12" r=".75" fill="#52665F" />
      <path d="M6 15.7h12" stroke="#52665f" strokeWidth=".8" strokeLinecap="round" />
    </svg>
  );
}


export function Toggle({
  defaultOn = true,
  label,
  description,
  checked,
  onChange,
}: {
  defaultOn?: boolean;
  label: string;
  description: string;
  checked?: boolean;
  onChange?: (value: boolean) => void;
}) {
  const [internalOn, setInternalOn] = useState(defaultOn);
  const on = checked ?? internalOn;
  const change = () => {
    const next = !on;
    setInternalOn(next);
    onChange?.(next);
  };
  return (
    <button className="setting-toggle-row" onClick={change}>
      <span>
        <b>{label}</b>
        <small>{description}</small>
      </span>
      <i className={on ? "on" : ""}>
        <em />
      </i>
    </button>
  );
}


export type EmailDetailPayload = {
  id: string;
  body: string;
  bodyHtml?: string | null;
  attachments: EmailAttachment[];
};
