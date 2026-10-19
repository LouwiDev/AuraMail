import React, { useState } from "react";
import { AITriage, Email, Workspace } from "../../types";
import { getTranslations } from "../../utils/translations";
import { TriageBadge } from "../ai/TriageBadge";
import { TriageProposalEditor } from "../ai/TriageProposalEditor";
import { buildSandboxedEmailHtml } from "@/utils/sanitize";
import {
  Trash2,
  Archive,
  Sparkles,
  Send,
  CornerDownLeft,
  Mail,
  Code,
  FileText,
  Shield,
  Loader2,
} from "lucide-react";

interface MailReaderProps {
  translations: Pick<ReturnType<typeof getTranslations>, "noMessageSelected" | "shortcuts">;
  email: Email | null;
  onSendReply?: (to: string, subject: string, body: string, replyToId: string) => Promise<void>;
  onDeleteEmail?: (emailId: string) => void;
  onTriageEmail?: () => void;
  pendingTriage?: AITriage;
  workspaces?: Workspace[];
  onUpdateTriage?: (proposal: AITriage) => void;
  onApplyTriage?: (proposal: AITriage) => void;
  onDiscardTriage?: () => void;
}

export const MailReader: React.FC<MailReaderProps> = ({
  translations,
  email,
  onSendReply,
  onDeleteEmail,
  onTriageEmail,
  pendingTriage,
  workspaces = [],
  onUpdateTriage,
  onApplyTriage,
  onDiscardTriage,
}) => {
  const [replyText, setReplyText] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [learnedNotice, setLearnedNotice] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"plain" | "html">("plain");
  const [allowExternalImages, setAllowExternalImages] = useState(false);

  if (!email) {
    return (
      <div className="reader-panel h-full flex min-w-0 flex-1 flex-col items-center justify-center text-zen-subtle select-none space-y-3">
        <div className="w-14 h-14 rounded-2xl bg-zen-elevated/60 border border-zen-border flex items-center justify-center">
          <Mail className="w-6 h-6 opacity-30 text-zen-text" />
        </div>
        <div className="text-center">
          <p className="text-sm font-medium text-zen-muted">{translations.noMessageSelected}</p>
          <p className="text-xs text-zen-subtle mt-1 font-mono">{translations.shortcuts}</p>
        </div>
      </div>
    );
  }

  const handleSendReply = async () => {
    if (!replyText.trim()) return;
    setIsSending(true);
    try {
      if (onSendReply) {
        await onSendReply(
          email.fromAddress,
          email.subject.startsWith("Re:") ? email.subject : `Re: ${email.subject}`,
          replyText,
          email.id,
        );
      }
      setLearnedNotice("Réponse envoyée avec succès !");
      setReplyText("");
    } catch (error: any) {
      setLearnedNotice(`Erreur : ${error?.toString() || error}`);
    } finally {
      setIsSending(false);
      setTimeout(() => setLearnedNotice(null), 3500);
    }
  };

  return (
    <div className="reader-panel h-full min-w-0 flex-1 flex flex-col overflow-hidden relative">
      {learnedNotice && (
        <div className="absolute top-16 right-6 z-40 bg-zen-accent text-black px-4 py-2.5 rounded-xl shadow-xl flex items-center gap-2 text-xs font-semibold animate-in fade-in slide-in-from-top-2">
          <Sparkles className="w-4 h-4 text-black animate-pulse" />
          <span>{learnedNotice}</span>
        </div>
      )}

      <div className="h-14 border-b border-zen-border/80 px-6 flex items-center justify-between shrink-0 bg-zen-surface/50">
        <div className="flex items-center gap-2 relative">
          {email.triage && <TriageBadge triage={email.triage} />}
          {onTriageEmail && (
            <button onClick={onTriageEmail} className="px-2.5 py-1 text-xs rounded-lg bg-zen-elevated border border-zen-border text-zen-muted hover:text-zen-text">
              <Sparkles className="inline w-3.5 h-3.5 mr-1" />
              {email.triage ? "Nouvelle analyse" : "Analyser ce message"}
            </button>
          )}
          {email.bodyHtml && (
            <div className="flex items-center bg-zen-elevated border border-zen-border rounded-lg p-0.5 text-xs">
              <button
                onClick={() => setViewMode("plain")}
                className={`px-2 py-0.5 rounded flex items-center gap-1 transition ${viewMode === "plain" ? "bg-zen-bg text-zen-text font-medium" : "text-zen-muted"}`}
              >
                <FileText className="w-3 h-3" />
                <span>Texte</span>
              </button>
              <button
                onClick={() => setViewMode("html")}
                className={`px-2 py-0.5 rounded flex items-center gap-1 transition ${viewMode === "html" ? "bg-zen-bg text-zen-text font-medium" : "text-zen-muted"}`}
              >
                <Code className="w-3 h-3" />
                <span>HTML</span>
              </button>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 text-zen-muted">
          <button title="Archiver" className="p-2 rounded-lg hover:bg-zen-hover hover:text-zen-text transition">
            <Archive className="w-4 h-4" />
          </button>
          <button onClick={() => onDeleteEmail && onDeleteEmail(email.id)} title="Supprimer" className="p-2 rounded-lg hover:bg-zen-hover hover:text-red-400 transition">
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-6 xl:px-10 space-y-6">
        <div>
          <h1 className="text-[22px] font-semibold text-zen-text tracking-tight mb-4">{email.subject}</h1>
          <div className="flex items-center justify-between text-sm border-b border-zen-border pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-zen-accent/20 border border-zen-accent/30 flex items-center justify-center font-medium text-zen-accent text-sm">
                {(email.fromName || email.fromAddress)[0]?.toUpperCase() || "M"}
              </div>
              <div>
                <div className="font-medium text-zen-text">{email.fromName || email.fromAddress}</div>
                <div className="text-xs text-zen-subtle">{email.fromAddress}</div>
              </div>
            </div>
            <div className="text-xs text-zen-subtle">{email.date}</div>
          </div>
        </div>

        {pendingTriage && (
          <section className="p-4 rounded-xl border border-zen-accent/40 bg-zen-elevated space-y-3" aria-label="Proposition IA à valider">
            <h2 className="text-sm font-semibold text-zen-text">Proposition IA — non appliquée</h2>
            <TriageProposalEditor proposal={pendingTriage} workspaces={workspaces} onChange={(updated) => onUpdateTriage?.(updated)} />
            <p className="text-xs text-zen-subtle">Pourquoi : {pendingTriage.reasoning}</p>
            {pendingTriage.evidence.length > 0 && <p className="text-xs text-zen-subtle">Indices : {pendingTriage.evidence.join(" · ")}</p>}
            <div className="flex gap-2">
              <button disabled={!((pendingTriage.categoryConfidence === "needs_review" || pendingTriage.category) && (pendingTriage.priorityConfidence === "needs_review" || pendingTriage.priorityScore) && (pendingTriage.workspaceConfidence === "needs_review" || pendingTriage.assignedWorkspaceId) && pendingTriage.summary.trim())} onClick={() => void onApplyTriage?.(pendingTriage)} className="px-3 py-1 rounded bg-zen-accent text-black text-xs font-semibold disabled:opacity-40">Appliquer</button>
              <button onClick={onDiscardTriage} className="px-3 py-1 rounded border border-zen-border text-xs">Écarter</button>
            </div>
          </section>
        )}

        {email.triage && (
          <div className="p-3.5 rounded-xl bg-zen-elevated/70 border border-zen-border/70 flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zen-accent">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Analyse AuraMail IA :</span>
            </div>
            <p className="text-xs text-zen-muted leading-relaxed">{email.triage.reasoning}</p>
          </div>
        )}

        {viewMode === "html" && email.bodyHtml ? (
          <div className="space-y-2">
            {!allowExternalImages && (
              <div className="p-2.5 rounded-lg bg-zen-elevated border border-zen-border flex items-center justify-between text-xs text-zen-muted">
                <div className="flex items-center gap-2">
                  <Shield className="w-4 h-4 text-zen-accent shrink-0" />
                  <span>Images externes bloquées pour protéger votre vie privée (Anti-tracking).</span>
                </div>
                <button onClick={() => setAllowExternalImages(true)} className="px-2 py-1 rounded bg-zen-bg border border-zen-border hover:text-zen-text text-[11px]">Afficher les images</button>
              </div>
            )}
            <iframe sandbox="allow-popups" srcDoc={buildSandboxedEmailHtml(email.bodyHtml, allowExternalImages)} className="w-full min-h-[350px] border border-zen-border/50 rounded-xl bg-zen-bg" title="Corps de l'email" />
          </div>
        ) : (
          <div className="text-sm text-zen-text leading-relaxed whitespace-pre-wrap select-text">{email.bodyPlain || email.snippet}</div>
        )}

        <div className="pt-2">
          <div className="border border-zen-border rounded-xl bg-zen-surface focus-within:border-zen-accent transition p-3 flex flex-col gap-2">
            <textarea
              value={replyText}
              onChange={(event) => setReplyText(event.target.value)}
              onKeyDown={(event) => {
                if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                  event.preventDefault();
                  if (replyText.trim() && !isSending) handleSendReply();
                }
              }}
              placeholder="Rédigez votre réponse..."
              rows={4}
              className="w-full bg-transparent text-sm text-zen-text placeholder-zen-subtle focus:outline-none resize-none"
            />
            <div className="flex items-center justify-between pt-2 border-t border-zen-border/50">
              <div className="text-[11px] text-zen-subtle flex items-center gap-1">
                <CornerDownLeft className="w-3 h-3" />
                <span>Ctrl+Entrée</span>
              </div>
              <button disabled={!replyText.trim() || isSending} onClick={handleSendReply} className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-zen-accent hover:bg-zen-accentHover text-black font-semibold text-xs transition disabled:opacity-40">
                {isSending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                <span>{isSending ? "Envoi..." : "Envoyer"}</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
