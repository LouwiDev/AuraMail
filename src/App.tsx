import React, { useState, useEffect } from "react";
import { Sparkles } from "lucide-react";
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
  EmailCategory,
  PriorityScore,
  AccountItem,
  FolderItem,
  NewMailPayload,
} from "./types";
import { listen } from "@tauri-apps/api/event";

const DEFAULT_WORKSPACES: Workspace[] = [
  { id: "default", name: "Général", icon: "user", color: "#6366f1", unreadCount: 0 },
];

export const App: React.FC = () => {
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [workspaces, setWorkspaces] = useState<Workspace[]>(DEFAULT_WORKSPACES);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState("default");
  const [activeFolder, setActiveFolder] = useState("inbox");
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [activeAccountId, setActiveAccountId] = useState<string | null>(null);
  const [accountFolders, setAccountFolders] = useState<FolderItem[]>([]);
  const [emails, setEmails] = useState<Email[]>([]);
  const [inboxUnreadCount, setInboxUnreadCount] = useState(0);
  const [selectedEmailId, setSelectedEmailId] = useState<string | null>(null);
  const [isTriaging, setIsTriaging] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<"byok" | "learning" | "theme">("byok");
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
    autoTriage: true,
  });

  // Initialisation au montage : Charger comptes & règles réelles depuis SQLite
  const loadAccountsAndData = async () => {
    if (window.__TAURI_INTERNALS__) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const loadedAccounts = await invoke<AccountItem[]>("get_accounts");
        setAccounts(loadedAccounts);

        if (loadedAccounts.length > 0) {
          const firstId = loadedAccounts[0].id;
          setActiveAccountId((prev) => prev || firstId);
          loadFolderEmails(firstId, activeFolder);
          loadAccountFolders(firstId);
        } else {
          setEmails([]);
          setSelectedEmailId(null);
          setAccountFolders([]);
        }

        const rules = await invoke<LearnedRule[]>("get_learned_rules", {
          workspaceId: activeWorkspaceId,
        });
        setLearnedRules(rules);

        const loadedWorkspaces = await invoke<Workspace[]>("get_workspaces").catch(() => []);
        if (loadedWorkspaces && loadedWorkspaces.length > 0) {
          setWorkspaces(loadedWorkspaces);
        }
      } catch (err) {
        console.warn("Échec chargement SQLite initial :", err);
      }
    }
  };

  const loadAccountFolders = async (accountId: string) => {
    if (window.__TAURI_INTERNALS__) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const folders = await invoke<FolderItem[]>("get_account_folders", {
          accountId,
        });
        setAccountFolders(folders);
      } catch (err) {
        console.warn("Échec chargement dossiers de compte :", err);
        setAccountFolders([]);
      }
    }
  };

  const loadFolderEmails = async (accId: string, folder: string) => {
    if (window.__TAURI_INTERNALS__) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const loadedEmails = await invoke<any[]>("get_emails", {
          accountId: accId,
          folder: folder,
        });

        const mapped: Email[] = loadedEmails.map((m) => ({
          id: m.id,
          accountId: m.account_id,
          folder: m.folder,
          workspaceId: m.workspace_id || undefined,
          fromName: m.from_name || m.from_address,
          fromAddress: m.from_address,
          subject: m.subject || "(Sans objet)",
          date: m.date,
          snippet: m.snippet || "",
          bodyPlain: m.body_plain || m.snippet || "",
          bodyHtml: m.body_html || undefined,
          isRead: m.is_read,
          isStarred: m.is_starred,
          hasAttachments: m.has_attachments,
          triage: m.ai_category
            ? {
                category: m.ai_category,
                priorityScore: m.ai_priority || 3,
                summary: m.ai_summary || "",
                reasoning: m.ai_reasoning || "",
                suggestedQuickReplies: m.ai_quick_replies || [],
              }
            : undefined,
        }));

        setEmails(mapped);
        if (folder.toLowerCase() === "inbox") {
          setInboxUnreadCount(mapped.filter((e) => !e.isRead).length);
        }
        if (mapped.length > 0 && !selectedEmailId) {
          setSelectedEmailId(mapped[0].id);
        } else if (mapped.length === 0) {
          setSelectedEmailId(null);
        }
      } catch (err) {
        console.warn("Erreur chargement emails :", err);
      }
    }
  };

  useEffect(() => {
    loadAccountsAndData();
  }, []);

  useEffect(() => {
    if (activeAccountId) {
      loadFolderEmails(activeAccountId, activeFolder);
    }
  }, [activeAccountId, activeFolder]);

  useEffect(() => {
    if (activeAccountId) {
      loadAccountFolders(activeAccountId);
    } else {
      setAccountFolders([]);
    }
  }, [activeAccountId]);

  // Écouteur en arrière-plan pour les nouveaux courriels (IMAP IDLE / Polling Worker)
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
          if (!isMounted) {
            fn();
          } else {
            unlistenFn = fn;
          }
        })
        .catch((err) => {
          console.warn("Échec d'enregistrement du listener auramail://new-mail :", err);
        });
    }

    return () => {
      isMounted = false;
      if (unlistenFn) {
        unlistenFn();
      }
    };
  }, [activeAccountId, activeFolder]);

  // Synchronisation IMAP réelle (façon bouton "Relever" de Thunderbird)
  const handleSyncFolder = async () => {
    if (!activeAccountId) return;
    const currentAcc = accounts.find((a) => a.id === activeAccountId);
    if (!currentAcc) return;

    setIsSyncing(true);
    setSyncError(null);
    try {
      if (window.__TAURI_INTERNALS__) {
        const { invoke } = await import("@tauri-apps/api/core");
        const password = await invoke<string>("retrieve_api_credential", {
          provider: `account_pass_${currentAcc.id}`,
        }).catch(() => "");

        const imapFolderName = activeFolder === "inbox" ? "INBOX" : activeFolder;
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

        // Recharger immédiatement depuis la base SQLite persistante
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

  // Écouteur global pour raccourcis clavier : Ctrl+K (Palette) & Ctrl+N (Nouveau message)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setIsCommandPaletteOpen((prev) => !prev);
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setIsComposeOpen(true);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const selectedEmail = emails.find((e) => e.id === selectedEmailId) || null;

  const handleCorrectTriage = async (
    email: Email,
    newCategory: EmailCategory,
    newPriority: PriorityScore,
    userNote?: string
  ) => {
    setEmails((prev) =>
      prev.map((m) =>
        m.id === email.id
          ? {
              ...m,
              triage: {
                category: newCategory,
                priorityScore: newPriority,
                summary: m.triage?.summary || "Email mis à jour",
                reasoning: userNote
                  ? `Règle apprise : ${userNote}`
                  : `Correction manuelle appliquée (${newCategory}, ${newPriority}/5).`,
                suggestedQuickReplies: m.triage?.suggestedQuickReplies || [],
              },
            }
          : m
      )
    );

    const newRuleText = `Toujours classer les emails de '${email.fromName}' en '${newCategory}' (Priorité ${newPriority}/5)`;
    setLearnedRules((prev) => {
      const existing = prev.find((r) => r.ruleText === newRuleText);
      if (existing) {
        return prev.map((r) =>
          r.id === existing.id
            ? { ...r, sampleCount: r.sampleCount + 1, confidence: Math.min(0.99, r.confidence + 0.05) }
            : r
        );
      }
      return [
        {
          id: Date.now(),
          workspaceId: activeWorkspaceId,
          ruleText: newRuleText,
          confidence: 0.85,
          sampleCount: 1,
        },
        ...prev,
      ];
    });

    if (window.__TAURI_INTERNALS__) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        await invoke("record_triage_correction", {
          correction: {
            id: null,
            email_id: email.id,
            sender: email.fromAddress,
            subject_keywords: email.subject.slice(0, 50),
            original_category: email.triage?.category || "low_priority",
            corrected_category: newCategory,
            original_priority: email.triage?.priorityScore || 1,
            corrected_priority: newPriority,
            user_note: userNote || null,
            created_at: null,
          },
        });
      } catch (err) {
        console.warn("Échec persistance correction :", err);
      }
    }
  };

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

  const handleTriageAll = async () => {
    if (emails.length === 0) return;
    setIsTriaging(true);

    if (window.__TAURI_INTERNALS__) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const updated = await Promise.all(
          emails.map(async (mail) => {
            if (mail.triage) return mail;
            try {
              const res = await invoke<any>("triage_email_direct", {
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
                  api_key: aiSettings.apiKey,
                  model: aiSettings.model,
                },
              });
              return {
                ...mail,
                workspaceId: res.assigned_workspace_id || mail.workspaceId,
                triage: {
                  category: res.category as EmailCategory,
                  priorityScore: res.priority_score as PriorityScore,
                  summary: res.summary,
                  reasoning: res.reasoning,
                  suggestedQuickReplies: res.suggested_quick_replies || [],
                  assignedWorkspaceId: res.assigned_workspace_id || undefined,
                },
              };
            } catch {
              return mail;
            }
          })
        );
        setEmails(updated);
      } catch (err) {
        console.error("Erreur triage :", err);
      } finally {
        setIsTriaging(false);
      }
    } else {
      setTimeout(() => {
        setIsTriaging(false);
      }, 1000);
    }
  };

  const handleGenerateReply = async (email: Email, intent: string): Promise<string> => {
    if (window.__TAURI_INTERNALS__) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const reply = await invoke<string>("generate_reply_direct", {
          email: {
            id: email.id,
            from: email.fromAddress,
            subject: email.subject,
            body_plain: email.bodyPlain,
            date: email.date,
          },
          intent,
          config: {
            provider_type: aiSettings.providerType,
            base_url: aiSettings.baseUrl,
            api_key: aiSettings.apiKey,
            model: aiSettings.model,
          },
        });
        return reply;
      } catch (e) {
        console.warn("Échec génération réponse IA :", e);
      }
    }
    return `Bonjour,\n\nMerci pour votre message.\n\n${intent}\n\nBien cordialement,`;
  };

  const handleSendReply = async (
    to: string,
    subject: string,
    body: string,
    replyToId: string
  ) => {
    if (!activeAccountId) throw new Error("Aucun compte sélectionné");
    const currentAcc = accounts.find((a) => a.id === activeAccountId);
    if (!currentAcc) throw new Error("Compte introuvable");

    if (window.__TAURI_INTERNALS__) {
      const { invoke } = await import("@tauri-apps/api/core");
      const password = await invoke<string>("retrieve_api_credential", {
        provider: `account_pass_${currentAcc.id}`,
      }).catch(() => "");

      await invoke("send_smtp_email", {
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
    }
  };

  const handleReassignEmail = async (
    emailId: string,
    targetWorkspaceId: string,
    sender?: string,
    subject?: string
  ) => {
    const email = emails.find((m) => m.id === emailId);
    const emailSender = sender || email?.fromAddress || "Expéditeur";
    const emailSubject = subject || email?.subject || "";
    const targetWs = workspaces.find((w) => w.id === targetWorkspaceId);
    const wsName = targetWs?.name || targetWorkspaceId;

    // Mise à jour optimiste dans l'UI
    setEmails((prev) =>
      prev.map((m) => (m.id === emailId ? { ...m, workspaceId: targetWorkspaceId } : m))
    );

    if (window.__TAURI_INTERNALS__) {
      try {
        const { invoke } = await import("@tauri-apps/api/core");
        const rule = await invoke<LearnedRule>("reassign_email_workspace", {
          emailId,
          workspaceId: targetWorkspaceId,
          sender: emailSender,
          subject: emailSubject,
        });
        setLearnedRules((prev) => [rule, ...prev.filter((r) => r.id !== rule.id)]);
        setToastMessage(`Email assigné à ${wsName} — Règle IA apprise !`);
      } catch (err) {
        console.error("Échec réassignation workspace :", err);
        setToastMessage("Erreur lors de la réassignation du workspace");
      }
    } else {
      setToastMessage(`Email assigné à ${wsName} — Règle IA apprise !`);
    }
  };

  // Calcul dynamique des compteurs non-lus
  const currentFolderUnread = emails.filter((e) => !e.isRead).length;
  const folderCounts: Record<string, number> = {
    inbox: activeFolder.toLowerCase() === "inbox" ? currentFolderUnread : inboxUnreadCount,
    starred: emails.filter((e) => e.isStarred).length,
    [activeFolder]: currentFolderUnread,
  };

  return (
    <div className="flex w-screen h-screen bg-zen-bg text-zen-text overflow-hidden select-none">
      {/* 1. Barre latérale rétractable façon Zen Browser */}
      <ZenSidebar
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
        onReassignEmail={handleReassignEmail}
      />

      {/* 2. Liste des courriels & état vierge */}
      <MailList
        emails={emails}
        selectedEmailId={selectedEmailId}
        onSelectEmail={setSelectedEmailId}
        onTriageAll={handleTriageAll}
        isTriaging={isTriaging}
        onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
        hasAccounts={accounts.length > 0}
        onOpenAddAccount={() => setIsAccountModalOpen(true)}
        onSyncFolder={handleSyncFolder}
        isSyncing={isSyncing}
        syncError={syncError}
        workspaces={workspaces}
      />

      {/* 3. Lecteur Zen épuré, Sandboxing HTML et éditeur de réponse */}
      <MailReader
        email={selectedEmail}
        onGenerateAIReply={handleGenerateReply}
        onCorrectTriage={handleCorrectTriage}
        onSendReply={handleSendReply}
        onDeleteEmail={(id) => {
          setEmails((prev) => prev.filter((m) => m.id !== id));
          if (selectedEmailId === id) setSelectedEmailId(null);
        }}
      />

      {/* 4. Modale de composition de courriel (Thunderbird-style Compose) */}
      <ComposeModal
        isOpen={isComposeOpen}
        onClose={() => setIsComposeOpen(false)}
        accounts={accounts}
      />

      {/* 5. Modale de configuration BYOK IA & Tableau des règles */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={aiSettings}
        onSave={setAiSettings}
        learnedRules={learnedRules}
        onResetLearning={handleResetLearning}
        initialTab={settingsTab}
      />

      {/* 6. Palette de commandes Zen (Ctrl+K) */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        emails={emails}
        workspaces={workspaces}
        activeWorkspaceId={activeWorkspaceId}
        onSelectWorkspace={setActiveWorkspaceId}
        onSelectFolder={setActiveFolder}
        onSelectEmail={setSelectedEmailId}
        onTriageAll={handleTriageAll}
        onOpenSettings={(tab = "byok") => {
          setSettingsTab(tab);
          setIsSettingsOpen(true);
        }}
        onToggleSidebar={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
        onOpenAddAccount={() => setIsAccountModalOpen(true)}
        onOpenOnboarding={() => setIsOnboardingOpen(true)}
      />

      {/* 7. Modale d'ajout de compte (IMAP / OAuth2) */}
      <AccountModal
        isOpen={isAccountModalOpen}
        onClose={() => setIsAccountModalOpen(false)}
        onAccountAdded={(newAcc) => {
          setAccounts((prev) => [...prev, newAcc]);
          setActiveAccountId(newAcc.id);
        }}
      />

      {/* 8. Assistant de configuration initiale */}
      <OnboardingWizard
        isOpen={isOnboardingOpen}
        onClose={() => setIsOnboardingOpen(false)}
        onFinishOnboarding={(account, ai) => {
          if (account) {
            loadAccountsAndData();
          }
          if (ai) {
            setAiSettings((prev) => ({ ...prev, ...ai }));
          }
        }}
      />

      {/* 9. Zen Floating Toast de confirmation de réassignation & règle IA */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2.5 px-4 py-2.5 rounded-xl bg-zen-elevated border border-zen-border shadow-2xl text-xs text-zen-text animate-in fade-in slide-in-from-bottom-2">
          <Sparkles className="w-4 h-4 text-zen-accent shrink-0" />
          <span className="font-medium">{toastMessage}</span>
        </div>
      )}
    </div>
  );
};
