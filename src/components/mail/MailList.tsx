import React, { useState } from "react";
import { Email, Workspace } from "../../types";
import { TriageBadge } from "../ai/TriageBadge";
import { Search, Sparkles, RefreshCw, Mail, Plus, AlertCircle } from "lucide-react";

interface MailListProps {
  emails: Email[];
  selectedEmailId: string | null;
  onSelectEmail: (id: string) => void;
  onTriageAll: () => void;
  isTriaging: boolean;
  onOpenCommandPalette?: () => void;
  hasAccounts?: boolean;
  onOpenAddAccount?: () => void;
  onSyncFolder?: () => void;
  isSyncing?: boolean;
  syncError?: string | null;
  workspaces?: Workspace[];
}

export const MailList: React.FC<MailListProps> = ({
  emails,
  selectedEmailId,
  onSelectEmail,
  onTriageAll,
  isTriaging,
  onOpenCommandPalette,
  hasAccounts = true,
  onOpenAddAccount,
  onSyncFolder,
  isSyncing = false,
  syncError = null,
  workspaces = [],
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "unread" | "urgent">("all");

  const filteredEmails = emails.filter((mail) => {
    if (filter === "unread" && mail.isRead) return false;
    if (filter === "urgent" && mail.triage?.category !== "urgent") return false;
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      mail.subject.toLowerCase().includes(q) ||
      mail.fromName.toLowerCase().includes(q) ||
      mail.fromAddress.toLowerCase().includes(q) ||
      mail.snippet.toLowerCase().includes(q)
    );
  });

  return (
    <div className="w-96 h-screen flex flex-col bg-zen-bg border-r border-zen-border select-none">
      {/* Barre de recherche et actions */}
      <div className="p-3 border-b border-zen-border flex flex-col gap-2">
        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-zen-subtle absolute left-3" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Recherche instantanée..."
            className="w-full pl-9 pr-14 py-1.5 bg-zen-surface border border-zen-border rounded-lg text-sm text-zen-text placeholder-zen-subtle focus:outline-none focus:border-zen-accent transition"
          />
          {onOpenCommandPalette && (
            <button
              onClick={onOpenCommandPalette}
              title="Ouvrir la palette de commandes (Ctrl+K)"
              className="absolute right-2 px-1.5 py-0.5 rounded bg-zen-elevated border border-zen-border text-[10px] text-zen-subtle hover:text-zen-text font-mono transition"
            >
              Ctrl+K
            </button>
          )}
        </div>

        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1">
            <button
              onClick={() => setFilter("all")}
              className={`px-2 py-0.5 rounded text-xs font-medium transition ${
                filter === "all"
                  ? "bg-zen-elevated text-zen-text"
                  : "text-zen-muted hover:text-zen-text"
              }`}
            >
              Tous
            </button>
            <button
              onClick={() => setFilter("unread")}
              className={`px-2 py-0.5 rounded text-xs font-medium transition ${
                filter === "unread"
                  ? "bg-zen-elevated text-zen-text"
                  : "text-zen-muted hover:text-zen-text"
              }`}
            >
              Non lus
            </button>
            <button
              onClick={() => setFilter("urgent")}
              className={`px-2 py-0.5 rounded text-xs font-medium transition ${
                filter === "urgent"
                  ? "bg-zen-elevated text-amber-400"
                  : "text-zen-muted hover:text-zen-text"
              }`}
            >
              Urgents
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {onSyncFolder && (
              <button
                onClick={onSyncFolder}
                disabled={isSyncing || !hasAccounts}
                title="Relever les messages (Synchronisation IMAP)"
                className="p-1.5 rounded-md text-zen-muted hover:text-zen-text hover:bg-zen-hover border border-zen-border transition disabled:opacity-40"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? "animate-spin text-zen-accent" : ""}`} />
              </button>
            )}

            <button
              onClick={onTriageAll}
              disabled={isTriaging || emails.length === 0}
              title="Analyser et trier les messages avec l'IA"
              className="flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-zen-accent hover:bg-zen-accentHover text-black border border-zen-border transition disabled:opacity-40 shadow-sm"
            >
              <Sparkles className={`w-3.5 h-3.5 ${isTriaging ? "animate-spin" : ""}`} />
              <span>{isTriaging ? "Triage..." : "Trier par IA"}</span>
            </button>
          </div>
        </div>
      </div>

      {/* Liste des emails ou État vide authentique */}
      <div className="flex-1 overflow-y-auto divide-y divide-zen-border/40">
        {syncError && (
          <div className="p-3 m-2.5 rounded-xl bg-rose-950/40 border border-rose-500/50 text-rose-300 text-xs flex items-start gap-2.5 animate-in fade-in">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
            <div className="space-y-1 flex-1">
              <div className="font-semibold text-rose-200">Erreur de relève IMAP</div>
              <p className="text-[11px] leading-relaxed break-words">{syncError}</p>
              {onOpenAddAccount && (
                <button
                  onClick={onOpenAddAccount}
                  className="mt-1 px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 text-[10px] font-medium transition"
                >
                  Mettre à jour le mot de passe
                </button>
              )}
            </div>
          </div>
        )}

        {!hasAccounts ? (
          <div className="p-8 text-center flex flex-col items-center justify-center h-full space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-zen-elevated border border-zen-border flex items-center justify-center text-zen-subtle">
              <Mail className="w-6 h-6" />
            </div>
            <div>
              <div className="text-sm font-semibold text-zen-text">Aucun compte configuré</div>
              <p className="text-xs text-zen-muted max-w-xs mt-1 leading-relaxed">
                Connectez votre adresse email (IMAP/SMTP) pour commencer à synchroniser et trier vos courriels.
              </p>
            </div>
            {onOpenAddAccount && (
              <button
                onClick={onOpenAddAccount}
                className="py-2 px-4 rounded-xl bg-zen-accent hover:bg-zen-accentHover text-black font-semibold text-xs flex items-center gap-1.5 transition shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Ajouter un compte</span>
              </button>
            )}
          </div>
        ) : emails.length === 0 ? (
          <div className="p-8 text-center flex flex-col items-center justify-center h-full space-y-3 text-zen-subtle">
            <div className="w-10 h-10 rounded-xl bg-zen-elevated border border-zen-border flex items-center justify-center text-zen-subtle">
              <Mail className="w-5 h-5 opacity-40" />
            </div>
            <div>
              <div className="text-sm font-medium text-zen-muted">Ce dossier est vide</div>
              <p className="text-xs text-zen-subtle mt-0.5">Aucun message trouvé sur le serveur.</p>
            </div>
            {onSyncFolder && (
              <button
                onClick={onSyncFolder}
                disabled={isSyncing}
                className="mt-2 text-xs text-zen-accent hover:underline flex items-center gap-1 font-medium"
              >
                <RefreshCw className={`w-3 h-3 ${isSyncing ? "animate-spin" : ""}`} />
                <span>Relever maintenant</span>
              </button>
            )}
          </div>
        ) : filteredEmails.length === 0 ? (
          <div className="p-8 text-center text-zen-subtle text-xs">
            Aucun résultat correspondant aux filtres ou à la recherche.
          </div>
        ) : (
          filteredEmails.map((mail) => {
            const isSelected = mail.id === selectedEmailId;
            const matchedWorkspace = mail.workspaceId
              ? workspaces?.find((w) => w.id === mail.workspaceId)
              : undefined;
            const wsColor = matchedWorkspace?.color || "#6366f1";
            const wsName = matchedWorkspace?.name || mail.workspaceId;

            return (
              <div
                key={mail.id}
                draggable={true}
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/plain", mail.id);
                  e.dataTransfer.setData(
                    "application/json",
                    JSON.stringify({
                      emailId: mail.id,
                      sender: mail.fromAddress,
                      subject: mail.subject,
                    })
                  );
                  e.dataTransfer.effectAllowed = "move";
                }}
                onClick={() => onSelectEmail(mail.id)}
                className={`p-3.5 cursor-pointer transition-all duration-150 flex flex-col gap-1.5 ${
                  isSelected
                    ? "bg-zen-elevated border-l-2 border-l-zen-accent"
                    : "hover:bg-zen-surface"
                } ${!mail.isRead ? "font-semibold" : ""}`}
              >
                {/* Ligne Expéditeur & Date */}
                <div className="flex items-center justify-between text-xs">
                  <div className="flex items-center gap-1.5 truncate">
                    {!mail.isRead && (
                      <div className="w-1.5 h-1.5 rounded-full bg-zen-accent shrink-0" />
                    )}
                    <span className="text-zen-text truncate">{mail.fromName}</span>
                  </div>
                  <span className="text-zen-subtle text-[11px] shrink-0">
                    {mail.date}
                  </span>
                </div>

                {/* Sujet */}
                <div className="text-sm font-medium text-zen-text truncate">
                  {mail.subject}
                </div>

                {/* Badges Workspace & IA Triage */}
                {(mail.workspaceId || mail.triage) && (
                  <div className="flex items-center gap-1.5 mt-0.5 flex-wrap">
                    {mail.workspaceId && (
                      <div
                        title={`Espace : ${wsName}`}
                        className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[10px] font-medium bg-zen-elevated border border-zen-border shrink-0 max-w-fit"
                      >
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: wsColor }}
                        />
                        <span className="text-zen-muted truncate">{wsName}</span>
                      </div>
                    )}

                    {mail.triage && (
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <TriageBadge triage={mail.triage} compact />
                        <span className="text-[11px] text-zen-muted truncate italic">
                          {mail.triage.summary}
                        </span>
                      </div>
                    )}
                  </div>
                )}

                {/* Snippet si pas de triage */}
                {!mail.triage && (
                  <p className="text-xs text-zen-muted line-clamp-1">{mail.snippet}</p>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};
