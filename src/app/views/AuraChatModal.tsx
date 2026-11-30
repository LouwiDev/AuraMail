import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useI18n } from "../../i18n";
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
  const { t } = useI18n();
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
          ? t("views.aura.welcomeThread", { subject: email.subject })
          : t("views.aura.welcomeMailbox")
        : t("views.aura.welcomeNoProvider"),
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
                    content: t("views.aura.systemActiveThread", {
                      sender: email.sender,
                      email: email.emailAddress || "",
                      subject: email.subject,
                      date: email.time,
                      content: (email.body || email.preview || "").slice(0, 2200),
                    }),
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
          text: resp?.reply?.trim() || t("views.aura.noReply"),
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
          text: t("views.aura.queryError", { reason }),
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
      ? t("views.aura.summarizeThread", { subject: email!.subject })
      : t("views.aura.summarizeUnread");
    setMessages((items) => [...items, { role: "user", text: promptLabel }]);
    setThinking(true);

    try {
      const summarySubject = useThread
        ? email!.subject
        : t("views.aura.summaryTitle", { count: targetPool.length });
      const summarySender = useThread
        ? email!.sender
        : targetPool.map((e) => e.sender).join(", ") || t("views.aura.inboxFallback");
      const summaryContent = useThread
        ? (email!.body || email!.preview || "").slice(0, 4000)
        : targetPool
            .map((e, idx) =>
              t("views.aura.summaryLineFormat", {
                idx: idx + 1,
                sender: e.sender,
                subject: e.subject,
                date: e.time,
                body: (e.body || e.preview || "").slice(0, 600),
              }),
            )
            .join("\n\n---\n\n");

      if (!summaryContent.trim()) {
        setMessages((items) => [
          ...items,
          { role: "aura", text: t("views.aura.noContentToSummarize") },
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
        lines.push(t("views.aura.keyPoints") + res.keyPoints.map((p) => `• ${p}`).join("\n"));
      }
      if (res.nextAction) {
        lines.push(t("views.aura.suggestedAction", { action: res.nextAction }));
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
        { role: "aura", text: t("views.aura.summarizeError", { reason }) },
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
          text: t("views.aura.openOrSyncFirst"),
        },
      ]);
      return;
    }

    setMessages((items) => [
      ...items,
      { role: "user", text: t("views.aura.draftPrompt", { subject: target.subject }) },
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
          text: t("views.aura.draftIntro", { body: draft.body }),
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
        { role: "aura", text: t("views.aura.draftError", { reason }) },
      ]);
    } finally {
      setThinking(false);
    }
  };

  const handleQuickUrgencies = async () => {
    if (!provider || thinking) return;
    setMessages((items) => [...items, { role: "user", text: t("views.aura.urgenciesPrompt") }]);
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
            content: t("views.aura.urgenciesQuery"),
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
              ? t("views.aura.deadlinePrefix", { date: formatAuraDate(e.deadline, dateFormat) })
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
          ? t("views.aura.urgenciesFound", {
              total: mergedCitations.length,
              deadlines: deadlineCount,
            })
          : t("views.aura.urgenciesNone");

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
                  ? t("views.aura.statusNoProvider")
                  : provider === "auramate"
                    ? t("views.aura.statusAuraMate")
                    : provider === "openai"
                      ? t("views.aura.statusOpenAI")
                      : provider === "claude"
                        ? t("views.aura.statusClaude")
                        : t("views.aura.statusLocal")}
              </small>
            </div>
          </div>
          <button onClick={onClose} aria-label={t("views.aura.closeAria")}>
            <Icon name="close" size={18} />
          </button>
        </header>
        <div className="aura-chat-context">
          <Icon name="mail" size={14} />
          <span>
            {t("views.aura.contextLabel")}{" "}
            <b>
              {contextMode === "thread" && email
                ? email.subject
                : t("views.aura.contextAllMailbox")}
            </b>
          </span>
          {email && (
            <button
              type="button"
              onClick={() =>
                setContextMode((mode) => (mode === "thread" ? "mailbox" : "thread"))
              }
            >
              {t("views.aura.contextSwitch")}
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
                          <strong>{cit.subject || t("views.aura.noSubject")}</strong>
                          <time>
                            {cit.date?.startsWith("Échéance") || cit.date?.startsWith("Deadline")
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
                    {t("views.aura.insertReply")}
                  </button>
                )}
                {message.action === "deadlines" && (
                  <button type="button" className="chat-action-btn" onClick={onOpenDeadlines}>
                    {t("views.aura.viewDeadlines")}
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
            {t("views.aura.quickSummarize")}
          </button>
          <button type="button" disabled={!provider || thinking} onClick={() => void handleQuickDraftReply()}>
            {t("views.aura.quickDraftReply")}
          </button>
          <button type="button" disabled={!provider || thinking} onClick={() => void handleQuickUrgencies()}>
            {t("views.aura.quickUrgencies")}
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
            placeholder={provider ? t("views.aura.inputPlaceholder") : t("views.aura.inputNoProvider")}
            disabled={!provider || thinking}
          />
          <button type="submit" disabled={!input.trim() || thinking}>
            <Icon name="send" size={15} />
          </button>
        </form>
        <footer>{t("views.aura.footer")}</footer>
      </section>
    </div>
  );
}
