import React, { useState, useEffect, useRef } from "react";
import { Email, Workspace } from "../../types";
import { matchesSearchText } from "../../utils/textSearch";
import { getTranslations } from "../../utils/translations";
import {
  Search,
  Sparkles,
  Inbox,
  Send,
  FileText,
  Archive,
  Trash2,
  Sliders,
  Cpu,
  Brain,
  PanelLeft,
  Mail,
  Palette,
  CornerDownLeft,
  Compass,
} from "lucide-react";

interface CommandPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  emails: Email[];
  workspaces: Workspace[];
  activeWorkspaceId: string;
  onSelectWorkspace: (id: string) => void;
  onSelectFolder: (folder: string) => void;
  onSelectEmail: (id: string) => void;
  onTriageAll: () => void;
  onOpenSettings: (tab?: "byok" | "learning" | "theme" | "plugins") => void;
  translations: Pick<ReturnType<typeof getTranslations>, "inbox" | "sent" | "drafts" | "archive" | "trash" | "search" | "noSearchResults" | "cmdTriageAll" | "cmdTriageAllSub" | "cmdLearning" | "cmdLearningSub" | "cmdAiSettings" | "cmdAiSettingsSub" | "cmdTheme" | "cmdThemeSub" | "cmdLanguage" | "cmdLanguageSub" | "cmdOnboarding" | "cmdOnboardingSub" | "cmdAddAccount" | "cmdAddAccountSub" | "cmdToggleSidebar" | "cmdToggleSidebarSub" | "cmdWorkspace" | "cmdWorkspaceActive" | "cmdWorkspaceSwitch" | "catAiActions" | "catNavigation" | "catWorkspaces" | "catFolders" | "catEmails" | "goTo" | "goToPlural" | "paletteNavigate" | "paletteSelect">;
  onToggleSidebar: () => void;
  onOpenAddAccount?: () => void;
  onOpenOnboarding?: () => void;
}

interface CommandAction {
  id: string;
  title: string;
  subtitle?: string;
  category: string;
  icon: React.ReactNode;
  perform: () => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = ({
  isOpen,
  onClose,
  emails,
  workspaces,
  activeWorkspaceId,
  onSelectWorkspace,
  onSelectFolder,
  onSelectEmail,
  onTriageAll,
  onOpenSettings,
  translations,
  onToggleSidebar,
  onOpenAddAccount,
  onOpenOnboarding,
}) => {
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  // Focus input automatically on open
  useEffect(() => {
    if (isOpen) {
      setQuery("");
      setSelectedIndex(0);
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [isOpen]);

  // Build command list based on state and query
  const allActions: CommandAction[] = [
    // 1. Actions IA
    {
      id: "ai-triage",
      title: translations.cmdTriageAll,
      subtitle: translations.cmdTriageAllSub,
      category: translations.catAiActions,
      icon: <Sparkles className="w-4 h-4 text-zen-accent" />,
      perform: () => {
        onTriageAll();
        onClose();
      },
    },
    {
      id: "ai-learning",
      title: translations.cmdLearning,
      subtitle: translations.cmdLearningSub,
      category: translations.catAiActions,
      icon: <Brain className="w-4 h-4 text-zen-accent" />,
      perform: () => {
        onOpenSettings("learning");
        onClose();
      },
    },
    {
      id: "ai-settings",
      title: translations.cmdAiSettings,
      subtitle: translations.cmdAiSettingsSub,
      category: translations.catAiActions,
      icon: <Sliders className="w-4 h-4 text-zen-accent" />,
      perform: () => {
        onOpenSettings("byok");
        onClose();
      },
    },
    {
      id: "theme-settings",
      title: translations.cmdTheme,
      subtitle: translations.cmdThemeSub,
      category: translations.catAiActions,
      icon: <Palette className="w-4 h-4 text-zen-accent" />,
      perform: () => {
        onOpenSettings("theme");
        onClose();
      },
    },
    {
      id: "plugins-settings",
      title: translations.cmdLanguage,
      subtitle: translations.cmdLanguageSub,
      category: translations.catNavigation,
      icon: <Cpu className="w-4 h-4 text-zen-accent" />,
      perform: () => {
        onOpenSettings("plugins");
        onClose();
      },
    },

    // 2. Navigation
    {
      id: "open-onboarding",
      title: translations.cmdOnboarding,
      subtitle: translations.cmdOnboardingSub,
      category: translations.catNavigation,
      icon: <Compass className="w-4 h-4 text-zen-accent" />,
      perform: () => {
        if (onOpenOnboarding) onOpenOnboarding();
        onClose();
      },
    },
    {
      id: "add-account",
      title: translations.cmdAddAccount,
      subtitle: translations.cmdAddAccountSub,
      category: translations.catNavigation,
      icon: <Mail className="w-4 h-4 text-zen-accent" />,
      perform: () => {
        if (onOpenAddAccount) onOpenAddAccount();
        onClose();
      },
    },
    {
      id: "toggle-sidebar",
      title: translations.cmdToggleSidebar,
      subtitle: translations.cmdToggleSidebarSub,
      category: translations.catNavigation,
      icon: <PanelLeft className="w-4 h-4 text-zen-muted" />,
      perform: () => {
        onToggleSidebar();
        onClose();
      },
    },

    // 3. Espaces de travail
    ...workspaces.map((ws) => ({
      id: `ws-${ws.id}`,
      title: translations.cmdWorkspace(ws.name),
      subtitle: ws.id === activeWorkspaceId ? translations.cmdWorkspaceActive : translations.cmdWorkspaceSwitch,
      category: translations.catWorkspaces,
      icon: (
        <span
          className="w-3.5 h-3.5 rounded-full inline-block shrink-0"
          style={{ backgroundColor: ws.color }}
        />
      ),
      perform: () => {
        onSelectWorkspace(ws.id);
        onClose();
      },
    })),

    // 4. Dossiers
    {
      id: "folder-inbox",
      title: translations.goTo(translations.inbox),
      category: translations.catFolders,
      icon: <Inbox className="w-4 h-4 text-zen-muted" />,
      perform: () => {
        onSelectFolder("inbox");
        onClose();
      },
    },
    {
      id: "folder-sent",
      title: translations.goToPlural(translations.sent),
      category: translations.catFolders,
      icon: <Send className="w-4 h-4 text-zen-muted" />,
      perform: () => {
        onSelectFolder("sent");
        onClose();
      },
    },
    {
      id: "folder-drafts",
      title: translations.goToPlural(translations.drafts),
      category: translations.catFolders,
      icon: <FileText className="w-4 h-4 text-zen-muted" />,
      perform: () => {
        onSelectFolder("drafts");
        onClose();
      },
    },
    {
      id: "folder-archive",
      title: translations.goToPlural(translations.archive),
      category: translations.catFolders,
      icon: <Archive className="w-4 h-4 text-zen-muted" />,
      perform: () => {
        onSelectFolder("archive");
        onClose();
      },
    },
    {
      id: "folder-trash",
      title: translations.goTo(translations.trash),
      category: translations.catFolders,
      icon: <Trash2 className="w-4 h-4 text-zen-muted" />,
      perform: () => {
        onSelectFolder("trash");
        onClose();
      },
    },

    // 5. Emails directs
    ...emails.map((mail) => ({
      id: `mail-${mail.id}`,
      title: mail.subject,
      subtitle: `${mail.fromName} • ${mail.triage ? `[${mail.triage.category}] ` + mail.triage.summary : mail.snippet}`,
      category: translations.catEmails,
      icon: <Mail className="w-4 h-4 text-zen-accent" />,
      perform: () => {
        onSelectEmail(mail.id);
        onClose();
      },
    })),
  ];

  const filteredActions = allActions.filter((action) => {
    if (!query.trim()) return true;
    return matchesSearchText([action.title, action.subtitle || "", action.category], query);
  });

  // Handle keyboard navigation
  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % Math.max(1, filteredActions.length));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((prev) =>
        prev <= 0 ? filteredActions.length - 1 : prev - 1
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (filteredActions[selectedIndex]) {
        filteredActions[selectedIndex].perform();
      }
    } else if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  // Keep selected item visible during scroll
  useEffect(() => {
    if (listRef.current) {
      const activeElement = listRef.current.children[selectedIndex] as HTMLElement;
      if (activeElement) {
        activeElement.scrollIntoView({ block: "nearest" });
      }
    }
  }, [selectedIndex]);

  if (!isOpen) return null;

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/60 backdrop-blur-sm flex items-start justify-center pt-20 p-4 animate-in fade-in duration-150"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-zen-surface border border-zen-border rounded-2xl shadow-2xl overflow-hidden flex flex-col animate-in zoom-in-95 duration-150"
      >
        {/* Search Input */}
        <div className="flex items-center px-4 py-3 border-b border-zen-border gap-3 bg-zen-surface">
          <Search className="w-5 h-5 text-zen-subtle shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={handleKeyDown}
            placeholder={translations.search}
            className="w-full bg-transparent text-sm text-zen-text placeholder-zen-subtle focus:outline-none"
          />
          <kbd className="px-2 py-0.5 rounded bg-zen-elevated border border-zen-border text-[10px] text-zen-muted font-mono">
            ESC
          </kbd>
        </div>

        {/* Action List */}
        <div
          ref={listRef}
          className="max-h-[380px] overflow-y-auto p-2 space-y-1 divide-y divide-zen-border/20"
        >
          {filteredActions.length === 0 ? (
            <div className="py-8 text-center text-xs text-zen-subtle">
              {translations.noSearchResults} "{query}".
            </div>
          ) : (
            filteredActions.map((action, index) => {
              const isSelected = index === selectedIndex;
              return (
                <div
                  key={action.id}
                  onClick={action.perform}
                  onMouseEnter={() => setSelectedIndex(index)}
                  className={`flex items-center justify-between px-3 py-2.5 rounded-xl cursor-pointer transition text-xs ${
                    isSelected
                      ? "bg-zen-elevated text-zen-text font-medium"
                      : "text-zen-muted hover:text-zen-text hover:bg-zen-hover"
                  }`}
                >
                  <div className="flex items-center gap-3 truncate">
                    <div className="shrink-0">{action.icon}</div>
                    <div className="truncate">
                      <div className="text-zen-text font-medium truncate">
                        {action.title}
                      </div>
                      {action.subtitle && (
                        <div className="text-[11px] text-zen-subtle truncate">
                          {action.subtitle}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0 ml-2">
                    <span className="text-[10px] px-2 py-0.5 rounded bg-zen-surface border border-zen-border text-zen-subtle">
                      {action.category}
                    </span>
                    {isSelected && (
                      <CornerDownLeft className="w-3.5 h-3.5 text-zen-accent shrink-0" />
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Footer shortcuts */}
        <div className="px-4 py-2 bg-zen-elevated/40 border-t border-zen-border flex items-center justify-between text-[11px] text-zen-subtle">
          <div className="flex items-center gap-3">
            <span>
              <kbd className="px-1.5 py-0.5 rounded bg-zen-surface border border-zen-border text-[10px] font-mono mr-1">
                ↑↓
              </kbd>
              {translations.paletteNavigate}
            </span>
            <span>
              <kbd className="px-1.5 py-0.5 rounded bg-zen-surface border border-zen-border text-[10px] font-mono mr-1">
                ↵
              </kbd>
              {translations.paletteSelect}
            </span>
          </div>
          <div className="flex items-center gap-1.5 text-zen-accent font-medium">
            <Sparkles className="w-3.5 h-3.5" />
            <span>AuraMail Command Bar</span>
          </div>
        </div>
      </div>
    </div>
  );
};
