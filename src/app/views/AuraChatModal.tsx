import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  type AIProvider,
  type AuraDateFormat,
  type CopilotChatResponse,
  type CopilotCitation,
  type DraftReplyResult,
  type Email,
  type SmartSearchFilter,
  type ThreadSummaryData,
  Icon,
  formatAuraDate,
  formatThreadTime,
  hashStringId,
} from "../shared";

type AuraChatItem = {
  role: "aura" | "user";
  text: string;
  citations?: CopilotCitation[];
  draftReply?: { to: string; subject: string; body: string };
  action?: "deadlines";
  filterLabel?: string;
};

export default function AuraChatModal({
  accountId,
  accountName,
  email,
  emails,
  dateFormat,
  provider,
  onClose,
  onInsertReply,
  onOpenEmail,
  onOpenDeadlines,
}: {
  accountId: string;
  accountName?: string;
  email?: Email;
  emails: Email[];
  dateFormat: AuraDateFormat;
  provider: AIProvider | null;
  onClose: () => void;
  onInsertReply: (to: string, subject: string, body: string) => void;
  onOpenEmail: (emailId: number, threadKey?: string) => void;
  onOpenDeadlines: () => void;
}) {
  const [input, setInput] = useState("");
  const [thinking, setThinking] = useState(false);
  const [contextMode, setContextMode] = useState<"thread" | "mailbox">(
    email ? "thread" : "mailbox",
  );
  const [messages, setMessages] = useState<AuraChatItem[]>([
    {
      role: "aura",
      text: provider
        ? email
          ? `Je peux analyser « ${email.subject} » ou rechercher dans toute votre boîte SQLite (sujets, expéditeurs, corps et pièces jointes).`
          : "Je peux rechercher vos courriels dans toute votre boîte SQLite, résumer vos messages non lus ou lister vos urgences."
        : "Aucun fournisseur IA n’est encore configuré. Rendez-vous dans Paramètres → Aura IA pour activer AuraMate.",
    },
  ]);

  const ask = async (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || !provider || thinking) return;

    const userItem: AuraChatItem = { role: "user", text: trimmed };
    const nextHistory = [...messages, userItem];
    setMessages(nextHistory);
    setInput("");
    setThinking(true);

    try {
      const [parsedFilter, resp] = await Promise.all([
        invoke<SmartSearchFilter>("ai_parse_search_query", { query: trimmed }).catch(() => null),
        invoke<CopilotChatResponse>("ai_copilot_chat", {
          messages: [
            ...(contextMode === "thread" && email
              ? [
                  {
                    role: "system",
                    content: `Fil actif — Expéditeur : ${email.sender} (${email.emailAddress || ""}) | Sujet : ${email.subject} | Date : ${email.time}\nContenu :\n${(email.body || email.preview || "").slice(0, 2200)}`,
                  },
                ]
              : []),
            ...nextHistory
              .slice(-8)
              .map((m) => ({
                role: m.role === "aura" ? "assistant" : "user",
                content: m.text,
              })),
          ],
          accountId: accountId || null,
        }),
      ]);

      const filterLabel =
        parsedFilter?.explanation && !parsedFilter.explanation.startsWith("Recherche pour :")
          ? parsedFilter.explanation
          : undefined;

      setMessages((items) => [
        ...items,
        {
          role: "aura",
          text:
            resp?.reply?.trim() ||
            "Je n’ai pas pu obtenir de réponse du modèle AuraMate pour le moment.",
          citations: resp?.citations || [],
          filterLabel,
        },
      ]);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      setMessages((items) => [
        ...items,
        {
          role: "aura",
          text: `Erreur lors de l’interrogation d’AuraMate : ${reason}`,
        },
      ]);
    } finally {
      setThinking(false);
    }
  };

  const handleQuickSummarize = async () => {
    if (!provider || thinking) return;
    const useThread = contextMode === "thread" && Boolean(email);
    const unreadPool = emails.filter((e) => e.unread).slice(0, 5);
    const targetPool = unreadPool.length > 0 ? unreadPool : emails.slice(0, 5);

    const promptLabel = useThread
      ? `Résumer « ${email!.subject} »`
      : "Résumer les derniers messages non lus";
    setMessages((items) => [...items, { role: "user", text: promptLabel }]);
    setThinking(true);

    try {
      const summarySubject = useThread
        ? email!.subject
        : `Synthèse des ${targetPool.length} derniers messages`;
      const summarySender = useThread
        ? email!.sender
        : targetPool.map((e) => e.sender).join(", ") || "Boîte de réception";
      const summaryContent = useThread
        ? (email!.body || email!.preview || "").slice(0, 4000)
        : targetPool
            .map(
              (e, idx) =>
                `[${idx + 1}] De: ${e.sender} | Sujet: ${e.subject} | Date: ${e.time}\n${(e.body || e.preview || "").slice(0, 600)}`,
            )
            .join("\n\n---\n\n");

      if (!summaryContent.trim()) {
        setMessages((items) => [
          ...items,
          { role: "aura", text: "Aucun contenu de message disponible à résumer." },
        ]);
        return;
      }

      const res = await invoke<ThreadSummaryData>("ai_summarize_thread", {
        subject: summarySubject,
        sender: summarySender,
        content: summaryContent,
      });

      const lines: string[] = [res.summary];
      if (res.keyPoints && res.keyPoints.length > 0) {
        lines.push("\nPoints clés :\n" + res.keyPoints.map((p) => `• ${p}`).join("\n"));
      }
      if (res.nextAction) {
        lines.push(`\nAction suggérée : ${res.nextAction}`);
      }

      const citations: CopilotCitation[] = useThread
        ? []
        : targetPool.map((e) => ({
            emailId: e.messageId || e.threadId || String(e.id),
            threadId: e.threadId || e.messageId || String(e.id),
            subject: e.subject,
            sender: e.sender,
            date: e.time,
            snippet: e.preview,
          }));

      setMessages((items) => [
        ...items,
        {
          role: "aura",
          text: lines.join("\n"),
          citations,
        },
      ]);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      setMessages((items) => [
        ...items,
        { role: "aura", text: `Impossible de résumer : ${reason}` },
      ]);
    } finally {
      setThinking(false);
    }
  };

  const handleQuickDraftReply = async () => {
    if (!provider || thinking) return;
    const target = email || emails[0];
    if (!target) {
      setMessages((items) => [
        ...items,
        {
          role: "aura",
          text: "Ouvrez ou synchronisez d’abord un message pour que je puisse préparer une réponse adaptée.",
        },
      ]);
      return;
    }

    setMessages((items) => [
      ...items,
      { role: "user", text: `Préparer une réponse à « ${target.subject} »` },
    ]);
    setThinking(true);

    try {
      const draft = await invoke<DraftReplyResult>("ai_draft_reply", {
        subject: target.subject,
        sender: target.sender,
        content: (target.body || target.preview || "").slice(0, 4000),
        intent: "reply",
        customInstructions: null,
        userName: accountName || null,
      });

      setMessages((items) => [
        ...items,
        {
          role: "aura",
          text: `Voici une proposition rédigée selon votre style habituel :\n\n${draft.body}`,
          draftReply: {
            to: target.emailAddress || target.sender,
            subject: draft.subject,
            body: draft.body,
          },
        },
      ]);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      setMessages((items) => [
        ...items,
        { role: "aura", text: `Impossible de rédiger la réponse : ${reason}` },
      ]);
    } finally {
      setThinking(false);
    }
  };

  const handleQuickUrgencies = async () => {
    if (!provider || thinking) return;
    setMessages((items) => [...items, { role: "user", text: "Voir les urgences et échéances" }]);
    setThinking(true);

    try {
      const localUrgent = emails.filter(
        (e) =>
          Boolean(e.deadline) ||
          e.triageTag?.toLowerCase() === "urgent" ||
          e.tag.toLowerCase() === "urgent",
      );

      const dbResp = await invoke<CopilotChatResponse>("ai_copilot_chat", {
        messages: [
          {
            role: "user",
            content: "Liste mes emails urgents ou comportant une échéance.",
          },
        ],
        accountId: accountId || null,
      }).catch(() => null);

      const mergedCitations: CopilotCitation[] = [];
      const seen = new Set<string>();
      for (const e of localUrgent) {
        const key = e.threadId || e.messageId || String(e.id);
        if (!seen.has(key)) {
          seen.add(key);
          mergedCitations.push({
            emailId: e.messageId || key,
            threadId: key,
            subject: e.subject,
            sender: e.sender,
            date: e.deadline
              ? `Échéance : ${formatAuraDate(e.deadline, dateFormat)}`
              : formatThreadTime(e.rawTime || e.time, dateFormat),
            snippet: e.preview,
          });
        }
      }
      for (const cit of dbResp?.citations || []) {
        const key = cit.threadId || cit.emailId;
        if (!seen.has(key)) {
          seen.add(key);
          mergedCitations.push(cit);
        }
      }

      const deadlineCount = localUrgent.filter((e) => Boolean(e.deadline)).length;
      const summaryText =
        mergedCitations.length > 0
          ? `J’ai identifié ${mergedCitations.length} message(s) prioritaire(s) en SQLite (dont ${deadlineCount} avec échéance détectée). Cliquez sur une carte pour l’ouvrir directement.`
          : "Aucune urgence ni échéance critique n’est détectée dans les messages synchronisés.";

      setMessages((items) => [
        ...items,
        {
          role: "aura",
          text: summaryText,
          citations: mergedCitations.slice(0, 6),
          action: mergedCitations.length > 0 ? "deadlines" : undefined,
        },
      ]);
    } finally {
      setThinking(false);
    }
  };

  return (
    <div className="aura-chat-backdrop" onMouseDown={onClose}>
      <section className="aura-chat-modal" onMouseDown={(event) => event.stopPropagation()}>
        <header>
          <div>
            <span>
              <Icon name="sparkles" size={17} />
            </span>
            <div>
              <b>Aura</b>
              <small>
                <i />
                {!provider
                  ? "Aucun fournisseur configuré"
                  : provider === "auramate"
                    ? "AuraMate · prête"
                    : provider === "openai"
                      ? "OpenAI · connecté"
                      : provider === "claude"
                        ? "Claude · connecté"
                        : "Modèle local · disponible"}
              </small>
            </div>
          </div>
          <button onClick={onClose} aria-label="Fermer">
            <Icon name="close" size={18} />
          </button>
        </header>
        <div className="aura-chat-context">
          <Icon name="mail" size={14} />
          <span>
            Contexte :{" "}
            <b>
              {contextMode === "thread" && email
                ? email.subject
                : "Toute la boîte mail (SQLite)"}
            </b>
          </span>
          {email && (
            <button
              type="button"
              onClick={() =>
                setContextMode((mode) => (mode === "thread" ? "mailbox" : "thread"))
              }
            >
              Changer
            </button>
          )}
        </div>
        <div className="aura-chat-messages">
          {messages.map((message, index) => (
            <div className={`chat-message ${message.role}`} key={`${index}-${message.text.slice(0, 20)}`}>
              {message.role === "aura" && (
                <span>
                  <Icon name="sparkles" size={13} />
                </span>
              )}
              <div>
                {message.filterLabel && (
                  <small className="chat-filter-badge">{message.filterLabel}</small>
                )}
                <p style={{ whiteSpace: "pre-wrap" }}>{message.text}</p>
                {message.citations && message.citations.length > 0 && (
                  <div className="chat-citations">
                    {message.citations.map((cit) => (
                      <button
                        type="button"
                        key={cit.emailId || cit.threadId}
                        className="chat-citation-card"
                        onClick={() =>
                          onOpenEmail(
                            hashStringId(cit.threadId || cit.emailId),
                            cit.threadId || cit.emailId,
                          )
                        }
                      >
                        <div className="chat-citation-top">
                          <strong>{cit.subject || "(Sans objet)"}</strong>
                          <time>
                            {cit.date?.startsWith("Échéance")
                              ? cit.date
                              : formatThreadTime(cit.date, dateFormat) || cit.date}
                          </time>
                        </div>
                        <span className="chat-citation-sender">{cit.sender}</span>
                        {cit.snippet && <small>{cit.snippet}</small>}
                      </button>
                    ))}
                  </div>
                )}
                {message.draftReply && (
                  <button
                    type="button"
                    className="chat-action-btn"
                    onClick={() =>
                      onInsertReply(
                        message.draftReply!.to,
                        message.draftReply!.subject,
                        message.draftReply!.body,
                      )
                    }
                  >
                    Insérer dans la réponse
                  </button>
                )}
                {message.action === "deadlines" && (
                  <button type="button" className="chat-action-btn" onClick={onOpenDeadlines}>
                    Voir les échéances
                  </button>
                )}
              </div>
            </div>
          ))}
          {thinking && (
            <div className="chat-message aura">
              <span>
                <Icon name="sparkles" size={13} />
              </span>
              <div className="typing-indicator">
                <i />
                <i />
                <i />
              </div>
            </div>
          )}
        </div>
        <div className="aura-suggestions">
          <button type="button" disabled={!provider || thinking} onClick={() => void handleQuickSummarize()}>
            Résumer
          </button>
          <button type="button" disabled={!provider || thinking} onClick={() => void handleQuickDraftReply()}>
            Préparer une réponse
          </button>
          <button type="button" disabled={!provider || thinking} onClick={() => void handleQuickUrgencies()}>
            Voir les urgences
          </button>
        </div>
        <form
          className="aura-chat-input"
          onSubmit={(event) => {
            event.preventDefault();
            void ask(input);
          }}
        >
          <Icon name="sparkles" size={15} />
          <input
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder={provider ? "Posez une question à AuraMate…" : "Configurez un fournisseur IA…"}
            disabled={!provider || thinking}
          />
          <button type="submit" disabled={!input.trim() || thinking}>
            <Icon name="send" size={15} />
          </button>
        </form>
        <footer>AuraMate répond à partir de vos courriels locaux SQLite.</footer>
      </section>
    </div>
  );
}
