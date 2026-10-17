import React from "react";
import {
  Inbox,
  Star,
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
} from "lucide-react";
import { Workspace } from "../../types";
import { WorkspaceSwitcher } from "../workspace/WorkspaceSwitcher";

interface ZenSidebarProps {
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
}

export const ZenSidebar: React.FC<ZenSidebarProps> = ({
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
}) => {
  const folders = [
    { id: "inbox", label: "Boîte de réception", icon: Inbox, count: folderCounts["inbox"] },
    { id: "starred", label: "Épinglés", icon: Star, count: folderCounts["starred"] },
    { id: "sent", label: "Envoyés", icon: Send, count: folderCounts["sent"] },
    { id: "archive", label: "Archives", icon: Archive, count: folderCounts["archive"] },
    { id: "trash", label: "Corbeille", icon: Trash2, count: folderCounts["trash"] },
  ];

  const aiSmartViews = [
    { id: "ai_urgent", label: "Prioritaires IA", icon: Sparkles, color: "text-amber-400" },
    { id: "ai_action", label: "Actions requises", icon: Bot, color: "text-indigo-400" },
  ];

  return (
    <aside
      className={`h-screen flex flex-col bg-zen-surface border-r border-zen-border select-none transition-all duration-200 ${
        isCollapsed ? "w-16" : "w-64"
      }`}
    >
      {/* Header avec Logo & Toggle Zen */}
      <div className="flex items-center justify-between px-3 h-14 border-b border-zen-border">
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
          title={isCollapsed ? "Développer la barre latérale" : "Réduire la barre"}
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
            title="Écrire un nouveau message"
            className={`w-full flex items-center justify-center gap-2 py-2 px-3 rounded-xl bg-zen-accent hover:bg-zen-accentHover text-black font-semibold text-xs transition shadow-sm ${
              isCollapsed ? "px-0" : ""
            }`}
          >
            <PenSquare className="w-4 h-4 shrink-0" />
            {!isCollapsed && <span>Écrire un message</span>}
          </button>
        </div>
      )}

      {/* Switcher de Workspaces */}
      <WorkspaceSwitcher
        workspaces={workspaces}
        activeId={activeWorkspaceId}
        onSelect={onSelectWorkspace}
        isCollapsed={isCollapsed}
      />

      {/* Navigation Principale des Dossiers */}
      <div className="flex-1 overflow-y-auto px-2 py-3 flex flex-col gap-1">
        {folders.map((folder) => {
          const Icon = folder.icon;
          const isActive = activeFolder === folder.id;
          return (
            <button
              key={folder.id}
              onClick={() => onSelectFolder(folder.id)}
              className={`flex items-center gap-3 px-2.5 py-2 rounded-lg text-sm font-medium transition ${
                isActive
                  ? "bg-zen-elevated text-zen-text border border-zen-border"
                  : "text-zen-muted hover:text-zen-text hover:bg-zen-hover/60"
              } ${isCollapsed ? "justify-center px-0" : ""}`}
              title={folder.label}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {!isCollapsed && (
                <>
                  <span className="truncate flex-1 text-left">{folder.label}</span>
                  {typeof folder.count === "number" && folder.count > 0 && (
                    <span className="text-xs px-1.5 py-0.2 rounded-full bg-zen-elevated text-zen-subtle font-mono">
                      {folder.count}
                    </span>
                  )}
                </>
              )}
            </button>
          );
        })}

        {/* Vues Intelligentes IA */}
        <div className="my-2 border-t border-zen-border/60 pt-2">
          {!isCollapsed && (
            <span className="px-2.5 text-[11px] font-semibold uppercase tracking-wider text-zen-subtle block mb-1">
              Filtres IA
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
                    ? "bg-zen-elevated text-zen-text border border-zen-border"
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
        </div>
      </div>

      {/* Footer avec Palette de commande, Comptes & Paramètres */}
      <div className="p-2 border-t border-zen-border flex flex-col gap-1">
        {onOpenAddAccount && (
          <button
            onClick={onOpenAddAccount}
            title="Ajouter un compte email"
            className={`flex items-center gap-2.5 w-full p-2 rounded-lg text-xs text-zen-muted hover:text-zen-text hover:bg-zen-hover transition ${
              isCollapsed ? "justify-center" : ""
            }`}
          >
            <UserPlus className="w-4 h-4 shrink-0 text-zen-subtle" />
            {!isCollapsed && <span>Ajouter un compte</span>}
          </button>
        )}

        {onOpenCommandPalette && (
          <button
            onClick={onOpenCommandPalette}
            title="Palette de commandes (Ctrl+K)"
            className={`flex items-center gap-2.5 w-full p-2 rounded-lg text-xs text-zen-muted hover:text-zen-text hover:bg-zen-hover transition ${
              isCollapsed ? "justify-center" : "justify-between"
            }`}
          >
            <div className="flex items-center gap-2.5">
              <Command className="w-4 h-4 shrink-0 text-zen-accent" />
              {!isCollapsed && <span>Commandes</span>}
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
            title="Guide de démarrage & Bienvenue"
            className={`flex items-center gap-2.5 w-full p-2 rounded-lg text-xs text-zen-muted hover:text-zen-text hover:bg-zen-hover transition ${
              isCollapsed ? "justify-center" : ""
            }`}
          >
            <Compass className="w-4 h-4 shrink-0 text-zen-accent" />
            {!isCollapsed && <span>Guide de bienvenue</span>}
          </button>
        )}

        <button
          onClick={onOpenSettings}
          title="Paramètres IA & Comptes"
          className={`flex items-center gap-2.5 w-full p-2 rounded-lg text-xs text-zen-muted hover:text-zen-text hover:bg-zen-hover transition ${
            isCollapsed ? "justify-center" : ""
          }`}
        >
          <Settings className="w-4 h-4 shrink-0" />
          {!isCollapsed && <span>Paramètres</span>}
        </button>
      </div>
    </aside>
  );
};
