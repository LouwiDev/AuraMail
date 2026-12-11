import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent as ReactMouseEvent } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow, PhysicalPosition, PhysicalSize } from "@tauri-apps/api/window";
import auraMailDark from "./assets/auramail-dark.svg";
import auraMailLight from "./assets/auramail-light.svg";
import { sanitizeEmailHtml, hasRemoteImagesInHtml } from "./sanitize";
import { getSectionLabel, useI18n } from "./i18n";
import {
  DEMO_ACCOUNT,
  DEMO_COMPOSE_DRAFT,
  DEMO_CONTACTS,
  DEMO_EMAILS,
  DEMO_FOLDER_COUNTS,
  DEMO_SUMMARIES,
} from "./demoData";
import {
  type AIProvider,
  type AuraDateFormat,
  type BackendGmailThreadPage,
  type ConnectedAccount,
  type ContactSuggestion,
  type Email,
  type EmailAttachment,
  type EmailDetailPayload,
  type EmailTriagedPayload,
  type IconName,
  type OutgoingAttachmentItem,
  type StorageStats,
  type ThreadSummaryData,
  type TriageCard,
  type UserTagItem,
  Avatar,
  BrandAvatar,
  DEFAULT_USER_TAGS,
  Icon,
  TagPickerDropdown,
  buildTriageReason,
  cleanDisplayText,
  computeDeadlineUrgency,
  emailMatchesTag,
  formatAuraDate,
  formatBytes,
  formatThreadTime,
  formatTriageTag,
  getAvatarColor,
  getInitials,
  hashStringId,
  mapThreadToEmail,
  normalizeTagKey,
  resolveEmailTagColor,
  tagColorStyle,
} from "./app/shared";
import { SystemStatusBanner } from "./components/SystemStatusBanner";

const SettingsView = lazy(() => import("./app/views/SettingsView"));
const AccountConnectionModal = lazy(() => import("./app/views/AccountConnectionModal"));
const CalendarView = lazy(() => import("./app/views/CalendarView"));
const AuraChatModal = lazy(() => import("./app/views/AuraChatModal"));
const ContactsView = lazy(() => import("./app/views/ContactsView"));
const TriageView = lazy(() => import("./app/views/TriageView"));
const RecapModal = lazy(() => import("./app/views/RecapModal"));
const AdvancedSearchModal = lazy(() => import("./app/views/AdvancedSearchModal"));
const CommandPalette = lazy(() => import("./app/views/CommandPalette"));

type MessageRowProps = {
  email: Email;
  isSelected: boolean;
  isChecked: boolean;
  isStarred: boolean;
  tagColor: string | null;
  dateFormat: AuraDateFormat;
  isTrashSection: boolean;
  onSelect: (email: Email) => void;
  onContextMenu: (event: ReactMouseEvent, email: Email) => void;
  onToggleCheck: (id: number) => void;
  onToggleStar: (email: Email) => void;
  onQuickTrash: (email: Email) => void;
};

const MessageRow = memo(function MessageRow({
  email,
  isSelected,
  isChecked,
  isStarred,
  tagColor,
  dateFormat,
  isTrashSection,
  onSelect,
  onContextMenu,
  onToggleCheck,
  onToggleStar,
  onQuickTrash,
}: MessageRowProps) {
  const { t } = useI18n();
  const attCount = email.attachments?.length ?? email.attachmentCount ?? 0;
  return (
    <article
      className={`message-row ${isSelected ? "selected" : ""} ${email.unread ? "unread" : ""} ${isChecked ? "is-checked" : ""}`}
      onClick={() => onSelect(email)}
      onContextMenu={(e) => onContextMenu(e, email)}
    >
      <input
        type="checkbox"
        className="row-select-checkbox"
        aria-label={t("mail.selectMessage", { subject: email.subject })}
        checked={isChecked}
        onClick={(e) => e.stopPropagation()}
        onChange={() => onToggleCheck(email.id)}
      />
      <button
        type="button"
        className={`star-button ${isStarred ? "is-starred" : ""}`}
        onClick={(e) => {
          e.stopPropagation();
          onToggleStar(email);
        }}
        aria-label={t("mail.favorite")}
      >
        <Icon
          name="star"
          size={15}
          fill={isStarred ? "currentColor" : "none"}
        />
      </button>
      <Avatar
        initials={email.initials}
        color={email.color}
        brand={email.brand}
        small
      />
      <div className="message-copy">
        <div>
          <strong>{email.sender}</strong>
          <div className="message-row-meta">
            <time>{formatThreadTime(email.rawTime || email.time, dateFormat)}</time>
            <button
              type="button"
              className="row-quick-trash"
              title={isTrashSection ? t("reader.deleteForever") : t("reader.moveToTrash")}
              aria-label={isTrashSection ? t("reader.deleteForever") : t("reader.moveToTrash")}
              onClick={(e) => {
                e.stopPropagation();
                onQuickTrash(email);
              }}
            >
              <Icon name="trash" size={12} />
            </button>
          </div>
        </div>
        <h3>{email.subject}</h3>
        <p>{email.preview}</p>
        <span
          className={`message-tag ${tagColor ? "has-tag-color" : ""}`}
          style={tagColorStyle(tagColor)}
        >
          {email.tag}
        </span>
        {attCount > 0 && (
          <span
            className="row-attachment-indicator"
            title={t("app.mail.attachmentsTitle", { count: attCount })}
          >
            <Icon name="paperclip" size={10} />
            {attCount}
          </span>
        )}
        {email.deadline && (
          <span className="deadline-tag">
            <Icon name="calendar" size={10} />
            {formatAuraDate(email.deadline, dateFormat)}
          </span>
        )}
      </div>
    </article>
  );
});

export default function App() {
  const initialParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const isDemoMode = initialParams?.get("demo") === "1";
  const [section, setSection] = useState(() => initialParams?.get("section") || "Accueil");
  const [accounts, setAccounts] = useState<ConnectedAccount[]>(() => (isDemoMode ? [DEMO_ACCOUNT] : []));
  const [selectedAccountId, setSelectedAccountId] = useState<string>(() => (isDemoMode ? DEMO_ACCOUNT.id : ""));
  const [showOnboardingModal, setShowOnboardingModal] = useState(false);
  const [emails, setEmails] = useState<Email[]>(() => (isDemoMode ? DEMO_EMAILS : []));
  const [userTags, setUserTags] = useState<UserTagItem[]>(DEFAULT_USER_TAGS);
  const { t } = useI18n();
  const [folderEmails, setFolderEmails] = useState<Email[]>([]);
  const [folderCounts, setFolderCounts] = useState<Record<string, number>>(() =>
    isDemoMode ? DEMO_FOLDER_COUNTS : {},
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [selected, setSelected] = useState<number>(() => (isDemoMode ? (DEMO_EMAILS[0]?.id ?? 0) : 0));
  const [search, setSearch] = useState("");
  const [starred, setStarred] = useState<number[]>(() =>
    isDemoMode ? DEMO_EMAILS.filter((m) => m.starred).map((m) => m.id) : [],
  );
  const [compose, setCompose] = useState(() => initialParams?.get("modal") === "compose");
  const [composeTo, setComposeTo] = useState(() =>
    isDemoMode && initialParams?.get("modal") === "compose" ? DEMO_COMPOSE_DRAFT.to : "",
  );
  const [composeCc, setComposeCc] = useState("");
  const [composeBcc, setComposeBcc] = useState("");
  const [showCcBcc, setShowCcBcc] = useState(false);
  const [composeDraftId, setComposeDraftId] = useState<string | null>(null);
  const [composeReplyToMessageId, setComposeReplyToMessageId] = useState<string | null>(null);
  const [composeSubject, setComposeSubject] = useState(() =>
    isDemoMode && initialParams?.get("modal") === "compose" ? DEMO_COMPOSE_DRAFT.subject : "",
  );
  const [composeBody, setComposeBody] = useState(() =>
    isDemoMode && initialParams?.get("modal") === "compose" ? DEMO_COMPOSE_DRAFT.body : "",
  );
  const [composeAttachments, setComposeAttachments] = useState<OutgoingAttachmentItem[]>(() =>
    isDemoMode && initialParams?.get("modal") === "compose" ? DEMO_COMPOSE_DRAFT.attachments : [],
  );
  const [composeDragOver, setComposeDragOver] = useState(false);
  const [knownContacts, setKnownContacts] = useState<ContactSuggestion[]>(() =>
    isDemoMode ? DEMO_CONTACTS : [],
  );
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const attachInputRef = useRef<HTMLInputElement>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [aiPanel, setAiPanel] = useState(true);
  const [triageIndex, setTriageIndex] = useState(0);
  const [triageAction, setTriageAction] = useState<"archive" | "keep" | "trash" | null>(null);
  const [trashedCards, setTrashedCards] = useState<TriageCard[]>([]);
  const [triageTrashOpen, setTriageTrashOpen] = useState(false);
  const [confirmEmptyTrash, setConfirmEmptyTrash] = useState(false);
  const [firstRunPromptAccountId, setFirstRunPromptAccountId] = useState<string | null>(null);
  const [fullScanWarningOpen, setFullScanWarningOpen] = useState(false);
  const [highlightFullScan, setHighlightFullScan] = useState(false);
  const [fullTriageProgress, setFullTriageProgress] = useState<{
    processed: number;
    total: number;
    percentage: number;
    status: "idle" | "running" | "completed" | "cancelled";
  }>({ processed: 0, total: 0, percentage: 0, status: "idle" });
  const [toast, setToast] = useState("");
  const [selectedDeadline, setSelectedDeadline] = useState<number | null>(null);
  const [inboxPreview, setInboxPreview] = useState<number | null>(null);
  const [recapOpen, setRecapOpen] = useState(() => initialParams?.get("modal") === "recap");
  const [advancedSearchOpen, setAdvancedSearchOpen] = useState(false);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(() => initialParams?.get("modal") === "command");
  const [auraChatOpen, setAuraChatOpen] = useState(() => initialParams?.get("modal") === "chat");
  const [inboxLayout, setInboxLayout] = useState<"list" | "bento">(() =>
    localStorage.getItem("auramail-inbox-layout") === "bento" ? "bento" : "list",
  );
  const [theme, setTheme] = useState<"light" | "dark" | "system">(() => {
    const demoTheme = isDemoMode ? initialParams?.get("theme") : null;
    if (demoTheme === "light" || demoTheme === "dark" || demoTheme === "system") {
      return demoTheme;
    }
    return (localStorage.getItem("auramail-theme") as "light" | "dark" | "system") || "light";
  });
  const [density, setDensity] = useState<"compact" | "comfortable" | "spacious">(
    () =>
      (localStorage.getItem("auramail-density") as "compact" | "comfortable" | "spacious") ||
      "comfortable",
  );
  const [animations, setAnimations] = useState(
    () => localStorage.getItem("auramail-animations") !== "false",
  );
  const [messagePreview, setMessagePreview] = useState(
    () => localStorage.getItem("auramail-preview") !== "false",
  );
  const [dateFormat, setDateFormat] = useState<AuraDateFormat>(() => {
    const saved = localStorage.getItem("auramail-date-format");
    if (saved === "fr-short" || saved === "fr-medium" || saved === "fr-long" || saved === "iso") {
      return saved;
    }
    return "fr-short";
  });
  const [aiProvider, setAiProvider] = useState<AIProvider | null>(
    () => (localStorage.getItem("auramail-ai-provider-v2") as AIProvider | null) || "auramate",
  );
  const [showProviderQuota, setShowProviderQuota] = useState(
    () => localStorage.getItem("auramail-show-provider-quota") === "true",
  );
  const [storageStats, setStorageStats] = useState<StorageStats | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [isLoadingOlder, setIsLoadingOlder] = useState(false);
  const [settingsTab, setSettingsTab] = useState(() => initialParams?.get("tab") || "Compte");

  useEffect(() => {
    localStorage.setItem("auramail-inbox-layout", inboxLayout);
  }, [inboxLayout]);

  useEffect(() => {
    localStorage.setItem("auramail-date-format", dateFormat);
  }, [dateFormat]);

  useEffect(() => {
    localStorage.setItem("auramail-show-provider-quota", String(showProviderQuota));
  }, [showProviderQuota]);

  useEffect(() => {
    void invoke<{ provider: string; modelName: string; enabled: boolean }>("get_ai_settings")
      .then((s) => {
        if (s?.enabled) {
          const p = (s.provider || "").toLowerCase();
          if (p === "ollama" || p === "auramate") {
            setAiProvider((prev) => (prev === "claude" || prev === "openai" ? prev : "auramate"));
          }
        }
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    localStorage.setItem("auramail-theme", theme);
    localStorage.setItem("auramail-density", density);
    localStorage.setItem("auramail-animations", String(animations));
    localStorage.setItem("auramail-preview", String(messagePreview));
    if (aiProvider) {
      localStorage.setItem("auramail-ai-provider-v2", aiProvider);
    } else {
      localStorage.removeItem("auramail-ai-provider-v2");
    }
  }, [theme, density, animations, messagePreview, aiProvider]);

  const notify = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => setToast(""), 2400);
  }, []);

  const refreshFolderCounts = useCallback(async (accountId: string) => {
    if (!accountId) {
      setFolderCounts({});
      return;
    }
    try {
      const counts = await invoke<Record<string, number>>("gmail_folder_counts", {
        accountId,
      });
      if (counts) {
        setFolderCounts(counts);
      }
    } catch {
      // ignore offline/browser preview
    }
  }, []);

  const refreshStorageStats = useCallback(
    async (accountId: string, includeQuotaOverride?: boolean) => {
      if (!accountId) {
        setStorageStats(null);
        return;
      }
      try {
        const stats = await invoke<StorageStats>("get_storage_stats", {
          accountId,
          includeQuota: includeQuotaOverride ?? showProviderQuota,
        });
        if (stats) {
          setStorageStats(stats);
        }
      } catch {
        // ignore offline/browser preview
      }
    },
    [showProviderQuota],
  );

  const inboxSyncInFlightRef = useRef<string | null>(null);
  const inboxRequestSeqRef = useRef(0);
  const sectionRequestSeqRef = useRef(0);
  const backgroundFoldersSyncedRef = useRef<Set<string>>(new Set());
  const sectionSyncInFlightRef = useRef<Map<string, Promise<void>>>(new Map());
  const activeSectionRef = useRef(section);
  activeSectionRef.current = section;
  const activeAccountRef = useRef(selectedAccountId);
  activeAccountRef.current = selectedAccountId;
  const sectionLastSyncRef = useRef<Record<string, number>>({});
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const refreshStorageStatsRef = useRef(refreshStorageStats);
  refreshStorageStatsRef.current = refreshStorageStats;

  const [syncErrorsByAccount, setSyncErrorsByAccount] = useState<Record<string, string>>({});
  const [offlineDismissedByAccount, setOfflineDismissedByAccount] = useState<Record<string, boolean>>({});
  const [aiEngineError, setAiEngineError] = useState<string | null>(null);
  const [aiSessionDisabled, setAiSessionDisabled] = useState(false);
  const aiSessionDisabledRef = useRef(aiSessionDisabled);
  aiSessionDisabledRef.current = aiSessionDisabled;

  const fetchMappedSectionEmails = useCallback(
    async (accountId: string, activeSection: string, searchQuery: string): Promise<Email[]> => {
      const page = await invoke<BackendGmailThreadPage>("gmail_list_threads", {
        accountId,
        folder: activeSection,
        query: searchQuery,
        pageToken: "0:2000",
        labelId: null,
        includeBodies: false,
      });
      let mapped = (page?.threads || []).map(mapThreadToEmail);

      if (activeSection === "Brouillons") {
        const drafts = await invoke<
          Array<{
            id: string;
            to?: string;
            recipient?: string;
            cc?: string | null;
            bcc?: string | null;
            subject: string;
            body: string;
            attachments?: OutgoingAttachmentItem[] | null;
            updatedAt?: string;
          }>
        >("gmail_list_drafts", { accountId }).catch(() => []);
        const draftEmails: Email[] = (drafts || []).map((d) => {
          const recipient = d.to || d.recipient || "";
          return {
            id: hashStringId(`draft-${d.id}`),
            threadId: d.id,
            messageId: d.id,
            sender: recipient || t("app.draft.noRecipient"),
            emailAddress: recipient,
            to: recipient,
            cc: d.cc ?? null,
            bcc: d.bcc ?? null,
            initials: getInitials(recipient || t("app.draft.placeholderName")),
            color: getAvatarColor(recipient || d.id),
            subject: d.subject || t("app.draft.noSubject"),
            preview: (d.body || "").slice(0, 140),
            body: d.body,
            time: formatThreadTime(d.updatedAt || ""),
            unread: false,
            tag: "Brouillon",
            starred: false,
            draftId: d.id,
            draftAttachments: d.attachments || undefined,
          };
        });
        const existingIds = new Set(mapped.map((m) => m.id));
        mapped = [...draftEmails.filter((d) => !existingIds.has(d.id)), ...mapped];
      }
      return mapped;
    },
    [],
  );

  const loadInbox = useCallback(
    async (accountId: string, syncRemote: boolean) => {
      if (isDemoMode) return;
      if (!accountId) return;
      const reqSeq = ++inboxRequestSeqRef.current;
      const isStale = () =>
        activeAccountRef.current !== accountId || inboxRequestSeqRef.current !== reqSeq;
      try {
        const page = await invoke<BackendGmailThreadPage>("gmail_list_threads", {
          accountId,
          folder: "INBOX",
          query: "",
          pageToken: "0:2000",
          labelId: null,
          includeBodies: false,
        });
        if (isStale()) return;
        const mapped = (page?.threads || []).map(mapThreadToEmail);
        setEmails(mapped);
        setStarred(mapped.filter((m) => m.starred).map((m) => m.id));
        setSelected((prev) =>
          mapped.some((m) => m.id === prev) ? prev : mapped[0]?.id ?? 0,
        );
        void refreshFolderCounts(accountId);
        void refreshStorageStatsRef.current(accountId);

        // Load trashed cards for 3D bin consistency
        const trashPage = await invoke<BackendGmailThreadPage>("gmail_list_threads", {
          accountId,
          folder: "Corbeille",
          query: "",
          pageToken: "0:500",
          labelId: null,
          includeBodies: false,
        }).catch(() => null);
        if (isStale()) return;
        if (trashPage?.threads) {
          setTrashedCards(
            trashPage.threads.map((t) => {
              const e = mapThreadToEmail(t);
              return {
                id: e.id,
                threadId: e.threadId,
                messageId: e.messageId,
                sender: e.sender,
                initials: e.initials,
                color: e.color,
                brand: e.brand,
                subject: e.subject,
                text: e.preview,
                meta: `${e.tag} · ${e.time}`,
                reason: buildTriageReason(e.triageTag, e.deadline),
                tag: e.tag,
                deadline: e.deadline,
              };
            }),
          );
        }

        if (syncRemote && inboxSyncInFlightRef.current !== accountId) {
          inboxSyncInFlightRef.current = accountId;
          setIsSyncing(true);
          try {
            await invoke<number>("gmail_sync_folder", {
              accountId,
              folder: "INBOX",
            });
            setSyncErrorsByAccount((prev) => {
              if (!(accountId in prev)) return prev;
              const next = { ...prev };
              delete next[accountId];
              return next;
            });
            const refreshed = await invoke<BackendGmailThreadPage>("gmail_list_threads", {
              accountId,
              folder: "INBOX",
              query: "",
              pageToken: "0:2000",
              labelId: null,
              includeBodies: false,
            });
            if (isStale()) return;
            const refreshedMapped = (refreshed?.threads || []).map(mapThreadToEmail);
            setEmails(refreshedMapped);
            setStarred(refreshedMapped.filter((m) => m.starred).map((m) => m.id));
            setSelected((prev) =>
              refreshedMapped.some((m) => m.id === prev)
                ? prev
                : refreshedMapped[0]?.id ?? 0,
            );
            void refreshFolderCounts(accountId);
            void refreshStorageStatsRef.current(accountId);
            if (!aiSessionDisabledRef.current) {
              void invoke("triage_unprocessed_inbox", { accountId, limit: 100 }).catch(() => {});
            }

            if (!backgroundFoldersSyncedRef.current.has(accountId)) {
              backgroundFoldersSyncedRef.current.add(accountId);
              void (async () => {
                for (const bgFolder of ["Envoyés", "Corbeille"]) {
                  if (activeAccountRef.current !== accountId) return;
                  await invoke<number>("gmail_sync_folder", {
                    accountId,
                    folder: bgFolder,
                  }).catch(() => 0);
                  sectionLastSyncRef.current[`${accountId}:${bgFolder}`] = Date.now();
                  if (activeAccountRef.current !== accountId) return;
                  void refreshFolderCounts(accountId);
                  void refreshStorageStatsRef.current(accountId);
                  if (bgFolder === "Corbeille") {
                    const updatedTrash = await invoke<BackendGmailThreadPage>("gmail_list_threads", {
                      accountId,
                      folder: "Corbeille",
                      query: "",
                      pageToken: "0:500",
                      labelId: null,
                      includeBodies: false,
                    }).catch(() => null);
                    if (updatedTrash?.threads && activeAccountRef.current === accountId) {
                      setTrashedCards(
                        updatedTrash.threads.map((t) => {
                          const e = mapThreadToEmail(t);
                          return {
                            id: e.id,
                            threadId: e.threadId,
                            messageId: e.messageId,
                            sender: e.sender,
                            initials: e.initials,
                            color: e.color,
                            brand: e.brand,
                            subject: e.subject,
                            text: e.preview,
                            meta: `${e.tag} · ${e.time}`,
                            reason: buildTriageReason(e.triageTag, e.deadline),
                            tag: e.tag,
                            deadline: e.deadline,
                          };
                        }),
                      );
                    }
                  }
                  if (activeSectionRef.current === bgFolder) {
                    const updatedSection = await fetchMappedSectionEmails(accountId, bgFolder, "").catch(() => null);
                    if (updatedSection && activeAccountRef.current === accountId && activeSectionRef.current === bgFolder) {
                      setFolderEmails(updatedSection);
                    }
                  }
                }
              })();
            }
          } catch (syncError) {
            const reason =
              syncError instanceof Error ? syncError.message : String(syncError);
            setSyncErrorsByAccount((prev) => ({ ...prev, [accountId]: reason }));
            if (mapped.length === 0) {
              notifyRef.current(t("app.toast.syncFailed", { reason }));
            }
          } finally {
            if (inboxSyncInFlightRef.current === accountId) {
              inboxSyncInFlightRef.current = null;
              setIsSyncing(false);
            }
          }
        }
      } catch {
        // ignore in non-Tauri browser preview
      }
    },
    [refreshFolderCounts, fetchMappedSectionEmails],
  );

  const loadSectionFolder = useCallback(
    async (
      accountId: string,
      activeSection: string,
      searchQuery: string,
      forceSync = false,
    ) => {
      if (isDemoMode) return;
      if (!accountId) {
        setFolderEmails([]);
        return;
      }
      const dedicatedFolders = [
        "Archives",
        "Corbeille",
        "Envoyés",
        "Brouillons",
        "Favoris",
        "En attente",
      ];
      if (!dedicatedFolders.includes(activeSection)) {
        return;
      }
      const reqSeq = ++sectionRequestSeqRef.current;
      try {
        const mapped = await fetchMappedSectionEmails(accountId, activeSection, searchQuery);
        if (
          activeAccountRef.current !== accountId ||
          activeSectionRef.current !== activeSection ||
          sectionRequestSeqRef.current !== reqSeq
        ) {
          return;
        }

        setFolderEmails(mapped);
        setSelected((prev) =>
          mapped.some((m) => m.id === prev) ? prev : mapped[0]?.id ?? 0,
        );
        void refreshFolderCounts(accountId);

        const remoteSyncMap: Record<string, string> = {
          Archives: "Archivés",
          Corbeille: "Corbeille",
          Envoyés: "Envoyés",
          Brouillons: "Brouillons",
        };
        const remoteFolder = remoteSyncMap[activeSection];
        if (remoteFolder && (forceSync || searchQuery.trim() === "")) {
          const syncKey = `${accountId}:${remoteFolder}`;
          const now = Date.now();
          const last = sectionLastSyncRef.current[syncKey] ?? 0;
          const existingInFlight = sectionSyncInFlightRef.current.get(syncKey);

          if (existingInFlight && !forceSync) {
            setIsSyncing(true);
            try {
              await existingInFlight;
              const refreshed = await fetchMappedSectionEmails(accountId, activeSection, searchQuery);
              if (
                activeAccountRef.current === accountId &&
                activeSectionRef.current === activeSection &&
                sectionRequestSeqRef.current === reqSeq
              ) {
                setFolderEmails(refreshed);
                setSelected((prev) =>
                  refreshed.some((m) => m.id === prev) ? prev : refreshed[0]?.id ?? 0,
                );
              }
            } finally {
              if (activeSectionRef.current === activeSection) {
                setIsSyncing(false);
              }
            }
            return;
          }

          if (forceSync || mapped.length === 0 || now - last > 15_000) {
            setIsSyncing(true);
            const syncPromise = (async () => {
              await invoke<number>("gmail_sync_folder", {
                accountId,
                folder: remoteFolder,
              });
              sectionLastSyncRef.current[syncKey] = Date.now();
            })();
            sectionSyncInFlightRef.current.set(syncKey, syncPromise);
            try {
              await syncPromise;
              const refreshed = await fetchMappedSectionEmails(
                accountId,
                activeSection,
                searchQuery,
              );
              if (
                activeAccountRef.current === accountId &&
                activeSectionRef.current === activeSection &&
                sectionRequestSeqRef.current === reqSeq
              ) {
                setFolderEmails(refreshed);
                setSelected((prev) =>
                  refreshed.some((m) => m.id === prev) ? prev : refreshed[0]?.id ?? 0,
                );
                if (activeSection === "Corbeille") {
                  setTrashedCards(
                    refreshed.map((e) => ({
                      id: e.id,
                      threadId: e.threadId,
                      messageId: e.messageId,
                      sender: e.sender,
                      initials: e.initials,
                      color: e.color,
                      brand: e.brand,
                      subject: e.subject,
                      text: e.preview,
                      meta: `${e.tag} · ${e.time}`,
                      reason: buildTriageReason(e.triageTag, e.deadline),
                      tag: e.tag,
                      deadline: e.deadline,
                    })),
                  );
                }
              }
              void refreshFolderCounts(accountId);
              void refreshStorageStats(accountId);
            } catch (err) {
              if (forceSync) {
                const reason = err instanceof Error ? err.message : String(err);
                notify(t("app.toast.sectionSyncFailed", { section: getSectionLabel(activeSection, t), reason }));
              }
            } finally {
              if (sectionSyncInFlightRef.current.get(syncKey) === syncPromise) {
                sectionSyncInFlightRef.current.delete(syncKey);
              }
              setIsSyncing(false);
            }
          }
        }
      } catch {
        if (
          activeAccountRef.current === accountId &&
          activeSectionRef.current === activeSection &&
          sectionRequestSeqRef.current === reqSeq
        ) {
          setFolderEmails([]);
        }
      }
    },
    [fetchMappedSectionEmails, refreshFolderCounts, refreshStorageStats, notify],
  );

  const loadAccounts = useCallback(
    async (explicitlyConnected = false, targetAccountId?: string) => {
      if (isDemoMode) {
        setAccounts([DEMO_ACCOUNT]);
        setSelectedAccountId(DEMO_ACCOUNT.id);
        setShowOnboardingModal(false);
        setEmails(DEMO_EMAILS);
        setStarred(DEMO_EMAILS.filter((m) => m.starred).map((m) => m.id));
        setSelected(DEMO_EMAILS[0]?.id ?? 0);
        setFolderCounts(DEMO_FOLDER_COUNTS);
        setKnownContacts(DEMO_CONTACTS);
        if (initialParams?.get("modal") === "compose") {
          setComposeTo(DEMO_COMPOSE_DRAFT.to);
          setComposeSubject(DEMO_COMPOSE_DRAFT.subject);
          setComposeBody(DEMO_COMPOSE_DRAFT.body);
          setComposeAttachments(DEMO_COMPOSE_DRAFT.attachments);
        }
        return;
      }
      try {
        const list = await invoke<ConnectedAccount[]>("get_custom_mailboxes");
        const valid = Array.isArray(list) ? list : [];
        setAccounts(valid);
        const savedSessionId =
          localStorage.getItem("auramail-explicit-session-account-id") || "";

        if (explicitlyConnected && valid.length > 0) {
          const chosenAccount =
            (targetAccountId && valid.find((a) => a.id === targetAccountId)) ||
            valid[valid.length - 1];
          localStorage.setItem("auramail-explicit-session-account-id", chosenAccount.id);
          setSelectedAccountId(chosenAccount.id);
          setShowOnboardingModal(false);
          void loadInbox(chosenAccount.id, true);
          const promptedKey = `auramail-fullscan-prompted-${chosenAccount.id}`;
          if (!localStorage.getItem(promptedKey)) {
            setFirstRunPromptAccountId(chosenAccount.id);
          }
        } else if (savedSessionId && valid.some((a) => a.id === savedSessionId)) {
          setSelectedAccountId(savedSessionId);
          setShowOnboardingModal(false);
        } else {
          // Pas d'auto-connexion silencieuse ni d'affichage de cache sans compte explicitement connecté
          localStorage.removeItem("auramail-explicit-session-account-id");
          setSelectedAccountId("");
          setEmails([]);
          setFolderEmails([]);
          setTrashedCards([]);
          setStarred([]);
          setSelected(0);
          setFolderCounts({});
          setShowOnboardingModal(true);
        }
      } catch {
        // ignore in non-Tauri browser preview
      }
    },
    [loadInbox],
  );

  useEffect(() => {
    void loadAccounts(false);
  }, [loadAccounts]);

  useEffect(() => {
    if (!selectedAccountId || accounts.length === 0) {
      setEmails([]);
      setFolderEmails([]);
      setFolderCounts({});
      setTrashedCards([]);
      setStarred([]);
      setSelected(0);
      setTriageIndex(0);
      setIsSyncing(false);
    }
  }, [selectedAccountId, accounts.length]);

  const disconnectAccount = useCallback(
    async (accountIdToRemove?: string) => {
      const targetId = accountIdToRemove || selectedAccountId;
      localStorage.removeItem("auramail-explicit-session-account-id");
      if (targetId) {
        try {
          await invoke("remove_custom_mailbox", { id: targetId });
        } catch {
          // ignore if already removed
        }
      }
      setSelectedAccountId("");
      setEmails([]);
      setFolderEmails([]);
      setTrashedCards([]);
      setFolderCounts({});
      const list = await invoke<ConnectedAccount[]>("get_custom_mailboxes").catch(() => []);
      setAccounts(Array.isArray(list) ? list : []);
      setShowOnboardingModal(true);
      notify(t("app.toast.accountDisconnected"));
    },
    [selectedAccountId, notify, t],
  );

  const selectSavedAccount = useCallback(
    (accountId: string) => {
      localStorage.setItem("auramail-explicit-session-account-id", accountId);
      setSelectedAccountId(accountId);
      setShowOnboardingModal(false);
      notify(t("app.toast.accountActivated"));
    },
    [notify, t],
  );

  useEffect(() => {
    if (!selectedAccountId || accounts.length === 0) return;
    void loadInbox(selectedAccountId, true);
  }, [selectedAccountId, accounts.length, loadInbox]);

  useEffect(() => {
    if (!selectedAccountId || accounts.length === 0) return;
    void loadSectionFolder(selectedAccountId, section, search);
  }, [selectedAccountId, accounts.length, section, search, loadSectionFolder]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<EmailTriagedPayload>("email-triaged", (event) => {
      const payload = event.payload;
      if (!payload) return;
      if (payload.accountId && payload.accountId !== activeAccountRef.current) return;
      setEmails((prev) =>
        prev.map((email) => {
          const matchesThread =
            payload.threadId && email.threadId === payload.threadId;
          const matchesMessage =
            payload.messageId && email.messageId === payload.messageId;
          if (!matchesThread && !matchesMessage) return email;
          return {
            ...email,
            triageTag: payload.tag,
            triageReason: payload.triageReason ?? email.triageReason ?? null,
            tag: formatTriageTag(payload.tag),
            deadline: payload.deadline || email.deadline,
            deadlineDetail: payload.deadline
              ? t("app.toast.deadlineExtracted", { deadline: payload.deadline })
              : email.deadlineDetail,
            urgency: payload.deadline
              ? computeDeadlineUrgency(payload.deadline)?.label ?? email.urgency
              : email.urgency,
          };
        }),
      );
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<{ state?: string; message?: string }>("ai-engine-status", (event) => {
      const payload = event.payload;
      if (!payload) return;
      if (payload.state === "error") {
        if (!aiSessionDisabledRef.current) {
          setAiEngineError(payload.message || "Le moteur IA local s'est arrêté.");
        }
      } else if (payload.state === "running" || payload.state === "idle") {
        setAiEngineError(null);
      }
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === selectedAccountId) || null,
    [accounts, selectedAccountId],
  );

  const triageCards = useMemo<TriageCard[]>(
    () =>
      emails.map((email) => ({
        id: email.id,
        threadId: email.threadId,
        messageId: email.messageId,
        sender: email.sender,
        initials: email.initials,
        color: email.color,
        brand: email.brand,
        subject: email.subject,
        text: email.preview,
        meta: `${email.tag} · ${email.time}`,
        reason: buildTriageReason(email.triageTag, email.deadline, email.triageReason),
        tag: email.tag,
        deadline: email.deadline,
      })),
    [emails],
  );

  const isDedicatedFolderSection = [
    "Archives",
    "Corbeille",
    "Spam",
    "Envoyés",
    "Brouillons",
    "Favoris",
    "En attente",
  ].includes(section);

  const activeTag = useMemo(
    () =>
      section.startsWith("tag:")
        ? userTags.find((t) => `tag:${t.id}` === section) ?? null
        : null,
    [section, userTags],
  );

  const filtered = useMemo(() => {
    const sourceList = isDedicatedFolderSection ? folderEmails : emails;
    return sourceList.filter(
      (e) =>
        (section !== "Échéances" || e.deadline) &&
        (!activeTag || emailMatchesTag(e, activeTag)) &&
        `${e.sender} ${e.subject} ${e.preview}`
          .toLowerCase()
          .includes(search.toLowerCase()),
    );
  }, [activeTag, emails, folderEmails, isDedicatedFolderSection, search, section]);

  const PAGE_SIZE = 50;

  useEffect(() => {
    setCurrentPage(1);
    setSelectedIds([]);
  }, [section, search, selectedAccountId]);

  const refreshUserTags = useCallback(async () => {
    try {
      const list = await invoke<UserTagItem[]>("list_triage_categories");
      if (Array.isArray(list)) {
        setUserTags(list);
      }
    } catch {
      // ignore outside Tauri runtime
    }
  }, []);

  useEffect(() => {
    void refreshUserTags();
  }, [refreshUserTags]);

  const handleSaveUserTag = useCallback(
    async (tagInput: Partial<UserTagItem> & { name: string; color: string }) => {
      const cleanName = tagInput.name.trim();
      if (!cleanName) return;
      const existing = tagInput.id ? userTags.find((t) => t.id === tagInput.id) : undefined;
      const payload: UserTagItem = {
        id: tagInput.id || "",
        name: cleanName,
        color: tagInput.color || "#6e5fca",
        description: tagInput.description ?? existing?.description ?? cleanName,
        strictSenders: tagInput.strictSenders ?? existing?.strictSenders ?? "",
        strictKeywords: tagInput.strictKeywords ?? existing?.strictKeywords ?? "",
        priority: tagInput.priority ?? existing?.priority ?? 3,
        suggestedAction: tagInput.suggestedAction ?? existing?.suggestedAction ?? "inbox",
        isSystem: tagInput.isSystem ?? existing?.isSystem ?? false,
      };
      try {
        await invoke<string>("save_triage_category", { category: payload });
        await refreshUserTags();
        if (existing && existing.name.trim() !== cleanName) {
          const oldKey = normalizeTagKey(existing.name);
          const updateEmailTag = (list: Email[]) =>
            list.map((e) =>
              normalizeTagKey(e.triageTag) === oldKey || normalizeTagKey(e.tag) === oldKey
                ? { ...e, triageTag: cleanName, tag: formatTriageTag(cleanName) }
                : e,
            );
          setEmails(updateEmailTag);
          setFolderEmails(updateEmailTag);
        }
        notify(
          existing
            ? t("app.toast.tagUpdated", { name: cleanName })
            : t("app.toast.tagCreated", { name: cleanName }),
        );
      } catch (err) {
        notify(t("app.toast.tagSaveError", { error: String(err) }));
      }
    },
    [notify, refreshUserTags, userTags, t],
  );

  const handleDeleteUserTag = useCallback(
    async (tag: UserTagItem) => {
      try {
        await invoke("delete_triage_category", { id: tag.id });
        if (section === `tag:${tag.id}`) {
          setSection("Boîte de réception");
        }
        await refreshUserTags();
        notify(t("app.toast.tagDeleted", { name: tag.name }));
      } catch (err) {
        notify(t("app.toast.tagDeleteError", { error: String(err) }));
      }
    },
    [notify, refreshUserTags, section, t],
  );

  const availableTagChoices = useMemo<UserTagItem[]>(() => {
    const coreChoices: UserTagItem[] = [
      {
        id: "cat-urgent",
        name: "Urgent",
        color: "#ef4444",
        description: "",
        strictSenders: "",
        strictKeywords: "",
        priority: 5,
        suggestedAction: "pin",
        isSystem: true,
      },
      {
        id: "cat-personnel",
        name: "Personnel",
        color: "#3b82f6",
        description: "",
        strictSenders: "",
        strictKeywords: "",
        priority: 4,
        suggestedAction: "inbox",
        isSystem: true,
      },
      {
        id: "cat-newsletters",
        name: "Newsletters",
        color: "#8b5cf6",
        description: "",
        strictSenders: "",
        strictKeywords: "",
        priority: 3,
        suggestedAction: "archive",
        isSystem: true,
      },
      {
        id: "cat-phishing",
        name: "Phishing",
        color: "#f59e0b",
        description: "",
        strictSenders: "",
        strictKeywords: "",
        priority: 2,
        suggestedAction: "trash",
        isSystem: true,
      },
    ];
    const map = new Map<string, UserTagItem>();
    for (const tag of userTags) {
      const key = normalizeTagKey(tag.name);
      if (key && !map.has(key)) map.set(key, tag);
    }
    for (const core of coreChoices) {
      const key = normalizeTagKey(core.name);
      if (key && !map.has(key)) map.set(key, core);
    }
    return Array.from(map.values());
  }, [userTags]);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    email: Email;
  } | null>(null);

  const handleOpenContextMenu = useCallback(
    (event: React.MouseEvent, email: Email) => {
      event.preventDefault();
      event.stopPropagation();
      const menuWidth = 264;
      const menuHeight = 430;
      const maxX = Math.max(8, window.innerWidth - menuWidth - 10);
      const maxY = Math.max(8, window.innerHeight - menuHeight - 10);
      setContextMenu({
        x: Math.max(8, Math.min(event.clientX, maxX)),
        y: Math.max(8, Math.min(event.clientY, maxY)),
        email,
      });
    },
    [],
  );

  useEffect(() => {
    if (!contextMenu) return;
    const close = () => setContextMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    const onMouseDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement | null)?.closest(".mail-context-menu")) {
        close();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("scroll", close, true);
    window.addEventListener("blur", close);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("blur", close);
    };
  }, [contextMenu]);

  const handleAssignEmailTag = useCallback(
    async (email: Email, tagName: string) => {
      const cleanName = tagName.trim();
      if (!cleanName) {
        const clearTag = (list: Email[]) =>
          list.map((item) =>
            item.id === email.id || item.threadId === email.threadId
              ? {
                  ...item,
                  triageTag: undefined,
                  tag: "Boîte de réception",
                  triageReason: undefined,
                }
              : item,
          );
        setEmails(clearTag);
        setFolderEmails(clearTag);
        notify(t("app.toast.tagRemoved"));
        return;
      }
      const formatted = formatTriageTag(cleanName);
      const oldCategory = email.triageTag || email.tag || null;
      const applyTag = (list: Email[]) =>
        list.map((item) =>
          item.id === email.id || item.threadId === email.threadId
            ? {
                ...item,
                triageTag: cleanName,
                tag: formatted,
                triageReason: t("app.toast.localRuleCorrected", { tag: formatted }),
              }
            : item,
        );
      setEmails(applyTag);
      setFolderEmails(applyTag);
      try {
        const res = await invoke<{ learnedRule?: string | null }>("reclassify_email_and_learn", {
          input: {
            accountId: activeAccount?.id || "",
            messageId: email.messageId || email.threadId || String(email.id),
            threadId: email.threadId || null,
            sender: email.sender,
            emailAddress: email.emailAddress || null,
            subject: email.subject,
            snippet: email.preview,
            oldCategory,
            newCategory: cleanName,
            learnRule: true,
            ruleType: "domain",
          },
        });
        void refreshUserTags();
        notify(
          res?.learnedRule
            ? t("app.toast.tagAppliedLearned", { tag: formatted })
            : t("app.toast.tagAppliedSaved", { tag: formatted }),
        );
      } catch {
        notify(t("app.toast.tagApplied", { tag: formatted }));
      }
    },
    [activeAccount?.id, notify, refreshUserTags, t],
  );

  useEffect(() => {
    if (!selectedAccountId) {
      setKnownContacts([]);
      return;
    }
    void invoke<ContactSuggestion[]>("get_known_contacts", {
      accountId: selectedAccountId,
    })
      .then((list) => setKnownContacts(Array.isArray(list) ? list : []))
      .catch(() => {});
  }, [selectedAccountId]);

  useEffect(() => {
    if (!selectedAccountId || accounts.length === 0) {
      setStorageStats(null);
      return;
    }
    void refreshStorageStats(selectedAccountId, showProviderQuota);
  }, [selectedAccountId, accounts.length, showProviderQuota, refreshStorageStats]);

  const totalFiltered = filtered.length;
  const totalPages = Math.max(1, Math.ceil(totalFiltered / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const pageStartIndex = (safePage - 1) * PAGE_SIZE;
  const paginatedEmails = useMemo(
    () => filtered.slice(pageStartIndex, pageStartIndex + PAGE_SIZE),
    [filtered, pageStartIndex],
  );

  const canLoadOlder = Boolean(
    activeAccount &&
      !section.startsWith("tag:") &&
      !["Favoris", "En attente", "Échéances"].includes(section),
  );

  const [detailCache, setDetailCache] = useState<Record<string, EmailDetailPayload>>({});
  const detailInFlightRef = useRef<Set<string>>(new Set());

  const loadEmailDetail = useCallback(
    async (target?: Email): Promise<EmailDetailPayload | null> => {
      if (!target || !selectedAccountId || target.draftId) return null;
      const lookupId = target.messageId || target.threadId;
      if (!lookupId) return null;
      const cacheKey = `${selectedAccountId}:${lookupId}`;
      if (detailCache[cacheKey]) return detailCache[cacheKey];
      if (detailInFlightRef.current.has(cacheKey)) return null;
      detailInFlightRef.current.add(cacheKey);
      try {
        const detail = await invoke<EmailDetailPayload | null>("gmail_get_message_detail", {
          accountId: selectedAccountId,
          emailId: lookupId,
        });
        if (detail) {
          setDetailCache((prev) => (prev[cacheKey] ? prev : { ...prev, [cacheKey]: detail }));
        }
        return detail;
      } catch {
        return null;
      } finally {
        detailInFlightRef.current.delete(cacheKey);
      }
    },
    [selectedAccountId, detailCache],
  );

  const applyEmailDetail = useCallback(
    (email?: Email): Email | undefined => {
      if (!email) return undefined;
      if (email.detailLoaded || !selectedAccountId) return email;
      const lookupId = email.messageId || email.threadId;
      if (!lookupId) return email;
      const cached = detailCache[`${selectedAccountId}:${lookupId}`];
      if (!cached) return email;
      return {
        ...email,
        body: cached.body || email.body,
        bodyHtml: cached.bodyHtml ?? email.bodyHtml,
        attachments: cached.attachments.length > 0 ? cached.attachments : email.attachments,
        attachmentCount: cached.attachments.length || email.attachmentCount,
        detailLoaded: true,
      };
    },
    [selectedAccountId, detailCache],
  );

  const rawCurrent = useMemo(
    () =>
      paginatedEmails.find((e) => e.id === selected) ||
      filtered.find((e) => e.id === selected) ||
      paginatedEmails[0] ||
      filtered[0] ||
      emails.find((e) => e.id === selected) ||
      emails[0],
    [paginatedEmails, filtered, emails, selected],
  );

  const current = useMemo(
    () => applyEmailDetail(rawCurrent),
    [rawCurrent, applyEmailDetail],
  );

  useEffect(() => {
    if (rawCurrent && !rawCurrent.detailLoaded && !rawCurrent.draftId) {
      void loadEmailDetail(rawCurrent);
    }
  }, [rawCurrent, loadEmailDetail]);

  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const starredSet = useMemo(() => new Set(starred), [starred]);
  const tagColorMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const tag of availableTagChoices) {
      const key = normalizeTagKey(tag.name);
      if (key && tag.color && !map.has(key)) {
        map.set(key, tag.color);
      }
    }
    return map;
  }, [availableTagChoices]);
  const { urgentCount, deadlineCount } = useMemo(() => {
    let urgent = 0;
    let deadlines = 0;
    for (const e of emails) {
      if (e.triageTag === "urgent") urgent += 1;
      if (e.deadline) deadlines += 1;
    }
    return { urgentCount: urgent, deadlineCount: deadlines };
  }, [emails]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<{
      processed: number;
      total: number;
      percentage: number;
      status: "running" | "completed" | "cancelled";
    }>("full-triage-progress", (event) => {
      const payload = event.payload;
      if (!payload) return;
      setFullTriageProgress(payload);
      if (payload.status === "completed") {
        notify(t("app.toast.fullScanCompleted", { total: payload.total }));
      } else if (payload.status === "cancelled") {
        notify(t("app.toast.fullScanCancelled"));
      }
    })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => {
      if (unlisten) unlisten();
    };
  }, [notify, t]);

  const handleArchiveEmail = useCallback(
    (target?: Email) => {
      if (!target) return;
      const tid = target.threadId || target.messageId || String(target.id);
      if (selectedAccountId && tid) {
        void invoke("gmail_update_thread", {
          accountId: selectedAccountId,
          threadId: tid,
          action: "archive",
          labelId: null,
        })
          .then(() => refreshFolderCounts(selectedAccountId))
          .catch(() => {});
      }
      setEmails((prev) => prev.filter((e) => e.id !== target.id));
      setFolderEmails((prev) => prev.filter((e) => e.id !== target.id));
      notify(t("app.toast.archived"));
    },
    [selectedAccountId, refreshFolderCounts, notify, t],
  );

  const handleUnarchiveEmail = useCallback(
    (target?: Email) => {
      if (!target) return;
      const tid = target.threadId || target.messageId || String(target.id);
      if (selectedAccountId && tid) {
        void invoke("gmail_update_thread", {
          accountId: selectedAccountId,
          threadId: tid,
          action: "unarchive",
          labelId: null,
        })
          .then(() => {
            void loadInbox(selectedAccountId, false);
            void refreshFolderCounts(selectedAccountId);
          })
          .catch(() => {});
      }
      setFolderEmails((prev) => prev.filter((e) => e.id !== target.id));
      setEmails((prev) => (prev.some((e) => e.id === target.id) ? prev : [target, ...prev]));
      notify(t("app.toast.unarchived"));
    },
    [selectedAccountId, loadInbox, refreshFolderCounts, notify, t],
  );

  const handleTrashEmail = useCallback(
    (target?: Email) => {
      if (!target) return;
      const tid = target.threadId || target.messageId || String(target.id);
      if (selectedAccountId && tid) {
        void invoke("gmail_update_thread", {
          accountId: selectedAccountId,
          threadId: tid,
          action: "trash",
          labelId: null,
        })
          .then(() => refreshFolderCounts(selectedAccountId))
          .catch(() => {});
      }
      setTrashedCards((prev) =>
        prev.some((c) => c.id === target.id)
          ? prev
          : [
              ...prev,
              {
                id: target.id,
                threadId: target.threadId,
                messageId: target.messageId,
                sender: target.sender,
                initials: target.initials,
                color: target.color,
                brand: target.brand,
                subject: target.subject,
                text: target.preview,
                meta: `${target.tag} · ${target.time}`,
                reason: buildTriageReason(target.triageTag, target.deadline),
                tag: target.tag,
                deadline: target.deadline,
              },
            ],
      );
      setEmails((prev) => prev.filter((e) => e.id !== target.id));
      setFolderEmails((prev) => prev.filter((e) => e.id !== target.id));
      notify(t("app.toast.trashed"));
    },
    [selectedAccountId, refreshFolderCounts, notify, t],
  );

  const handleSpamEmail = useCallback(
    (target?: Email) => {
      if (!target) return;
      const tid = target.threadId || target.messageId || String(target.id);
      if (selectedAccountId && tid) {
        void invoke("gmail_update_thread", {
          accountId: selectedAccountId,
          threadId: tid,
          action: "spam",
          labelId: null,
        })
          .then(() => refreshFolderCounts(selectedAccountId))
          .catch(() => {});
      }
      setEmails((prev) => prev.filter((e) => e.id !== target.id));
      setFolderEmails((prev) => prev.filter((e) => e.id !== target.id));
      notify(t("app.toast.spammed"));
    },
    [selectedAccountId, refreshFolderCounts, notify, t],
  );

  const handleUnspamEmail = useCallback(
    (target?: Email) => {
      if (!target) return;
      const tid = target.threadId || target.messageId || String(target.id);
      if (selectedAccountId && tid) {
        void invoke("gmail_update_thread", {
          accountId: selectedAccountId,
          threadId: tid,
          action: "unspam",
          labelId: null,
        })
          .then(() => {
            void loadInbox(selectedAccountId, false);
            void refreshFolderCounts(selectedAccountId);
          })
          .catch(() => {});
      }
      setFolderEmails((prev) => prev.filter((e) => e.id !== target.id));
      setEmails((prev) => (prev.some((e) => e.id === target.id) ? prev : [target, ...prev]));
      notify(t("app.toast.unspammed"));
    },
    [selectedAccountId, loadInbox, refreshFolderCounts, notify, t],
  );

  const handleRestoreEmail = useCallback(
    (target?: Email) => {
      if (!target) return;
      const tid = target.threadId || target.messageId || String(target.id);
      if (selectedAccountId && tid) {
        void invoke("gmail_update_thread", {
          accountId: selectedAccountId,
          threadId: tid,
          action: "restore",
          labelId: null,
        })
          .then(() => {
            void loadInbox(selectedAccountId, false);
            void refreshFolderCounts(selectedAccountId);
          })
          .catch(() => {});
      }
      setFolderEmails((prev) => prev.filter((e) => e.id !== target.id));
      setTrashedCards((prev) => prev.filter((c) => c.id !== target.id));
      setEmails((prev) => (prev.some((e) => e.id === target.id) ? prev : [target, ...prev]));
      notify(t("app.toast.restored"));
    },
    [selectedAccountId, loadInbox, refreshFolderCounts, notify, t],
  );

  const handleDeleteForeverEmail = useCallback(
    (target?: Email) => {
      if (!target) return;
      const tid = target.threadId || target.messageId || String(target.id);
      if (selectedAccountId && tid) {
        if (section === "Brouillons" && target.tag === "Brouillon") {
          void invoke("gmail_delete_draft", { draftId: tid })
            .then(() => refreshFolderCounts(selectedAccountId))
            .catch(() => {});
        } else {
          void invoke("gmail_update_thread", {
            accountId: selectedAccountId,
            threadId: tid,
            action: "delete_forever",
            labelId: null,
          })
            .then(() => refreshFolderCounts(selectedAccountId))
            .catch(() => {});
        }
      }
      setFolderEmails((prev) => prev.filter((e) => e.id !== target.id));
      setTrashedCards((prev) => prev.filter((c) => c.id !== target.id));
      setEmails((prev) => prev.filter((e) => e.id !== target.id));
      notify(t("app.toast.deletedForever"));
    },
    [selectedAccountId, section, refreshFolderCounts, notify, t],
  );

  const handleSnoozeEmail = useCallback(
    (target?: Email) => {
      if (!target) return;
      const tid = target.threadId || target.messageId || String(target.id);
      if (selectedAccountId && tid) {
        void invoke("gmail_update_thread", {
          accountId: selectedAccountId,
          threadId: tid,
          action: "snooze",
          labelId: null,
        })
          .then(() => refreshFolderCounts(selectedAccountId))
          .catch(() => {});
      }
      setEmails((prev) => prev.filter((e) => e.id !== target.id));
      setFolderEmails((prev) => prev.filter((e) => e.id !== target.id));
      notify(t("app.toast.snoozed"));
    },
    [selectedAccountId, refreshFolderCounts, notify, t],
  );

  const handleToggleRead = useCallback(
    (target?: Email, explicitUnread?: boolean) => {
      if (!target) return;
      const nextUnread = explicitUnread !== undefined ? explicitUnread : !target.unread;
      if (target.unread === nextUnread) return;
      const nextAction = nextUnread ? "unread" : "read";
      setEmails((prev) =>
        prev.map((e) => (e.id === target.id ? { ...e, unread: nextUnread } : e)),
      );
      setFolderEmails((prev) =>
        prev.map((e) => (e.id === target.id ? { ...e, unread: nextUnread } : e)),
      );
      const tid = target.threadId || target.messageId || String(target.id);
      if (selectedAccountId && tid) {
        void invoke("gmail_update_thread", {
          accountId: selectedAccountId,
          threadId: tid,
          action: nextAction,
          labelId: null,
        })
          .then(() => refreshFolderCounts(selectedAccountId))
          .catch(() => {});
      }
      if (explicitUnread === undefined) {
        notify(nextUnread ? t("app.toast.markedUnread") : t("app.toast.markedRead"));
      }
    },
    [selectedAccountId, refreshFolderCounts, notify, t],
  );

  const handleSelectEmail = useCallback(
    (target: Email) => {
      setSelected(target.id);
      if (target.unread) {
        handleToggleRead(target, false);
      }
    },
    [handleToggleRead],
  );

  const toggleSelectId = useCallback((id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }, []);

  const toggleSelectAllVisible = useCallback(() => {
    const visibleIds = paginatedEmails.map((e) => e.id);
    if (visibleIds.length === 0) return;
    setSelectedIds((prev) => {
      const allSelected = visibleIds.every((id) => prev.includes(id));
      if (allSelected) {
        return prev.filter((id) => !visibleIds.includes(id));
      }
      return Array.from(new Set([...prev, ...visibleIds]));
    });
  }, [paginatedEmails]);

  const handleBulkAction = useCallback(
    (action: "read" | "unread" | "archive" | "trash" | "spam") => {
      if (selectedIds.length === 0) return;
      const pool = [...paginatedEmails, ...filtered, ...emails, ...folderEmails];
      const byId = new Map<number, Email>();
      for (const m of pool) {
        if (!byId.has(m.id)) byId.set(m.id, m);
      }
      const targets = selectedIds
        .map((id) => byId.get(id))
        .filter((e): e is Email => Boolean(e));
      if (targets.length === 0) return;

      for (const target of targets) {
        if (action === "read") handleToggleRead(target, false);
        else if (action === "unread") handleToggleRead(target, true);
        else if (action === "archive") handleArchiveEmail(target);
        else if (action === "trash") handleTrashEmail(target);
        else if (action === "spam") handleSpamEmail(target);
      }
      setSelectedIds([]);
      const labelMap: Record<typeof action, string> = {
        read: t("app.toast.bulkRead"),
        unread: t("app.toast.bulkUnread"),
        archive: t("app.toast.bulkArchive"),
        trash: t("app.toast.bulkTrash"),
        spam: t("app.toast.bulkSpam"),
      };
      notify(t("app.toast.bulkAction", { count: targets.length, action: labelMap[action] }));
    },
    [
      selectedIds,
      paginatedEmails,
      filtered,
      emails,
      folderEmails,
      handleToggleRead,
      handleArchiveEmail,
      handleTrashEmail,
      handleSpamEmail,
      notify,
      t,
    ],
  );

  const handleLoadOlderMessages = useCallback(async () => {
    if (!selectedAccountId || isLoadingOlder) return;
    const targetAccountId = selectedAccountId;
    const targetSection = section;
    const remoteSyncMap: Record<string, string> = {
      Archives: "Archivés",
      Corbeille: "Corbeille",
      Envoyés: "Envoyés",
      Brouillons: "Brouillons",
    };
    const syncFolder = remoteSyncMap[targetSection] || "INBOX";
    setIsLoadingOlder(true);
    try {
      const added = await invoke<number>("sync_older_messages", {
        accountId: targetAccountId,
        folder: syncFolder,
        currentCount: filtered.length,
      });
      if (activeAccountRef.current !== targetAccountId || activeSectionRef.current !== targetSection) {
        return;
      }
      if (isDedicatedFolderSection) {
        const refreshed = await fetchMappedSectionEmails(targetAccountId, targetSection, search);
        if (activeAccountRef.current !== targetAccountId || activeSectionRef.current !== targetSection) {
          return;
        }
        setFolderEmails(refreshed);
        if (added > 0 && safePage >= totalPages && refreshed.length > safePage * PAGE_SIZE) {
          setCurrentPage(safePage + 1);
        }
      } else {
        await loadInbox(targetAccountId, false);
        if (added > 0 && safePage >= totalPages) {
          setCurrentPage((p) => p + 1);
        }
      }
      void refreshFolderCounts(targetAccountId);
      void refreshStorageStats(targetAccountId);
      if (added > 0) {
        notify(t("app.toast.olderLoaded", { count: added }));
      } else {
        notify(t("app.toast.allSynced"));
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      notify(t("app.toast.loadOlderError", { reason }));
    } finally {
      setIsLoadingOlder(false);
    }
  }, [
    selectedAccountId,
    isLoadingOlder,
    section,
    filtered.length,
    isDedicatedFolderSection,
    fetchMappedSectionEmails,
    search,
    safePage,
    totalPages,
    loadInbox,
    refreshFolderCounts,
    refreshStorageStats,
    notify,
  ]);

  const handleOpenCopilotEmail = useCallback(
    async (emailId: number, threadKey?: string) => {
      const matchFn = (e: Email) =>
        e.id === emailId ||
        (threadKey && (e.threadId === threadKey || e.messageId === threadKey));

      const inInbox = emails.find(matchFn);
      if (inInbox) {
        setAuraChatOpen(false);
        setSearch("");
        setSection("Boîte de réception");
        const idx = emails.findIndex((e) => e.id === inInbox.id);
        if (idx >= 0) setCurrentPage(Math.floor(idx / PAGE_SIZE) + 1);
        handleSelectEmail(inInbox);
        return;
      }

      const inFolder = folderEmails.find(matchFn);
      if (inFolder) {
        setAuraChatOpen(false);
        setSearch("");
        const idx = folderEmails.findIndex((e) => e.id === inFolder.id);
        if (idx >= 0) setCurrentPage(Math.floor(idx / PAGE_SIZE) + 1);
        handleSelectEmail(inFolder);
        return;
      }

      if (selectedAccountId) {
        try {
          const allPage = await invoke<BackendGmailThreadPage>("gmail_list_threads", {
            accountId: selectedAccountId,
            folder: "Tout le courrier",
            query: "",
            pageToken: "0:2000",
            labelId: null,
            includeBodies: false,
          });
          const foundThread = (allPage?.threads || []).find(
            (t) =>
              hashStringId(t.id) === emailId ||
              (threadKey &&
                (t.id === threadKey || t.conversation?.some((m) => m.id === threadKey))),
          );
          if (foundThread) {
            const mapped = mapThreadToEmail(foundThread);
            const fl = (foundThread.folder || "").toLowerCase();
            let targetSec = "Boîte de réception";
            if (fl.includes("sent") || fl.includes("envoyé")) {
              targetSec = "Envoyés";
            } else if (fl.includes("archive")) {
              targetSec = "Archives";
            } else if (fl.includes("draft") || fl.includes("brouillon")) {
              targetSec = "Brouillons";
            } else if (fl.includes("trash") || fl.includes("corbeille")) {
              targetSec = "Corbeille";
            }
            setAuraChatOpen(false);
            setSearch("");
            if (targetSec === "Boîte de réception") {
              setEmails((prev) => (prev.some((e) => e.id === mapped.id) ? prev : [mapped, ...prev]));
            } else {
              setFolderEmails((prev) =>
                prev.some((e) => e.id === mapped.id) ? prev : [mapped, ...prev],
              );
            }
            setSection(targetSec);
            handleSelectEmail(mapped);
            return;
          }
        } catch {
          // ignore
        }
      }

      setAuraChatOpen(false);
      setSelected(emailId);
      setSection("Boîte de réception");
    },
    [emails, folderEmails, selectedAccountId, handleSelectEmail],
  );
  const handleToggleStar = useCallback(
    (target: Email) => {
      const isCurrentlyStarred = starred.includes(target.id) || target.starred;
      const nextAction = isCurrentlyStarred ? "unstar" : "star";
      setStarred((prev) =>
        isCurrentlyStarred ? prev.filter((id) => id !== target.id) : [...prev, target.id],
      );
      setEmails((prev) =>
        prev.map((e) => (e.id === target.id ? { ...e, starred: !isCurrentlyStarred } : e)),
      );
      setFolderEmails((prev) =>
        prev.map((e) => (e.id === target.id ? { ...e, starred: !isCurrentlyStarred } : e)),
      );
      const tid = target.threadId || target.messageId || String(target.id);
      if (selectedAccountId && tid) {
        void invoke("gmail_update_thread", {
          accountId: selectedAccountId,
          threadId: tid,
          action: nextAction,
          labelId: null,
        })
          .then(() => refreshFolderCounts(selectedAccountId))
          .catch(() => {});
      }
    },
    [starred, selectedAccountId, refreshFolderCounts],
  );

  const triage = useCallback(
    (action: "archive" | "keep" | "trash") => {
      if (triageIndex >= triageCards.length) return;
      const card = triageCards[triageIndex];
      setTriageAction(action);
      if (action === "archive" && card?.threadId && selectedAccountId) {
        void invoke("gmail_update_thread", {
          accountId: selectedAccountId,
          threadId: card.threadId,
          action: "archive",
          labelId: null,
        })
          .then(() => refreshFolderCounts(selectedAccountId))
          .catch(() => {});
      } else if (action === "trash" && card) {
        if (card.threadId && selectedAccountId) {
          void invoke("gmail_update_thread", {
            accountId: selectedAccountId,
            threadId: card.threadId,
            action: "trash",
            labelId: null,
          })
            .then(() => refreshFolderCounts(selectedAccountId))
            .catch(() => {});
        }
        setTrashedCards((prev) =>
          prev.some((c) => c.id === card.id) ? prev : [...prev, card],
        );
      }
      window.setTimeout(() => {
        setTriageIndex((i) => i + 1);
        setTriageAction(null);
      }, 320);
    },
    [triageIndex, triageCards, selectedAccountId, refreshFolderCounts],
  );

  const restoreFromTriageTrash = useCallback(
    (card: TriageCard) => {
      if (card.threadId && selectedAccountId) {
        void invoke("gmail_update_thread", {
          accountId: selectedAccountId,
          threadId: card.threadId,
          action: "restore",
          labelId: null,
        })
          .then(() => {
            void loadInbox(selectedAccountId, false);
            void refreshFolderCounts(selectedAccountId);
          })
          .catch(() => {});
      }
      setTrashedCards((prev) => prev.filter((c) => c.id !== card.id));
      setFolderEmails((prev) => prev.filter((e) => e.id !== card.id));
      notify(t("app.toast.restored"));
    },
    [selectedAccountId, loadInbox, refreshFolderCounts, notify, t],
  );

  const emptyTriageTrash = useCallback(() => {
    if (selectedAccountId) {
      void invoke("gmail_update_thread", {
        accountId: selectedAccountId,
        threadId: "",
        action: "empty_trash",
        labelId: null,
      })
        .then(() => refreshFolderCounts(selectedAccountId))
        .catch(() => {});
    }
    setTrashedCards([]);
    setFolderEmails((prev) => (section === "Corbeille" ? [] : prev));
    setTriageTrashOpen(false);
    setConfirmEmptyTrash(false);
    notify(t("app.toast.trashEmptied"));
  }, [selectedAccountId, section, refreshFolderCounts, notify, t]);

  const startFullMailboxScan = useCallback(() => {
    setFullScanWarningOpen(false);
    setFullTriageProgress({ processed: 0, total: 0, percentage: 0, status: "running" });
    void invoke("start_full_mailbox_triage", {
      accountId: selectedAccountId || null,
    }).catch((err) => {
      setFullTriageProgress((p) => ({ ...p, status: "idle" }));
      notify(err instanceof Error ? err.message : t("app.toast.fullScanError"));
    });
  }, [selectedAccountId, notify, t]);

  const stopFullMailboxScan = useCallback(() => {
    void invoke("stop_full_mailbox_triage").catch(() => {});
  }, []);

  const savedBoundsRef = useRef<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  const handleToggleMaximize = async () => {
    try {
      const appWindow = getCurrentWindow();
      const maximized = await appWindow.isMaximized();
      if (!maximized) {
        const [pos, size] = await Promise.all([
          appWindow.outerPosition(),
          appWindow.outerSize(),
        ]);
        savedBoundsRef.current = {
          x: pos.x,
          y: pos.y,
          width: size.width,
          height: size.height,
        };
        await appWindow.maximize();
      } else {
        await appWindow.unmaximize();
        const saved = savedBoundsRef.current;
        if (saved) {
          window.setTimeout(() => {
            appWindow
              .setSize(new PhysicalSize(saved.width, saved.height))
              .catch(() => {});
            appWindow
              .setPosition(new PhysicalPosition(saved.x, saved.y))
              .catch(() => {});
          }, 40);
        }
      }
    } catch {
      // ignore in non-Tauri browser preview
    }
  };

  const resetComposeState = useCallback(() => {
    setCompose(false);
    setComposeTo("");
    setComposeCc("");
    setComposeBcc("");
    setShowCcBcc(false);
    setComposeDraftId(null);
    setComposeReplyToMessageId(null);
    setComposeSubject("");
    setComposeBody("");
    setComposeAttachments([]);
    setComposeDragOver(false);
  }, []);

  const addFilesToCompose = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      if (files.length === 0) return;
      const inferMime = (file: File) => {
        if (file.type) return file.type;
        const ext = file.name.split(".").pop()?.toLowerCase() || "";
        const map: Record<string, string> = {
          pdf: "application/pdf",
          png: "image/png",
          jpg: "image/jpeg",
          jpeg: "image/jpeg",
          gif: "image/gif",
          txt: "text/plain",
          csv: "text/csv",
          zip: "application/zip",
          doc: "application/msword",
          docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          xls: "application/vnd.ms-excel",
          xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        };
        return map[ext] || "application/octet-stream";
      };
      const readAsBase64 = (file: File): Promise<string> =>
        new Promise((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => {
            const res = typeof reader.result === "string" ? reader.result : "";
            const commaIdx = res.indexOf(",");
            resolve(commaIdx >= 0 ? res.slice(commaIdx + 1) : res);
          };
          reader.onerror = () => reject(new Error(t("app.toast.fileReadError", { filename: file.name })));
          reader.readAsDataURL(file);
        });

      const nextItems: OutgoingAttachmentItem[] = [];
      for (const file of files) {
        try {
          const dataBase64 = await readAsBase64(file);
          nextItems.push({
            filename: file.name,
            mimeType: inferMime(file),
            dataBase64,
            size: file.size,
          });
        } catch {
          notify(t("app.toast.attachError", { filename: file.name }));
        }
      }
      if (nextItems.length > 0) {
        setComposeAttachments((prev) => [...prev, ...nextItems]);
      }
    },
    [notify, t],
  );

  useEffect(() => {
    const preventWindowDropNav = (e: DragEvent) => {
      e.preventDefault();
    };
    window.addEventListener("dragover", preventWindowDropNav);
    window.addEventListener("drop", preventWindowDropNav);
    return () => {
      window.removeEventListener("dragover", preventWindowDropNav);
      window.removeEventListener("drop", preventWindowDropNav);
    };
  }, []);

  const lastDropRef = useRef<{ key: string; ts: number }>({ key: "", ts: 0 });

  useEffect(() => {
    if (!compose) return;
    let isCancelled = false;
    const unlistenFns: Array<() => void> = [];

    const registerUnlisten = (promise: Promise<() => void>) => {
      promise
        .then((fn) => {
          if (isCancelled) {
            fn();
          } else {
            unlistenFns.push(fn);
          }
        })
        .catch(() => {});
    };

    const handleDroppedPaths = async (paths: string[]) => {
      if (isCancelled || paths.length === 0) return;

      const now = Date.now();
      const key = [...paths].sort().join("\n");
      if (now - lastDropRef.current.ts < 400 && lastDropRef.current.key === key) {
        return;
      }
      lastDropRef.current = { key, ts: now };

      const nextItems: OutgoingAttachmentItem[] = [];
      for (const filePath of paths) {
        try {
          const res = await invoke<{
            filename: string;
            mimeType: string;
            dataBase64: string;
          }>("read_attachment_from_path", { path: filePath });
          const b64 = res.dataBase64;
          const size =
            Math.floor((b64.length * 3) / 4) -
            (b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0);
          nextItems.push({
            filename: res.filename,
            mimeType: res.mimeType,
            dataBase64: b64,
            size,
          });
        } catch {
          const filename = filePath.split(/[/\\]/).pop() || filePath;
          notify(t("app.toast.attachError", { filename }));
        }
      }
      if (!isCancelled && nextItems.length > 0) {
        setComposeAttachments((prev) => [...prev, ...nextItems]);
      }
    };

    try {
      registerUnlisten(
        listen("auramail://drag-enter", () => {
          if (!isCancelled) setComposeDragOver(true);
        }),
      );
      registerUnlisten(
        listen("auramail://drag-leave", () => {
          if (!isCancelled) setComposeDragOver(false);
        }),
      );
      registerUnlisten(
        listen<{ paths?: string[] }>("auramail://drag-drop", (event) => {
          if (isCancelled) return;
          setComposeDragOver(false);
          if (event.payload?.paths?.length) {
            void handleDroppedPaths(event.payload.paths);
          }
        }),
      );
      registerUnlisten(
        getCurrentWindow().onDragDropEvent((event) => {
          if (isCancelled) return;
          const { payload } = event;
          if (payload.type === "enter" || payload.type === "over") {
            setComposeDragOver(true);
            return;
          }
          if (payload.type === "leave") {
            setComposeDragOver(false);
            return;
          }
          if (payload.type === "drop") {
            setComposeDragOver(false);
            if (payload.paths?.length) {
              void handleDroppedPaths(payload.paths);
            }
          }
        }),
      );
    } catch {
      // Ignore outside Tauri runtime (e.g. pure browser vite dev)
    }

    return () => {
      isCancelled = true;
      setComposeDragOver(false);
      for (const fn of unlistenFns) {
        fn();
      }
    };
  }, [compose, notify, t]);

  const openComposeDraft = useCallback((draftEmail: Email) => {
    setComposeTo(draftEmail.to || draftEmail.emailAddress || "");
    setComposeCc(draftEmail.cc || "");
    setComposeBcc(draftEmail.bcc || "");
    setShowCcBcc(Boolean(draftEmail.cc || draftEmail.bcc));
    setComposeDraftId(draftEmail.draftId || draftEmail.messageId || null);
    setComposeReplyToMessageId(null);
    setComposeSubject(
      draftEmail.subject === "(Brouillon sans objet)" || draftEmail.subject === t("app.draft.noSubject")
        ? ""
        : draftEmail.subject,
    );
    setComposeBody(draftEmail.body || "");
    setComposeAttachments(draftEmail.draftAttachments || []);
    setCompose(true);
  }, []);

  const handleReplyEmail = useCallback((target?: Email) => {
    if (!target) return;
    setComposeTo(target.emailAddress || target.sender);
    setComposeCc("");
    setComposeBcc("");
    setShowCcBcc(false);
    setComposeDraftId(null);
    setComposeReplyToMessageId(target.messageId || null);
    setComposeSubject(
      target.subject.toLowerCase().startsWith("re:") ? target.subject : `Re: ${target.subject}`,
    );
    setComposeBody("");
    setComposeAttachments([]);
    setCompose(true);
  }, []);

  const handleReplyAllEmail = useCallback(
    (target?: Email) => {
      if (!target) return;
      const selfEmail = (activeAccount?.email || "").trim().toLowerCase();
      const extractAddr = (raw: string) => {
        const m = raw.match(/<([^>]+)>/);
        return (m ? m[1] : raw).trim();
      };
      const primaryTo = extractAddr(target.emailAddress || target.sender);
      const pool = [target.to || "", target.cc || ""]
        .join(",")
        .split(",")
        .map((part) => extractAddr(part))
        .filter(
          (addr) =>
            addr.includes("@") &&
            addr.toLowerCase() !== selfEmail &&
            addr.toLowerCase() !== primaryTo.toLowerCase(),
        );
      const uniqueCc = Array.from(new Set(pool));
      setComposeTo(primaryTo);
      setComposeCc(uniqueCc.join(", "));
      setComposeBcc("");
      setShowCcBcc(uniqueCc.length > 0);
      setComposeDraftId(null);
      setComposeReplyToMessageId(target.messageId || null);
      setComposeSubject(
        target.subject.toLowerCase().startsWith("re:") ? target.subject : `Re: ${target.subject}`,
      );
      setComposeBody("");
      setComposeAttachments([]);
      setCompose(true);
    },
    [activeAccount?.email],
  );

  const handleForwardEmail = useCallback(
    async (target?: Email) => {
      if (!target) return;
      let resolvedTarget = applyEmailDetail(target) || target;
      if (!resolvedTarget.detailLoaded && !resolvedTarget.draftId) {
        const fetched = await loadEmailDetail(resolvedTarget);
        if (fetched) {
          resolvedTarget = {
            ...resolvedTarget,
            body: fetched.body || resolvedTarget.body,
            bodyHtml: fetched.bodyHtml ?? resolvedTarget.bodyHtml,
            attachments:
              fetched.attachments.length > 0 ? fetched.attachments : resolvedTarget.attachments,
            detailLoaded: true,
          };
        }
      }
      setComposeTo("");
      setComposeCc("");
      setComposeBcc("");
      setShowCcBcc(false);
      setComposeDraftId(null);
      setComposeReplyToMessageId(null);
      setComposeSubject(
        resolvedTarget.subject.toLowerCase().startsWith("fwd:") ||
          resolvedTarget.subject.toLowerCase().startsWith("tr:")
          ? resolvedTarget.subject
          : `Fwd: ${resolvedTarget.subject}`,
      );
      setComposeBody(
        t("app.forward.template", {
          sender: resolvedTarget.sender,
          subject: resolvedTarget.subject,
          body: resolvedTarget.body || resolvedTarget.preview,
        }),
      );
      setComposeAttachments([]);
      setCompose(true);
      if (selectedAccountId && resolvedTarget.attachments && resolvedTarget.attachments.length > 0) {
        const forwarded: OutgoingAttachmentItem[] = [];
        for (const att of resolvedTarget.attachments) {
          try {
            const dataBase64 = await invoke<string>("gmail_download_attachment", {
              accountId: selectedAccountId,
              messageId: att.messageId,
              attachmentId: att.attachmentId,
            });
            forwarded.push({
              filename: att.filename,
              mimeType: att.mimeType || "application/octet-stream",
              dataBase64,
              size: att.size,
            });
          } catch {
            // ignore attachment failure on forward
          }
        }
        if (forwarded.length > 0) {
          setComposeAttachments(forwarded);
        }
      }
    },
    [selectedAccountId, applyEmailDetail, loadEmailDetail],
  );

  const handleDownloadReceivedAttachment = useCallback(
    async (att: EmailAttachment) => {
      if (!selectedAccountId) return;
      try {
        const dataBase64 = await invoke<string>("gmail_download_attachment", {
          accountId: selectedAccountId,
          messageId: att.messageId,
          attachmentId: att.attachmentId,
        });
        try {
          const savedPath = await invoke<string>("save_attachment_to_downloads", {
            filename: att.filename,
            dataBase64,
          });
          const shortName = savedPath.split(/[\\/]/).pop() || att.filename;
          notify(t("app.toast.savedToDownloads", { filename: shortName }));
        } catch {
          const link = document.createElement("a");
          link.href = `data:${att.mimeType || "application/octet-stream"};base64,${dataBase64}`;
          link.download = att.filename;
          link.click();
          notify(t("app.toast.downloadStarted", { filename: att.filename }));
        }
      } catch (err) {
        notify(
          err instanceof Error
            ? err.message
            : t("app.toast.downloadError", { filename: att.filename }),
        );
      }
    },
    [selectedAccountId, notify, t],
  );

  const sendMessage = async (event: FormEvent) => {
    event.preventDefault();
    if (selectedAccountId && composeTo.trim()) {
      try {
        await invoke("gmail_send_message", {
          accountId: selectedAccountId,
          to: composeTo.trim(),
          subject: composeSubject.trim(),
          body: composeBody,
          replyToMessageId: composeReplyToMessageId,
          threadId: null,
          draftId: composeDraftId,
          cc: composeCc.trim() || null,
          bcc: composeBcc.trim() || null,
          attachments:
            composeAttachments.length > 0
              ? composeAttachments.map((att) => ({
                  filename: att.filename,
                  mimeType: att.mimeType,
                  dataBase64: att.dataBase64,
                }))
              : null,
          bodyHtml: null,
        });
        void refreshFolderCounts(selectedAccountId);
        if (section === "Brouillons") {
          void loadSectionFolder(selectedAccountId, "Brouillons", search);
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : t("app.toast.sendError"));
        return;
      }
    }
    resetComposeState();
    notify(t("app.toast.sent"));
  };

  const saveDraftMessage = async () => {
    if (
      selectedAccountId &&
      (composeTo.trim() ||
        composeCc.trim() ||
        composeBcc.trim() ||
        composeSubject.trim() ||
        composeBody.trim() ||
        composeAttachments.length > 0)
    ) {
      try {
        await invoke("gmail_save_draft", {
          accountId: selectedAccountId,
          draftId: composeDraftId,
          to: composeTo.trim(),
          cc: composeCc.trim() || null,
          bcc: composeBcc.trim() || null,
          subject: composeSubject.trim(),
          body: composeBody,
          bodyHtml: null,
          attachments:
            composeAttachments.length > 0 ? JSON.stringify(composeAttachments) : null,
          replyToMessageId: composeReplyToMessageId,
          threadId: null,
        });
        void refreshFolderCounts(selectedAccountId);
        if (section === "Brouillons") {
          void loadSectionFolder(selectedAccountId, "Brouillons", search);
        }
        resetComposeState();
        notify(t("app.toast.draftSaved"));
      } catch {
        notify(t("app.toast.draftSaveError"));
      }
    } else {
      resetComposeState();
    }
  };

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const targetEl = event.target as HTMLElement | null;
      const isEditable = Boolean(
        targetEl &&
          (targetEl.tagName === "INPUT" ||
            targetEl.tagName === "TEXTAREA" ||
            targetEl.tagName === "SELECT" ||
            targetEl.isContentEditable),
      );
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandPaletteOpen(true);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "j") {
        event.preventDefault();
        setAuraChatOpen(true);
        return;
      }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "n") {
        event.preventDefault();
        resetComposeState();
        setCompose(true);
        return;
      }
      if (event.key === "Escape") {
        setCommandPaletteOpen(false);
        setAdvancedSearchOpen(false);
        setAuraChatOpen(false);
        setCompose(false);
        setSelectedIds([]);
        return;
      }
      if (isEditable || compose || commandPaletteOpen || advancedSearchOpen || auraChatOpen) {
        return;
      }
      const keyLower = event.key.toLowerCase();
      if (keyLower === "r" && !event.metaKey && !event.ctrlKey && !event.altKey && current) {
        event.preventDefault();
        handleReplyEmail(current);
      } else if (keyLower === "e" && !event.metaKey && !event.ctrlKey && !event.altKey && current) {
        event.preventDefault();
        handleArchiveEmail(current);
      } else if ((event.key === "Backspace" || event.key === "Delete") && current) {
        event.preventDefault();
        handleTrashEmail(current);
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [
    compose,
    commandPaletteOpen,
    advancedSearchOpen,
    auraChatOpen,
    current,
    resetComposeState,
    handleReplyEmail,
    handleArchiveEmail,
    handleTrashEmail,
  ]);

  const recipientLabel = activeAccount?.displayName || activeAccount?.email || t("app.common.me");
  const rawSelectedDeadlineEmail = useMemo(() => {
    if (selectedDeadline === null) return undefined;
    return (
      filtered.find((email) => email.id === selectedDeadline) ||
      emails.find((email) => email.id === selectedDeadline) ||
      folderEmails.find((email) => email.id === selectedDeadline)
    );
  }, [selectedDeadline, filtered, emails, folderEmails]);
  const selectedDeadlineEmail = useMemo(
    () => applyEmailDetail(rawSelectedDeadlineEmail),
    [rawSelectedDeadlineEmail, applyEmailDetail],
  );
  const rawInboxPreviewEmail = useMemo(() => {
    if (inboxPreview === null) return undefined;
    return (
      filtered.find((email) => email.id === inboxPreview) ||
      emails.find((email) => email.id === inboxPreview) ||
      folderEmails.find((email) => email.id === inboxPreview)
    );
  }, [inboxPreview, filtered, emails, folderEmails]);
  const inboxPreviewEmail = useMemo(
    () => applyEmailDetail(rawInboxPreviewEmail),
    [rawInboxPreviewEmail, applyEmailDetail],
  );

  useEffect(() => {
    if (rawSelectedDeadlineEmail && !rawSelectedDeadlineEmail.detailLoaded && !rawSelectedDeadlineEmail.draftId) {
      void loadEmailDetail(rawSelectedDeadlineEmail);
    }
  }, [rawSelectedDeadlineEmail, loadEmailDetail]);

  useEffect(() => {
    if (rawInboxPreviewEmail && !rawInboxPreviewEmail.detailLoaded && !rawInboxPreviewEmail.draftId) {
      void loadEmailDetail(rawInboxPreviewEmail);
    }
  }, [rawInboxPreviewEmail, loadEmailDetail]);

  const handleQuickTrashEmail = useCallback(
    (email: Email) => {
      if (section === "Corbeille") {
        handleDeleteForeverEmail(email);
      } else {
        handleTrashEmail(email);
      }
    },
    [section, handleDeleteForeverEmail, handleTrashEmail],
  );

  return (
    <main
      className={`app-shell theme-${theme} density-${density} ${animations ? "" : "reduce-motion"} ${messagePreview ? "" : "hide-message-preview"}`}
    >
      {(
        [
          ["North", "resize-handle resize-n"],
          ["South", "resize-handle resize-s"],
          ["East", "resize-handle resize-e"],
          ["West", "resize-handle resize-w"],
          ["NorthWest", "resize-handle resize-nw"],
          ["NorthEast", "resize-handle resize-ne"],
          ["SouthWest", "resize-handle resize-sw"],
          ["SouthEast", "resize-handle resize-se"],
        ] as const
      ).map(([direction, cls]) => (
        <div
          key={direction}
          className={cls}
          onMouseDown={(e) => {
            e.preventDefault();
            e.stopPropagation();
            getCurrentWindow().startResizeDragging(direction).catch(() => {});
          }}
        />
      ))}
      <div
        className="window-chrome"
        data-tauri-drag-region
        onDoubleClick={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('.traffic-lights, .window-actions, button')) return;
          void handleToggleMaximize();
        }}
        style={{
          background: "var(--appearance-chrome)",
          borderColor: "var(--appearance-border)",
          boxShadow: "none",
        }}
      >
        <div className="traffic-lights">
          <i
            role="button"
            tabIndex={0}
            aria-label={t("app.common.close")}
            title={t("app.common.close")}
            style={{ cursor: "pointer" }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              getCurrentWindow().close().catch(() => {});
            }}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M3.75 3.75L8.25 8.25M8.25 3.75L3.75 8.25" stroke="#4d0000" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </i>
          <i
            role="button"
            tabIndex={0}
            aria-label={t("app.window.minimize")}
            title={t("app.window.minimize")}
            style={{ cursor: "pointer" }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              getCurrentWindow().minimize().catch(() => {});
            }}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M3.25 6H8.75" stroke="#995700" strokeWidth="1.4" strokeLinecap="round" />
            </svg>
          </i>
          <i
            role="button"
            tabIndex={0}
            aria-label={t("app.window.maximize")}
            title={t("app.window.maximize")}
            style={{ cursor: "pointer" }}
            onMouseDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            onDoubleClick={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              void handleToggleMaximize();
            }}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none">
              <path d="M3.5 6.2V8.5H5.8M8.5 5.8V3.5H6.2" stroke="#006500" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </i>
        </div>
        <div className="window-title" data-tauri-drag-region>
          <img className="aura-mark" src={auraMailDark} alt="" />
          AuraMail
        </div>
        <div className="window-actions">
          <span className="sync-status">
            <i />
            {t("app.window.synced")}
          </span>
          <button
            className="icon-button"
            aria-label={t("app.window.settings")}
            onClick={() => setSection("Paramètres")}
          >
            <Icon name="settings" size={16} />
          </button>
        </div>
      </div>

      <SystemStatusBanner
        networkError={
          selectedAccountId && !offlineDismissedByAccount[selectedAccountId]
            ? (syncErrorsByAccount[selectedAccountId] ?? null)
            : null
        }
        aiError={!aiSessionDisabled ? aiEngineError : null}
        onRetrySync={() => {
          if (!selectedAccountId) return;
          setOfflineDismissedByAccount((prev) => ({ ...prev, [selectedAccountId]: false }));
          setSyncErrorsByAccount((prev) => {
            const next = { ...prev };
            delete next[selectedAccountId];
            return next;
          });
          void loadInbox(selectedAccountId, true);
        }}
        onContinueOffline={() => {
          if (!selectedAccountId) return;
          setOfflineDismissedByAccount((prev) => ({ ...prev, [selectedAccountId]: true }));
        }}
        onRestartAiEngine={() => {
          setAiSessionDisabled(false);
          setAiEngineError(null);
          invoke("restart_ai_engine").catch((err) => {
            setAiEngineError(err instanceof Error ? err.message : String(err));
          });
        }}
        onContinueWithoutAi={() => {
          setAiSessionDisabled(true);
          setAiEngineError(null);
        }}
      />

      <div className="workspace">
        {sidebarOpen && (
          <button
            className="mobile-scrim"
            onClick={() => setSidebarOpen(false)}
            aria-label={t("app.window.closeMenu")}
          />
        )}
        <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
          <div
            className="account"
            role="button"
            tabIndex={0}
            style={{ cursor: "pointer" }}
            onClick={() => setShowOnboardingModal(true)}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") setShowOnboardingModal(true);
            }}
          >
            <BrandAvatar />
            <div>
              <strong>{activeAccount?.displayName || t("sidebar.noAccount")}</strong>
              <span>{activeAccount?.email || t("sidebar.connectMailbox")}</span>
            </div>
            <Icon name="chevronDown" size={15} />
          </div>
          <button className="compose-button" onClick={() => setCompose(true)}>
            <Icon name="compose" size={17} />
            {t("sidebar.newMessage")} <kbd>⌘ N</kbd>
          </button>
          <nav className="primary-nav">
            {[
              ["home", "Accueil", ""],
              [
                "inbox",
                "Boîte de réception",
                emails.filter((e) => e.unread).length
                  ? String(emails.filter((e) => e.unread).length)
                  : folderCounts["INBOX_UNREAD"]
                    ? String(folderCounts["INBOX_UNREAD"])
                    : "",
              ],
              [
                "flag",
                "Échéances",
                emails.filter((e) => e.deadline).length
                  ? String(emails.filter((e) => e.deadline).length)
                  : "",
              ],
              ["calendar", "Calendrier", ""],
              [
                "sparkles",
                "Triage IA",
                Math.max(0, triageCards.length - triageIndex)
                  ? String(Math.max(0, triageCards.length - triageIndex))
                  : "",
              ],
              [
                "star",
                "Favoris",
                starred.length
                  ? String(starred.length)
                  : folderCounts["Favoris"]
                    ? String(folderCounts["Favoris"])
                    : "",
              ],
              [
                "clock",
                "En attente",
                folderCounts["En attente"] ? String(folderCounts["En attente"]) : "",
              ],
              [
                "send",
                "Envoyés",
                folderCounts["Envoyés"] ? String(folderCounts["Envoyés"]) : "",
              ],
              [
                "compose",
                "Brouillons",
                folderCounts["Brouillons"] ? String(folderCounts["Brouillons"]) : "",
              ],
              [
                "archive",
                "Archives",
                folderCounts["Archives"] ? String(folderCounts["Archives"]) : "",
              ],
              [
                "alertTriangle",
                "Spam",
                folderCounts["Spam"] ? String(folderCounts["Spam"]) : "",
              ],
              [
                "trash",
                "Corbeille",
                folderCounts["Corbeille"]
                  ? String(folderCounts["Corbeille"])
                  : trashedCards.length
                    ? String(trashedCards.length)
                    : "",
              ],
            ].map(([icon, label, count]) => (
              <button
                key={label}
                className={section === label ? "active" : ""}
                onClick={() => {
                  setSection(label);
                  setSidebarOpen(false);
                }}
              >
                <Icon name={icon as IconName} size={17} />
                <span>{getSectionLabel(label, t)}</span>
                {count && <b>{count}</b>}
              </button>
            ))}
          </nav>
          <div className="nav-label">
            {t("sidebar.tags")}
            <button
              aria-label={t("sidebar.manageTagRules")}
              onClick={() => {
                setSettingsTab("Tags & règles");
                setSection("Paramètres");
              }}
            >
              <Icon name="settings" size={11} />
            </button>
          </div>
          <nav className="spaces-nav">
            {userTags.length === 0 ? (
              <button
                type="button"
                className="spaces-nav-empty"
                onClick={() => {
                  setSettingsTab("Tags & règles");
                  setSection("Paramètres");
                  setSidebarOpen(false);
                }}
              >
                {t("sidebar.createTag")}
              </button>
            ) : (
              userTags.map((tag) => {
                const tagCount = emails.filter((e) => emailMatchesTag(e, tag)).length;
                const tagSectionKey = `tag:${tag.id}`;
                return (
                  <button
                    key={tag.id}
                    className={section === tagSectionKey ? "active" : ""}
                    onClick={() => {
                      setSection(tagSectionKey);
                      setSidebarOpen(false);
                    }}
                  >
                    <i style={{ background: tag.color || "#7c67e7" }} />
                    {tag.name}{" "}
                    <span>{tagCount}</span>
                  </button>
                );
              })
            )}
          </nav>
          <div className="storage">
            {(() => {
              const cachedCount = activeAccount
                ? (storageStats?.cachedMessagesCount ?? folderCounts["Tout le courrier"] ?? emails.length)
                : 0;
              const cacheBytes = activeAccount ? (storageStats?.cacheBytes ?? 0) : 0;
              const hasQuota = Boolean(
                showProviderQuota &&
                  activeAccount &&
                  storageStats?.quotaLimitBytes &&
                  storageStats.quotaLimitBytes > 0,
              );
              const quotaUsed = storageStats?.quotaUsedBytes ?? 0;
              const quotaLimit = storageStats?.quotaLimitBytes ?? 0;
              const pct = hasQuota
                ? Math.min(100, Math.max(2, (quotaUsed / quotaLimit) * 100))
                : cachedCount > 0
                  ? Math.min(100, Math.max(5, (cacheBytes / (256 * 1024 * 1024)) * 100))
                  : 0;
              return (
                <>
                  <div className="storage-row">
                    <span>
                      {hasQuota
                        ? t("storage.quotaLabel", { source: storageStats?.quotaSource || t("storage.quotaBox") })
                        : t("storage.syncedMessages")}
                    </span>
                    <b>
                      {hasQuota
                        ? t("storage.quotaUsed", { used: formatBytes(quotaUsed), limit: formatBytes(quotaLimit) })
                        : t("storage.mailsAndSize", { count: cachedCount, size: formatBytes(cacheBytes) })}
                    </b>
                  </div>
                  <i>
                    <em style={{ width: `${pct}%` }} />
                  </i>
                  <small className="storage-sub">
                    {hasQuota
                      ? t("storage.localCache", { count: cachedCount, size: formatBytes(cacheBytes) })
                      : showProviderQuota && activeAccount
                        ? t("storage.quotaUnavailable")
                        : t("storage.localCacheDisk", { count: cachedCount })}
                  </small>
                </>
              );
            })()}
          </div>
          <div className="sidebar-footer">
            <button onClick={() => setSection("Paramètres")}>
              <Icon name="settings" size={16} />
              {t("nav.settings")}
            </button>
            <button onClick={() => setSection("Contacts")}>
              <Icon name="users" size={16} />
              {t("nav.contacts")}
            </button>
          </div>
        </aside>

        <section className="content-area">
          <header className="toolbar">
            <button
              className="menu-button"
              onClick={() => setSidebarOpen(true)}
              aria-label={t("sidebar.openMenu")}
            >
              <Icon name="menu" />
            </button>
            <div className="search-box">
              <Icon name="search" size={17} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("topbar.searchPlaceholder")}
              />
              {search && (
                <button onClick={() => setSearch("")}>
                  <Icon name="close" size={14} />
                </button>
              )}
              <button
                className="advanced-search-trigger"
                onClick={() => setAdvancedSearchOpen(true)}
                aria-label={t("topbar.advancedSearch")}
              >
                <Icon name="settings" size={13} />
              </button>
              <button className="command-trigger" onClick={() => setCommandPaletteOpen(true)}>
                <kbd>⌘ K</kbd>
              </button>
            </div>
            <button
              className={`ai-toggle ${aiPanel ? "on" : ""}`}
              onClick={() => setAiPanel((v) => !v)}
            >
              <Icon name="sparkles" size={15} />
              <span>{t("topbar.auraAi")}</span>
              <i>
                <em />
              </i>
            </button>
            <button className="profile-mobile" onClick={() => setShowOnboardingModal(true)}>
              <BrandAvatar small />
            </button>
          </header>

          {section === "Accueil" ? (
            <Dashboard
              unreadCount={emails.filter((e) => e.unread).length}
              totalCount={emails.length}
              deadlineCount={emails.filter((e) => e.deadline).length}
              accountName={activeAccount?.displayName}
              hasAccount={Boolean(activeAccount)}
              onConnectAccount={() => setShowOnboardingModal(true)}
              onOpenInbox={() => setSection("Boîte de réception")}
              onOpenDeadlines={() => setSection("Échéances")}
              onStartRecap={() => setRecapOpen(true)}
            />
          ) : section === "Échéances" ? (
            <DeadlineView
              emails={emails.filter((email) => email.deadline)}
              dateFormat={dateFormat}
              hasAccount={Boolean(activeAccount)}
              onConnectAccount={() => setShowOnboardingModal(true)}
              onOpen={(id) => setSelectedDeadline(id)}
              onOpenCalendar={() => setSection("Calendrier")}
            />
          ) : section === "Calendrier" ? (
            <Suspense fallback={null}>
              <CalendarView
                deadlineEmails={emails.filter((email) => email.deadline)}
                dateFormat={dateFormat}
                onOpenDeadline={(id) => setSelectedDeadline(id)}
              />
            </Suspense>
          ) : section === "Paramètres" ? (
            <Suspense fallback={null}>
              <SettingsView
                activeTab={settingsTab}
                setActiveTab={setSettingsTab}
                inboxLayout={inboxLayout}
                setInboxLayout={setInboxLayout}
                theme={theme}
                setTheme={setTheme}
                density={density}
                setDensity={setDensity}
                animations={animations}
                setAnimations={setAnimations}
                messagePreview={messagePreview}
                setMessagePreview={setMessagePreview}
                dateFormat={dateFormat}
                setDateFormat={setDateFormat}
                showProviderQuota={showProviderQuota}
                setShowProviderQuota={setShowProviderQuota}
                storageStats={storageStats}
                aiProvider={aiProvider}
                setAiProvider={setAiProvider}
                notify={notify}
                accounts={accounts}
                activeAccount={activeAccount}
                onSelectAccount={selectSavedAccount}
                onDisconnectAccount={(id) => void disconnectAccount(id)}
                onAccountAdded={(id) => void loadAccounts(true, id)}
                fullTriageProgress={fullTriageProgress}
                highlightFullScan={highlightFullScan}
                onRequestFullScan={() => {
                  setHighlightFullScan(false);
                  setFullScanWarningOpen(true);
                }}
                onStopFullScan={stopFullMailboxScan}
                userTags={userTags}
                emails={emails}
                onSaveUserTag={handleSaveUserTag}
                onDeleteUserTag={handleDeleteUserTag}
              />
            </Suspense>
          ) : section === "Contacts" ? (
            <Suspense fallback={null}>
              <ContactsView
                accountId={selectedAccountId}
                accountEmail={activeAccount?.email}
                notify={notify}
                onCompose={(recipientEmail) => {
                  if (recipientEmail) setComposeTo(recipientEmail);
                  setCompose(true);
                }}
              />
            </Suspense>
          ) : section === "Triage IA" ? (
            <Suspense fallback={null}>
              <TriageView
                cards={triageCards}
                index={triageIndex}
                action={triageAction}
                trashedCards={trashedCards}
                dateFormat={dateFormat}
                hasAccount={Boolean(activeAccount)}
                onConnectAccount={() => setShowOnboardingModal(true)}
                onAction={triage}
                onReset={() => setTriageIndex(0)}
                onOpenTrashModal={() => setTriageTrashOpen(true)}
                tagChoices={availableTagChoices}
                onReclassifyTag={(emailId, tagName) => {
                  const target = emails.find((e) => e.id === emailId);
                  if (target) void handleAssignEmailTag(target, tagName);
                }}
              />
            </Suspense>
          ) : inboxLayout === "bento" ? (
            <InboxBento
              section={section}
              emails={paginatedEmails}
              tags={availableTagChoices}
              dateFormat={dateFormat}
              totalCount={totalFiltered}
              currentPage={safePage}
              totalPages={totalPages}
              pageSize={PAGE_SIZE}
              canLoadOlder={canLoadOlder}
              isSyncing={isSyncing}
              isLoadingOlder={isLoadingOlder}
              hasAccount={Boolean(activeAccount)}
              starredIds={starred}
              confirmEmptyTrash={confirmEmptyTrash}
              onSetConfirmEmptyTrash={setConfirmEmptyTrash}
              onEmptyTrash={emptyTriageTrash}
              onRefresh={() => {
                if (selectedAccountId) {
                  if (isDedicatedFolderSection) {
                    void loadSectionFolder(selectedAccountId, section, search, true);
                  } else {
                    void loadInbox(selectedAccountId, true);
                  }
                }
              }}
              onPageChange={(page) => {
                setCurrentPage(page);
                const start = (page - 1) * PAGE_SIZE;
                if (filtered[start]) setSelected(filtered[start].id);
              }}
              onLoadOlder={() => void handleLoadOlderMessages()}
              onOpen={(id) => {
                const target = filtered.find((e) => e.id === id);
                if (target?.unread) handleToggleRead(target, false);
                setInboxPreview(id);
              }}
              onToggleStar={handleToggleStar}
              onToggleLayout={() => setInboxLayout("list")}
              onConnectAccount={() => setShowOnboardingModal(true)}
              onContextMenu={handleOpenContextMenu}
            />
          ) : (
            <div className={`mail-layout ${aiPanel ? "" : "no-ai"}`}>
              <section className="message-list">
                <div className="list-heading">
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    {paginatedEmails.length > 0 && (
                      <input
                        type="checkbox"
                        className="list-select-all-checkbox"
                        aria-label={t("app.mail.selectAll")}
                        title={t("app.mail.selectAllPage")}
                        checked={
                          paginatedEmails.length > 0 &&
                          paginatedEmails.every((e) => selectedIds.includes(e.id))
                        }
                        onChange={toggleSelectAllVisible}
                      />
                    )}
                    <div>
                      <h1>{activeTag ? activeTag.name : getSectionLabel(section, t)}</h1>
                      <span>
                        {totalFiltered > 0
                          ? t("app.mail.pageSummary", {
                              page: safePage,
                              totalPages,
                              start: pageStartIndex + 1,
                              end: Math.min(pageStartIndex + PAGE_SIZE, totalFiltered),
                              total: totalFiltered,
                            })
                          : t("app.mail.zeroMessages")}
                      </span>
                    </div>
                  </div>
                  <div className="list-heading-actions">
                    <button
                      type="button"
                      className="layout-toggle-chip"
                      title={t("app.mail.switchToBentoTitle")}
                      onClick={() => setInboxLayout("bento")}
                    >
                      Bento
                    </button>
                    {section === "Corbeille" && filtered.length > 0 && (
                      confirmEmptyTrash ? (
                        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                          <button
                            type="button"
                            className="aura-btn-danger"
                            style={{ padding: "5px 10px", fontSize: 10 }}
                            onClick={emptyTriageTrash}
                          >
                            {t("app.mail.confirmEmptyTrash")}
                          </button>
                          <button
                            type="button"
                            className="aura-btn-secondary"
                            style={{ padding: "5px 8px", fontSize: 10 }}
                            onClick={() => setConfirmEmptyTrash(false)}
                          >
                            {t("app.common.cancel")}
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="filter-button"
                          style={{ color: "#cf3636", borderColor: "#f3c7c7" }}
                          onClick={() => setConfirmEmptyTrash(true)}
                        >
                          <Icon name="trash" size={13} /> {t("app.mail.emptyTrash")}
                        </button>
                      )
                    )}
                    <button
                      type="button"
                      className="filter-button"
                      disabled={isSyncing}
                      onClick={() => {
                        if (selectedAccountId) {
                          if (isDedicatedFolderSection) {
                            void loadSectionFolder(selectedAccountId, section, search, true);
                          } else {
                            void loadInbox(selectedAccountId, true);
                          }
                        }
                      }}
                    >
                      <Icon
                        name="refresh"
                        size={13}
                        className={isSyncing ? "spin-sync" : ""}
                      />
                      {t("app.common.refresh")}
                    </button>
                  </div>
                </div>
                <div className="ai-summary">
                  <span>
                    <Icon name="sparkles" size={16} />
                  </span>
                  <div>
                    <strong>
                      {section === "Corbeille"
                        ? t("app.mail.trashSummaryTitle")
                        : section === "Archives"
                          ? t("app.mail.archiveSummaryTitle")
                          : t("app.mail.inboxSummaryTitle")}
                    </strong>
                    <p>
                      {t("app.mail.inboxSummaryDesc", {
                        urgent: urgentCount,
                        deadlines: deadlineCount,
                      })}
                    </p>
                  </div>
                  <button onClick={() => setSection("Triage IA")}>{t("app.mail.viewTriage")}</button>
                </div>
                <div className="messages">
                  {paginatedEmails.map((email) => {
                    const tagColor =
                      tagColorMap.get(normalizeTagKey(email.triageTag)) ||
                      tagColorMap.get(normalizeTagKey(email.tag)) ||
                      null;
                    return (
                      <MessageRow
                        key={email.id}
                        email={email}
                        isSelected={selected === email.id}
                        isChecked={selectedIdSet.has(email.id)}
                        isStarred={starredSet.has(email.id) || email.starred}
                        tagColor={tagColor}
                        dateFormat={dateFormat}
                        isTrashSection={section === "Corbeille"}
                        onSelect={handleSelectEmail}
                        onContextMenu={handleOpenContextMenu}
                        onToggleCheck={toggleSelectId}
                        onToggleStar={handleToggleStar}
                        onQuickTrash={handleQuickTrashEmail}
                      />
                    );
                  })}
                  {filtered.length === 0 && (
                    <div className="empty-search">
                      <Icon name={activeAccount ? "search" : "mail"} size={26} />
                      <strong>
                        {activeAccount
                          ? t("mail.emptySectionTitle", { section: getSectionLabel(section, t) })
                          : t("mail.emptyNoAccountTitle")}
                      </strong>
                      <span>
                        {activeAccount
                          ? t("mail.emptySectionDesc")
                          : t("mail.emptyNoAccountDesc")}
                      </span>
                      {!activeAccount && (
                        <button
                          type="button"
                          className="aura-btn-primary"
                          style={{ marginTop: 10 }}
                          onClick={() => setShowOnboardingModal(true)}
                        >
                          {t("mail.connectMailboxBtn")}
                        </button>
                      )}
                    </div>
                  )}
                  {selectedIds.length > 0 && (
                    <div className="bulk-action-bar" role="region" aria-label={t("bulk.regionLabel")}>
                      <span>{t("bulk.selectedCount", { count: selectedIds.length })}</span>
                      <button type="button" onClick={() => handleBulkAction("read")}>
                        {t("bulk.markRead")}
                      </button>
                      <button type="button" onClick={() => handleBulkAction("unread")}>
                        {t("bulk.markUnread")}
                      </button>
                      <button type="button" onClick={() => handleBulkAction("archive")}>
                        {t("bulk.archive")}
                      </button>
                      <button type="button" onClick={() => handleBulkAction("spam")}>
                        {t("bulk.spam")}
                      </button>
                      <button
                        type="button"
                        className="danger"
                        onClick={() => handleBulkAction("trash")}
                      >
                        {t("bulk.trash")}
                      </button>
                      <button
                        type="button"
                        aria-label={t("bulk.clearSelection")}
                        onClick={() => setSelectedIds([])}
                      >
                        ×
                      </button>
                    </div>
                  )}
                </div>
                <PaginationBar
                  currentPage={safePage}
                  totalPages={totalPages}
                  totalCount={totalFiltered}
                  pageSize={PAGE_SIZE}
                  canLoadOlder={canLoadOlder}
                  isLoadingOlder={isLoadingOlder}
                  onPageChange={(page) => {
                    setCurrentPage(page);
                    const start = (page - 1) * PAGE_SIZE;
                    if (filtered[start]) setSelected(filtered[start].id);
                  }}
                  onLoadOlder={() => void handleLoadOlderMessages()}
                />
              </section>

              <section className="reader">
                <div className="reader-actions">
                  <div>
                    <button
                      aria-label={t("reader.back")}
                      title={t("reader.backTitle")}
                      onClick={() => setSection("Boîte de réception")}
                    >
                      <Icon name="arrowLeft" size={18} />
                    </button>
                    {section === "Archives" ? (
                      <button
                        onClick={() => handleUnarchiveEmail(current)}
                        aria-label={t("reader.unarchive")}
                        title={t("reader.unarchiveTitle")}
                        style={{
                          width: "auto",
                          padding: "0 10px",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                          fontSize: 10,
                          fontWeight: 600,
                          color: "#6e5fd0",
                        }}
                      >
                        <Icon name="inbox" size={15} />
                        {t("reader.unarchive")}
                      </button>
                    ) : section === "Corbeille" ? (
                      <>
                        <button
                          onClick={() => handleRestoreEmail(current)}
                          aria-label={t("reader.restore")}
                          title={t("reader.restoreTitle")}
                          style={{
                            width: "auto",
                            padding: "0 10px",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            fontSize: 10,
                            fontWeight: 600,
                            color: "#167f69",
                          }}
                        >
                          <Icon name="inbox" size={15} />
                          {t("reader.restore")}
                        </button>
                        <button
                          onClick={() => handleDeleteForeverEmail(current)}
                          aria-label={t("reader.deleteForever")}
                          title={t("reader.deleteForever")}
                          style={{
                            width: "auto",
                            padding: "0 10px",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            fontSize: 10,
                            fontWeight: 600,
                            color: "#cf3636",
                          }}
                        >
                          <Icon name="trash" size={15} />
                          {t("reader.deleteForever")}
                        </button>
                      </>
                    ) : section === "Spam" ? (
                      <>
                        <button
                          onClick={() => handleUnspamEmail(current)}
                          aria-label={t("reader.notSpam")}
                          title={t("reader.notSpamTitle")}
                          style={{
                            width: "auto",
                            padding: "0 10px",
                            display: "inline-flex",
                            alignItems: "center",
                            gap: 6,
                            fontSize: 10,
                            fontWeight: 600,
                            color: "#4f806f",
                          }}
                        >
                          <Icon name="check" size={15} />
                          {t("reader.notSpam")}
                        </button>
                        <button
                          onClick={() => handleTrashEmail(current)}
                          aria-label={t("reader.delete")}
                          title={t("reader.moveToTrash")}
                        >
                          <Icon name="trash" size={17} />
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          onClick={() => handleArchiveEmail(current)}
                          aria-label={t("reader.archive")}
                          title={t("reader.archiveShortcut")}
                        >
                          <Icon name="archive" size={18} />
                        </button>
                        <button
                          onClick={() => handleSpamEmail(current)}
                          aria-label={t("reader.reportSpam")}
                          title={t("reader.reportSpam")}
                        >
                          <Icon name="alertTriangle" size={17} />
                        </button>
                        <button
                          onClick={() => handleTrashEmail(current)}
                          aria-label={t("reader.delete")}
                          title={t("reader.moveToTrashShortcut")}
                        >
                          <Icon name="trash" size={17} />
                        </button>
                      </>
                    )}
                  </div>
                  <div>
                    {current && availableTagChoices.length > 0 && (
                      <TagPickerDropdown
                        tags={availableTagChoices}
                        value={
                          availableTagChoices.find((t) => emailMatchesTag(current, t))?.name ?? ""
                        }
                        placeholder={t("reader.tagPlaceholder")}
                        ariaLabel={t("reader.tagAria")}
                        allowClear
                        align="right"
                        onChange={(tagName) => void handleAssignEmailTag(current, tagName)}
                      />
                    )}
                    <button
                      aria-label={t("reader.snooze")}
                      title={t("reader.snooze")}
                      onClick={() => handleSnoozeEmail(current)}
                    >
                      <Icon name="clock" size={18} />
                    </button>
                    <button
                      aria-label={current?.unread ? t("reader.markRead") : t("reader.markUnread")}
                      title={current?.unread ? t("reader.markRead") : t("reader.markUnread")}
                      onClick={() => handleToggleRead(current)}
                    >
                      <Icon name={current?.unread ? "mailOpen" : "mail"} size={17} />
                    </button>
                  </div>
                </div>
                {current ? (
                  <article className="email-content">
                    <div
                      className="email-header-context"
                      onContextMenu={(e) => handleOpenContextMenu(e, current)}
                    >
                      <div className="email-labels">
                        <span>{current.tag}</span>
                        {current.deadline && (
                          <span className="deadline-tag">
                            <Icon name="calendar" size={10} />
                            {formatAuraDate(current.deadline, dateFormat)}
                          </span>
                        )}
                      </div>
                      <h2>{current.subject}</h2>
                      <div className="sender-line">
                        <Avatar
                          initials={current.initials}
                          color={current.color}
                          brand={current.brand}
                        />
                        <div>
                          <strong>{current.sender}</strong>
                          <span>
                            {current.emailAddress ? `${current.emailAddress} · ` : ""}
                            {t("reader.toRecipient", { recipient: recipientLabel })}{" "}
                            <Icon name="chevronDown" size={12} />
                          </span>
                        </div>
                        <time>{formatThreadTime(current.rawTime || current.time, dateFormat)}</time>
                        <button
                          className={
                            starred.includes(current.id) || current.starred ? "is-starred" : ""
                          }
                          onClick={() => handleToggleStar(current)}
                        >
                          <Icon
                            name="star"
                            size={17}
                            fill={
                              starred.includes(current.id) || current.starred
                                ? "currentColor"
                                : "none"
                            }
                          />
                        </button>
                      </div>
                    </div>
                    <EmailAiSummaryBox key={`sum-${current.id}`} email={current} />
                    <div className="email-body">
                      <EmailBodyRenderer key={`body-${current.id}`} email={current} />
                    </div>
                    {current.attachments && current.attachments.length > 0 && (
                      <div
                        className="received-attachments-bar"
                        aria-label={t("app.mail.receivedAttachmentsAria")}
                      >
                        <div className="received-attachments-title">
                          <Icon name="paperclip" size={13} />
                          <span>
                            {current.attachments.length > 1
                              ? t("app.mail.attachmentCountPlural", { count: current.attachments.length })
                              : t("app.mail.attachmentCountSingle", { count: current.attachments.length })}
                          </span>
                        </div>
                        <div className="received-attachments-list">
                          {current.attachments.map((att) => {
                            const lowerName = att.filename.toLowerCase();
                            const badgeLabel = lowerName.endsWith(".pdf")
                              ? "PDF"
                              : /\.(png|jpe?g|gif|webp|svg)$/.test(lowerName)
                                ? "IMG"
                                : /\.(zip|tar|gz|rar|7z)$/.test(lowerName)
                                  ? "ZIP"
                                  : /\.(docx?|odt|txt|rtf)$/.test(lowerName)
                                    ? "DOC"
                                    : "FILE";
                            const sizeText =
                              att.size >= 1024 * 1024
                                ? t("app.mail.sizeMb", { size: (att.size / (1024 * 1024)).toFixed(1) })
                                : t("app.mail.sizeKb", { size: Math.max(1, Math.round(att.size / 1024)) });
                            return (
                              <div
                                key={`${att.messageId}:${att.attachmentId}`}
                                className="received-attachment-card"
                              >
                                <span className={`att-type-badge kind-${badgeLabel.toLowerCase()}`}>
                                  {badgeLabel}
                                </span>
                                <div className="received-attachment-meta">
                                  <b title={att.filename}>{att.filename}</b>
                                  <small>{sizeText}</small>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => void handleDownloadReceivedAttachment(att)}
                                >
                                  {t("app.common.save")}
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    )}
                    <div className="reply-row">
                      {current.tag === "Brouillon" && (
                        <button
                          type="button"
                          className="resume-draft-btn"
                          onClick={() => openComposeDraft(current)}
                        >
                          <Icon name="compose" size={15} />
                          {t("compose.resumeDraft")}
                        </button>
                      )}
                      <button type="button" onClick={() => handleReplyEmail(current)}>
                        <Icon name="reply" size={16} />
                        {t("ctx.reply")}
                      </button>
                      <button type="button" onClick={() => handleReplyAllEmail(current)}>
                        <Icon name="users" size={15} />
                        {t("app.mail.replyAll")}
                      </button>
                      <button type="button" onClick={() => void handleForwardEmail(current)}>
                        <Icon name="send" size={15} />
                        {t("ctx.forward")}
                      </button>
                    </div>
                  </article>
                ) : (
                  <div className="empty-search" style={{ margin: "auto" }}>
                    <Icon name="inbox" size={28} />
                    <strong>
                      {isSyncing ? t("app.mail.syncing") : t("app.mail.noSelection")}
                    </strong>
                    <span>
                      {activeAccount
                        ? t("app.mail.selectPrompt")
                        : t("app.mail.connectPrompt")}
                    </span>
                  </div>
                )}
              </section>

              {aiPanel && (
                <aside className="ai-panel">
                  <div className="ai-panel-head">
                    <span>
                      <Icon name="sparkles" size={15} />
                    </span>
                    <strong>Aura</strong>
                    <b>{t("app.aura.activeAnalysis")}</b>
                    <button onClick={() => setAiPanel(false)}>
                      <Icon name="close" size={16} />
                    </button>
                  </div>
                  <TriageDiagnosticCard email={current} dateFormat={dateFormat} />
                  <div className="analysis-block">
                    <span className="eyebrow">{t("app.aura.messageAnalysis")}</span>
                    <h3>{current ? current.tag : t("app.aura.pending")}</h3>
                    <p>
                      {current
                        ? buildTriageReason(current.triageTag, current.deadline, current.triageReason)
                        : t("app.aura.selectForAnalysis")}
                    </p>
                  </div>
                  <div className="ai-details">
                    <div>
                      <Icon name="bolt" size={15} />
                      <span>
                        <b>
                          {current?.triageTag === "urgent"
                            ? t("app.aura.highPriority")
                            : current?.tag || t("app.aura.standard")}
                        </b>
                        <small>
                          {current?.deadline
                            ? t("app.aura.deadlinePrefix", {
                                date: formatAuraDate(current.deadline, dateFormat),
                              })
                            : t("app.aura.detectedCategory")}
                        </small>
                      </span>
                    </div>
                    <div>
                      <Icon name="clock" size={15} />
                      <span>
                        <b>{t("app.aura.readingTime")}</b>
                        <small>
                          {t("app.aura.approxMinutes", {
                            minutes: Math.max(
                              1,
                              Math.ceil(
                                ((current?.body || current?.preview || "").split(/\s+/).length || 50) /
                                  180,
                              ),
                            ),
                          })}
                        </small>
                      </span>
                    </div>
                    <div>
                      <Icon name="at" size={15} />
                      <span>
                        <b>{t("app.aura.sender")}</b>
                        <small>{current?.sender || "—"}</small>
                      </span>
                    </div>
                  </div>
                  <div className="smart-reply">
                    <span className="eyebrow">{t("app.aura.suggestedReplies")}</span>
                    <button
                      onClick={() => {
                        if (current) {
                          setComposeTo(current.emailAddress || current.sender);
                          setComposeSubject(`Re: ${current.subject}`);
                        }
                        setComposeBody(t("app.aura.quickReply1Body"));
                        setCompose(true);
                      }}
                    >
                      {t("app.aura.quickReply1Label")}
                    </button>
                    <button
                      onClick={() => {
                        if (current) {
                          setComposeTo(current.emailAddress || current.sender);
                          setComposeSubject(`Re: ${current.subject}`);
                        }
                        setComposeBody(t("app.aura.quickReply2Body"));
                        setCompose(true);
                      }}
                    >
                      {t("app.aura.quickReply2Label")}
                    </button>
                  </div>
                  <button className="ask-aura" onClick={() => setAuraChatOpen(true)}>
                    <Icon name="sparkles" size={15} />
                    {t("app.aura.askAura")}<kbd>⌘ J</kbd>
                  </button>
                </aside>
              )}
            </div>
          )}
        </section>
      </div>

      {showOnboardingModal && (
        <Suspense fallback={null}>
          <AccountConnectionModal
            savedAccounts={accounts}
            activeAccountId={selectedAccountId}
            onSelectSavedAccount={selectSavedAccount}
            onRemoveSavedAccount={(id) => void disconnectAccount(id)}
            onClose={() => setShowOnboardingModal(false)}
            onConnected={(connectedId) => {
              setShowOnboardingModal(false);
              void loadAccounts(true, connectedId);
              if (connectedId) {
                void loadInbox(connectedId, true);
              }
              notify(t("app.toast.accountConnected"));
            }}
          />
        </Suspense>
      )}

      {firstRunPromptAccountId && (
        <div
          className="aura-modal-backdrop"
          onMouseDown={() => {
            localStorage.setItem(`auramail-fullscan-prompted-${firstRunPromptAccountId}`, "true");
            setFirstRunPromptAccountId(null);
          }}
        >
          <section
            className="aura-modal-card"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="aura-modal-icon">
              <Icon name="sparkles" size={22} />
            </div>
            <h2>{t("app.modal.firstRunTitle")}</h2>
            <p className="aura-modal-desc">
              {t("app.modal.firstRunDesc")}
            </p>
            <div className="aura-modal-actions">
              <button
                type="button"
                className="aura-btn-primary"
                onClick={() => {
                  localStorage.setItem(`auramail-fullscan-prompted-${firstRunPromptAccountId}`, "true");
                  setFirstRunPromptAccountId(null);
                  setFullScanWarningOpen(true);
                }}
              >
                {t("app.modal.yes")}
              </button>
              <button
                type="button"
                className="aura-btn-secondary"
                onClick={() => {
                  localStorage.setItem(`auramail-fullscan-prompted-${firstRunPromptAccountId}`, "true");
                  setFirstRunPromptAccountId(null);
                }}
              >
                {t("app.modal.noLater")}
              </button>
            </div>
            <p className="aura-modal-note">
              {t("app.modal.laterNote")}{" "}
              <button
                type="button"
                className="aura-inline-link"
                onClick={() => {
                  localStorage.setItem(`auramail-fullscan-prompted-${firstRunPromptAccountId}`, "true");
                  setFirstRunPromptAccountId(null);
                  setSettingsTab("Aura IA");
                  setSection("Paramètres");
                  setHighlightFullScan(true);
                }}
              >
                {t("app.modal.laterPath")}
              </button>
            </p>
          </section>
        </div>
      )}

      {fullScanWarningOpen && (
        <div
          className="aura-modal-backdrop"
          onMouseDown={() => setFullScanWarningOpen(false)}
        >
          <section
            className="aura-modal-card warning"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="aura-modal-icon warning">
              <Icon name="bolt" size={22} />
            </div>
            <h2>{t("app.modal.perfTitle")}</h2>
            <p className="aura-modal-desc">
              {t("app.modal.perfDescPrefix")}<strong>auradecision-v3</strong>{t("app.modal.perfDescSuffix")}
            </p>
            <div className="aura-modal-actions">
              <button
                type="button"
                className="aura-btn-primary"
                onClick={startFullMailboxScan}
              >
                {t("app.modal.startScan")}
              </button>
              <button
                type="button"
                className="aura-btn-secondary"
                onClick={() => setFullScanWarningOpen(false)}
              >
                {t("app.common.cancel")}
              </button>
            </div>
          </section>
        </div>
      )}

      {triageTrashOpen && (
        <div
          className="aura-modal-backdrop"
          onMouseDown={() => setTriageTrashOpen(false)}
        >
          <section
            className="aura-modal-card triage-trash-modal"
            onMouseDown={(e) => e.stopPropagation()}
          >
            <div className="triage-trash-modal-head">
              <div>
                <h2>{t("app.triageTrash.title")}</h2>
                <span>
                  {trashedCards.length > 1
                    ? t("app.triageTrash.countPlural", { count: trashedCards.length })
                    : t("app.triageTrash.countSingle", { count: trashedCards.length })}
                </span>
              </div>
              <button type="button" onClick={() => setTriageTrashOpen(false)} aria-label={t("app.common.close")}>
                <Icon name="close" size={18} />
              </button>
            </div>
            {trashedCards.length === 0 ? (
              <p className="aura-modal-desc" style={{ margin: "16px 0" }}>
                {t("app.triageTrash.emptyDesc")}
              </p>
            ) : (
              <div className="triage-trash-list">
                {trashedCards.map((item) => (
                  <div key={item.id} className="triage-trash-item">
                    <Avatar initials={item.initials} color={item.color} brand={item.brand} small />
                    <div>
                      <strong>{item.sender}</strong>
                      <span>{item.subject}</span>
                    </div>
                    <button
                      type="button"
                      className="triage-restore-btn"
                      onClick={() => restoreFromTriageTrash(item)}
                    >
                      {t("app.common.restore")}
                    </button>
                  </div>
                ))}
              </div>
            )}
            <div className="aura-modal-actions" style={{ marginTop: 16 }}>
              {trashedCards.length > 0 && (
                <button
                  type="button"
                  className="aura-btn-danger"
                  onClick={emptyTriageTrash}
                >
                  {t("app.mail.emptyTrash")}
                </button>
              )}
              <button
                type="button"
                className="aura-btn-secondary"
                onClick={() => setTriageTrashOpen(false)}
              >
                {t("app.common.close")}
              </button>
            </div>
          </section>
        </div>
      )}

      {fullTriageProgress.status === "running" && (
        <div className="full-triage-floating-pill">
          <div className="full-triage-pill-top">
            <span>
              <Icon name="sparkles" size={14} />
              {t("app.fullTriage.label")} · <strong>{fullTriageProgress.percentage}%</strong>
            </span>
            <small>
              {t("app.fullTriage.mailsCount", {
                processed: fullTriageProgress.processed,
                total: fullTriageProgress.total,
              })}
            </small>
            <button
              type="button"
              className="full-triage-stop-btn"
              onClick={stopFullMailboxScan}
            >
              {t("app.fullTriage.stop")}
            </button>
          </div>
          <div className="full-triage-bar-track">
            <div
              className="full-triage-bar-fill"
              style={{ width: `${fullTriageProgress.percentage}%` }}
            />
          </div>
        </div>
      )}

      {selectedDeadlineEmail && (
        <DeadlineModal
          email={selectedDeadlineEmail}
          dateFormat={dateFormat}
          recipientLabel={recipientLabel}
          onClose={() => setSelectedDeadline(null)}
          onReply={() => {
            setComposeTo(selectedDeadlineEmail.emailAddress || selectedDeadlineEmail.sender);
            setComposeSubject(
              selectedDeadlineEmail.subject.toLowerCase().startsWith("re:")
                ? selectedDeadlineEmail.subject
                : `Re: ${selectedDeadlineEmail.subject}`,
            );
            setSelectedDeadline(null);
            setCompose(true);
          }}
          onArchive={(target) => {
            const tid = target.threadId || target.messageId || String(target.id);
            if (selectedAccountId && tid) {
              void invoke("gmail_update_thread", {
                accountId: selectedAccountId,
                threadId: tid,
                action: "archive",
                labelId: null,
              }).catch(() => {});
            }
            setEmails((prev) => prev.filter((e) => e.id !== target.id));
            setSelectedDeadline(null);
            notify(t("app.toast.deadlineArchived"));
          }}
          onDismissDeadline={(target) => {
            const mid = target.messageId || target.threadId || String(target.id);
            void invoke("clear_email_deadline", {
              accountId: selectedAccountId || null,
              messageId: mid,
              threadId: target.threadId || null,
            }).catch(() => {});
            setEmails((prev) =>
              prev.map((e) =>
                e.id === target.id
                  ? {
                      ...e,
                      deadline: undefined,
                      deadlineDetail: undefined,
                      urgency: undefined,
                    }
                  : e,
              ),
            );
            setSelectedDeadline(null);
            notify(t("app.toast.deadlineDismissed"));
          }}
          onTrash={(target) => {
            const tid = target.threadId || target.messageId || String(target.id);
            if (selectedAccountId && tid) {
              void invoke("gmail_update_thread", {
                accountId: selectedAccountId,
                threadId: tid,
                action: "trash",
                labelId: null,
              }).catch(() => {});
            }
            setTrashedCards((prev) =>
              prev.some((c) => c.id === target.id)
                ? prev
                : [
                    ...prev,
                    {
                      id: target.id,
                      threadId: target.threadId,
                      messageId: target.messageId,
                      sender: target.sender,
                      initials: target.initials,
                      color: target.color,
                      brand: target.brand,
                      subject: target.subject,
                      text: target.preview,
                      meta: `${target.tag} · ${target.time}`,
                      reason: buildTriageReason(target.triageTag, target.deadline),
                      tag: target.tag,
                      deadline: target.deadline,
                    },
                  ],
            );
            setEmails((prev) => prev.filter((e) => e.id !== target.id));
            setSelectedDeadline(null);
            notify(t("app.toast.trashed"));
          }}
        />
      )}
      {contextMenu && (
        <div
          className="mail-context-menu"
          role="menu"
          aria-label={t("ctx.ariaLabel")}
          style={{ left: contextMenu.x, top: contextMenu.y }}
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="mail-context-menu-header">
            <strong>{contextMenu.email.sender}</strong>
            <span>{contextMenu.email.subject}</span>
          </div>
          <button
            type="button"
            role="menuitem"
            className="mail-context-menu-item"
            onClick={() => {
              handleToggleRead(contextMenu.email, !contextMenu.email.unread);
              setContextMenu(null);
            }}
          >
            <Icon name={contextMenu.email.unread ? "mailOpen" : "mail"} size={14} />
            {contextMenu.email.unread ? t("reader.markRead") : t("reader.markUnread")}
          </button>
          <button
            type="button"
            role="menuitem"
            className="mail-context-menu-item"
            onClick={() => {
              handleToggleStar(contextMenu.email);
              setContextMenu(null);
            }}
          >
            <Icon
              name="star"
              size={14}
              fill={
                starred.includes(contextMenu.email.id) || contextMenu.email.starred
                  ? "currentColor"
                  : "none"
              }
            />
            {starred.includes(contextMenu.email.id) || contextMenu.email.starred
              ? t("ctx.removeStar")
              : t("ctx.addStar")}
          </button>
          <button
            type="button"
            role="menuitem"
            className="mail-context-menu-item"
            onClick={() => {
              handleReplyEmail(contextMenu.email);
              setContextMenu(null);
            }}
          >
            <Icon name="reply" size={14} />
            {t("ctx.reply")}
          </button>
          <button
            type="button"
            role="menuitem"
            className="mail-context-menu-item"
            onClick={() => {
              handleForwardEmail(contextMenu.email);
              setContextMenu(null);
            }}
          >
            <Icon name="send" size={14} />
            {t("ctx.forward")}
          </button>
          <div className="mail-context-menu-divider" />
          <div className="mail-context-menu-section-title">
            {t("ctx.changeTag")}
          </div>
          <div className="mail-context-menu-tags">
            {availableTagChoices.map((choice) => {
              const active = emailMatchesTag(contextMenu.email, choice);
              return (
                <button
                  key={choice.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={active}
                  className={`mail-context-tag-chip ${active ? "active" : ""}`}
                  onClick={() => {
                    void handleAssignEmailTag(contextMenu.email, choice.name);
                    setContextMenu(null);
                  }}
                >
                  <i style={{ background: choice.color || "#6e5fca" }} />
                  {choice.name}
                </button>
              );
            })}
          </div>
          <div className="mail-context-menu-divider" />
          {section === "Archives" ? (
            <button
              type="button"
              role="menuitem"
              className="mail-context-menu-item"
              onClick={() => {
                handleUnarchiveEmail(contextMenu.email);
                setContextMenu(null);
              }}
            >
              <Icon name="inbox" size={14} />
              {t("reader.unarchive")}
            </button>
          ) : (
            <button
              type="button"
              role="menuitem"
              className="mail-context-menu-item"
              onClick={() => {
                handleArchiveEmail(contextMenu.email);
                setContextMenu(null);
              }}
            >
              <Icon name="archive" size={14} />
              {t("reader.archive")}
            </button>
          )}
          {section === "Spam" ? (
            <button
              type="button"
              role="menuitem"
              className="mail-context-menu-item"
              onClick={() => {
                handleUnspamEmail(contextMenu.email);
                setContextMenu(null);
              }}
            >
              <Icon name="check" size={14} />
              {t("reader.notSpam")}
            </button>
          ) : (
            <button
              type="button"
              role="menuitem"
              className="mail-context-menu-item"
              onClick={() => {
                handleSpamEmail(contextMenu.email);
                setContextMenu(null);
              }}
            >
              <Icon name="alertTriangle" size={14} />
              {t("reader.reportSpam")}
            </button>
          )}
          {section === "Corbeille" ? (
            <button
              type="button"
              role="menuitem"
              className="mail-context-menu-item"
              onClick={() => {
                handleRestoreEmail(contextMenu.email);
                setContextMenu(null);
              }}
            >
              <Icon name="inbox" size={14} />
              {t("reader.restore")}
            </button>
          ) : (
            <button
              type="button"
              role="menuitem"
              className="mail-context-menu-item danger"
              onClick={() => {
                handleTrashEmail(contextMenu.email);
                setContextMenu(null);
              }}
            >
              <Icon name="trash" size={14} />
              {t("reader.moveToTrash")}
            </button>
          )}
        </div>
      )}
      {inboxPreviewEmail && (
        <InboxMessageModal
          email={inboxPreviewEmail}
          tagColor={resolveEmailTagColor(inboxPreviewEmail, availableTagChoices)}
          dateFormat={dateFormat}
          isStarred={starred.includes(inboxPreviewEmail.id) || inboxPreviewEmail.starred}
          recipientLabel={recipientLabel}
          onClose={() => setInboxPreview(null)}
          onToggleStar={() => handleToggleStar(inboxPreviewEmail)}
          onReply={() => {
            setComposeTo(inboxPreviewEmail.emailAddress || inboxPreviewEmail.sender);
            setComposeSubject(
              inboxPreviewEmail.subject.toLowerCase().startsWith("re:")
                ? inboxPreviewEmail.subject
                : `Re: ${inboxPreviewEmail.subject}`,
            );
            setInboxPreview(null);
            setCompose(true);
          }}
          onArchive={() => {
            setInboxPreview(null);
            handleArchiveEmail(inboxPreviewEmail);
          }}
          onTrash={() => {
            setInboxPreview(null);
            handleTrashEmail(inboxPreviewEmail);
          }}
        />
      )}
      {recapOpen && (
        <Suspense fallback={null}>
          <RecapModal
            emails={emails}
            dateFormat={dateFormat}
            accountName={activeAccount?.displayName}
            onClose={() => setRecapOpen(false)}
            onOpenInbox={(targetEmailId) => {
              setRecapOpen(false);
              if (targetEmailId) setSelected(targetEmailId);
              setSection("Boîte de réception");
            }}
            onOpenDeadlines={() => {
              setRecapOpen(false);
              setSection("Échéances");
            }}
          />
        </Suspense>
      )}
      {advancedSearchOpen && (
        <Suspense fallback={null}>
          <AdvancedSearchModal
            onClose={() => setAdvancedSearchOpen(false)}
            onSearch={(value) => {
              setSearch(value);
              setSection("Boîte de réception");
              setAdvancedSearchOpen(false);
            }}
          />
        </Suspense>
      )}
      {commandPaletteOpen && (
        <Suspense fallback={null}>
          <CommandPalette
            accountId={selectedAccountId}
            emails={emails}
            onClose={() => setCommandPaletteOpen(false)}
            onNavigate={(destination) => {
              setSection(destination);
              setCommandPaletteOpen(false);
            }}
            onSelectEmail={(targetEmail) => {
              setCommandPaletteOpen(false);
              setSearch("");
              setSelected(targetEmail.id);
              setSection("Boîte de réception");
            }}
            onCompose={() => {
              setCommandPaletteOpen(false);
              setCompose(true);
            }}
            onAura={() => {
              setCommandPaletteOpen(false);
              setAuraChatOpen(true);
            }}
          />
        </Suspense>
      )}
      {auraChatOpen && (
        <Suspense fallback={null}>
          <AuraChatModal
            accountId={selectedAccountId}
            accountName={activeAccount?.displayName}
            email={current}
            emails={emails}
            dateFormat={dateFormat}
            provider={aiProvider}
            onClose={() => setAuraChatOpen(false)}
            onInsertReply={(to, subject, body) => {
              setComposeTo(to);
              setComposeSubject(subject);
              setComposeBody(body);
              setAuraChatOpen(false);
              setCompose(true);
            }}
            onOpenEmail={(emailId, threadKey) => void handleOpenCopilotEmail(emailId, threadKey)}
            onOpenDeadlines={() => {
              setAuraChatOpen(false);
              setSection("Échéances");
            }}
          />
        </Suspense>
      )}
      {compose && (
        <div className="modal-backdrop" onMouseDown={() => setCompose(false)}>
          <form
            className={`compose-modal${composeDragOver ? " drag-over" : ""}`}
            onSubmit={(e) => void sendMessage(e)}
            onMouseDown={(e) => e.stopPropagation()}
            onDragEnter={(e) => {
              e.preventDefault();
              setComposeDragOver(true);
            }}
            onDragOver={(e) => {
              e.preventDefault();
              if (e.dataTransfer) e.dataTransfer.dropEffect = "copy";
              if (!composeDragOver) setComposeDragOver(true);
            }}
            onDragLeave={(e) => {
              e.preventDefault();
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                setComposeDragOver(false);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              e.stopPropagation();
              setComposeDragOver(false);
              const dtFiles = e.dataTransfer?.files;
              if (dtFiles && dtFiles.length > 0) {
                void addFilesToCompose(dtFiles);
                return;
              }
              const items = e.dataTransfer?.items;
              if (items && items.length > 0) {
                const dropped = Array.from(items)
                  .filter((item) => item.kind === "file")
                  .map((item) => item.getAsFile())
                  .filter((file): file is File => file !== null);
                if (dropped.length > 0) {
                  void addFilesToCompose(dropped);
                }
              }
            }}
          >
            <div className="compose-head">
              <strong>{composeDraftId ? t("compose.resumeDraft") : t("compose.newMessage")}</strong>
              <div>
                <button
                  type="button"
                  title={t("compose.saveDraft")}
                  onClick={() => void saveDraftMessage()}
                >
                  <Icon name="archive" size={16} />
                </button>
                <button type="button" onClick={() => setCompose(false)}>
                  <Icon name="close" size={17} />
                </button>
              </div>
            </div>
            <datalist id="auramail-known-contacts">
              {knownContacts.map((c) => (
                <option key={c.address} value={c.name ? `${c.name} <${c.address}>` : c.address} />
              ))}
            </datalist>
            <label>
              <span>{t("compose.to")}</span>
              <input
                required
                autoFocus
                list="auramail-known-contacts"
                value={composeTo}
                onChange={(e) => setComposeTo(e.target.value)}
                placeholder={t("compose.toPlaceholder")}
              />
              <button
                type="button"
                className="compose-cc-toggle"
                onClick={() => setShowCcBcc((v) => !v)}
              >
                {showCcBcc ? t("compose.hideCcBcc") : t("compose.showCcBcc")}
              </button>
            </label>
            {showCcBcc && (
              <>
                <label>
                  <span>{t("compose.cc")}</span>
                  <input
                    list="auramail-known-contacts"
                    value={composeCc}
                    onChange={(e) => setComposeCc(e.target.value)}
                    placeholder={t("compose.ccPlaceholder")}
                  />
                </label>
                <label>
                  <span>{t("compose.bcc")}</span>
                  <input
                    list="auramail-known-contacts"
                    value={composeBcc}
                    onChange={(e) => setComposeBcc(e.target.value)}
                    placeholder={t("compose.bccPlaceholder")}
                  />
                </label>
              </>
            )}
            <label>
              <span>{t("compose.subject")}</span>
              <input
                required
                value={composeSubject}
                onChange={(e) => setComposeSubject(e.target.value)}
                placeholder={t("compose.subjectPlaceholder")}
              />
            </label>
            <textarea
              required
              value={composeBody}
              onChange={(e) => setComposeBody(e.target.value)}
              placeholder={t("compose.bodyPlaceholder")}
            />
            {composeAttachments.length > 0 && (() => {
              const totalBytes = composeAttachments.reduce(
                (acc, att) => acc + (att.size ?? Math.round((att.dataBase64.length * 3) / 4)),
                0,
              );
              const overLimit = totalBytes > 25 * 1024 * 1024;
              return (
                <div className="compose-attachments">
                  {overLimit && (
                    <div className="compose-size-warning">
                      <Icon name="alertTriangle" size={13} />
                      {t("compose.attachmentsOverLimit", { size: (totalBytes / (1024 * 1024)).toFixed(1) })}
                    </div>
                  )}
                  <div className="compose-attachments-list">
                    {composeAttachments.map((att, idx) => {
                      const bytes = att.size ?? Math.round((att.dataBase64.length * 3) / 4);
                      const sizeLabel =
                        bytes >= 1024 * 1024
                          ? t("app.mail.sizeMb", { size: (bytes / (1024 * 1024)).toFixed(1) })
                          : t("app.mail.sizeKb", { size: Math.max(1, Math.round(bytes / 1024)) });
                      return (
                        <div key={`${att.filename}-${idx}`} className="compose-attachment-chip">
                          <Icon name="paperclip" size={12} />
                          <span title={att.filename}>{att.filename}</span>
                          <small>{sizeLabel}</small>
                          <button
                            type="button"
                            aria-label={t("compose.removeAttachment", { filename: att.filename })}
                            onClick={() =>
                              setComposeAttachments((prev) => prev.filter((_, i) => i !== idx))
                            }
                          >
                            ×
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })()}
            <input
              ref={attachInputRef}
              type="file"
              multiple
              style={{ display: "none" }}
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  void addFilesToCompose(e.target.files);
                }
                e.target.value = "";
              }}
            />
            <div className="compose-foot">
              <div>
                <button
                  type="button"
                  title={t("compose.attachFile")}
                  aria-label={t("compose.attachFile")}
                  onClick={() => attachInputRef.current?.click()}
                >
                  <Icon name="paperclip" size={18} />
                </button>
                <button
                  type="button"
                  title={t("compose.auraAssistant")}
                  onClick={() => setAuraChatOpen(true)}
                >
                  <Icon name="sparkles" size={18} />
                </button>
              </div>
              <button className="send-button" type="submit">
                {t("compose.send")} <Icon name="send" size={15} />
              </button>
            </div>
          </form>
        </div>
      )}
      {toast && (
        <div className="toast">
          <Icon name="check" size={16} />
          {toast}
        </div>
      )}
    </main>
  );
}


function getTriageSourceLabel(
  t: ReturnType<typeof useI18n>["t"],
  triageTag?: string | null,
  triageReason?: string | null,
): string {
  if (
    triageReason &&
    (triageReason.startsWith("Règle locale") || triageReason.startsWith("Local rule"))
  ) {
    return t("app.diagnostic.localRule");
  }
  if (triageTag) {
    return "auradecision-v3";
  }
  return t("app.aura.pending");
}

function TriageDiagnosticCard({
  email,
  dateFormat,
}: {
  email?: Email;
  dateFormat: AuraDateFormat;
}) {
  const { t } = useI18n();
  const sourceLabel = getTriageSourceLabel(t, email?.triageTag, email?.triageReason);
  const categoryLabel = email?.tag || t("app.diagnostic.unclassified");
  const urgency = email?.deadline ? computeDeadlineUrgency(email.deadline) : null;

  return (
    <div className="triage-diagnostic" role="region" aria-label={t("app.diagnostic.ariaLabel")}>
      <div className="triage-diagnostic-head">
        <span>{t("app.diagnostic.title")}</span>
        <b>{sourceLabel}</b>
      </div>
      <dl className="triage-diagnostic-grid">
        <div>
          <dt>{t("app.diagnostic.category")}</dt>
          <dd>{categoryLabel}</dd>
        </div>
        <div>
          <dt>{t("app.diagnostic.deadline")}</dt>
          <dd>
            {email?.deadline ? (
              <>
                {formatAuraDate(email.deadline, dateFormat)}
                {urgency ? ` · ${urgency.label}` : ""}
              </>
            ) : (
              t("app.diagnostic.none")
            )}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function PaginationBar({
  currentPage,
  totalPages,
  totalCount,
  pageSize,
  canLoadOlder,
  isLoadingOlder,
  onPageChange,
  onLoadOlder,
}: {
  currentPage: number;
  totalPages: number;
  totalCount: number;
  pageSize: number;
  canLoadOlder: boolean;
  isLoadingOlder: boolean;
  onPageChange: (page: number) => void;
  onLoadOlder: () => void;
}) {
  const { t } = useI18n();
  if (totalCount === 0 && !canLoadOlder) return null;
  const start = totalCount === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const end = Math.min(currentPage * pageSize, totalCount);
  const showLoadOlder = canLoadOlder && currentPage >= totalPages;

  return (
    <div className="pagination-bar" role="navigation" aria-label={t("app.pagination.ariaLabel")}>
      <div className="pagination-controls">
        <button
          type="button"
          className="pagination-btn"
          aria-label={t("app.pagination.prevAria")}
          title={t("app.pagination.prevAria")}
          disabled={currentPage <= 1}
          onClick={() => onPageChange(Math.max(1, currentPage - 1))}
        >
          <Icon name="arrowLeft" size={12} />
          {t("app.pagination.prevShort")}
        </button>
        <span
          className="pagination-info"
          title={t("app.pagination.infoTitle", {
            page: currentPage,
            totalPages,
            start,
            end,
            total: totalCount,
          })}
        >
          {t("app.pagination.infoText", {
            page: currentPage,
            totalPages,
            start,
            end,
            total: totalCount,
          })}
        </span>
        <button
          type="button"
          className="pagination-btn"
          aria-label={t("app.pagination.nextAria")}
          title={t("app.pagination.nextAria")}
          disabled={currentPage >= totalPages}
          onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
        >
          {t("app.pagination.nextShort")}
          <Icon name="chevronRight" size={12} />
        </button>
      </div>
      {showLoadOlder && (
        <button
          type="button"
          className="pagination-load-older"
          disabled={isLoadingOlder}
          onClick={onLoadOlder}
        >
          <Icon name="refresh" size={12} className={isLoadingOlder ? "spin-sync" : ""} />
          {isLoadingOlder ? t("app.pagination.loadingHistory") : t("app.pagination.loadOlder")}
        </button>
      )}
    </div>
  );
}


function buildFallbackSummaryText(email: Email, t: ReturnType<typeof useI18n>["t"]): string {
  const source = cleanDisplayText(email.body || email.preview || "");
  if (!source) {
    return t("app.aura.fallbackSummary", { sender: email.sender, subject: email.subject });
  }
  return source.length > 220 ? `${source.slice(0, 220)}…` : source;
}

const EmailAiSummaryBox = memo(function EmailAiSummaryBox({ email }: { email: Email }) {
  const { t } = useI18n();
  const [summaryData, setSummaryData] = useState<ThreadSummaryData | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const isDemo =
      typeof window !== "undefined" &&
      new URLSearchParams(window.location.search).get("demo") === "1";
    const demoSummary = isDemo ? DEMO_SUMMARIES[email.id] : undefined;
    if (demoSummary) {
      setSummaryData(demoSummary);
      setLoading(false);
      return;
    }

    setLoading(true);
    setSummaryData(null);

    const content = (email.body || email.preview || "").trim();
    if (!content) {
      setLoading(false);
      return;
    }

    void invoke<ThreadSummaryData>("ai_summarize_thread", {
      subject: email.subject,
      sender: email.sender,
      content: content.slice(0, 4000),
    })
      .then((res) => {
        if (!cancelled && res?.summary) {
          setSummaryData(res);
        }
      })
      .catch(() => {
        // Repli silencieux sur l'aperçu local nettoyé
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [email.id, email.subject, email.sender, email.body, email.preview]);

  const fallbackText = useMemo(() => buildFallbackSummaryText(email, t), [email, t]);
  const displaySummary = summaryData?.summary?.trim() || fallbackText;
  const badgeLabel = summaryData?.sentiment || email.tag;

  return (
    <aside className="aura-quick-summary-box" aria-label={t("app.aura.quickSummary")}>
      <div className="aura-quick-summary-head">
        <span className="aura-quick-summary-title">
          <Icon name="sparkles" size={14} />
          {t("app.aura.quickSummary")}
        </span>
        <span className="aura-quick-summary-badge">
          {loading ? t("app.aura.analyzing") : badgeLabel}
        </span>
      </div>
      <p className="aura-quick-summary-text">{displaySummary}</p>
      {summaryData && summaryData.keyPoints && summaryData.keyPoints.length > 0 && (
        <ul className="aura-quick-summary-points">
          {summaryData.keyPoints.slice(0, 3).map((point, idx) => (
            <li key={idx}>{point}</li>
          ))}
        </ul>
      )}
    </aside>
  );
});

const ALLOWED_IMAGE_SENDERS_KEY = "auramail-allowed-image-senders";

function readAllowedImageSenders(): string[] {
  try {
    const raw = localStorage.getItem(ALLOWED_IMAGE_SENDERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s): s is string => typeof s === "string") : [];
  } catch {
    return [];
  }
}

function isSenderImagesAllowed(senderKey: string): boolean {
  if (!senderKey) return false;
  return readAllowedImageSenders().includes(senderKey);
}

function allowSenderImagesForever(senderKey: string): void {
  if (!senderKey) return;
  const current = readAllowedImageSenders();
  if (!current.includes(senderKey)) {
    try {
      localStorage.setItem(ALLOWED_IMAGE_SENDERS_KEY, JSON.stringify([...current, senderKey]));
    } catch {
      // ignore storage quota errors
    }
  }
}

function buildSandboxedEmailSrcDoc(rawHtml: string, allowRemoteImages: boolean): string {
  const sanitized = sanitizeEmailHtml(rawHtml, allowRemoteImages).replace(
    /@media\s*\(\s*prefers-color-scheme\s*:\s*dark\s*\)/gi,
    "@media (prefers-color-scheme: __disabled_dark__)",
  );
  const imgCsp = allowRemoteImages ? "https: http: data: cid: blob:" : "data: cid: blob:";
  return `<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<meta name="color-scheme" content="light" />
<meta name="supported-color-schemes" content="light" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${imgCsp}; style-src 'unsafe-inline' https: http:; font-src data: https: http:;" />
<base target="_blank" />
<style>
  :root { color-scheme: light; supported-color-schemes: light; }
  html, body { width: 100%; max-width: 100%; height: auto !important; min-height: 0 !important; box-sizing: border-box; background-color: #ffffff; }
  *, *::before, *::after { box-sizing: border-box; }
  body {
    margin: 0 !important;
    padding: 14px 16px !important;
    font-family: 'DM Sans', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
    font-size: 13.5px;
    line-height: 1.6;
    color: #211e24;
    background-color: #ffffff;
    overflow-wrap: break-word;
    user-select: text;
    -webkit-user-select: text;
  }
  img, table, div { max-width: 100% !important; height: auto !important; }
  pre, code { white-space: pre-wrap; word-break: break-word; }
  a { color: #6f5fce; }
</style>
</head>
<body><div id="auramail-email-root" style="display: flow-root;">${sanitized}</div></body>
</html>`;
}

const EmailBodyRenderer = memo(function EmailBodyRenderer({ email }: { email: Email }) {
  const { t } = useI18n();
  const hasExplicitHtml = Boolean(email.bodyHtml && email.bodyHtml.trim().length > 0);
  const plainHasHtmlTags = Boolean(
    email.body &&
      /<\/?(?:html|body|div|p|table|span|br|tr|td|th|thead|tbody|font|style|center|img|a\s+href)[^>]*>/i.test(
        email.body,
      ),
  );
  const isHtml = hasExplicitHtml || plainHasHtmlTags;
  const rawHtml = hasExplicitHtml
    ? email.bodyHtml!.trim()
    : plainHasHtmlTags
      ? (email.body || "").trim()
      : "";

  const senderKey = (email.emailAddress || email.sender || "").trim().toLowerCase();
  const [viewMode, setViewMode] = useState<"html" | "text">(() => (isHtml ? "html" : "text"));
  useEffect(() => {
    if (isHtml) {
      setViewMode("html");
    }
  }, [isHtml]);
  const [imagesAllowed, setImagesAllowed] = useState<boolean>(() =>
    isSenderImagesAllowed(senderKey),
  );
  const [frameHeight, setFrameHeight] = useState(260);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const observerRef = useRef<ResizeObserver | null>(null);

  const hasRemoteImages = useMemo(
    () => (rawHtml ? hasRemoteImagesInHtml(rawHtml) : false),
    [rawHtml],
  );
  const srcDoc = useMemo(
    () => (rawHtml ? buildSandboxedEmailSrcDoc(rawHtml, imagesAllowed) : ""),
    [rawHtml, imagesAllowed],
  );

  const measureIframeHeight = useCallback(() => {
    try {
      const iframe = iframeRef.current;
      const doc = iframe?.contentDocument;
      if (!doc) return;
      const root = doc.getElementById("auramail-email-root");
      const measured = root
        ? Math.ceil(root.getBoundingClientRect().height) + 32
        : (doc.body?.scrollHeight ?? 0) + 18;
      if (measured > 40) {
        const nextHeight = Math.min(Math.max(160, measured), 16000);
        setFrameHeight((prev) => (Math.abs(prev - nextHeight) > 2 ? nextHeight : prev));
      }
    } catch {
      // Ignorer toute restriction cross-origin éventuelle
    }
  }, []);

  const attachObservers = useCallback(() => {
    measureIframeHeight();
    const iframe = iframeRef.current;
    const doc = iframe?.contentDocument;
    if (!doc) return;
    observerRef.current?.disconnect();
    const ro = new ResizeObserver(() => measureIframeHeight());
    const target = doc.getElementById("auramail-email-root") || doc.body;
    if (target) ro.observe(target);
    observerRef.current = ro;
    doc.querySelectorAll("img").forEach((img) => {
      img.addEventListener("load", measureIframeHeight, { once: true });
    });
  }, [measureIframeHeight]);

  useEffect(() => {
    setFrameHeight(260);
  }, [srcDoc]);

  useEffect(() => {
    return () => {
      observerRef.current?.disconnect();
      observerRef.current = null;
    };
  }, []);

  const plainText =
    cleanDisplayText(email.body || "", { preserveNewlines: true }) ||
    cleanDisplayText(email.preview || "", { preserveNewlines: true });

  return (
    <>
      {isHtml && (
        <div className="email-view-toolbar">
          <div className="email-view-switch" role="group" aria-label={t("app.body.displayModeAria")}>
            <button
              type="button"
              className={viewMode === "html" ? "active" : ""}
              onClick={() => setViewMode("html")}
            >
              {t("app.body.htmlView")}
            </button>
            <button
              type="button"
              className={viewMode === "text" ? "active" : ""}
              onClick={() => setViewMode("text")}
            >
              {t("app.body.plainView")}
            </button>
          </div>
        </div>
      )}
      {isHtml && viewMode === "html" && hasRemoteImages && !imagesAllowed && (
        <div className="remote-images-banner" role="region" aria-label={t("app.body.remoteImagesAria")}>
          <span>
            <Icon name="alertTriangle" size={14} />
            {t("app.body.remoteImagesBanner")}
          </span>
          <div className="remote-images-banner-actions">
            <button type="button" onClick={() => setImagesAllowed(true)}>
              {t("app.body.showImages")}
            </button>
            {senderKey && (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  allowSenderImagesForever(senderKey);
                  setImagesAllowed(true);
                }}
              >
                {t("app.body.alwaysForSender")}
              </button>
            )}
          </div>
        </div>
      )}
      {isHtml && viewMode === "html" && srcDoc ? (
        <div className="email-html-frame-wrap">
          <iframe
            ref={iframeRef}
            className="email-html-iframe"
            title={t("app.body.iframeTitle", { subject: email.subject })}
            sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
            srcDoc={srcDoc}
            style={{ height: `${frameHeight}px` }}
            onLoad={attachObservers}
          />
        </div>
      ) : (
        <div className="email-plain-body">
          {plainText || t("app.body.noPlainText")}
        </div>
      )}
    </>
  );
});

function InboxBento({
  section,
  emails,
  tags,
  dateFormat,
  totalCount,
  currentPage,
  totalPages,
  pageSize,
  canLoadOlder,
  isSyncing,
  isLoadingOlder,
  hasAccount,
  starredIds,
  confirmEmptyTrash,
  onSetConfirmEmptyTrash,
  onEmptyTrash,
  onRefresh,
  onPageChange,
  onLoadOlder,
  onOpen,
  onToggleStar,
  onToggleLayout,
  onConnectAccount,
  onContextMenu,
}: {
  section: string;
  emails: Email[];
  tags: UserTagItem[];
  dateFormat: AuraDateFormat;
  totalCount: number;
  currentPage: number;
  totalPages: number;
  pageSize: number;
  canLoadOlder: boolean;
  isSyncing: boolean;
  isLoadingOlder: boolean;
  hasAccount: boolean;
  starredIds: number[];
  confirmEmptyTrash: boolean;
  onSetConfirmEmptyTrash: (val: boolean) => void;
  onEmptyTrash: () => void;
  onRefresh: () => void;
  onPageChange: (page: number) => void;
  onLoadOlder: () => void;
  onOpen: (id: number) => void;
  onToggleStar: (email: Email) => void;
  onToggleLayout: () => void;
  onConnectAccount: () => void;
  onContextMenu?: (event: React.MouseEvent, email: Email) => void;
}) {
  const { t } = useI18n();
  const start = totalCount === 0 ? 0 : (currentPage - 1) * pageSize + 1;
  const end = Math.min(currentPage * pageSize, totalCount);
  const displaySection = getSectionLabel(section, t);
  return (
    <section className="inbox-bento-view">
      <header className="inbox-bento-header">
        <div>
          <span className="section-kicker">
            <Icon name="inbox" size={13} />
            {displaySection}
          </span>
          <h1>{displaySection}</h1>
          <p>
            {totalCount > 0
              ? t("app.bento.pageSummary", {
                  page: currentPage,
                  totalPages,
                  start,
                  end,
                  total: totalCount,
                  unread: emails.filter((email) => email.unread).length,
                })
              : t("app.mail.zeroMessages")}
          </p>
        </div>
        <div className="inbox-bento-header-actions">
          {section === "Corbeille" && totalCount > 0 && (
            confirmEmptyTrash ? (
              <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                <button
                  type="button"
                  className="aura-btn-danger"
                  style={{ padding: "6px 10px", fontSize: 10 }}
                  onClick={onEmptyTrash}
                >
                  {t("app.mail.confirmEmptyTrash")}
                </button>
                <button
                  type="button"
                  className="aura-btn-secondary"
                  style={{ padding: "6px 8px", fontSize: 10 }}
                  onClick={() => onSetConfirmEmptyTrash(false)}
                >
                  {t("app.common.cancel")}
                </button>
              </div>
            ) : (
              <button
                type="button"
                className="filter-button"
                style={{ color: "#cf3636", borderColor: "#f3c7c7" }}
                onClick={() => onSetConfirmEmptyTrash(true)}
              >
                <Icon name="trash" size={13} /> {t("app.mail.emptyTrash")}
              </button>
            )
          )}
          <button
            type="button"
            className="filter-button"
            disabled={isSyncing}
            onClick={onRefresh}
          >
            <Icon name="refresh" size={13} className={isSyncing ? "spin-sync" : ""} />
            {t("app.common.refresh")}
          </button>
          <button
            type="button"
            className="layout-mode-badge"
            onClick={onToggleLayout}
            title={t("app.bento.backToListTitle")}
          >
            <i />
            {t("app.bento.viewLabel")}
            <small>{t("app.bento.clickToList")}</small>
          </button>
        </div>
      </header>
      {emails.length === 0 ? (
        <div className="empty-search" style={{ margin: "60px auto" }}>
          <Icon name={hasAccount ? "inbox" : "mail"} size={28} />
          <strong>
            {hasAccount
              ? t("mail.emptySectionTitle", { section: displaySection })
              : t("mail.emptyNoAccountTitle")}
          </strong>
          <span>
            {hasAccount ? t("mail.emptySectionDesc") : t("mail.emptyNoAccountDesc")}
          </span>
          {!hasAccount && (
            <button
              type="button"
              className="aura-btn-primary"
              style={{ marginTop: 10 }}
              onClick={onConnectAccount}
            >
              {t("mail.connectMailboxBtn")}
            </button>
          )}
        </div>
      ) : (
        <div className="inbox-bento-grid">
          {emails.map((email, index) => {
            const isStarred = starredIds.includes(email.id) || email.starred;
            const tagColor = resolveEmailTagColor(email, tags);
            return (
              <article
                key={email.id}
                role="button"
                tabIndex={0}
                className={`inbox-bento-card inbox-bento-card-${(index % 6) + 1} ${email.unread ? "unread" : ""}`}
                onClick={() => onOpen(email.id)}
                onContextMenu={(e) => onContextMenu?.(e, email)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onOpen(email.id);
                  }
                }}
              >
                <div className="bento-mail-top">
                  <Avatar initials={email.initials} color={email.color} brand={email.brand} />
                  <span>
                    <b>{email.sender}</b>
                    <small>{formatThreadTime(email.rawTime || email.time, dateFormat)}</small>
                  </span>
                  <Icon name="arrowLeft" size={16} />
                </div>
                <div className="bento-mail-content">
                  <span
                    className={`message-tag ${tagColor ? "has-tag-color" : ""}`}
                    style={tagColorStyle(tagColor)}
                  >
                    {email.tag}
                  </span>
                  {email.unread && <i className="unread-dot" />}
                  <h2>{email.subject}</h2>
                  <p>{email.preview}</p>
                </div>
                <footer>
                  {email.deadline ? (
                    <span className="deadline-tag">
                      <Icon name="calendar" size={10} />
                      {formatAuraDate(email.deadline, dateFormat)}
                    </span>
                  ) : (
                    <span>{t("app.bento.openMessage")}</span>
                  )}
                  <button
                    type="button"
                    className={`star-button ${isStarred ? "is-starred" : ""}`}
                    aria-label={t("mail.favorite")}
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleStar(email);
                    }}
                  >
                    <Icon name="star" size={14} fill={isStarred ? "currentColor" : "none"} />
                  </button>
                </footer>
              </article>
            );
          })}
        </div>
      )}
      <div className="inbox-bento-pagination-wrap">
        <PaginationBar
          currentPage={currentPage}
          totalPages={totalPages}
          totalCount={totalCount}
          pageSize={pageSize}
          canLoadOlder={canLoadOlder}
          isLoadingOlder={isLoadingOlder}
          onPageChange={onPageChange}
          onLoadOlder={onLoadOlder}
        />
      </div>
    </section>
  );
}

function InboxMessageModal({
  email,
  tagColor,
  dateFormat,
  isStarred,
  recipientLabel,
  onClose,
  onToggleStar,
  onReply,
  onArchive,
  onTrash,
}: {
  email: Email;
  tagColor?: string | null;
  dateFormat: AuraDateFormat;
  isStarred: boolean;
  recipientLabel: string;
  onClose: () => void;
  onToggleStar: () => void;
  onReply: () => void;
  onArchive?: () => void;
  onTrash?: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="deadline-modal-backdrop" onMouseDown={onClose}>
      <article
        className="deadline-modal inbox-message-modal"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header>
          <div>
            <Avatar initials={email.initials} color={email.color} brand={email.brand} />
            <span>
              <small
                className={`message-tag ${tagColor ? "has-tag-color" : ""}`}
                style={tagColorStyle(tagColor)}
              >
                {email.tag}
              </small>
              <strong>{email.sender}</strong>
            </span>
          </div>
          <div>
            <button aria-label={t("reader.archive")} onClick={onArchive}>
              <Icon name="archive" size={17} />
            </button>
            <button aria-label={t("reader.delete")} onClick={onTrash}>
              <Icon name="trash" size={16} />
            </button>
            <button aria-label={t("app.common.close")} onClick={onClose}>
              <Icon name="close" size={18} />
            </button>
          </div>
        </header>
        <div className="deadline-modal-body">
          <div className="modal-mail-meta">
            <span>{email.unread ? t("app.mail.newMessage") : t("app.mail.message")}</span>
            <time>{formatThreadTime(email.rawTime || email.time, dateFormat)}</time>
          </div>
          <h1>{email.subject}</h1>
          <div className="modal-sender">
            <Avatar initials={email.initials} color={email.color} brand={email.brand} />
            <span>
              <b>{email.sender}</b>
              <small>
                {email.emailAddress ? `${email.emailAddress} · ` : ""}
                {t("reader.toRecipient", { recipient: recipientLabel })}
              </small>
            </span>
            <button
              type="button"
              aria-label={t("mail.favorite")}
              className={isStarred ? "is-starred" : ""}
              onClick={onToggleStar}
            >
              <Icon name="star" size={17} fill={isStarred ? "currentColor" : "none"} />
            </button>
          </div>
          <EmailAiSummaryBox key={`modal-sum-${email.id}`} email={email} />
          <div className="modal-message">
            <EmailBodyRenderer key={`modal-body-${email.id}`} email={email} />
          </div>
          {email.deadline && (
            <aside className="modal-ai-note">
              <Icon name="calendar" size={16} />
              <div>
                <b>{t("app.deadlines.modalDetectedByAura")}</b>
                <p>{email.deadlineDetail}</p>
              </div>
              <span>{formatAuraDate(email.deadline, dateFormat)}</span>
            </aside>
          )}
        </div>
        <footer>
          <button onClick={onReply}>
            <Icon name="reply" size={16} />
            {t("ctx.reply")}
          </button>
          <button onClick={onClose}>
            <Icon name="check" size={16} />
            {t("app.common.close")}
          </button>
        </footer>
      </article>
    </div>
  );
}


function DeadlineView({
  emails,
  dateFormat,
  hasAccount,
  onConnectAccount,
  onOpen,
  onOpenCalendar,
}: {
  emails: Email[];
  dateFormat: AuraDateFormat;
  hasAccount: boolean;
  onConnectAccount: () => void;
  onOpen: (id: number) => void;
  onOpenCalendar: () => void;
}) {
  const { t } = useI18n();
  const urgentCount = emails.filter((e) => {
    const status = computeDeadlineUrgency(e.deadline);
    return status ? status.diffDays === 0 || status.diffDays === 1 : e.urgency === "AUJOURD’HUI";
  }).length;
  return (
    <section className="deadlines-view">
      <header className="deadlines-header">
        <div>
          <span className="section-kicker">
            <Icon name="sparkles" size={13} />
            {t("app.deadlines.detectedByAura")}
          </span>
          <h1>{t("nav.deadlines")}</h1>
          <p>{t("app.deadlines.subtitle")}</p>
        </div>
        <div className="deadline-overview">
          <span>
            <b>{emails.length}</b>
            {emails.length > 1 ? t("app.deadlines.countPlural") : t("app.deadlines.countSingle")}
          </span>
          <span>
            <b>{urgentCount}</b>
            {urgentCount > 1 ? t("app.deadlines.urgentPlural") : t("app.deadlines.urgentSingle")}
          </span>
          <button onClick={onOpenCalendar}>
            <Icon name="calendar" size={15} />
            {t("nav.calendar")}
          </button>
        </div>
      </header>
      {!hasAccount ? (
        <div className="empty-search" style={{ margin: "60px auto" }}>
          <Icon name="mail" size={28} />
          <strong>{t("mail.emptyNoAccountTitle")}</strong>
          <span>{t("app.deadlines.emptyDesc")}</span>
          <button
            type="button"
            className="aura-btn-primary"
            style={{ marginTop: 10 }}
            onClick={onConnectAccount}
          >
            {t("mail.connectMailboxBtn")}
          </button>
        </div>
      ) : (
        <div className="bento-deadlines">
          {emails.map((email, index) => {
            const urgencyStatus = computeDeadlineUrgency(email.deadline);
            return (
              <button
                className={`deadline-card deadline-card-${index + 1}`}
                key={email.id}
                onClick={() => onOpen(email.id)}
              >
                <div className="deadline-card-top">
                  <span className={`urgency urgency-${urgencyStatus?.tone || "upcoming"}`}>
                    {urgencyStatus?.label || email.urgency}
                  </span>
                  <Icon name="arrowLeft" size={17} />
                </div>
              <div className="deadline-date">
                <Icon name="calendar" size={18} />
                <strong>{formatAuraDate(email.deadline, dateFormat)}</strong>
              </div>
              <div className="deadline-card-copy">
                <Avatar initials={email.initials} color={email.color} brand={email.brand} />
                <span>
                  <small>{email.sender}</small>
                  <h2>{email.subject}</h2>
                </span>
              </div>
              <p>{email.deadlineDetail}</p>
              <div className="deadline-ai-reason">
                <Icon name="sparkles" size={13} />
                <span>
                  <b>{t("app.deadlines.detectedInMsg")}</b>
                  <small>
                    {t("app.deadlines.confidence", {
                      score: index === 0 ? "96" : index === 1 ? "91" : "87",
                    })}
                  </small>
                </span>
              </div>
              </button>
            );
          })}
          <div className="deadline-calendar-card">
            <div>
              <span>{t("app.deadlines.thisWeek")}</span>
              <b>
                {emails.length > 1
                  ? t("app.deadlines.actionsPlural", { count: emails.length })
                  : t("app.deadlines.actionsSingle", { count: emails.length })}
              </b>
            </div>
            <div className="mini-week">
              {[
                [t("app.deadlines.mon"), ""],
                [t("app.deadlines.tue"), "dot"],
                [t("app.deadlines.wed"), ""],
                [t("app.deadlines.thu"), "dot"],
                [t("app.deadlines.fri"), "dot"],
              ].map(([day, dot], index) => (
                <span className={index === 1 ? "today" : ""} key={`${day}-${index}`}>
                  {day}
                  {dot && <i />}
                </span>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function DeadlineModal({
  email,
  dateFormat,
  recipientLabel,
  onClose,
  onReply,
  onArchive,
  onDismissDeadline,
  onTrash,
}: {
  email: Email;
  dateFormat: AuraDateFormat;
  recipientLabel: string;
  onClose: () => void;
  onReply: () => void;
  onArchive: (email: Email) => void;
  onDismissDeadline: (email: Email) => void;
  onTrash: (email: Email) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="deadline-modal-backdrop" onMouseDown={onClose}>
      <article className="deadline-modal" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <div>
            <span className="deadline-modal-mark">
              <Icon name="calendar" size={18} />
            </span>
            <span>
              <small>{t("app.deadlines.modalDetected")}</small>
              <strong>{formatAuraDate(email.deadline, dateFormat)}</strong>
            </span>
          </div>
          <div>
            <button
              type="button"
              className="deadline-action-warn"
              title={t("app.deadlines.notADeadline")}
              aria-label={t("app.deadlines.notADeadline")}
              onClick={() => onDismissDeadline(email)}
            >
              <Icon name="alertTriangle" size={16} />
            </button>
            <button
              type="button"
              title={t("reader.archive")}
              aria-label={t("reader.archive")}
              onClick={() => onArchive(email)}
            >
              <Icon name="archive" size={17} />
            </button>
            <button
              type="button"
              className="deadline-action-trash"
              title={t("reader.moveToTrash")}
              aria-label={t("reader.moveToTrash")}
              onClick={() => onTrash(email)}
            >
              <Icon name="trash" size={16} />
            </button>
            <button type="button" aria-label={t("app.deadlines.moreOptions")}>
              <Icon name="more" size={17} />
            </button>
            <button type="button" aria-label={t("app.common.close")} onClick={onClose}>
              <Icon name="close" size={18} />
            </button>
          </div>
        </header>
        <div className="deadline-modal-body">
          <span className="ai-chip">
            <Icon name="sparkles" size={13} />
            Aura · {computeDeadlineUrgency(email.deadline)?.label || email.urgency}
          </span>
          <h1>{email.subject}</h1>
          <div className="modal-sender">
            <Avatar initials={email.initials} color={email.color} brand={email.brand} />
            <span>
              <b>{email.sender}</b>
              <small>
                {email.emailAddress ? `${email.emailAddress} · ` : ""}
                {t("reader.toRecipient", { recipient: recipientLabel })} · {email.time}
              </small>
            </span>
            <button>
              <Icon name="star" size={17} />
            </button>
          </div>
          <EmailAiSummaryBox key={`deadline-sum-${email.id}`} email={email} />
          <div className="modal-message">
            <EmailBodyRenderer key={`deadline-body-${email.id}`} email={email} />
          </div>
          <aside className="modal-ai-note">
            <Icon name="sparkles" size={16} />
            <div>
              <b>{t("app.deadlines.whyAuraFlagged")}</b>
              <p>{email.deadlineDetail}</p>
            </div>
            <span>94%</span>
          </aside>
        </div>
        <footer>
          <button type="button" onClick={onReply}>
            <Icon name="reply" size={16} />
            {t("ctx.reply")}
          </button>
          <button type="button" onClick={() => onArchive(email)}>
            <Icon name="check" size={16} />
            {t("app.deadlines.markDone")}
          </button>
        </footer>
      </article>
    </div>
  );
}


function Dashboard({
  unreadCount,
  totalCount,
  deadlineCount,
  accountName,
  hasAccount,
  onConnectAccount,
  onOpenInbox,
  onOpenDeadlines,
  onStartRecap,
}: {
  unreadCount: number;
  totalCount: number;
  deadlineCount: number;
  accountName?: string;
  hasAccount: boolean;
  onConnectAccount: () => void;
  onOpenInbox: () => void;
  onOpenDeadlines: () => void;
  onStartRecap: () => void;
}) {
  const { t } = useI18n();
  return (
    <section className="dashboard">
      <div className="dashboard-inner">
        <div className="dashboard-brand">
          <img src={auraMailLight} alt="AuraMail" />
          <span>
            <b>
              AuraMail <span className="beta-badge">Beta</span>
            </b>
            <small>{t("app.dashboard.tagline")}</small>
          </span>
        </div>

        <div className="dashboard-message">
          <span className="dashboard-orbit" aria-hidden="true">
            <i />
            <img src={auraMailDark} alt="" />
          </span>
          <p>{accountName ? t("dashboard.welcome", { name: accountName }) : t("dashboard.welcomeFallback")},</p>
          {hasAccount ? (
            <h1>
              {t("app.dashboard.unreadPrefix")}
              <strong>{t("app.dashboard.unreadStrong", { count: unreadCount })}</strong>
              {t("app.dashboard.unreadSuffix", { total: totalCount })}
            </h1>
          ) : (
            <h1>
              {t("app.dashboard.connectPrefix")}
              <strong>{t("app.dashboard.connectStrong")}</strong>
            </h1>
          )}
          <div className="dashboard-actions">
            {hasAccount ? (
              <>
                <button className="recap-button" onClick={onStartRecap}>
                  <Icon name="sparkles" size={15} />
                  {t("dashboard.startRecap")}
                </button>
                <button className="inbox-link" onClick={onOpenInbox}>
                  {t("dashboard.openInbox")}
                  <Icon name="arrowLeft" size={15} />
                </button>
              </>
            ) : (
              <button className="recap-button" onClick={onConnectAccount}>
                <Icon name="mail" size={15} />
                {t("mail.connectMailboxBtn")}
              </button>
            )}
          </div>
        </div>

        <div className="deadline-summary">
          <span className="deadline-icon">
            <Icon name="calendar" size={20} />
          </span>
          <div>
            <span>{t("app.dashboard.analyzed")}</span>
            <p>
              {t("app.dashboard.deadlineSummaryPrefix")}
              <strong>{t("app.dashboard.deadlineSummaryStrong", { count: deadlineCount })}</strong>
            </p>
          </div>
          <button onClick={onOpenDeadlines}>
            {t("dashboard.openDeadlines")}
            <Icon name="arrowLeft" size={15} />
          </button>
        </div>

        <div className="dashboard-status">
          <span>
            <i />
            {hasAccount ? t("app.dashboard.syncedSqlite") : t("app.dashboard.waitingManual")}
          </span>
          <span>{t("app.dashboard.inboxCount", { count: totalCount })}</span>
        </div>
      </div>
    </section>
  );
}

