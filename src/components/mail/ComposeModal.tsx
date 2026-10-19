import React, { useState } from "react";
import { X, Send, Paperclip, Loader2, AlertCircle, CheckCircle2 } from "lucide-react";
import { AccountItem } from "../../types";

interface ComposeModalProps {
  isOpen: boolean;
  onClose: () => void;
  accounts: AccountItem[];
  onMessageSent?: (accountId: string) => void;
  defaultTo?: string;
  defaultSubject?: string;
  replyToId?: string;
}

export const ComposeModal: React.FC<ComposeModalProps> = ({
  isOpen,
  onClose,
  accounts,
  onMessageSent,
  defaultTo = "",
  defaultSubject = "",
  replyToId,
}) => {
  const [selectedAccountId, setSelectedAccountId] = useState<string>(
    accounts[0]?.id || ""
  );
  const [to, setTo] = useState(defaultTo);
  const [cc, setCc] = useState("");
  const [showCc, setShowCc] = useState(false);
  const [subject, setSubject] = useState(defaultSubject);
  const [body, setBody] = useState("");
  const [isSending, setIsSending] = useState(false);
  const [statusMsg, setStatusMsg] = useState<{ type: "success" | "error"; text: string } | null>(null);

  if (!isOpen) return null;

  const currentAccount = accounts.find((a) => a.id === selectedAccountId) || accounts[0];

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!to || !subject) {
      setStatusMsg({ type: "error", text: "Le destinataire et le sujet sont obligatoires." });
      return;
    }

    if (!currentAccount) {
      setStatusMsg({ type: "error", text: "Aucun compte configuré pour l'envoi." });
      return;
    }

    setIsSending(true);
    setStatusMsg(null);

    try {
      if (window.__TAURI_INTERNALS__) {
        const { invoke } = await import("@tauri-apps/api/core");
        
        // Récupérer le mot de passe depuis le trousseau sécurisé si besoin
        const password = await invoke<string>("retrieve_api_credential", {
          provider: `account_pass_${currentAccount.id}`,
        }).catch(() => "");

        const toList = to.split(",").map((s) => s.trim()).filter(Boolean);
        const ccList = cc.split(",").map((s) => s.trim()).filter(Boolean);

        const receipt = await invoke<{ message_id: string; copy_error: string | null }>("send_smtp_email", {
          accountId: currentAccount.id,
          config: {
            server: currentAccount.smtp_host,
            port: currentAccount.smtp_port,
            username: currentAccount.email,
            password_or_token: password,
            use_tls: currentAccount.smtp_port === 465,
            is_oauth2: currentAccount.auth_type === "oauth2",
          },
          email: {
            to: toList,
            cc: ccList,
            bcc: [],
            subject,
            body_plain: body,
            body_html: null,
            reply_to_id: replyToId || null,
          },
        });

        onMessageSent?.(currentAccount.id);
        setStatusMsg({
          type: "success",
          text: receipt.copy_error
            ? `Message envoyé, mais la copie dans Envoyés a échoué : ${receipt.copy_error}`
            : "Email envoyé et copié dans Envoyés.",
        });
        setTimeout(() => {
          onClose();
        }, 1500);
      } else {
        // En mode navigateur sans runtime
        await new Promise((r) => setTimeout(r, 1000));
        setStatusMsg({ type: "success", text: "Message simulé envoyé (hors environnement Tauri)." });
        setTimeout(() => {
          onClose();
        }, 1500);
      }
    } catch (err: any) {
      setStatusMsg({ type: "error", text: `Erreur d'envoi SMTP : ${err?.toString() || err}` });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 animate-in fade-in duration-150">
      <div className="bg-zen-surface border border-zen-border rounded-2xl w-full max-w-2xl shadow-2xl flex flex-col overflow-hidden max-h-[90vh]">
        {/* Header */}
        <div className="px-6 py-4 border-b border-zen-border flex items-center justify-between bg-zen-elevated/40">
          <div className="flex items-center gap-2">
            <Send className="w-4 h-4 text-zen-accent" />
            <h2 className="font-semibold text-sm text-zen-text tracking-tight">
              Nouveau message
            </h2>
          </div>
          <button
            onClick={onClose}
            className="p-1 rounded-lg text-zen-muted hover:text-zen-text hover:bg-zen-hover transition"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Formulaire */}
        <form onSubmit={handleSend} className="p-6 flex flex-col gap-3.5 flex-1 overflow-y-auto">
          {statusMsg && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-center gap-2 ${
                statusMsg.type === "success"
                  ? "bg-emerald-950/40 border-emerald-500/50 text-emerald-300"
                  : "bg-rose-950/40 border-rose-500/50 text-rose-300"
              }`}
            >
              {statusMsg.type === "success" ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 text-rose-400" />
              )}
              <span>{statusMsg.text}</span>
            </div>
          )}

          {/* De (Expéditeur) */}
          <div className="flex items-center gap-3 text-xs">
            <span className="w-16 text-zen-subtle font-medium text-right">De :</span>
            {accounts.length > 0 ? (
              <select
                value={selectedAccountId}
                onChange={(e) => setSelectedAccountId(e.target.value)}
                className="flex-1 bg-zen-bg border border-zen-border rounded-lg px-2.5 py-1.5 text-zen-text focus:outline-none focus:border-zen-accent"
              >
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.name} &lt;{acc.email}&gt;
                  </option>
                ))}
              </select>
            ) : (
              <span className="text-zen-muted italic">Aucun compte configuré</span>
            )}
          </div>

          {/* Pour (Destinataire) */}
          <div className="flex items-center gap-3 text-xs">
            <span className="w-16 text-zen-subtle font-medium text-right">Pour :</span>
            <input
              type="text"
              required
              placeholder="destinataire@exemple.com"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="flex-1 bg-zen-bg border border-zen-border rounded-lg px-2.5 py-1.5 text-zen-text placeholder-zen-subtle focus:outline-none focus:border-zen-accent"
            />
            {!showCc && (
              <button
                type="button"
                onClick={() => setShowCc(true)}
                className="text-[11px] text-zen-muted hover:text-zen-text px-2 py-1 rounded bg-zen-elevated border border-zen-border"
              >
                Cc
              </button>
            )}
          </div>

          {/* Cc */}
          {showCc && (
            <div className="flex items-center gap-3 text-xs">
              <span className="w-16 text-zen-subtle font-medium text-right">Cc :</span>
              <input
                type="text"
                placeholder="copie@exemple.com"
                value={cc}
                onChange={(e) => setCc(e.target.value)}
                className="flex-1 bg-zen-bg border border-zen-border rounded-lg px-2.5 py-1.5 text-zen-text placeholder-zen-subtle focus:outline-none focus:border-zen-accent"
              />
            </div>
          )}

          {/* Objet */}
          <div className="flex items-center gap-3 text-xs">
            <span className="w-16 text-zen-subtle font-medium text-right">Objet :</span>
            <input
              type="text"
              required
              placeholder="Objet du message"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="flex-1 bg-zen-bg border border-zen-border rounded-lg px-2.5 py-1.5 text-zen-text placeholder-zen-subtle focus:outline-none focus:border-zen-accent font-medium"
            />
          </div>

          {/* Corps de texte */}
          <div className="flex-1 flex flex-col pt-2">
            <textarea
              required
              rows={10}
              placeholder="Rédigez votre message ici..."
              value={body}
              onChange={(e) => setBody(e.target.value)}
              className="w-full flex-1 bg-zen-bg border border-zen-border rounded-xl p-3 text-xs text-zen-text placeholder-zen-subtle focus:outline-none focus:border-zen-accent resize-none leading-relaxed font-sans"
            />
          </div>

          {/* Footer actions */}
          <div className="pt-3 border-t border-zen-border flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button
                type="button"
                title="Joindre un fichier"
                className="p-2 rounded-lg text-zen-muted hover:text-zen-text hover:bg-zen-hover transition border border-zen-border"
              >
                <Paperclip className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-zen-muted hover:text-zen-text text-xs transition"
              >
                Annuler
              </button>
              <button
                type="submit"
                disabled={isSending || accounts.length === 0}
                className="px-5 py-2 rounded-xl bg-zen-accent hover:bg-zen-accentHover text-black font-semibold text-xs flex items-center gap-2 transition disabled:opacity-50 shadow-md"
              >
                {isSending ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                <span>{isSending ? "Envoi en cours..." : "Envoyer"}</span>
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
