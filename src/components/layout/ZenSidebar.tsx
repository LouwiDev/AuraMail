import React, { useState } from "react";
import {
  Inbox,
  Star,
  HelpCircle,
  Send,
  Archive,
  Trash2,
  PanelLeftClose,
  Settings,
  Sparkles,
  Bot,
  Command,
  Compass,
  PenSquare,
  UserPlus,
  FileText,
  AlertOctagon,
  Folder,
  ChevronDown,
  ChevronRight,
} from "lucide-react";
import { EmailTag, Workspace, FolderItem } from "../../types";
import { tagFolderPath } from "../../utils/tagFolders";
import { WorkspaceSwitcher } from "../workspace/WorkspaceSwitcher";
import { getTranslations } from "../../utils/translations";
import { BuiltInModules, DEFAULT_PREFERENCES } from "../../utils/preferences";


interface ZenSidebarProps {
  translations: Pick<ReturnType<typeof getTranslations>, "inbox" | "starred" | "sent" | "drafts" | "archive" | "spam" | "trash" | "urgent" | "actions" | "review" | "aiFilters" | "addAccount" | "commands" | "welcome" | "settings" | "compose" | "workspaces" | "addWorkspace" | "expandSidebar" | "collapseSidebar" | "composeTitle" | "addAccountTitle" | "commandsTitle" | "welcomeTitle" | "settingsTooltip">;
  modules?: BuiltInModules;
  isCollapsed: boolean;
  onToggleCollapse: () => void;
  activeFolder: string;
  onSelectFolder: (folder: string) => void;
  workspaces: Workspace[];
  activeWorkspaceId: string;
  onSelectWorkspace: (id: string) => void;
  onOpenSettings: () => void;
  onOpenCommandPalette?: () => void;
  onOpenOnboarding?: () => void;
  onOpenCompose?: () => void;
  onOpenAddAccount?: () => void;
  folderCounts?: Record<string, number>;
  accountFolders?: FolderItem[];
  emailTags?: EmailTag[];
  tagUnreadCounts?: Record<string, number>;
  onReassignEmail?: (emailId: string, workspaceId: string, sender: string, subject: string) => void;
}

export const ZenSidebar: React.FC<ZenSidebarProps> = ({
  translations,
  modules = DEFAULT_PREFERENCES.modules,
  isCollapsed,
  onToggleCollapse,
  activeFolder,
  onSelectFolder,
  workspaces,
  activeWorkspaceId,
  onSelectWorkspace,
  onOpenSettings,
  onOpenCommandPalette,
  onOpenOnboarding,
  onOpenCompose,
  onOpenAddAccount,
  folderCounts = {},
  accountFolders,
  emailTags = [],
  tagUnreadCounts = {},
  onReassignEmail,
}) => {
  const [isCustomExpanded, setIsCustomExpanded] = useState(true);

  const SYSTEM_ROLE_ORDER = [
    "inbox",
    "starred",
    "sent",
    "drafts",
    "archive",
    "spam",
    "trash",
  ] as const;

  const SYSTEM_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
    inbox: Inbox,
    starred: Star,
    sent: Send,
    drafts: FileText,
    archive: Archive,
    spam: AlertOctagon,
    trash: Trash2,
  };

  const hasDynamicFolders = Boolean(accountFolders && accountFolders.length > 0);

  // 1. Folders fallback if accountFolders is undefined or empty
  const fallbackFolders = [
    { id: "inbox", path: "inbox", name: translations.inbox, role: "inbox", icon: Inbox, unread_count: folderCounts["inbox"] ?? 0 },
    { id: "starred", path: "starred", name: translations.starred, role: "starred", icon: Star, unread_count: folderCounts["starred"] ?? 0 },
    { id: "sent", path: "sent", name: translations.sent, role: "sent", icon: Send, unread_count: folderCounts["sent"] ?? 0 },
    { id: "archive", path: "archive", name: translations.archive, role: "archive", icon: Archive, unread_count: folderCounts["archive"] ?? 0 },
    { id: "trash", path: "trash", name: translations.trash, role: "trash", icon: Trash2, unread_count: folderCounts["trash"] ?? 0 },
  ];

  // 2. System folders ordered by canonical UX hierarchy
  const systemFolders = hasDynamicFolders && accountFolders
    ? accountFolders
        .filter((f) => (SYSTEM_ROLE_ORDER as readonly string[]).includes(f.role))
        .sort((a, b) => {
          const idxA = (SYSTEM_ROLE_ORDER as readonly string[]).indexOf(a.role);
          const idxB = (SYSTEM_ROLE_ORDER as readonly string[]).indexOf(b.role);
          return idxA - idxB;
        })
    : fallbackFolders;

  // 3. Custom folders / labels
  const customFolders = hasDynamicFolders && accountFolders
    ? accountFolders.filter((f) => !(SYSTEM_ROLE_ORDER as readonly string[]).includes(f.role))
    : [];

  const aiSmartViews = [
    { id: "ai_urgent", label: translations.urgent, icon: Sparkles, color: "text-amber-400" },
    { id: "ai_action", label: translations.actions, icon: Bot, color: "text-indigo-400" },
    { id: "ai_review", label: translations.review, icon: HelpCircle, color: "text-rose-400" },
  ];

  return (
    <aside
      className={`sidebar-panel h-full shrink-0 flex flex-col border-r border-zen-border select-none transition-all duration-200 ${
        isCollapsed ? "sidebar-collapsed w-16" : "w-[220px]"
      }`}
    >
      {/* Header avec Logo & Toggle Zen */}
      <div className="flex items-center justify-between px-3 h-14 border-b border-zen-border/70">
        {!isCollapsed && (
          <div className="flex items-center gap-2.5 overflow-hidden">
            <img src="/logo.png" alt="AuraMail Logo" className="w-7 h-7 rounded-lg shadow-sm object-contain" />
            <span className="font-semibold tracking-tight text-zen-text text-base">
              AuraMail
            </span>
          </div>
        )}
        <button
          onClick={onToggleCollapse}
          title={isCollapsed ? translations.expandSidebar : translations.collapseSidebar}
          className={`p-1.5 rounded-lg text-zen-muted hover:text-zen-text hover:bg-zen-hover transition ${
            isCollapsed ? "mx-auto" : ""
          }`}
        >
          {isCollapsed ? <img src="/logo.png" alt="AuraMail" className="w-6 h-6 rounded object-contain" /> : <PanelLeftClose className="w-5 h-5" />}
        </button>
      </div>

      {/* Bouton Nouveau Message (Compose façon Thunderbird) */}
      {onOpenCompose && (
        <div className="p-2 border-b border-zen-border/60">
          <button
            onClick={onOpenCompose}
            title={translations.composeTitle}
            className={`w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-zen-accent hover:bg-zen-accentHover text-black font-semibold text-xs transition shadow-sm ${
              isCollapsed ? "px-0" : ""
            }`}
          >
            <PenSquare className="w-4 h-4 shrink-0" />
            {!isCollapsed && <span>{translations.compose}</span>}
          </button>
        </div>
      )}

      {/* Switcher de Workspaces */}
      <WorkspaceSwitcher
        workspaces={workspaces}
        activeId={activeWorkspaceId}
        onSelect={onSelectWorkspace}
        isCollapsed={isCollapsed}
        onDropEmail={onReassignEmail}
        workspacesLabel={translations.workspaces}
        addWorkspaceLabel={translations.addWorkspace}
      />

      {/* Navigation Principale des Dossiers */}
      <div className="flex-1 overflow-y-auto px-2 py-3 flex flex-col gap-1">
        {systemFolders.map((folder) => {
          const Icon =
            ("icon" in folder ? (folder as any).icon : SYSTEM_ICONS[folder.role]) || Folder;
          const isActive =
            activeFolder === folder.path ||
            activeFolder.toLowerCase() === folder.path.toLowerCase() ||
            (folder.role && activeFolder.toLowerCase() === folder.role.toLowerCase());
          const unreadCount =
            folderCounts[folder.path] ??
            folderCounts[folder.role] ??
            folder.unread_count ??
            0;

          return (
            <button
              key={folder.id || folder.path}
              onClick={() => onSelectFolder(folder.path)}
              className={`flex items-center gap-3 px-2.5 py-2 rounded-lg text-sm font-medium transition ${
                isActive
                  ? "bg-zen-accent/10 text-zen-text border border-zen-accent/35"
                  : "text-zen-muted hover:text-zen-text hover:bg-zen-hover/60"
              } ${isCollapsed ? "justify-center px-0" : ""}`}
              title={`${folder.name}${unreadCount > 0 ? ` (${unreadCount})` : ""}`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {!isCollapsed && (
                <>
                  <span className="truncate flex-1 text-left">{folder.name}</span>
                  {unreadCount > 0 && (
                    <span className="text-xs px-1.5 py-0.2 rounded-full bg-zen-elevated text-zen-subtle font-mono">
                      {unreadCount}
                    </span>
                  )}
                </>
              )}
            </button>
          );
        })}

        {/* Dossiers / Labels Personnalisés */}
        {customFolders.length > 0 && (
          <div className="my-2 border-t border-zen-border/60 pt-2">
            {!isCollapsed && (
              <button
                onClick={() => setIsCustomExpanded((prev) => !prev)}
                className="w-full flex items-center justify-between px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-zen-subtle hover:text-zen-text transition"
              >
                <span>Dossiers</span>
                {isCustomExpanded ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>
            )}
            {(isCustomExpanded || isCollapsed) && (
              <div className="flex flex-col gap-1 mt-1">
                {customFolders.map((folder) => {
                  const isActive =
                    activeFolder === folder.path ||
                    activeFolder.toLowerCase() === folder.path.toLowerCase();
                  const unreadCount =
                    folderCounts[folder.path] ?? folder.unread_count ?? 0;

                  return (
                    <button
                      key={folder.id || folder.path}
                      onClick={() => onSelectFolder(folder.path)}
                      className={`flex items-center gap-3 px-2.5 py-2 rounded-lg text-sm font-medium transition ${
                        isActive
                          ? "bg-zen-accent/10 text-zen-text border border-zen-accent/35"
                          : "text-zen-muted hover:text-zen-text hover:bg-zen-hover/60"
                      } ${isCollapsed ? "justify-center px-0" : ""}`}
                      title={`${folder.name}${unreadCount > 0 ? ` (${unreadCount})` : ""}`}
                    >
                      <Folder className="w-4 h-4 shrink-0" />
                      {!isCollapsed && (
                        <>
                          <span className="truncate flex-1 text-left">{folder.name}</span>
                          {unreadCount > 0 && (
                            <span className="text-xs px-1.5 py-0.2 rounded-full bg-zen-elevated text-zen-subtle font-mono">
                              {unreadCount}
                            </span>
                          )}
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {modules.emailTags && emailTags.length > 0 && (
          <div className="my-2 border-t border-zen-border/60 pt-2" aria-label="Tags">
            {!isCollapsed && <span className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-zen-subtle block mb-1">Tags</span>}
            <div className="flex flex-col gap-1">
              {emailTags.map((tag) => {
                const path = tagFolderPath(tag.id);
                const isActive = activeFolder === path;
                const unreadCount = tagUnreadCounts[path] ?? 0;
                return (
                  <button
                    key={tag.id}
                    type="button"
                    onClick={() => onSelectFolder(path)}
                    className={`flex items-center gap-3 px-2.5 py-2 rounded-lg text-sm font-medium transition ${isActive ? "bg-zen-accent/10 text-zen-text border border-zen-accent/35" : "text-zen-muted hover:text-zen-text hover:bg-zen-hover/60"} ${isCollapsed ? "justify-center px-0" : ""}`}
                    title={`${tag.name}${unreadCount > 0 ? ` (${unreadCount})` : ""}`}
                    aria-current={isActive ? "page" : undefined}
                  >
                    <Folder className="w-4 h-4 shrink-0 text-zen-accent" />
                    {!isCollapsed && (
                      <>
                        <span className="truncate flex-1 text-left">{tag.name}</span>
                        {unreadCount > 0 && <span className="rounded-full bg-zen-elevated px-1.5 py-0.5 text-xs font-mono text-zen-subtle">{unreadCount}</span>}
                      </>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Vues Intelligentes IA */}
        {modules.aiTriage && <div className="my-2 border-t border-zen-border/60 pt-2">
          {!isCollapsed && (
            <span className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-zen-subtle block mb-1">
              {translations.aiFilters}
            </span>
          )}
          {aiSmartViews.map((view) => {
            const Icon = view.icon;
            const isActive = activeFolder === view.id;
            return (
              <button
                key={view.id}
                onClick={() => onSelectFolder(view.id)}
                className={`flex items-center gap-3 px-2.5 py-2 rounded-lg text-sm font-medium transition ${
                  isActive
                    ? "bg-zen-accent/10 text-zen-text border border-zen-accent/35"
                    : "text-zen-muted hover:text-zen-text hover:bg-zen-hover/60"
                } ${isCollapsed ? "justify-center px-0" : ""}`}
                title={view.label}
              >
                <Icon className={`w-4 h-4 shrink-0 ${view.color}`} />
                {!isCollapsed && (
                  <span className="truncate flex-1 text-left">{view.label}</span>
                )}
              </button>
            );
          })}
        </div>}
      </div>

      {/* Footer avec Palette de commande, Comptes & Paramètres */}
      <div className="p-2 border-t border-zen-border flex flex-col gap-1">
        {onOpenAddAccount && (
          <button
            onClick={onOpenAddAccount}
            title={translations.addAccountTitle}
            className={`flex items-center gap-2.5 w-full p-2 rounded-lg text-xs text-zen-muted hover:text-zen-text hover:bg-zen-hover transition ${
              isCollapsed ? "justify-center" : ""
            }`}
          >
            <UserPlus className="w-4 h-4 shrink-0 text-zen-subtle" />
            {!isCollapsed && <span>{translations.addAccount}</span>}
          </button>
        )}

        {onOpenCommandPalette && (
          <button
            onClick={onOpenCommandPalette}
            title={translations.commandsTitle}
            className={`flex items-center gap-2.5 w-full p-2 rounded-lg text-xs text-zen-muted hover:text-zen-text hover:bg-zen-hover transition ${
              isCollapsed ? "justify-center" : "justify-between"
            }`}
          >
            <div className="flex items-center gap-2.5">
              <Command className="w-4 h-4 shrink-0 text-zen-accent" />
              {!isCollapsed && <span>{translations.commands}</span>}
            </div>
            {!isCollapsed && (
              <kbd className="px-1.5 py-0.5 rounded bg-zen-elevated border border-zen-border text-[10px] text-zen-subtle font-mono">
                Ctrl+K
              </kbd>
            )}
          </button>
        )}

        {onOpenOnboarding && (
          <button
            onClick={onOpenOnboarding}
            title={translations.welcomeTitle}
            className={`flex items-center gap-2.5 w-full p-2 rounded-lg text-xs text-zen-muted hover:text-zen-text hover:bg-zen-hover transition ${
              isCollapsed ? "justify-center" : ""
            }`}
          >
            <Compass className="w-4 h-4 shrink-0 text-zen-accent" />
            {!isCollapsed && <span>{translations.welcome}</span>}
          </button>
        )}

        <button
          onClick={onOpenSettings}
          title={translations.settingsTooltip}
          className={`flex items-center gap-2.5 w-full p-2 rounded-lg text-xs text-zen-muted hover:text-zen-text hover:bg-zen-hover transition ${
            isCollapsed ? "justify-center" : ""
          }`}
        >
          <Settings className="w-4 h-4 shrink-0" />
          {!isCollapsed && <span>{translations.settings}</span>}
        </button>
      </div>
    </aside>
  );
};
