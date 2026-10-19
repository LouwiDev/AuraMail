import React, { useState, useEffect } from "react";
import { Bell, Maximize2, Minimize2, Minus, Search, Sparkles, X } from "lucide-react";
import { ZenSidebar } from "./components/layout/ZenSidebar";
import { MailList } from "./components/mail/MailList";
import { MailReader } from "./components/mail/MailReader";
import { SettingsModal } from "./components/ai/SettingsModal";
import { CommandPalette } from "./components/layout/CommandPalette";
import { AccountModal } from "./components/mail/AccountModal";
import { ComposeModal } from "./components/mail/ComposeModal";
import { OnboardingWizard } from "./components/onboarding/OnboardingWizard";
import {
  Email,
  Workspace,
  AISettings,
  LearnedRule,
  AITriage,
  AccountItem,
  FolderItem,
  NewMailPayload,
  EmailTag,
} from "./types";
import { listen } from "@tauri-apps/api/event";
import { analyzeSequentially, getRecentEmailIds } from "./utils/triage";
import { matchesAiView, shouldAutoApplyTriage } from "./utils/views";
import { filterEmailsByTag, parseTagFolderPath, tagFolderPath } from "./utils/tagFolders";
import { AppPreferences, readPreferences, writePreferences } from "./utils/preferences";
import { getTranslations } from "./utils/translations";

const DEFAULT_WORKSPACES: Workspace[] = [
  { id: "default", name: "Général", icon: "user", color: "#6366f1", unreadCount: 0 },
];

const AI_KEY_MASK = "••••••••";
const CLOUD_TRIAGE_CONSENTS_KEY = "auramail_cloud_triage_consents";

function currentFolderIsSent(folder: string): boolean {
  const normalized = folder.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase();
  return ["sent", "envoyes", "messages envoyes", "sent mail", "sent items"].includes(normalized);
}

function cloudTriageConsentId(settings: AISettings): string {
  const endpoint = settings.baseUrl?.trim().replace(/\/+$/, "").toLowerCase() || "default";
  return `${settings.providerType}:${endpoint}`;
}

function hasCloudTriageConsent(settings: AISettings): boolean {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(CLOUD_TRIAGE_CONSENTS_KEY) || "[]");
    return Array.isArray(value) && value.includes(cloudTriageConsentId(settings));
  } catch {
    return false;
  }
}

function rememberCloudTriageConsent(settings: AISettings): void {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(CLOUD_TRIAGE_CONSENTS_KEY) || "[]");
    const consents = Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
    const id = cloudTriageConsentId(settings);
    if (!consents.includes(id)) {
      localStorage.setItem(CLOUD_TRIAGE_CONSENTS_KEY, JSON.stringify([...consents, id]));
    }
  } catch {
    // This confirmation still authorizes the current run if browser storage is unavailable.
  }
}

export const App: React.FC = () => {
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [isWindowMaximized, setIsWindowMaximized] = useState(false);

  useEffect(() => {
    if (!window.__TAURI_INTERNALS__) return;

    let isDisposed = false;
    let unlistenResize: (() => void) | undefined;
    void import("@tauri-apps/api/window")
      .then(async ({ getCurrentWindow }) => {
        const currentWindow = getCurrentWindow();
        const syncMaximizedState = async () => {
          const maximized = await currentWindow.isMaximized();
          if (!isDisposed) setIsWindowMaximized(maximized);
        };
        await syncMaximizedState();
        unlistenResize = await currentWindow.onResized(() => {
          void syncMaximizedState().catch((error) => console.error("Impossible de lire l’état de la fenêtre :", error));
        });
        if (isDisposed) unlistenResize();
      })
      .catch((error) => console.error("Impossible d’initialiser les contrôles de fenêtre :", error));

    return () => {
      isDisposed = true;
      unlistenResize?.();
    };
  }, []);

  const runWindowCommand = (command: "close" | "minimize" | "toggleMaximize") => {
    if (!window.__TAURI_INTERNALS__) return;
    void import("@tauri-apps/api/window")
      .then(async ({ getCurrentWindow }) => {
        const currentWindow = getCurrentWindow();
        if (command === "close") return currentWindow.close();
        if (command === "minimize") return currentWindow.minimize();
        await currentWindow.toggleMaximize();
        setIsWindowMaximized(await currentWindow.isMaximized());
      })
      .catch((error) => console.error(`La commande de fenêtre « ${command} » a échoué :`, error));
  };

  const startWindowDrag = (event: React.MouseEvent<HTMLElement>) => {
    if (event.button !== 0 || !window.__TAURI_INTERNALS__) return;
    const target = event.target;
    if (!(target instanceof HTMLElement) || target.closest("button, input, textarea, select, a")) return;
    void import("@tauri-apps/api/window")
      .then(({ getCurrentWindow }) => getCurrentWindow().startDragging())
      .catch((error) => console.error("Impossible de déplacer la fenêtre :", error));
  };
  useEffect(() => {
    const compactLayout = window.matchMedia("(max-width: 760px)");
    const syncSidebarWithViewport = () => setIsSidebarCollapsed(compactLayout.matches);
    syncSidebarWithViewport();
    compactLayout.addEventListener("change", syncSidebarWithViewport);
    return () => compactLayout.removeEventListener("change", syncSidebarWithViewport);
  }, []);
  const [workspaces, setWorkspaces] = useState<Workspace[]>(DEFAULT_WORKSPACES);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState("default");
  const [preferences, setPreferences] = useState<AppPreferences>(() => readPreferences());
  const t = getTranslations(preferences.language);
  const [activeFolder, setActiveFolder] = useState("inbox");
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [activeAccountId, setActiveAccountId] = useState<string | null>(null);
  const folderLoadRequestRef = React.useRef(0);
  const [accountFolders, setAccountFolders] = useState<FolderItem[]>([]);
  const [emails, setEmails] = useState<Email[]>([]);
  const [emailTags, setEmailTags] = useState<EmailTag[]>([]);
  const [inboxUnreadCount, setInboxUnreadCount] = useState(0);
  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(null);
  const [isTriaging, setIsTriaging] = useState(false);
  const [pendingTriage, setPendingTriage] = useState<Record<string, AITriage>>({});
  const [triageProgress, setTriageProgress] = useState<{ done: number; total: number; successTarget?: number } | null>(null);
  const cancelTriageRef = React.useRef(false);
  const retryTriageIdsRef = React.useRef<string[]>([]);
  const retryTriageSuccessLimitRef = React.useRef<number | undefined>(undefined);
  const triageUpdateQueueRef = React.useRef(new Map<string, Promise<void>>());
  const triageUpdateErrorsRef = React.useRef(new Set<string>());
  const [triageError, setTriageError] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"byok" | "learning" | "theme" | "plugins">("byok");
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isAccountModalOpen, setIsAccountModalOpen] = useState(false);
  const [isComposeOpen, setIsComposeOpen] = useState(false);
  const [isOnboardingOpen, setIsOnboardingOpen] = useState(() => {
    return localStorage.getItem("auramail_onboarded") !== "true";
  });
  const [learnedRules, setLearnedRules] = useState<LearnedRule[]>([]);
  const [toastMessage, setToastMessage] = useState<string | null>(null);

  useEffect(() => {
    if (toastMessage) {
      const timer = setTimeout(() => setToastMessage(null), 3500);
      return () => clearTimeout(timer);
    }
  }, [toastMessage]);

  const [aiSettings, setAiSettings] = useState<AISettings>({
    providerType: "ollama",
    baseUrl: "http://127.0.0.1:11434",
    apiKey: "",
    model: "llama3.2",
    autoTriage: false,
  });

  const loadAccountsAndData = async (requestedFolder = activeFolder) => {
    if (window.__TAURI_INTERNALS__) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const availableTags = await invoke<EmailTag[]>("list_email_tags").catch(() => []);
        setEmailTags(availableTags);
        const loadedAccounts = await invoke<AccountItem[]>("get_accounts");
        setAccounts(loadedAccounts);
        const nextAccountId = activeAccountId && loadedAccounts.some((account) => account.id === activeAccountId)
          ? activeAccountId
          : loadedAccounts[0]?.id ?? null;
        setActiveAccountId(nextAccountId);

        if (nextAccountId) {
          await loadFolderEmails(nextAccountId, requestedFolder);
          await loadAccountFolders(nextAccountId);
        } else {
          setEmails([]);
          setSelectedEmailId(null);
          setAccountFolders([]);
        }

        const rules = await invoke<LearnedRule[]>("get_learned_rules", {
          workspaceId: activeWorkspaceId,
        });
        setLearnedRules(rules);
        const storedSettings = await invoke<Partial<AISettings>>("get_ai_settings").catch(
          () => ({} as Partial<AISettings>),
        );
        const providerType = storedSettings.providerType || "ollama";
        const savedKey = await invoke<string>("get_ai_api_key", { providerType }).catch(() => "");
        setAiSettings((previous) => ({
          ...previous,
          ...storedSettings,
          providerType,
          apiKey: savedKey ? AI_KEY_MASK : "",
          autoTriage: false,
        }));
        const savedProposals = await invoke<[string, any][]>("get_pending_email_triage").catch(() => []);
        setPendingTriage(Object.fromEntries(savedProposals.map(([id, result]) => [id, mapTriageResult(result)])));

        const loadedWorkspaces = await invoke<Workspace[]>("get_workspaces").catch(() => []);
        if (loadedWorkspaces && loadedWorkspaces.length > 0) setWorkspaces(loadedWorkspaces);
      } catch (err) {
        console.warn("Échec chargement SQLite initial :", err);
      }
    }
  };

  const loadAccountFolders = async (accountId: string) => {
    if (window.__TAURI_INTERNALS__) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const folders = await invoke<FolderItem[]>("get_account_folders", { accountId });
        setAccountFolders(folders);
      } catch (err) {
        console.warn("Échec chargement dossiers de compte :", err);
        setAccountFolders([]);
      }
    }
  };

  const loadFolderEmails = async (accId: string, folder: string) => {
    if (window.__TAURI_INTERNALS__) {
      const requestId = ++folderLoadRequestRef.current;
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const requestedFolder = folder;
        const isAiView = ["ai_urgent", "ai_action", "ai_review"].includes(requestedFolder);
        const emailsFolder = isAiView ? "ai_review" : requestedFolder;
        const loadedEmails = await invoke<any[]>("get_emails", { accountId: accId, folder: emailsFolder });
        if (requestId !== folderLoadRequestRef.current) return;
        const mapped: Email[] = loadedEmails.map((mail) => ({
          id: mail.id,
          accountId: mail.account_id,
          folder: mail.folder,
          workspaceId: mail.workspace_id || undefined,
          fromName: mail.from_name || mail.from_address,
          fromAddress: mail.from_address,
          subject: mail.subject || "(Sans objet)",
          date: mail.date,
          snippet: mail.snippet || "",
          bodyPlain: mail.body_plain || mail.snippet || "",
          bodyHtml: mail.body_html || undefined,
          isRead: mail.is_read,
          isStarred: mail.is_starred,
          hasAttachments: mail.has_attachments,
          tags: mail.tags || [],
          triage: mail.ai_category || mail.ai_summary
            ? {
                category: mail.ai_category,
                categoryConfidence: mail.ai_category_confidence === "needs_review" ? "needs_review" : "reliable",
                priorityScore: mail.ai_priority,
                priorityConfidence: mail.ai_priority_confidence === "needs_review" ? "needs_review" : "reliable",
                summary: mail.ai_summary || "",
                reasoning: mail.ai_reasoning || "",
                evidence: mail.ai_evidence || [],
                suggestedQuickReplies: [],
                assignedWorkspaceId: mail.workspace_id || undefined,
                workspaceConfidence: mail.ai_workspace_confidence === "needs_review" ? "needs_review" : "reliable",
              }
            : undefined,
        }));
        const tagId = parseTagFolderPath(requestedFolder);
        const visibleEmails = tagId !== null
          ? filterEmailsByTag(mapped, tagId)
          : isAiView
            ? mapped.filter((mail) => matchesAiView(mail, requestedFolder as "ai_urgent" | "ai_action" | "ai_review"))
            : mapped;
        setEmails(visibleEmails);
        if (folder.toLowerCase() === "inbox") {
          setInboxUnreadCount(mapped.filter((mail) => !mail.isRead).length);
        }
        setSelectedEmailId((current) => {
          if (visibleEmails.length === 0) return null;
          return visibleEmails.some((mail) => mail.id === current) ? current : visibleEmails[0].id;
        });
      } catch (err) {
        console.warn("Erreur chargement emails :", err);
      }
    }
  };

  useEffect(() => {
    void loadAccountsAndData(activeFolder);
  }, []);

  useEffect(() => {
    if (activeAccountId) {
      loadFolderEmails(activeAccountId, activeFolder);
    }
  }, [activeAccountId, activeFolder]);

  useEffect(() => {
    if (activeAccountId) loadAccountFolders(activeAccountId);
    else setAccountFolders([]);
  }, [activeAccountId]);

  useEffect(() => {
    let isMounted = true;
    let unlistenFn: (() => void) | undefined;

    if (typeof window !== "undefined" && window.__TAURI_INTERNALS__) {
      listen<NewMailPayload>("auramail://new-mail", (event) => {
        const payload = event.payload;
        if (activeAccountId && payload.account_id === activeAccountId) {
          if (payload.folder.trim().toLowerCase() === activeFolder.trim().toLowerCase()) {
            loadFolderEmails(activeAccountId, activeFolder);
          }
          loadAccountFolders(activeAccountId);
        }
      })
        .then((fn) => {
          if (!isMounted) fn();
          else unlistenFn = fn;
        })
        .catch((err) => {
          console.warn("Échec d'enregistrement du listener auramail://new-mail :", err);
        });
    }

    return () => {
      isMounted = false;
      if (unlistenFn) unlistenFn();
    };
  }, [activeAccountId, activeFolder]);

  const handleSyncFolder = async () => {
    if (!activeAccountId) return;
    const currentAcc = accounts.find((account) => account.id === activeAccountId);
    if (!currentAcc) return;

    setIsSyncing(true);
    setSyncError(null);
    try {
      if (window.__TAURI_INTERNALS__) {
        const { invoke } = await import("@tauri-apps/api/core");
        const password = await invoke<string>("retrieve_api_credential", {
          provider: `account_pass_${currentAcc.id}`,
        }).catch(() => "");
        if (["ai_urgent", "ai_action", "ai_review"].includes(activeFolder) || parseTagFolderPath(activeFolder) !== null) {
          await loadFolderEmails(currentAcc.id, activeFolder);
          return;
        }
        const imapFolderName = activeFolder.toLowerCase() === "inbox" ? "INBOX" : activeFolder;
        await invoke<any[]>("sync_imap_folder", {
          accountId: currentAcc.id,
          config: {
            server: currentAcc.imap_host,
            port: currentAcc.imap_port,
            username: currentAcc.email,
            password_or_token: password,
            use_ssl: currentAcc.imap_port === 993,
            is_oauth2: currentAcc.auth_type === "oauth2",
          },
          folder: imapFolderName,
          limit: 50,
        });
        await loadFolderEmails(currentAcc.id, activeFolder);
        await loadAccountFolders(currentAcc.id);
      }
    } catch (err: any) {
      console.error("Échec de synchronisation IMAP :", err);
      setSyncError(err?.toString() || "Erreur de connexion au serveur IMAP");
    } finally {
      setIsSyncing(false);
    }
  };

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setIsCommandPaletteOpen((previous) => !previous);
      }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "n") {
        event.preventDefault();
        setIsComposeOpen(true);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const selectedEmail = emails.find((mail) => mail.id === selectedEmailId) || null;

  const handleResetLearning = async () => {
    setLearnedRules([]);
    if (window.__TAURI_INTERNALS__) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("reset_learning");
      } catch (err) {
        console.warn("Échec reset learning :", err);
      }
    }
  };

  const mapTriageResult = (result: any): AITriage => ({
    category: result.category || undefined,
    categoryConfidence: result.category_confidence,
    priorityScore: result.priority_score ?? undefined,
    priorityConfidence: result.priority_confidence,
    summary: result.summary,
    reasoning: result.reasoning,
    evidence: result.evidence || [],
    suggestedQuickReplies: [],
    assignedWorkspaceId: result.assigned_workspace_id || undefined,
    workspaceConfidence: result.workspace_confidence,
  });

  const handleTriageAll = async (emailIds?: string[], successLimit?: number) => {
    const emailsById = new Map(emails.map((mail) => [mail.id, mail]));
    const requestedIds = emailIds?.length ? [...new Set(emailIds)] : [];
    const targets = requestedIds
      .map((id) => emailsById.get(id))
      .filter((mail): mail is Email => mail !== undefined);
    if (!targets.length) {
      setTriageError("Sélectionnez explicitement au moins un message à analyser.");
      return;
    }
    const cloudProvider = aiSettings.providerType !== "ollama";
    const needsCloudConsent = cloudProvider && !hasCloudTriageConsent(aiSettings);
    if (needsCloudConsent || targets.length > 25) {
      const notice = cloudProvider
        ? `Le contenu de jusqu'à ${targets.length} messages sera transmis à ${aiSettings.providerType}${aiSettings.baseUrl ? ` (${aiSettings.baseUrl})` : ""}${successLimit ? ` afin d'obtenir jusqu'à ${successLimit} résultats` : ""}. Les catégories jugées fiables seront appliquées automatiquement; les catégories incertaines resteront à vérifier. Autoriser ce fournisseur pour les prochains tris ?`
        : `Analyser ${targets.length} messages sélectionnés avec Ollama en local ? Les catégories fiables seront appliquées automatiquement; les catégories incertaines resteront à vérifier.`;
      if (!window.confirm(notice)) return;
      if (needsCloudConsent) rememberCloudTriageConsent(aiSettings);
    }
    retryTriageIdsRef.current = [];
    retryTriageSuccessLimitRef.current = undefined;
    setIsTriaging(true);
    cancelTriageRef.current = false;
    setTriageError(null);
    setTriageProgress({ done: 0, total: targets.length, successTarget: successLimit });
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const batch = await analyzeSequentially(targets, async (mail) => {
        const result = await invoke<any>("triage_email_direct", {
          email: {
            id: mail.id,
            from: mail.fromAddress,
            subject: mail.subject,
            body_plain: mail.bodyPlain,
            date: mail.date,
          },
          config: {
            provider_type: aiSettings.providerType,
            base_url: aiSettings.baseUrl,
            api_key: aiSettings.apiKey && aiSettings.apiKey !== AI_KEY_MASK ? aiSettings.apiKey : null,
            model: aiSettings.model,
          },
        });
        return mapTriageResult(result);
      }, {
        shouldCancel: () => cancelTriageRef.current,
        onProgress: (done) => setTriageProgress({ done, total: targets.length, successTarget: successLimit }),
        successLimit,
      });

      const next = Object.fromEntries(batch.results.map(({ item, result }) => [item.id, result]));
      const failedIds = new Set(batch.failures.map(({ item }) => item.id));
      const unfinishedIds = new Set(batch.canceled ? targets.slice(batch.attempted).map((mail) => mail.id) : []);
      retryTriageIdsRef.current = targets
        .filter((mail) => failedIds.has(mail.id) || unfinishedIds.has(mail.id))
        .map((mail) => mail.id);
      retryTriageSuccessLimitRef.current = successLimit === undefined || batch.results.length >= successLimit
        ? undefined
        : successLimit - batch.results.length;
      if (Object.keys(next).length) {
        const needsReview: Record<string, AITriage> = {};
        for (const [emailId, result] of Object.entries(next)) {
          if (shouldAutoApplyTriage(result)) {
            if (!(await handleApplyTriage(emailId, result))) needsReview[emailId] = result;
          } else {
            needsReview[emailId] = result;
          }
        }
        if (Object.keys(needsReview).length) setPendingTriage((previous) => ({ ...previous, ...needsReview }));
        if (["ai_urgent", "ai_action", "ai_review"].includes(activeFolder)) {
          setEmails((current) => current.filter((mail) => {
            const nextTriage = next[mail.id];
            return nextTriage ? matchesAiView({ triage: nextTriage }, activeFolder as "ai_urgent" | "ai_action" | "ai_review") : true;
          }));
        }
      }
      if (batch.canceled) {
        setTriageError(`Analyse annulée après ${batch.results.length} proposition(s). Les résultats déjà obtenus restent à vérifier.`);
      } else if (batch.failures.length > 0) {
        const quotaReached = successLimit !== undefined && batch.results.length >= successLimit;
        const exhausted = !quotaReached && batch.attempted >= targets.length;
        const diagnostics = batch.failures
          .slice(0, 3)
          .map(({ item, error }) => `${item.subject}: ${error}`)
          .join(" · ");
        const status = quotaReached
          ? `Objectif atteint : ${batch.results.length} proposition(s) générée(s), malgré ${batch.failures.length} échec(s) sur ${batch.attempted} tentative(s).`
          : exhausted
            ? `Liste active épuisée : ${batch.results.length} proposition(s) obtenue(s) sur ${successLimit ?? targets.length} demandées après ${batch.attempted} tentative(s).`
            : `${batch.failures.length} échec(s) après ${batch.attempted} tentative(s). ${batch.results.length} proposition(s) obtenue(s) sur ${successLimit ?? targets.length} demandées.`;
        setTriageError(`${status}${diagnostics ? ` Diagnostic : ${diagnostics}` : ""}`);
      } else if (!Object.keys(next).length && targets.length) {
        setTriageError("Aucune proposition n'a pu être générée. Vérifiez le fournisseur dans les réglages puis réessayez.");
      }
    } catch (error) {
      retryTriageIdsRef.current = targets.map((mail) => mail.id);
      setTriageError(String(error));
    } finally {
      setIsTriaging(false);
      setTriageProgress(null);
    }
  };

  const handleTriageRecent = (count: number) => {
    const recentIds = getRecentEmailIds(emails, emails.length);
    const requested = Math.min(500, Math.max(1, Math.floor(count) || 1));
    void handleTriageAll(recentIds, requested);
  };

  const handleUpdateTriage = (emailId: string, triage: AITriage) => {
    setPendingTriage((current) => ({ ...current, [emailId]: triage }));

    const previousSave = triageUpdateQueueRef.current.get(emailId) ?? Promise.resolve();
    let save: Promise<void>;
    save = previousSave
      .catch(() => undefined)
      .then(async () => {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("update_pending_email_triage", {
          emailId,
          result: {
            category: triage.category ?? null,
            category_confidence: triage.categoryConfidence,
            priority_score: triage.priorityScore ?? null,
            priority_confidence: triage.priorityConfidence,
            summary: triage.summary,
            reasoning: triage.reasoning,
            evidence: triage.evidence,
            assigned_workspace_id: triage.assignedWorkspaceId ?? null,
            workspace_confidence: triage.workspaceConfidence,
            suggested_quick_replies: [],
          },
        });
      })
      .then(
        () => {
          if (triageUpdateQueueRef.current.get(emailId) === save) {
            triageUpdateErrorsRef.current.delete(emailId);
            setTriageError((current) => current?.startsWith(`Échec d’enregistrement du tri pour « ${emailId} »`)
              ? null
              : current);
          }
        },
        (error) => {
          if (triageUpdateQueueRef.current.get(emailId) === save) {
            triageUpdateErrorsRef.current.add(emailId);
            setTriageError(`Échec d’enregistrement du tri pour « ${emailId} » : ${String(error)}`);
          }
        },
      );
    triageUpdateQueueRef.current.set(emailId, save);
    void save.then(() => {
      if (triageUpdateQueueRef.current.get(emailId) === save) {
        triageUpdateQueueRef.current.delete(emailId);
      }
    });
  };

  const handleApplyTriage = async (emailId: string, triageOverride?: AITriage): Promise<boolean> => {
    const triage = triageOverride || pendingTriage[emailId];
    if (!triage) return false;
    try {
      const queuedSave = triageUpdateQueueRef.current.get(emailId);
      if (queuedSave) await queuedSave;
      if (triageUpdateErrorsRef.current.has(emailId)) {
        setTriageError(`Échec d’enregistrement du tri pour « ${emailId} ». Réessayez avant de l’appliquer.`);
        return false;
      }
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("apply_email_triage", {
        emailId,
        result: {
          category: triage.category ?? null,
          category_confidence: triage.categoryConfidence,
          priority_score: triage.priorityScore ?? null,
          priority_confidence: triage.priorityConfidence,
          summary: triage.summary,
          reasoning: triage.reasoning,
          evidence: triage.evidence,
          assigned_workspace_id: triage.assignedWorkspaceId ?? null,
          workspace_confidence: triage.workspaceConfidence,
          suggested_quick_replies: [],
        },
      });
      setEmails((current) => current.map((mail) => mail.id === emailId ? {
        ...mail,
        triage: { ...triage, category: triage.category || undefined, priorityScore: triage.priorityScore || undefined, suggestedQuickReplies: [] },
        workspaceId: triage.workspaceConfidence === "reliable" ? triage.assignedWorkspaceId || undefined : mail.workspaceId,
      } : mail));
      setPendingTriage((current) => {
        const copy = { ...current };
        delete copy[emailId];
        return copy;
      });
      if (["ai_urgent", "ai_action", "ai_review"].includes(activeFolder) && !matchesAiView({ triage }, activeFolder as "ai_urgent" | "ai_action" | "ai_review")) setEmails((current) => current.filter((mail) => mail.id !== emailId));
      return true;
    } catch (error) {
      setTriageError(String(error));
      return false;
    }
  };

  const handleDiscardTriage = async (emailId: string) => {
    const { invoke } = await import("@tauri-apps/api/core");
    await invoke("discard_email_triage", { emailId });
    setPendingTriage((current) => {
      const copy = { ...current };
      delete copy[emailId];
      return copy;
    });
  };

  const handleApplyTriageBatch = async (ids: string[]) => {
    const failedIds: string[] = [];
    for (const id of ids) {
      const proposal = pendingTriage[id];
      if (proposal && !(await handleApplyTriage(id, proposal))) failedIds.push(id);
    }
    if (failedIds.length > 0) {
      setTriageError(`${failedIds.length} proposition(s) n’ont pas été appliquées. Elles restent à vérifier.`);
    }
  };

  const handleSavePreferences = (next: AppPreferences) => {
    writePreferences(next);
    setPreferences(next);
  };

  const handleSaveAiSettings = async (settings: AISettings) => {
    const { apiKey, ...safeSettings } = settings;
    if (window.__TAURI_INTERNALS__) {
      const { invoke } = await import("@tauri-apps/api/core");
      await invoke("set_ai_settings", {
        settings: safeSettings,
        apiKey: apiKey && apiKey !== AI_KEY_MASK ? apiKey : null,
      });
    }
    setAiSettings({
      ...settings,
      apiKey: apiKey && apiKey !== AI_KEY_MASK ? AI_KEY_MASK : apiKey || "",
      autoTriage: false,
    });
  };

  const refreshSentFolder = async (accountId: string) => {
    if (!window.__TAURI_INTERNALS__) return;
    const account = accounts.find((item) => item.id === accountId);
    if (!account) return;
    try {
      const { invoke } = await import("@tauri-apps/api/core");
      const password = await invoke<string>("retrieve_api_credential", { provider: `account_pass_${account.id}` }).catch(() => "");
      await invoke("sync_imap_folder", {
        accountId,
        config: { server: account.imap_host, port: account.imap_port, username: account.email, password_or_token: password, use_ssl: account.imap_port === 993, is_oauth2: account.auth_type === "oauth2" },
        folder: "sent",
        limit: 50,
      });
      await loadAccountFolders(accountId);
      if (activeFolder.toLowerCase() === "sent") await loadFolderEmails(accountId, activeFolder);
    } catch (error) {
      setToastMessage(`Message envoyé, mais la relève du dossier Envoyés a échoué : ${String(error)}`);
    }
  };

  const handleSendReply = async (
    to: string,
    subject: string,
    body: string,
    replyToId: string,
  ) => {
    if (!activeAccountId) throw new Error("Aucun compte sélectionné");
    const currentAcc = accounts.find((account) => account.id === activeAccountId);
    if (!currentAcc) throw new Error("Compte introuvable");

    if (window.__TAURI_INTERNALS__) {
      const { invoke } = await import("@tauri-apps/api/core");
      const password = await invoke<string>("retrieve_api_credential", {
        provider: `account_pass_${currentAcc.id}`,
      }).catch(() => "");
      const receipt = await invoke<{ message_id: string; copy_error: string | null }>("send_smtp_email", {
        accountId: currentAcc.id,
        config: {
          server: currentAcc.smtp_host,
          port: currentAcc.smtp_port,
          username: currentAcc.email,
          password_or_token: password,
          use_tls: currentAcc.smtp_port === 465,
          is_oauth2: currentAcc.auth_type === "oauth2",
        },
        email: {
          to: [to],
          cc: [],
          bcc: [],
          subject,
          body_plain: body,
          body_html: null,
          reply_to_id: replyToId,
        },
      });
      const sentEmail: Email = {
        id: receipt.message_id,
        accountId: currentAcc.id,
        folder: "sent",
        fromName: currentAcc.name || currentAcc.email,
        fromAddress: currentAcc.email,
        subject,
        date: new Date().toISOString(),
        snippet: body.slice(0, 120),
        bodyPlain: body,
        isRead: true,
        isStarred: false,
        hasAttachments: false,
        tags: [],
      };
      setEmails((current) => currentFolderIsSent(activeFolder) ? [sentEmail, ...current.filter((item) => item.id !== sentEmail.id)] : current);
      void refreshSentFolder(currentAcc.id);
      if (receipt.copy_error) setToastMessage(`Réponse envoyée ; copie IMAP indisponible : ${receipt.copy_error}`);
    }
  };

  const handleReassignEmail = async (
    emailId: string,
    targetWorkspaceId: string,
    sender?: string,
    subject?: string,
  ) => {
    const email = emails.find((mail) => mail.id === emailId);
    const emailSender = sender || email?.fromAddress || "Expéditeur";
    const emailSubject = subject || email?.subject || "";
    const targetWs = workspaces.find((workspace) => workspace.id === targetWorkspaceId);
    const wsName = targetWs?.name || targetWorkspaceId;

    if (window.__TAURI_INTERNALS__) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("reassign_email_workspace", { emailId, workspaceId: targetWorkspaceId, sender: emailSender, subject: emailSubject });
        setEmails((previous) => previous.map((mail) => mail.id === emailId ? { ...mail, workspaceId: targetWorkspaceId } : mail));
        setToastMessage(`Email assigné à ${wsName} — correction mémorisée localement.`);
      } catch (err) {
        console.error("Échec réassignation workspace :", err);
        setToastMessage("Erreur lors de la réassignation du workspace");
      }
    } else {
      setEmails((previous) => previous.map((mail) => mail.id === emailId ? { ...mail, workspaceId: targetWorkspaceId } : mail));
      setToastMessage(`Email assigné à ${wsName}`);
    }
  };

  const currentFolderUnread = emails.filter((email) => !email.isRead).length;
  const activeTagId = parseTagFolderPath(activeFolder);
  const folderCounts: Record<string, number> = {
    inbox: activeFolder.toLowerCase() === "inbox" ? currentFolderUnread : inboxUnreadCount,
    starred: emails.filter((email) => email.isStarred).length,
    [activeFolder]: currentFolderUnread,
  };

  return (
    <div className="app-shell flex w-screen h-screen flex-col overflow-hidden bg-zen-bg text-zen-text select-none">
      <header
        className="app-topbar relative flex shrink-0 items-center justify-between px-4 md:px-5"
        data-tauri-drag-region
        onMouseDown={startWindowDrag}
      >
        <div className="flex items-center gap-1.5 px-1" role="group" aria-label="Contrôles de la fenêtre">
          <button
            type="button"
            onClick={() => runWindowCommand("close")}
            aria-label={t.windowClose}
            title={t.windowClose}
            className="window-control window-control-close"
          >
            <X className="window-control-icon" aria-hidden="true" />
            <span className="sr-only">{t.windowClose}</span>
          </button>
          <button
            type="button"
            onClick={() => runWindowCommand("minimize")}
            aria-label={t.windowMinimize}
            title={t.windowMinimize}
            className="window-control window-control-minimize"
          >
            <Minus className="window-control-icon" aria-hidden="true" />
            <span className="sr-only">{t.windowMinimize}</span>
          </button>
          <button
            type="button"
            onClick={() => runWindowCommand("toggleMaximize")}
            aria-label={isWindowMaximized ? t.windowRestore : t.windowMaximize}
            title={isWindowMaximized ? t.windowRestore : t.windowMaximize}
            className="window-control window-control-maximize"
          >
            {isWindowMaximized ? <Minimize2 className="window-control-icon" aria-hidden="true" /> : <Maximize2 className="window-control-icon" aria-hidden="true" />}
            <span className="sr-only">{isWindowMaximized ? t.windowRestore : t.windowMaximize}</span>
          </button>
        </div>
        <button
          type="button"
          onClick={() => setIsCommandPaletteOpen(true)}
          className="absolute left-1/2 flex h-8 w-[min(430px,52vw)] -translate-x-1/2 items-center gap-2 rounded-lg border border-zen-border bg-zen-bg/80 px-3 text-xs text-zen-subtle transition hover:border-zen-accent/50 hover:text-zen-muted"
          aria-label={t.search}
        >
          <Search className="h-3.5 w-3.5 shrink-0" />
          <span className="flex-1 text-left">{t.search}</span>
          <kbd className="rounded border border-zen-border bg-zen-elevated px-1.5 py-0.5 font-mono text-[10px] text-zen-muted">Ctrl K</kbd>
        </button>
        <div className="ml-auto flex items-center justify-end gap-2">
          <span className={`h-2 w-2 rounded-full ${accounts.length ? "bg-emerald-400" : "bg-rose-400"}`} title={accounts.length ? "Compte connecté" : "Aucun compte connecté"} />
          <button type="button" onClick={() => setIsCommandPaletteOpen(true)} className="rounded-lg p-1.5 text-zen-muted transition hover:bg-zen-hover hover:text-zen-text" title={t.commandsTitle}>
            <Bell className="h-4 w-4" />
          </button>
          <button type="button" onClick={() => setIsAccountModalOpen(true)} className="flex h-7 min-w-7 items-center justify-center rounded-full bg-zen-accent px-2 text-[10px] font-semibold text-white" title={t.addAccountTitle}>
            {accounts.length ? (accounts[0].name || accounts[0].email).slice(0, 2).toUpperCase() : "+"}
          </button>
        </div>
      </header>
      <div className="app-workspace flex min-h-0 flex-1 overflow-hidden">
      <ZenSidebar
        translations={t}
        modules={preferences.modules}
        isCollapsed={isSidebarCollapsed}
        onToggleCollapse={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
        activeFolder={activeFolder}
        onSelectFolder={setActiveFolder}
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        onSelectWorkspace={setActiveWorkspaceId}
        onOpenSettings={() => {
          setSettingsTab("byok");
          setIsSettingsOpen(true);
        }}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        onOpenOnboarding={() => setIsOnboardingOpen(true)}
        onOpenCompose={() => setIsComposeOpen(true)}
        onOpenAddAccount={() => setIsAccountModalOpen(true)}
        folderCounts={folderCounts}
        accountFolders={accountFolders}
        emailTags={emailTags}
        tagUnreadCounts={Object.fromEntries(emailTags.map((tag) => [tagFolderPath(tag.id), emails.filter((mail) => !mail.isRead && mail.tags.some((assignedTag) => assignedTag.id === tag.id)).length]))}
        onReassignEmail={handleReassignEmail}      />
      <MailList
        translations={t}
        modules={preferences.modules}


        emails={emails}
        selectedEmailId={selectedEmailId}
        activeTagName={emailTags.find((tag) => tag.id === activeTagId)?.name}
        onSelectEmail={setSelectedEmailId}
        onTriageAll={(ids) => { if (ids?.length) void handleTriageAll(ids); }}
        onTriageRecent={handleTriageRecent}
        isTriaging={isTriaging}
        onCancelTriage={() => { cancelTriageRef.current = true; }}
        pendingTriage={pendingTriage}
        triageProgress={triageProgress}
        triageError={triageError}
        onApplyTriage={handleApplyTriageBatch}
        onUpdateTriage={handleUpdateTriage}
        onDiscardTriage={handleDiscardTriage}
        onRetryTriage={() => {
          const retryIds = retryTriageIdsRef.current;
          setTriageError(null);
          if (retryIds.length) void handleTriageAll(retryIds, retryTriageSuccessLimitRef.current);
        }}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        hasAccounts={accounts.length > 0}
        onOpenAddAccount={() => setIsAccountModalOpen(true)}
        onSyncFolder={handleSyncFolder}
        activeFolder={activeFolder}
        onCreateTag={async (name) => {
          const { invoke } = await import("@tauri-apps/api/core");
          const tag = await invoke<EmailTag>("create_email_tag", { name });
          setEmailTags((current) => current.some((item) => item.id === tag.id) ? current : [...current, tag].sort((a, b) => a.name.localeCompare(b.name)));
          return tag;
        }}
        onSetTag={async (emailId, tagId, assigned) => {
          const { invoke } = await import("@tauri-apps/api/core");
          await invoke("set_email_tag", { emailId, tagId, assigned });
          const tag = emailTags.find((item) => item.id === tagId);
          if (!tag) return;
          setEmails((current) => {
            const updated = current.map((mail) => mail.id === emailId ? {
              ...mail,
              tags: assigned
                ? [...(mail.tags || []).filter((item) => item.id !== tagId), tag].sort((a, b) => a.name.localeCompare(b.name))
                : (mail.tags || []).filter((item) => item.id !== tagId),
            } : mail);
            return activeTagId === null ? updated : filterEmailsByTag(updated, activeTagId);
          });
        }}
        emailTags={emailTags}
        isSyncing={isSyncing}
        syncError={syncError}
        workspaces={workspaces}
      />
      <MailReader
        translations={t}
        email={selectedEmail}
        onTriageEmail={preferences.modules.aiTriage && selectedEmail ? () => void handleTriageAll([selectedEmail.id]) : undefined}
        pendingTriage={selectedEmail ? pendingTriage[selectedEmail.id] : undefined}
        workspaces={workspaces}
        onUpdateTriage={selectedEmail ? (proposal) => handleUpdateTriage(selectedEmail.id, proposal) : undefined}
        onApplyTriage={selectedEmail ? (proposal) => handleApplyTriage(selectedEmail.id, proposal) : undefined}
        onDiscardTriage={selectedEmail ? () => handleDiscardTriage(selectedEmail.id) : undefined}
        onSendReply={handleSendReply}
        onDeleteEmail={(id) => {
          setEmails((previous) => previous.filter((mail) => mail.id !== id));
          if (selectedEmailId === id) setSelectedEmailId(null);
        }}
      />
      </div>
      <ComposeModal isOpen={isComposeOpen} onClose={() => setIsComposeOpen(false)} accounts={accounts} onMessageSent={(accountId) => void refreshSentFolder(accountId)} />
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={aiSettings}
        onSave={handleSaveAiSettings}
        preferences={preferences}
        onSavePreferences={handleSavePreferences}
        learnedRules={learnedRules}
        onResetLearning={handleResetLearning}
        onTestProvider={async (settings) => {
          if (!window.__TAURI_INTERNALS__) return "Le test du fournisseur est disponible dans l'application bureau.";
          const { invoke } = await import("@tauri-apps/api/core");
          const apiKey = settings.apiKey === AI_KEY_MASK ? null : settings.apiKey || null;
          return invoke<string>("test_ai_provider", {
            config: { provider_type: settings.providerType, base_url: settings.baseUrl, model: settings.model },
            apiKey,
          });
        }}
        initialTab={settingsTab}
      />
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        emails={emails}
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        onSelectWorkspace={setActiveWorkspaceId}
        onSelectFolder={setActiveFolder}
        onSelectEmail={setSelectedEmailId}
        translations={t}
        onTriageAll={() => {
          const currentIds = selectedEmailId ? [selectedEmailId] : [];
          if (currentIds.length) void handleTriageAll(currentIds);
          else setTriageError("Sélectionnez explicitement au moins un message à analyser.");
        }}
        onOpenSettings={(tab = "byok") => {
          setSettingsTab(tab);
          setIsSettingsOpen(true);
        }}
        onToggleSidebar={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
        onOpenAddAccount={() => setIsAccountModalOpen(true)}
        onOpenOnboarding={() => setIsOnboardingOpen(true)}
      />
      <AccountModal
        isOpen={isAccountModalOpen}
        onClose={() => setIsAccountModalOpen(false)}
        onAccountAdded={async (newAcc) => {
          setAccounts((previous) => previous.some((account) => account.id === newAcc.id) ? previous : [...previous, newAcc]);
          setActiveAccountId(newAcc.id);
          await loadFolderEmails(newAcc.id, activeFolder);
          await loadAccountFolders(newAcc.id);
        }}
      />
      <OnboardingWizard
        isOpen={isOnboardingOpen}
        onClose={() => setIsOnboardingOpen(false)}
        onFinishOnboarding={(account, ai) => {
          if (account) void loadAccountsAndData();
          if (ai) {
            const next = { ...aiSettings, ...ai, autoTriage: false };
            void handleSaveAiSettings(next);
          }
        }}
      />
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-zen-elevated border border-zen-border shadow-2xl text-xs text-zen-text animate-in fade-in slide-in-from-bottom-2">
          <Sparkles className="w-4 h-4 text-zen-accent shrink-0" />
          <span className="font-medium">{toastMessage}</span>
        </div>
      )}
    </div>
  );
};