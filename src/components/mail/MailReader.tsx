import React, { useState } from "react";
import { Email, EmailCategory, PriorityScore } from "../../types";
import { TriageBadge } from "../ai/TriageBadge";
import { buildSandboxedEmailHtml } from "@/utils/sanitize";
import {
  Trash2,
  Archive,
  Sparkles,
  Send,
  CornerDownLeft,
  SlidersHorizontal,
  Check,
  Wand2,
  Mail,
  Code,
  FileText,
  Shield,
  Loader2,
} from "lucide-react";

interface MailReaderProps {
  email: Email | null;
  onGenerateAIReply: (email: Email, intent: string) => Promise<string>;
  onCorrectTriage?: (
    email: Email,
    newCategory: EmailCategory,
    newPriority: PriorityScore,
    userNote?: string
  ) => void;
  onSendReply?: (to: string, subject: string, body: string, replyToId: string) => Promise<void>;
  onDeleteEmail?: (emailId: string) => void;
}

export const MailReader: React.FC<MailReaderProps> = ({
  email,
  onGenerateAIReply,
  onCorrectTriage,
  onSendReply,
  onDeleteEmail,
}) => {
  const [replyText, setReplyText] = useState("");
  const [isGenerating, setIsGenerating] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isCorrectionOpen, setIsCorrectionOpen] = useState(false);
  const [selectedCat, setSelectedCat] = useState<EmailCategory>("action_required");
  const [selectedPrio, setSelectedPrio] = useState<PriorityScore>(3);
  const [note, setNote] = useState("");
  const [learnedNotice, setLearnedNotice] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<"plain" | "html">("plain");
  const [allowExternalImages, setAllowExternalImages] = useState(false);

  if (!email) {
    return (
      <div className="flex-1 h-screen flex flex-col items-center justify-center text-zen-subtle bg-zen-surface/30 select-none space-y-3">
        <div className="w-14 h-14 rounded-2xl bg-zen-elevated/60 border border-zen-border flex items-center justify-center">
          <Mail className="w-6 h-6 opacity-30 text-zen-text" />
        </div>
        <div className="text-center">
          <p className="text-sm font-medium text-zen-muted">Sélectionnez un message pour le lire</p>
          <p className="text-xs text-zen-subtle mt-1 font-mono">
            Raccourcis : [Ctrl+K] Palette • [Ctrl+Entrée] Envoyer
          </p>
        </div>
      </div>
    );
  }

  const handleQuickReplyClick = async (suggestion: string) => {
    setIsGenerating(true);
    try {
      const generated = await onGenerateAIReply(email, suggestion);
      setReplyText(generated);
    } catch (e) {
      console.error(e);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleSaveCorrection = () => {
    if (onCorrectTriage) {
      onCorrectTriage(email, selectedCat, selectedPrio, note || undefined);
    }
    setIsCorrectionOpen(false);
    setLearnedNotice(
      `L'IA a mémorisé votre règle pour "${email.fromName}" (${selectedCat}).`
    );
    setTimeout(() => setLearnedNotice(null), 4000);
  };

  const handleSendReply = async () => {
    if (!replyText.trim()) return;
    setIsSending(true);
    try {
      if (onSendReply) {
        await onSendReply(
          email.fromAddress,
          email.subject.startsWith("Re:") ? email.subject : `Re: ${email.subject}`,
          replyText,
          email.id
        );
      }
      setLearnedNotice("Réponse envoyée avec succès !");
      setReplyText("");
    } catch (e: any) {
      setLearnedNotice(`Erreur : ${e?.toString() || e}`);
    } finally {
      setIsSending(false);
      setTimeout(() => setLearnedNotice(null), 3500);
    }
  };

  return (
    <div className="flex-1 h-screen flex flex-col bg-zen-surface overflow-hidden relative">
      {/* Toast d'apprentissage IA */}
      {learnedNotice && (
        <div className="absolute top-16 right-6 z-40 bg-zen-accent text-black px-4 py-2.5 rounded-xl shadow-xl flex items-center gap-2 text-xs font-semibold animate-in fade-in slide-in-from-top-2">
          <Sparkles className="w-4 h-4 text-black animate-pulse" />
          <span>{learnedNotice}</span>
        </div>
      )}

      {/* Barre d'action supérieure */}
      <div className="h-14 border-b border-zen-border px-6 flex items-center justify-between shrink-0 bg-zen-surface">
        <div className="flex items-center gap-2 relative">
          {email.triage && <TriageBadge triage={email.triage} />}
          <button
            onClick={() => {
              if (email.triage) {
                setSelectedCat(email.triage.category);
                setSelectedPrio(email.triage.priorityScore);
              }
              setIsCorrectionOpen(!isCorrectionOpen);
            }}
            title="Apprendre à l'IA : corriger cette classification"
            className="flex items-center gap-1.5 px-2.5 py-1 text-xs rounded-lg bg-zen-elevated hover:bg-zen-hover border border-zen-border text-zen-muted hover:text-zen-text transition"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-zen-accent" />
            <span>Corriger / Entraîner l'IA</span>
          </button>

          {/* Sélecteur Format HTML / Texte */}
          {email.bodyHtml && (
            <div className="flex items-center bg-zen-elevated border border-zen-border rounded-lg p-0.5 text-xs">
              <button
                onClick={() => setViewMode("plain")}
                className={`px-2 py-0.5 rounded flex items-center gap-1 transition ${
                  viewMode === "plain" ? "bg-zen-bg text-zen-text font-medium" : "text-zen-muted"
                }`}
              >
                <FileText className="w-3 h-3" />
                <span>Texte</span>
              </button>
              <button
                onClick={() => setViewMode("html")}
                className={`px-2 py-0.5 rounded flex items-center gap-1 transition ${
                  viewMode === "html" ? "bg-zen-bg text-zen-text font-medium" : "text-zen-muted"
                }`}
              >
                <Code className="w-3 h-3" />
                <span>HTML</span>
              </button>
            </div>
          )}

          {/* Popover de correction et d'apprentissage */}
          {isCorrectionOpen && (
            <div className="absolute top-10 left-0 w-80 bg-zen-surface border border-zen-border rounded-xl shadow-2xl p-4 z-50 text-xs flex flex-col gap-3 animate-in fade-in">
              <div className="font-semibold text-zen-text flex items-center gap-1.5 border-b border-zen-border/60 pb-2">
                <Sparkles className="w-3.5 h-3.5 text-zen-accent" />
                <span>Règle d'apprentissage continu</span>
              </div>

              <div>
                <label className="block text-zen-muted mb-1 font-medium">Catégorie cible</label>
                <select
                  value={selectedCat}
                  onChange={(e) => setSelectedCat(e.target.value as EmailCategory)}
                  className="w-full bg-zen-bg border border-zen-border rounded-md px-2 py-1 text-zen-text focus:outline-none focus:border-zen-accent"
                >
                  <option value="urgent">Urgent</option>
                  <option value="action_required">Action requise</option>
                  <option value="newsletter">Newsletter</option>
                  <option value="receipt">Reçu / Facture</option>
                  <option value="low_priority">Info / Basse priorité</option>
                </select>
              </div>

              <div>
                <label className="block text-zen-muted mb-1 font-medium">
                  Priorité ({selectedPrio}/5)
                </label>
                <div className="flex gap-1">
                  {[1, 2, 3, 4, 5].map((score) => (
                    <button
                      key={score}
                      onClick={() => setSelectedPrio(score as PriorityScore)}
                      className={`flex-1 py-1 rounded border text-center font-bold ${
                        selectedPrio === score
                          ? "bg-zen-accent text-black border-zen-accent"
                          : "bg-zen-bg border-zen-border text-zen-muted hover:text-zen-text"
                      }`}
                    >
                      {score}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-zen-muted mb-1 font-medium">
                  Note d'instruction (Optionnel)
                </label>
                <input
                  type="text"
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Ex: Toujours prioriser les alertes..."
                  className="w-full bg-zen-bg border border-zen-border rounded-md px-2 py-1 text-zen-text placeholder-zen-subtle focus:outline-none focus:border-zen-accent"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-1 border-t border-zen-border/50">
                <button
                  onClick={() => setIsCorrectionOpen(false)}
                  className="px-2.5 py-1 rounded text-zen-muted hover:text-zen-text"
                >
                  Annuler
                </button>
                <button
                  onClick={handleSaveCorrection}
                  className="flex items-center gap-1 px-3 py-1 rounded bg-zen-accent hover:bg-zen-accentHover text-black font-semibold"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Enregistrer la règle</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex items-center gap-1 text-zen-muted">
          <button
            title="Archiver"
            className="p-2 rounded-lg hover:bg-zen-hover hover:text-zen-text transition"
          >
            <Archive className="w-4 h-4" />
          </button>
          <button
            onClick={() => onDeleteEmail && onDeleteEmail(email.id)}
            title="Supprimer"
            className="p-2 rounded-lg hover:bg-zen-hover hover:text-red-400 transition"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Contenu de l'email */}
      <div className="flex-1 overflow-y-auto px-8 py-6 space-y-6">
        {/* Sujet et expéditeur */}
        <div>
          <h1 className="text-xl font-semibold text-zen-text tracking-tight mb-3">
            {email.subject}
          </h1>

          <div className="flex items-center justify-between text-sm border-b border-zen-border pb-4">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-zen-elevated border border-zen-border flex items-center justify-center font-medium text-zen-text text-sm">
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

        {/* Bloc Explication Transparent de l'IA */}
        {email.triage && (
          <div className="p-3.5 rounded-xl bg-zen-elevated/70 border border-zen-border/70 flex flex-col gap-1.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zen-accent">
              <Sparkles className="w-3.5 h-3.5" />
              <span>Analyse AuraMail IA :</span>
            </div>
            <p className="text-xs text-zen-muted leading-relaxed">
              {email.triage.reasoning}
            </p>
          </div>
        )}

        {/* Corps du message : Sandboxed HTML iframe ou texte brut */}
        {viewMode === "html" && email.bodyHtml ? (
          <div className="space-y-2">
            {!allowExternalImages && (
              <div className="p-2.5 rounded-lg bg-zen-elevated border border-zen-border flex items-center justify-between text-xs text-zen-muted">
                <div className="flex items-center gap-2">
                  <Shield className="w-4 h-4 text-zen-accent shrink-0" />
                  <span>Images externes bloquées pour protéger votre vie privée (Anti-tracking).</span>
                </div>
                <button
                  onClick={() => setAllowExternalImages(true)}
                  className="px-2 py-1 rounded bg-zen-bg border border-zen-border hover:text-zen-text text-[11px]"
                >
                  Afficher les images
                </button>
              </div>
            )}
            <iframe
              sandbox="allow-popups"
              srcDoc={buildSandboxedEmailHtml(email.bodyHtml, allowExternalImages)}
              className="w-full min-h-[350px] border border-zen-border/50 rounded-xl bg-zen-bg"
              title="Corps de l'email"
            />
          </div>
        ) : (
          <div className="text-sm text-zen-text leading-relaxed whitespace-pre-wrap select-text">
            {email.bodyPlain || email.snippet}
          </div>
        )}

        {/* Suggestions de réponses rapides en 1 clic */}
        {email.triage?.suggestedQuickReplies && email.triage.suggestedQuickReplies.length > 0 && (
          <div className="pt-4 border-t border-zen-border">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zen-subtle block mb-2">
              Réponses rapides suggérées
            </span>
            <div className="flex flex-wrap gap-2">
              {email.triage.suggestedQuickReplies.map((reply, index) => (
                <button
                  key={index}
                  onClick={() => handleQuickReplyClick(reply)}
                  disabled={isGenerating}
                  className="px-3 py-1.5 text-xs bg-zen-elevated hover:bg-zen-hover border border-zen-border rounded-lg text-zen-text flex items-center gap-1.5 transition disabled:opacity-50"
                >
                  <Sparkles className="w-3 h-3 text-zen-accent" />
                  <span>{reply}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Éditeur de réponse Zen */}
        <div className="pt-2">
          <div className="border border-zen-border rounded-xl bg-zen-elevated focus-within:border-zen-accent transition p-3 flex flex-col gap-2">
            <textarea
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              onKeyDown={(e) => {
                if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
                  e.preventDefault();
                  if (replyText.trim() && !isSending) {
                    handleSendReply();
                  }
                }
              }}
              placeholder="Rédigez votre réponse ou cliquez sur une suggestion ci-dessus..."
              rows={4}
              className="w-full bg-transparent text-sm text-zen-text placeholder-zen-subtle focus:outline-none resize-none"
            />
            <div className="flex items-center justify-between pt-2 border-t border-zen-border/50">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => handleQuickReplyClick("Rédige une réponse complète, courtoise et professionnelle validant les points évoqués.")}
                  disabled={isGenerating}
                  className="flex items-center gap-1 px-2 py-1 rounded bg-zen-bg hover:bg-zen-hover border border-zen-border text-[11px] text-zen-muted hover:text-zen-text transition disabled:opacity-50"
                  title="Générer un brouillon complet avec l'IA"
                >
                  <Wand2 className="w-3 h-3 text-zen-accent" />
                  <span>Améliorer / Rédiger par IA</span>
                </button>
                <div className="text-[11px] text-zen-subtle flex items-center gap-1">
                  <CornerDownLeft className="w-3 h-3" />
                  <span>Ctrl+Entrée</span>
                </div>
              </div>
              <button
                disabled={!replyText.trim() || isSending}
                onClick={handleSendReply}
                className="flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-zen-accent hover:bg-zen-accentHover text-black font-semibold text-xs transition disabled:opacity-40"
              >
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
