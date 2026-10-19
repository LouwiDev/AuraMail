import React, { useState } from "react";
import { AITriage, Email, EmailTag, Workspace } from "../../types";
import { TriageBadge } from "../ai/TriageBadge";
import { TriageProposalEditor } from "../ai/TriageProposalEditor";
import { parseTagFolderPath } from "../../utils/tagFolders";
import { matchesSearchText } from "../../utils/textSearch";
import { getTranslations } from "../../utils/translations";
import { BuiltInModules, DEFAULT_PREFERENCES } from "../../utils/preferences";
import { Search, Sparkles, RefreshCw, Mail, Plus, AlertCircle, FolderOpen } from "lucide-react";

interface MailListProps {
  translations: Pick<ReturnType<typeof getTranslations>, "search" | "all" | "unread" | "urgentFilter" | "analyzeSelection" | "tag" | "allTags" | "createTag" | "add" | "recentMessages" | "analyzeRecent" | "noTagMessages" | "noTagHint" | "noAccount" | "connectAccount" | "addEmailAccount" | "emptyFolder" | "noServerMessages" | "noSearchResults" | "newTagLabel" | "recentTriageLabel" | "analyzing" | "cancel" | "retry" | "tagViewHeader" | "messageCount" | "triageProgress" | "pendingProposals" | "pendingProposalsHint" | "applyProposals" | "applyProposal" | "discardProposal" | "proposalReason" | "proposalEvidence" | "selectProposal" | "syncErrorTitle" | "updatePassword" | "paletteTitle" | "syncTooltip" | "analyzeRecentTooltip" | "pendingAria">;
  modules?: BuiltInModules;
  emails: Email[];
  selectedEmailId: string | null;
  onSelectEmail: (id: string) => void;
  onTriageAll: (emailIds?: string[]) => void;
  onTriageRecent: (count: number) => void;
  isTriaging: boolean;
  pendingTriage?: Record<string, AITriage>;
  triageProgress?: { done: number; total: number; successTarget?: number } | null;
  triageError?: string | null;
  onApplyTriage?: (emailIds: string[]) => void;
  onUpdateTriage?: (emailId: string, proposal: AITriage) => void;
  onDiscardTriage?: (emailId: string) => void;
  onRetryTriage?: () => void;
  onCancelTriage?: () => void;
  onOpenCommandPalette?: () => void;
  hasAccounts?: boolean;
  onOpenAddAccount?: () => void;
  onSyncFolder?: () => void;
  isSyncing?: boolean;
  syncError?: string | null;
  workspaces?: Workspace[];
  emailTags?: EmailTag[];
  onCreateTag?: (name: string) => Promise<EmailTag>;
  onSetTag?: (emailId: string, tagId: number, assigned: boolean) => Promise<void>;
  activeFolder?: string;
  activeTagName?: string;
}

export const MailList: React.FC<MailListProps> = ({
  translations,
  modules = DEFAULT_PREFERENCES.modules,
  emails,
  selectedEmailId,
  onSelectEmail,
  onTriageAll,
  onTriageRecent,
  isTriaging,
  pendingTriage = {},
  triageProgress,
  triageError,
  onApplyTriage,
  onUpdateTriage,
  onDiscardTriage,
  onRetryTriage,
  onCancelTriage,
  onOpenCommandPalette,
  hasAccounts = true,
  onOpenAddAccount,
  onSyncFolder,
  isSyncing = false,
  syncError = null,
  workspaces = [],
  emailTags = [],
  onCreateTag,
  onSetTag,
  activeFolder = "inbox",
  activeTagName,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "unread" | "urgent">("all");
  const [selectedTriageIds, setSelectedTriageIds] = useState<string[]>([]);
  const [recentTriageCount, setRecentTriageCount] = useState("10");
  const [selectedTagId, setSelectedTagId] = useState<number | "all">("all");
  const tagViewId = parseTagFolderPath(activeFolder);
  React.useEffect(() => {
    setSelectedTagId("all");
  }, [activeFolder]);
  const [newTagName, setNewTagName] = useState("");
  const [tagError, setTagError] = useState<string | null>(null);
  const recentTriageTarget = Math.min(500, Math.max(1, Math.floor(Number(recentTriageCount)) || 1));
  const [selectedProposalIds, setSelectedProposalIds] = useState<string[]>([]);
  React.useEffect(() => {
    setSelectedProposalIds((selected) => selected.filter((id) => !!pendingTriage[id]));
  }, [pendingTriage]);
  const pendingEntries = Object.entries(pendingTriage).filter(([id]) => emails.some((email) => email.id === id));
  const isTriageReady = (proposal?: AITriage) => !!proposal
    && (proposal.categoryConfidence === "needs_review" || !!proposal.category)
    && (proposal.priorityConfidence === "needs_review" || !!proposal.priorityScore)
    && (proposal.workspaceConfidence === "needs_review" || !!proposal.assignedWorkspaceId)
    && !!proposal.summary.trim();
  const selectedProposalsReady = selectedProposalIds.length > 0 && selectedProposalIds.every((id) => {
    const proposal = pendingTriage[id];
    return isTriageReady(proposal);
  });

  const requiredTagId = tagViewId ?? (selectedTagId === "all" ? null : selectedTagId);
  const filteredEmails = emails.filter((mail) => {
    if (filter === "unread" && mail.isRead) return false;
    if (filter === "urgent" && (mail.triage?.category !== "urgent" || mail.triage.categoryConfidence !== "reliable")) return false;
    if (requiredTagId !== null && !(mail.tags || []).some((tag) => tag.id === requiredTagId)) return false;
    if (!searchQuery) return true;
    return matchesSearchText(
      [mail.subject, mail.fromName, mail.fromAddress, mail.snippet, ...(mail.tags || []).map((tag) => tag.name)],
      searchQuery,
    );
  });

  return (
    <div className="mail-list-panel h-full shrink-0 flex flex-col border-r border-zen-border/80 select-none">
      {/* Barre de recherche et actions */}
      <div className="p-3 border-b border-zen-border/80 flex flex-col gap-2.5 bg-zen-surface/50">
        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-zen-subtle absolute left-3" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={translations.search}
            className="w-full pl-9 pr-14 py-1.5 bg-zen-surface border border-zen-border rounded-lg text-sm text-zen-text placeholder-zen-subtle focus:outline-none focus:border-zen-accent transition"
          />
          {onOpenCommandPalette && (
            <button
              onClick={onOpenCommandPalette}
              title={translations.paletteTitle}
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
              {translations.all}
            </button>
            <button
              onClick={() => setFilter("unread")}
              className={`px-2 py-0.5 rounded text-xs font-medium transition ${
                filter === "unread"
                  ? "bg-zen-elevated text-zen-text"
                  : "text-zen-muted hover:text-zen-text"
              }`}
            >
              {translations.unread}
            </button>
            <button
              onClick={() => setFilter("urgent")}
              className={`px-2 py-0.5 rounded text-xs font-medium transition ${
                filter === "urgent"
                  ? "bg-zen-elevated text-amber-400"
                  : "text-zen-muted hover:text-zen-text"
              }`}
            >
              {translations.urgentFilter}
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            {onSyncFolder && (
              <button
                onClick={onSyncFolder}
                disabled={isSyncing || !hasAccounts}
                title={translations.syncTooltip}
                className="p-1.5 rounded-md text-zen-muted hover:text-zen-text hover:bg-zen-hover border border-zen-border transition disabled:opacity-40"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? "animate-spin text-zen-accent" : ""}`} />
              </button>
            )}

            {modules.aiTriage && <button
              onClick={() => onTriageAll(selectedTriageIds)}
              disabled={isTriaging || selectedTriageIds.length === 0}
              title={selectedTriageIds.length ? `${translations.analyzeSelection} (${selectedTriageIds.length})` : translations.analyzeSelection}
              className="flex items-center gap-1 px-2.5 py-1 rounded-md text-xs font-semibold bg-zen-accent hover:bg-zen-accentHover text-black border border-zen-border transition disabled:opacity-40 shadow-sm"
            >
              <Sparkles className={`w-3.5 h-3.5 ${isTriaging ? "animate-spin" : ""}`} />
              <span>{isTriaging ? translations.analyzing : selectedTriageIds.length ? `${translations.analyzeSelection} (${selectedTriageIds.length})` : translations.analyzeSelection}</span>
            </button>}
          </div>
        </div>
        {tagViewId !== null && (
          <div className="flex items-center justify-between text-[11px] text-zen-muted">
            <span>{translations.tagViewHeader(activeTagName || translations.tag)}</span>
            <span>{translations.messageCount(emails.length)}</span>
          </div>
        )}
        {modules.emailTags && emailTags.length > 0 && tagViewId === null && (
          <label className="flex items-center gap-2 text-[11px] text-zen-muted">
            {translations.tag}
            <select aria-label={translations.allTags} value={selectedTagId} onChange={(event) => setSelectedTagId(event.target.value === "all" ? "all" : Number(event.target.value))} className="flex-1 rounded border border-zen-border bg-zen-surface px-2 py-1 text-zen-text">
              <option value="all">{translations.allTags}</option>
              {emailTags.map((tag) => <option key={tag.id} value={tag.id}>{tag.name}</option>)}
            </select>
          </label>
        )}
        {modules.emailTags && onCreateTag && tagViewId === null && <form className="flex gap-1" onSubmit={async (event) => {
          event.preventDefault(); setTagError(null);
          try { const tag = await onCreateTag(newTagName); setNewTagName(""); setSelectedTagId(tag.id); }
          catch (error) { setTagError(String(error)); }
        }}>
          <input aria-label={translations.newTagLabel} value={newTagName} maxLength={40} onChange={(event) => setNewTagName(event.target.value)} placeholder={translations.createTag} className="min-w-0 flex-1 rounded border border-zen-border bg-zen-surface px-2 py-1 text-[11px] text-zen-text" />
          <button type="submit" disabled={!newTagName.trim()} className="rounded border border-zen-border px-2 text-[11px] text-zen-text disabled:opacity-40">{translations.add}</button>
        </form>}
        {tagError && <p role="alert" className="text-[10px] text-rose-400">{tagError}</p>}
        {modules.aiTriage && <div className="flex items-center justify-end gap-2 text-[11px] text-zen-subtle">
          <label htmlFor="recent-triage-count">{translations.recentMessages}</label>
          <input
            id="recent-triage-count"
            aria-label={translations.recentTriageLabel}
            type="number"
            min={1}
            max={500}
            value={recentTriageCount}
            onChange={(event) => {
              setRecentTriageCount(event.target.value);
            }}
            disabled={isTriaging || emails.length === 0}
            className="w-14 rounded border border-zen-border bg-zen-surface px-2 py-1 text-right text-zen-text disabled:opacity-50"
          />
          <button
            type="button"
            onClick={() => onTriageRecent(recentTriageTarget)}
            disabled={isTriaging || emails.length === 0}
            title={translations.analyzeRecentTooltip(recentTriageTarget)}
            className="rounded border border-zen-border bg-zen-elevated px-2 py-1 text-zen-text hover:bg-zen-hover disabled:opacity-40"
          >
            <Sparkles className="mr-1 inline h-3 w-3" />{translations.analyzeRecent}
          </button>
        </div>}
      </div>

      {/* Liste des emails ou État vide authentique */}
      <div className="flex-1 overflow-y-auto divide-y divide-zen-border/40">
        {isTriaging && (
          <div className="m-3 p-3 rounded-xl border border-zen-border bg-zen-elevated text-xs flex items-center justify-between">
            <span className="text-zen-muted">{translations.triageProgress(triageProgress?.done ?? 0, triageProgress?.total ?? 0, triageProgress?.successTarget)}</span>
            {onCancelTriage && <button onClick={onCancelTriage} className="text-amber-400 hover:text-amber-300">{translations.cancel}</button>}
          </div>
        )}
        {triageError && (
          <div className="m-3 p-3 rounded-xl border border-rose-500/40 bg-rose-950/30 text-xs text-rose-300">
            <p>{triageError}</p>
            {onRetryTriage && <button onClick={onRetryTriage} className="mt-2 underline">{translations.retry}</button>}
          </div>
        )}
        {pendingEntries.length > 0 && (
          <section className="m-3 rounded-xl border border-zen-accent/40 bg-zen-elevated/50 overflow-hidden" aria-label={translations.pendingAria}>
            <div className="p-3 border-b border-zen-border flex items-center justify-between gap-2">
              <div><h2 className="text-xs font-semibold text-zen-text">{translations.pendingProposals(pendingEntries.length)}</h2><p className="text-[11px] text-zen-subtle">{translations.pendingProposalsHint}</p></div>
              {selectedProposalIds.length > 0 && onApplyTriage && <button disabled={!selectedProposalsReady} onClick={() => onApplyTriage(selectedProposalIds)} className="px-2.5 py-1 rounded-lg bg-zen-accent text-black text-[11px] font-semibold disabled:opacity-40">{translations.applyProposals(selectedProposalIds.length)}</button>}
            </div>
            {pendingEntries.map(([id, proposal]) => {
              const mail = emails.find((entry) => entry.id === id);
              if (!mail) return null;
              const selected = selectedProposalIds.includes(id);
              return (
                <article key={id} className="p-3 border-b last:border-b-0 border-zen-border/60 text-xs space-y-2">
                  <div className="flex items-start gap-2">
                    <input aria-label={translations.selectProposal(mail.subject)} type="checkbox" checked={selected} onChange={(event) => setSelectedProposalIds((current) => event.target.checked ? [...current, id] : current.filter((item) => item !== id))} className="mt-0.5 accent-zen-accent" />
                    <div className="min-w-0 flex-1"><div className="font-medium text-zen-text truncate">{mail.subject}</div><div className="text-zen-subtle truncate">{mail.fromName}</div></div>
                    <button onClick={() => onDiscardTriage?.(id)} className="text-zen-muted hover:text-rose-400">{translations.discardProposal}</button>
                  </div>
                  <TriageProposalEditor proposal={proposal} workspaces={workspaces} onChange={(updated) => onUpdateTriage?.(id, updated)} />
                  <p className="text-zen-subtle">{translations.proposalReason} {proposal.reasoning}</p>
                  {proposal.evidence.length > 0 && <p className="text-zen-subtle">{translations.proposalEvidence} {proposal.evidence.join(" · ")}</p>}
                  <button disabled={!isTriageReady(proposal)} onClick={() => onApplyTriage?.([id])} className="px-2.5 py-1 rounded-lg bg-zen-accent text-black text-[11px] font-semibold disabled:opacity-40">{translations.applyProposal}</button>
                </article>
              );
            })}
          </section>
        )}
        {syncError && (
          <div className="p-3 m-2.5 rounded-xl bg-rose-950/40 border border-rose-500/50 text-rose-300 text-xs flex items-start gap-2.5 animate-in fade-in">
            <AlertCircle className="w-4 h-4 shrink-0 text-rose-400 mt-0.5" />
            <div className="space-y-1 flex-1">
              <div className="font-semibold text-rose-200">{translations.syncErrorTitle}</div>
              <p className="text-[11px] leading-relaxed break-words">{syncError}</p>
              {onOpenAddAccount && (
                <button
                  onClick={onOpenAddAccount}
                  className="mt-1 px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 text-[10px] font-medium transition"
                >
                  {translations.updatePassword}
                </button>
              )}
            </div>
          </div>
        )}

        {tagViewId !== null && filteredEmails.length === 0 ? (
          <div className="p-8 text-center flex flex-col items-center justify-center h-full space-y-3 text-zen-subtle">
            <FolderOpen className="h-8 w-8 opacity-40" />
            <div className="text-sm font-medium text-zen-muted">{translations.noTagMessages(activeTagName || translations.tag)}</div>
            <p className="text-xs">{translations.noTagHint}</p>
          </div>
        ) : !hasAccounts ? (
          <div className="p-8 text-center flex flex-col items-center justify-center h-full space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-zen-elevated border border-zen-border flex items-center justify-center text-zen-subtle">
              <Mail className="w-6 h-6" />
            </div>
            <div>
              <div className="text-sm font-semibold text-zen-text">{translations.noAccount}</div>
              <p className="text-xs text-zen-muted max-w-xs mt-1 leading-relaxed">
                {translations.connectAccount}
              </p>
            </div>
            {onOpenAddAccount && (
              <button
                onClick={onOpenAddAccount}
                className="py-2 px-4 rounded-xl bg-zen-accent hover:bg-zen-accentHover text-black font-semibold text-xs flex items-center gap-1.5 transition shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{translations.addEmailAccount}</span>
              </button>
            )}
          </div>
        ) : emails.length === 0 ? (
          <div className="p-8 text-center flex flex-col items-center justify-center h-full space-y-3 text-zen-subtle">
            <div className="w-10 h-10 rounded-xl bg-zen-elevated border border-zen-border flex items-center justify-center text-zen-subtle">
              <Mail className="w-5 h-5 opacity-40" />
            </div>
            <div>
              <div className="text-sm font-medium text-zen-muted">{translations.emptyFolder}</div>
              <p className="text-xs text-zen-subtle mt-0.5">{translations.noServerMessages}</p>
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
            {translations.noSearchResults}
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
                className={`mx-2 my-1.5 rounded-lg border p-3 cursor-pointer transition-all duration-150 flex flex-col gap-1.5 ${
                  isSelected
                    ? "bg-zen-elevated border-zen-accent/40 shadow-[inset_2px_0_0_var(--zen-accent)]"
                    : "border-transparent hover:border-zen-border/70 hover:bg-zen-surface"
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

                <label className="flex items-center gap-2 text-[10px] text-zen-subtle" onClick={(event) => event.stopPropagation()}>
                  <input type="checkbox" aria-label={`Sélectionner ${mail.subject} pour le tri IA`} checked={selectedTriageIds.includes(mail.id)} onChange={(event) => setSelectedTriageIds((current) => event.target.checked ? [...current, mail.id] : current.filter((id) => id !== mail.id))} className="accent-zen-accent" />
                  {translations.analyzeSelection}
                </label>
                {/* Sujet */}
                <div className="text-sm font-medium text-zen-text truncate">
                  {mail.subject}
                </div>

                {/* Badges Workspace & IA Triage */}
                {(mail.workspaceId || mail.triage || mail.tags?.length || (onSetTag && emailTags.length > 0)) && (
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
                    {(mail.tags || []).map((tag) => (
                      <button key={tag.id} type="button" onClick={(event) => { event.stopPropagation(); setSelectedTagId(tag.id); }} title={`Filtrer par ${tag.name}`} className="rounded-full border border-zen-accent/40 bg-zen-accent/10 px-2 py-0.5 text-[10px] text-zen-accent">{tag.name}</button>
                    ))}
                    {modules.emailTags && onSetTag && emailTags.map((tag) => {
                      const assigned = (mail.tags || []).some((item) => item.id === tag.id);
                      return <button key={`toggle-${tag.id}`} type="button" onClick={(event) => { event.stopPropagation(); void onSetTag(mail.id, tag.id, !assigned); }} title={`${assigned ? "Retirer" : "Ajouter"} le tag ${tag.name}`} className={`rounded border px-1.5 py-0.5 text-[10px] ${assigned ? "border-zen-accent text-zen-accent" : "border-zen-border text-zen-subtle"}`}>{assigned ? `✓ ${tag.name}` : `+ ${tag.name}`}</button>;
                    })}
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
